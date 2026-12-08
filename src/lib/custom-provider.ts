import { normalizeCustomBaseUrl } from "./agent-config";
import { UnsafeUrlError, assertPublicUrl } from "./safe-fetch";

/**
 * Server-side check for a Custom (OpenAI-compatible) provider's base URL: the shape rules
 * of `normalizeCustomBaseUrl`, plus the SSRF guard: the host must resolve only to public
 * addresses, so an agent can never be pointed at localhost, the private network or a
 * cloud metadata endpoint. Runs when the agent is saved and again before every call.
 * Returns the normalised URL, or throws an Error with a message for the admin.
 */
export async function assertCustomProviderUrl(raw: unknown): Promise<string> {
  const normalized = normalizeCustomBaseUrl(raw);

  if (!normalized.ok) {
    throw new Error(normalized.error);
  }

  try {
    await assertPublicUrl(normalized.value);
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      throw new Error(
        /resolve/i.test(error.message)
          ? `The base URL's host could not be found: ${new URL(normalized.value).hostname}.`
          : "The base URL must be a public address: local and private network addresses are not allowed.",
      );
    }

    throw error;
  }

  return normalized.value;
}
