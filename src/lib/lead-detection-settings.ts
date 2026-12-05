/**
 * The "Lead detection" automation's setting (pure, shared by the dashboard and the
 * server): AI on or off and the business's own buying keywords. See lead-detection.ts.
 */

export const LEAD_DETECTION_KEY = "lead-detection";
export const MAX_LEAD_KEYWORDS = 50;
const MAX_KEYWORD_LENGTH = 60;

export type LeadDetectionSettings = {
  enabled: boolean;
  ai: boolean;
  keywords: string[];
};

export const DEFAULT_LEAD_DETECTION: LeadDetectionSettings = { enabled: true, ai: true, keywords: [] };

/** The automation's stored setting: "AI: on" and "Keywords: a, b, c" (one per line). */
export function formatLeadDetectionSummary(settings: Pick<LeadDetectionSettings, "ai" | "keywords">) {
  return [`AI: ${settings.ai ? "on" : "off"}`, `Keywords: ${settings.keywords.join(", ")}`].join("\n");
}

/** Keywords typed by the team: split on commas or new lines, trimmed, de-duplicated. */
export function parseKeywordList(raw: string) {
  const seen = new Set<string>();
  const keywords: string[] = [];

  for (const part of raw.split(/[,\n;]+/)) {
    const keyword = part.replace(/\s+/g, " ").trim().slice(0, MAX_KEYWORD_LENGTH);
    const key = keyword.toLowerCase();

    if (keyword && !seen.has(key)) {
      seen.add(key);
      keywords.push(keyword);
    }
  }

  return keywords.slice(0, MAX_LEAD_KEYWORDS);
}

export function parseLeadDetectionSummary(summary: string | null | undefined, isEnabled = true): LeadDetectionSettings {
  const text = summary ?? "";
  const aiLine = text.match(/^\s*AI\s*:\s*(\w+)/im)?.[1]?.toLowerCase();
  const keywordLine = text.match(/^\s*Keywords\s*:(.*)$/im)?.[1] ?? "";

  return {
    enabled: isEnabled,
    ai: aiLine ? aiLine === "on" || aiLine === "yes" || aiLine === "true" : true,
    keywords: parseKeywordList(keywordLine),
  };
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** The first of the team's keywords found in the message (whole words, any case), or null. */
export function matchCustomKeyword(message: string, keywords: string[]) {
  const content = message.slice(0, 2000);

  for (const keyword of keywords) {
    // Whole-word match for words; plain "contains" for keywords in scripts without spaces (Urdu).
    const pattern = /^[\p{L}\p{N}]/u.test(keyword) && /[a-z0-9]/i.test(keyword)
      ? new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(keyword)}($|[^\\p{L}\\p{N}])`, "iu")
      : new RegExp(escapeRegExp(keyword), "iu");

    if (pattern.test(content)) {
      return keyword.toLowerCase();
    }
  }

  return null;
}
