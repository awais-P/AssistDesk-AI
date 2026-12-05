import { prisma } from "./prisma";

/**
 * Which website visitors have the chat open right now (Chats FR-6.2, the green dot).
 *
 * The widget keeps a live connection while it is open and checks in every few seconds
 * (the stream's poll, or its polling fallback); each check-in marks the conversation as
 * seen. Check-ins are kept in process memory for fast reads and persisted (throttled) to
 * PostgreSQL (`ChatSession.visitorLastSeenAt`) so multi-instance deployments share the
 * live presence indicator (PER-3 / OPS-09).
 */
export const VISITOR_ONLINE_WINDOW_MS = 30_000;
const DB_HEARTBEAT_THROTTLE_MS = 10_000;

type Seen = { workspaceId: string; at: number };

declare global {
  var assistdeskVisitorPresence: Map<string, Seen> | undefined;
  var assistdeskVisitorDbSynced: Map<string, number> | undefined;
}

const seen = (global.assistdeskVisitorPresence ??= new Map<string, Seen>());
const dbSynced = (global.assistdeskVisitorDbSynced ??= new Map<string, number>());

function canSyncPresenceDb() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    return false;
  }

  if (process.env.VITEST && !process.env.TEST_DATABASE_URL) {
    return false;
  }

  return true;
}

export function markVisitorSeen(sessionId: string, workspaceId: string, now = Date.now()) {
  seen.set(sessionId, { workspaceId, at: now });

  if (!canSyncPresenceDb()) {
    return;
  }

  const lastSynced = dbSynced.get(sessionId) ?? 0;

  if (now - lastSynced >= DB_HEARTBEAT_THROTTLE_MS) {
    dbSynced.set(sessionId, now);
    void prisma.chatSession
      .updateMany({
        where: { id: sessionId, workspaceId },
        data: { visitorLastSeenAt: new Date(now) },
      })
      .catch(() => undefined);
  }
}

export function markVisitorGone(sessionId: string) {
  seen.delete(sessionId);
  dbSynced.delete(sessionId);

  if (canSyncPresenceDb()) {
    void prisma.chatSession
      .updateMany({
        where: { id: sessionId },
        data: { visitorLastSeenAt: null },
      })
      .catch(() => undefined);
  }
}

/** Conversations of this workspace whose visitor is online locally, oldest entries forgotten. */
export function onlineVisitorSessions(workspaceId: string, now = Date.now()) {
  const online: string[] = [];

  for (const [sessionId, entry] of seen) {
    if (now - entry.at > VISITOR_ONLINE_WINDOW_MS) {
      seen.delete(sessionId);
    } else if (entry.workspaceId === workspaceId) {
      online.push(sessionId);
    }
  }

  return online.sort();
}

/** Cross-instance online visitor list backed by PostgreSQL + in-memory cache (PER-3). */
export async function listOnlineVisitorSessions(workspaceId: string, now = Date.now()) {
  const merged = new Set(onlineVisitorSessions(workspaceId, now));

  if (!canSyncPresenceDb()) {
    return [...merged].sort();
  }

  try {
    const rows = await prisma.chatSession.findMany({
      where: {
        workspaceId,
        status: { not: "CLOSED" },
        visitorLastSeenAt: { gte: new Date(now - VISITOR_ONLINE_WINDOW_MS) },
      },
      select: { id: true },
      take: 100,
    });

    for (const row of rows) {
      merged.add(row.id);
    }
  } catch {
    // Keep local presence if DB query fails transiently.
  }

  return [...merged].sort();
}

export function resetVisitorPresenceForTests() {
  seen.clear();
  dbSynced.clear();
}
