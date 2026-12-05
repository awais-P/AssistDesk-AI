import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import type { Client as PgClient, Pool as PgPool } from "pg";

/**
 * Real-time conversation updates (Module 5 "Real-Time Context", SRS CI-1, PER-3).
 *
 * Every new message or status change publishes an event both locally (for instant
 * same-instance SSE delivery) and via PostgreSQL LISTEN/NOTIFY when DATABASE_URL is
 * configured so multi-instance deployments stay synchronized without Redis.
 */

export type ConversationEvent = {
  workspaceId: string;
  sessionId: string;
  type: "message" | "status" | "session";
};

const REALTIME_CHANNEL = "assistdesk_realtime";

declare global {
  var assistdeskRealtimeBus: EventEmitter | undefined;
  var assistdeskRealtimeInstanceId: string | undefined;
  var assistdeskRealtimeNotifyPool: PgPool | undefined;
  var assistdeskRealtimeListenerStarted: boolean | undefined;
  var assistdeskRealtimeListenerClient: PgClient | undefined;
}

const bus = global.assistdeskRealtimeBus ?? new EventEmitter();
bus.setMaxListeners(1000);
global.assistdeskRealtimeBus = bus;

const instanceId = (global.assistdeskRealtimeInstanceId ??= randomBytes(6).toString("hex"));

function canUsePostgresRealtime() {
  const url = process.env.DATABASE_URL?.trim();

  if (!url || !/^postgres(ql)?:\/\//i.test(url)) {
    return false;
  }

  // Unit tests run without opening background TCP listeners unless explicitly enabled.
  if (process.env.VITEST && process.env.ASSISTDESK_ENABLE_PG_REALTIME !== "true") {
    return false;
  }

  return true;
}

function emitLocal(event: ConversationEvent) {
  bus.emit(`session:${event.sessionId}`, event);
  bus.emit(`workspace:${event.workspaceId}`, event);
}

async function getNotifyPool(): Promise<PgPool | null> {
  if (!canUsePostgresRealtime()) {
    return null;
  }

  if (!global.assistdeskRealtimeNotifyPool) {
    const { Pool } = await import("pg");
    global.assistdeskRealtimeNotifyPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 2,
    });
  }

  return global.assistdeskRealtimeNotifyPool;
}

function ensurePostgresListener() {
  if (!canUsePostgresRealtime() || global.assistdeskRealtimeListenerStarted) {
    return;
  }

  global.assistdeskRealtimeListenerStarted = true;

  void (async () => {
    try {
      const { Client } = await import("pg");
      const client = new Client({ connectionString: process.env.DATABASE_URL });
      global.assistdeskRealtimeListenerClient = client;

      client.on("notification", (msg) => {
        if (msg.channel !== REALTIME_CHANNEL || !msg.payload) {
          return;
        }

        try {
          const parsed = JSON.parse(msg.payload) as ConversationEvent & { source?: string };

          if (parsed.source === instanceId || !parsed.sessionId || !parsed.workspaceId) {
            return;
          }

          emitLocal({
            workspaceId: parsed.workspaceId,
            sessionId: parsed.sessionId,
            type: parsed.type,
          });
        } catch {
          // Ignore malformed notification payloads.
        }
      });

      const reset = () => {
        global.assistdeskRealtimeListenerStarted = false;
        global.assistdeskRealtimeListenerClient = undefined;
      };

      client.on("error", reset);
      client.on("end", reset);

      await client.connect();
      await client.query(`LISTEN ${REALTIME_CHANNEL}`);
    } catch {
      global.assistdeskRealtimeListenerStarted = false;
      global.assistdeskRealtimeListenerClient = undefined;
    }
  })();
}

export function publishConversationEvent(event: ConversationEvent) {
  emitLocal(event);

  if (canUsePostgresRealtime()) {
    const payload = JSON.stringify({ ...event, source: instanceId });
    void getNotifyPool()
      .then((pool) => pool?.query("SELECT pg_notify($1, $2)", [REALTIME_CHANNEL, payload]))
      .catch(() => undefined);
  }
}

export function subscribeToSession(sessionId: string, listener: (event: ConversationEvent) => void) {
  ensurePostgresListener();
  bus.on(`session:${sessionId}`, listener);
  return () => bus.off(`session:${sessionId}`, listener);
}

export function subscribeToWorkspace(workspaceId: string, listener: (event: ConversationEvent) => void) {
  ensurePostgresListener();
  bus.on(`workspace:${workspaceId}`, listener);
  return () => bus.off(`workspace:${workspaceId}`, listener);
}

type StreamOptions = {
  request: Request;
  /** Called on connect, on every event and on every poll tick; returns payloads to send. */
  poll: () => Promise<Array<{ event: string; data: unknown }>>;
  subscribe: (wake: () => void) => () => void;
  pollIntervalMs?: number;
  /** Streams end after this long; EventSource reconnects automatically (serverless-friendly). */
  maxDurationMs?: number;
};

/**
 * Builds a Server-Sent Events response that pushes whatever `poll` returns, woken
 * immediately by the event bus and at least every `pollIntervalMs`.
 */
export function createEventStream({
  request,
  poll,
  subscribe,
  pollIntervalMs = 2000,
  maxDurationMs = 55_000,
}: StreamOptions) {
  const encoder = new TextEncoder();
  let closed = false;
  let unsubscribe: () => void = () => undefined;
  let timer: ReturnType<typeof setInterval> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let deadline: ReturnType<typeof setTimeout> | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let running = false;
      let rerun = false;

      const close = () => {
        if (closed) {
          return;
        }

        closed = true;
        unsubscribe();
        if (timer) clearInterval(timer);
        if (heartbeat) clearInterval(heartbeat);
        if (deadline) clearTimeout(deadline);

        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      };

      const send = (event: string, data: unknown) => {
        if (!closed) {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        }
      };

      const tick = async () => {
        if (closed) {
          return;
        }

        if (running) {
          rerun = true;
          return;
        }

        running = true;

        try {
          do {
            rerun = false;

            for (const payload of await poll()) {
              send(payload.event, payload.data);
            }
          } while (rerun && !closed);
        } catch (error) {
          send("error", { message: error instanceof Error ? error.message : "Stream error" });
          close();
        } finally {
          running = false;
        }
      };

      controller.enqueue(encoder.encode("retry: 3000\n\n"));
      unsubscribe = subscribe(() => void tick());
      timer = setInterval(() => void tick(), pollIntervalMs);
      heartbeat = setInterval(() => {
        if (!closed) controller.enqueue(encoder.encode(": keep-alive\n\n"));
      }, 15_000);
      deadline = setTimeout(close, maxDurationMs);
      request.signal.addEventListener("abort", close);
      void tick();
    },
    cancel() {
      closed = true;
      unsubscribe();
      if (timer) clearInterval(timer);
      if (heartbeat) clearInterval(heartbeat);
      if (deadline) clearTimeout(deadline);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
