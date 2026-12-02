import { NextResponse } from "next/server";

/**
 * Safely reads a JSON request body and guarantees it is a non-null plain object
 * (never `null`, an array, or a primitive) so route handlers cannot throw 500s on
 * malformed payloads (`BUG-15`).
 */
export async function readJsonObject(
  request: Request,
): Promise<
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; response: NextResponse }
> {
  let raw: unknown;

  try {
    raw = await request.json();
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid request payload." }, { status: 400 }),
    };
  }

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Invalid request payload." }, { status: 400 }),
    };
  }

  return { ok: true, body: raw as Record<string, unknown> };
}
