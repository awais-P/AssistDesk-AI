import type { Prisma } from "@/app/generated/prisma/client";
import { can } from "./permissions";
import { PRESENCE_WINDOW_MS } from "./presence";

/**
 * Module 9 routing. In QUEUE mode every new escalation waits in the shared queue for
 * someone to accept it. In ROUND_ROBIN mode it is assigned straight away to the next team
 * member in turn; it stays PENDING (shown under "Mine" for them, still in the queue for
 * everyone) until they accept it, so the response deadline still applies and a colleague
 * can step in.
 */
export type EscalationRouting = "QUEUE" | "ROUND_ROBIN" | "SKILL_BASED";
export const ESCALATION_ROUTINGS: EscalationRouting[] = ["QUEUE", "ROUND_ROBIN", "SKILL_BASED"];

export type SkillRule = { skill: string; keywords: string[] };

export const DEFAULT_SKILL_RULES: SkillRule[] = [
  { skill: "billing", keywords: ["invoice", "charge", "billing", "payment", "subscription", "plan", "overcharged", "receipt"] },
  { skill: "refunds", keywords: ["refund", "return", "money back", "chargeback", "reimburse"] },
  { skill: "technical", keywords: ["bug", "error", "crash", "500", "api", "webhook", "broken", "not loading", "login", "password"] },
  { skill: "orders", keywords: ["order", "shipping", "delivery", "tracking", "package", "delayed", "lost"] },
];

export type RoutedAssignee = { id: string; fullName: string; email: string; matchedSkill?: string | null };

export function normalizeSkills(input: unknown): string[] | null {
  if (!Array.isArray(input)) {
    return null;
  }

  const normalized = [
    ...new Set(
      input
        .filter((item): item is string => typeof item === "string")
        .map((item) => item.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, ""))
        .filter((item) => item.length >= 2 && item.length <= 30),
    ),
  ];

  return normalized.slice(0, 15);
}

export function parseSkillRules(input: unknown): SkillRule[] | null {
  if (!Array.isArray(input) || input.length > 20) {
    return null;
  }

  const rules: SkillRule[] = [];

  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return null;
    }

    const candidate = item as { skill?: unknown; keywords?: unknown };
    const [skill] = normalizeSkills([candidate.skill]) ?? [];

    if (!skill || !Array.isArray(candidate.keywords)) {
      return null;
    }

    const keywords = [
      ...new Set(
        candidate.keywords
          .filter((kw): kw is string => typeof kw === "string")
          .map((kw) => kw.trim().toLowerCase())
          .filter((kw) => kw.length >= 2 && kw.length <= 50),
      ),
    ].slice(0, 25);

    if (keywords.length > 0) {
      rules.push({ skill, keywords });
    }
  }

  return rules;
}

export function inferEscalationSkills({
  reason,
  trigger,
  summary,
  rules,
}: {
  reason: string;
  trigger?: string | null;
  summary?: string | null;
  rules?: SkillRule[] | null;
}): string[] {
  const haystack = `${reason} ${summary ?? ""} ${trigger ?? ""}`.toLowerCase();
  const activeRules = rules && rules.length > 0 ? rules : DEFAULT_SKILL_RULES;
  const scored: Array<{ skill: string; hits: number }> = [];

  for (const rule of activeRules) {
    let hits = 0;

    for (const keyword of rule.keywords) {
      if (haystack.includes(keyword.toLowerCase())) {
        hits += 1;
      }
    }

    if (hits > 0) {
      scored.push({ skill: rule.skill, hits });
    }
  }

  scored.sort((left, right) => right.hits - left.hits || left.skill.localeCompare(right.skill));
  return scored.map((entry) => entry.skill);
}

/** The member after `lastId` in a stable order, wrapping round; the first one if `lastId` is gone. */
export function nextInRotation(candidateIds: string[], lastId: string | null) {
  if (candidateIds.length === 0) {
    return null;
  }

  const ordered = [...candidateIds].sort();

  if (!lastId) {
    return ordered[0];
  }

  // The first id after the last one assigned: works even when that member has since left
  // the rotation (or went offline), so nobody is skipped twice.
  return ordered.find((id) => id > lastId) ?? ordered[0];
}

/**
 * Picks the assignee for a new escalation, inside the transaction that creates it. The
 * workspace settings row is locked so two escalations opened at the same moment go to
 * different people.
 */
export async function routeNewEscalation(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  now = new Date(),
  context?: { reason?: string; trigger?: string; summary?: string | null },
): Promise<RoutedAssignee | null> {
  const rows = await tx.$queryRaw<
    Array<{
      routing: string;
      userIds: string[] | null;
      onlineOnly: boolean;
      lastId: string | null;
      skillRules: Prisma.JsonValue | null;
    }>
  >`
    SELECT "escalationRouting" AS routing, "escalationRoutingUserIds" AS "userIds", "escalationRoutingOnlineOnly" AS "onlineOnly", "escalationLastRoutedUserId" AS "lastId", "escalationSkillRules" AS "skillRules"
    FROM "WorkspaceSetting" WHERE "workspaceId" = ${workspaceId} FOR UPDATE`;
  const settings = rows[0];

  if (!settings || (settings.routing !== "ROUND_ROBIN" && settings.routing !== "SKILL_BASED")) {
    return null;
  }

  const chosen = settings.userIds ?? [];
  const members = await tx.user.findMany({
    where: {
      workspaceId,
      isActive: true,
      ...(chosen.length > 0 ? { id: { in: chosen } } : {}),
      ...(settings.onlineOnly ? { lastSeenAt: { gte: new Date(now.getTime() - PRESENCE_WINDOW_MS) } } : {}),
    },
    select: {
      id: true,
      fullName: true,
      email: true,
      role: true,
      skills: true,
      customRole: { select: { permissions: true, deniedPermissions: true } },
    },
  });
  // Only people who may handle conversations (a custom role can take that away).
  const eligible = members.filter((member) => can(member, "tickets.handle"));

  if (eligible.length === 0) {
    return null;
  }

  let pool = eligible;
  let matchedSkill: string | null = null;

  if (settings.routing === "SKILL_BASED") {
    const configuredRules = parseSkillRules(settings.skillRules);
    const neededSkills = inferEscalationSkills({
      reason: context?.reason ?? "",
      trigger: context?.trigger ?? null,
      summary: context?.summary ?? null,
      rules: configuredRules,
    });

    if (neededSkills.length > 0) {
      let bestScore = 0;
      const scored = eligible.map((member) => {
        const memberSkills = new Set(member.skills.map((s) => s.toLowerCase()));
        const overlap = neededSkills.filter((skill) => memberSkills.has(skill));
        bestScore = Math.max(bestScore, overlap.length);
        return { member, overlap };
      });

      if (bestScore > 0) {
        const bestMatches = scored.filter((entry) => entry.overlap.length === bestScore);
        pool = bestMatches.map((entry) => entry.member);
        matchedSkill = bestMatches[0]?.overlap[0] ?? neededSkills[0];
      }
    }
  }

  const nextId = nextInRotation(
    pool.map((member) => member.id),
    settings.lastId,
  );

  if (!nextId) {
    return null;
  }

  await tx.workspaceSetting.update({ where: { workspaceId }, data: { escalationLastRoutedUserId: nextId }, select: { id: true } });
  const assignee = pool.find((member) => member.id === nextId)!;
  return { id: assignee.id, fullName: assignee.fullName, email: assignee.email, matchedSkill };
}
