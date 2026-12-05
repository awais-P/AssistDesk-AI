import { currentModel, getManagedFallbackModels } from "./agent-config";
import { prisma } from "./prisma";

export type ModelRatingSample = {
  model: string | null;
  rating: number;
};

export type ModelQualitySummary = {
  model: string;
  up: number;
  down: number;
  total: number;
  score: number;
};

export const DEFAULT_FEEDBACK_MIN_VOTES = 3;
const MODEL_FEEDBACK_CACHE_TTL_MS = 60_000;
const MODEL_FEEDBACK_LOOKBACK_DAYS = 30;
const MAX_FEEDBACK_SAMPLES = 500;

declare global {
  var assistdeskModelFeedbackCache:
    | Map<string, { at: number; ratings: ModelRatingSample[] }>
    | undefined;
}

const feedbackCache = (global.assistdeskModelFeedbackCache ??= new Map());

/** Clears cached feedback rankings when new customer ratings arrive. */
export function invalidateModelFeedbackCache(workspaceId?: string) {
  if (workspaceId) {
    feedbackCache.delete(workspaceId);
    return;
  }

  feedbackCache.clear();
}

export function resetModelFeedbackCacheForTests() {
  feedbackCache.clear();
}

/**
 * Summarizes per-model 👍/👎 ratings using a Laplace-smoothed helpfulness score:
 * models with fewer than `minVotes` ratings remain at neutral 0.5 so sparse noise
 * does not override the agent's configured default model.
 */
export function summarizeModelQuality(
  ratings: ModelRatingSample[],
  minVotes = DEFAULT_FEEDBACK_MIN_VOTES,
): ModelQualitySummary[] {
  const counts = new Map<string, { up: number; down: number }>();

  for (const sample of ratings) {
    if (!sample.model || sample.rating === 0) {
      continue;
    }

    const key = currentModel(sample.model);
    const entry = counts.get(key) ?? { up: 0, down: 0 };

    if (sample.rating > 0) {
      entry.up += 1;
    } else if (sample.rating < 0) {
      entry.down += 1;
    }

    counts.set(key, entry);
  }

  return [...counts.entries()].map(([model, { up, down }]) => {
    const total = up + down;
    const score = total >= minVotes ? (up + 1) / (total + 2) : 0.5;
    return { model, up, down, total, score };
  });
}

/**
 * Orders managed fallback candidates by smoothed customer feedback score (best first),
 * preserving the original order for ties or models without enough votes.
 */
export function scoreManagedModelCandidates(
  candidates: string[],
  ratings: ModelRatingSample[],
  minVotes = DEFAULT_FEEDBACK_MIN_VOTES,
): string[] {
  if (ratings.length === 0) {
    return candidates;
  }

  const summaries = new Map(
    summarizeModelQuality(ratings, minVotes).map((item) => [item.model, item.score]),
  );

  return candidates
    .map((model, index) => ({
      model,
      index,
      score: summaries.get(currentModel(model)) ?? 0.5,
    }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.model);
}

async function loadWorkspaceModelRatings(workspaceId: string): Promise<ModelRatingSample[]> {
  const cached = feedbackCache.get(workspaceId);

  if (cached && Date.now() - cached.at < MODEL_FEEDBACK_CACHE_TTL_MS) {
    return cached.ratings;
  }

  try {
    const findFeedback = prisma.messageFeedback?.findMany;
    const findInteractions = prisma.aiInteraction?.findMany;

    if (!findFeedback || !findInteractions) {
      return [];
    }

    const since = new Date(Date.now() - MODEL_FEEDBACK_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
    const feedbackRows = await findFeedback({
      where: {
        workspaceId,
        rating: { not: 0 },
        createdAt: { gte: since },
      },
      orderBy: { createdAt: "desc" },
      take: MAX_FEEDBACK_SAMPLES,
      select: { messageId: true, rating: true },
    });

    if (!Array.isArray(feedbackRows) || feedbackRows.length === 0) {
      feedbackCache.set(workspaceId, { at: Date.now(), ratings: [] });
      return [];
    }

    const interactions = await findInteractions({
      where: {
        messageId: { in: feedbackRows.map((row) => row.messageId) },
        model: { not: null },
      },
      select: { messageId: true, model: true },
    });

    const modelByMessageId = new Map(
      (Array.isArray(interactions) ? interactions : [])
        .filter((item) => item.messageId && item.model)
        .map((item) => [item.messageId as string, item.model as string]),
    );

    const ratings: ModelRatingSample[] = feedbackRows
      .map((row) => ({
        model: modelByMessageId.get(row.messageId) ?? null,
        rating: row.rating,
      }))
      .filter((row) => row.model !== null);

    feedbackCache.set(workspaceId, { at: Date.now(), ratings });
    return ratings;
  } catch {
    return [];
  }
}

/**
 * Returns the managed fallback chain ordered automatically by recent 👍/👎 ratings
 * for this workspace when enough feedback exists.
 */
export async function getPreferredManagedModels(
  startModel: string,
  options?: { workspaceId?: string; minVotes?: number },
): Promise<string[]> {
  const candidates = getManagedFallbackModels(startModel);

  if (!options?.workspaceId) {
    return candidates;
  }

  const ratings = await loadWorkspaceModelRatings(options.workspaceId);
  return scoreManagedModelCandidates(candidates, ratings, options.minVotes);
}
