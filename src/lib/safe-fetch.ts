import { lookup } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";

export class UnsafeUrlError extends Error {}

type SafeFetchOptions = {
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
};

export type SafeFetchResult = {
  url: string;
  status: number;
  ok: boolean;
  contentType: string;
  body: Buffer;
};

export type ResolvedPublicUrl = {
  url: URL;
  address: string;
  family: 4 | 6;
};

export type PinnedRequestOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  allowPrivate?: boolean;
};

export type PinnedResponse = {
  url: string;
  status: number;
  ok: boolean;
  headers: Headers;
  contentType: string;
  body: Buffer;
};

function ipv4ToNumber(address: string) {
  return address
    .split(".")
    .reduce((total, part) => (total << 8) + Number(part), 0) >>> 0;
}

function isPrivateIpv4(address: string) {
  const value = ipv4ToNumber(address);
  const ranges: Array<[string, number]> = [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["224.0.0.0", 4],
    ["240.0.0.0", 4],
  ];

  return ranges.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (value & mask) === (ipv4ToNumber(base) & mask);
  });
}

export function isPrivateAddress(address: string) {
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, "");

  if (isIP(normalized) === 4) {
    return isPrivateIpv4(normalized);
  }

  if (isIP(normalized) === 6) {
    const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);

    if (mapped) {
      return isPrivateIpv4(mapped[1]);
    }

    return (
      normalized === "::" ||
      normalized === "::1" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb") ||
      normalized.startsWith("ff")
    );
  }

  return true;
}

/**
 * Validates that a URL is http(s) and resolves only to public addresses, returning
 * the verified IP so outbound HTTP requests can pin the TCP socket to it and prevent
 * DNS-rebinding (TOCTOU) attacks (SEC-28, SEC-33, SEC-34).
 */
export async function resolvePublicAddress(rawUrl: string): Promise<ResolvedPublicUrl> {
  let url: URL;

  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError("Please enter a valid URL.");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Only http and https URLs are supported.");
  }

  if (url.username || url.password) {
    throw new UnsafeUrlError("URLs with embedded credentials are not allowed.");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, "");

  if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost")) {
    throw new UnsafeUrlError("Local addresses cannot be used as knowledge sources.");
  }

  const addresses = isIP(hostname)
    ? [{ address: hostname, family: isIP(hostname) }]
    : await lookup(hostname, { all: true, verbatim: true }).catch(() => {
        throw new UnsafeUrlError(`Could not resolve ${hostname}.`);
      });

  if (addresses.length === 0 || addresses.some((entry) => isPrivateAddress(entry.address))) {
    throw new UnsafeUrlError(
      "This URL points to a private or internal network address and cannot be fetched.",
    );
  }

  const first = addresses[0];
  const family = isIP(first.address) === 6 ? 6 : 4;

  return { url, address: first.address, family };
}

/**
 * Validates that a URL is http(s) and resolves only to public addresses.
 * Blocks localhost, private networks and cloud metadata endpoints (SSRF).
 */
export async function assertPublicUrl(rawUrl: string) {
  const { url } = await resolvePublicAddress(rawUrl);
  return url;
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

/**
 * Custom DNS lookup callback for Node http/https requests that forces the TCP socket
 * to connect strictly to the already-validated IP address without re-querying DNS.
 */
export function createPinnedLookup(address: string, family: 4 | 6) {
  return (
    _hostname: string,
    options: { all?: boolean } | LookupCallback,
    callback?: LookupCallback,
  ) => {
    const cb = typeof options === "function" ? options : callback;
    const wantAll = typeof options === "object" && options !== null && Boolean(options.all);

    if (!cb) {
      return;
    }

    if (wantAll) {
      cb(null, [{ address, family }]);
    } else {
      cb(null, address, family);
    }
  };
}

async function readLimitedBody(response: Response, maxBytes: number) {
  if (!response.body) {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    total += value.byteLength;

    if (total > maxBytes) {
      await reader.cancel();
      chunks.push(value.subarray(0, value.byteLength - (total - maxBytes)));
      break;
    }

    chunks.push(value);
  }

  return Buffer.concat(chunks);
}

function isAbortOrTimeout(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }

  return (
    error.name === "TimeoutError" ||
    error.name === "AbortError" ||
    (error as NodeJS.ErrnoException).code === "ABORT_ERR"
  );
}

/**
 * Shared outbound HTTP(S) requester with DNS-rebinding protection (SEC-28, SEC-33, SEC-34).
 * Resolves DNS once, validates all returned IPs against private ranges, and pins the
 * underlying socket to that verified IP. Redirects are never followed automatically.
 */
export async function pinnedRequest(
  rawUrl: string,
  {
    method = "GET",
    headers = {},
    body,
    timeoutMs = 12_000,
    maxBytes = 2_000_000,
    allowPrivate = false,
  }: PinnedRequestOptions = {},
): Promise<PinnedResponse> {
  if (allowPrivate) {
    const response = await fetch(rawUrl, {
      method,
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });

    return {
      url: rawUrl,
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      contentType: response.headers.get("content-type") || "",
      body: await readLimitedBody(response, maxBytes),
    };
  }

  const { url, address, family } = await resolvePublicAddress(rawUrl);
  const transport = url.protocol === "https:" ? https : http;
  const signal = AbortSignal.timeout(timeoutMs);
  const requestHeaders: Record<string, string> = { ...headers };

  if (body !== undefined && !Object.keys(requestHeaders).some((k) => k.toLowerCase() === "content-length")) {
    requestHeaders["Content-Length"] = String(Buffer.byteLength(body));
  }

  return new Promise<PinnedResponse>((resolve, reject) => {
    let settled = false;

    const finishError = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const req = transport.request(
      url,
      {
        method,
        headers: requestHeaders,
        lookup: createPinnedLookup(address, family) as unknown as typeof http.request extends (
          url: unknown,
          opts: infer O,
          cb?: unknown,
        ) => unknown
          ? O extends { lookup?: infer L }
            ? L
            : never
          : never,
        signal,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        let truncated = false;

        const responseHeaders = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (Array.isArray(value)) {
            for (const entry of value) responseHeaders.append(key, entry);
          } else if (typeof value === "string") {
            responseHeaders.set(key, value);
          }
        }

        const status = res.statusCode ?? 0;

        res.on("data", (chunk: Buffer | string) => {
          if (truncated) return;
          const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          total += buf.byteLength;

          if (total > maxBytes) {
            const keep = buf.byteLength - (total - maxBytes);
            if (keep > 0) chunks.push(buf.subarray(0, keep));
            truncated = true;
            res.destroy();
            if (!settled) {
              settled = true;
              resolve({
                url: url.toString(),
                status,
                ok: status >= 200 && status < 300,
                headers: responseHeaders,
                contentType: responseHeaders.get("content-type") || "",
                body: Buffer.concat(chunks),
              });
            }
            return;
          }

          chunks.push(buf);
        });

        res.on("end", () => {
          if (settled) return;
          settled = true;
          resolve({
            url: url.toString(),
            status,
            ok: status >= 200 && status < 300,
            headers: responseHeaders,
            contentType: responseHeaders.get("content-type") || "",
            body: Buffer.concat(chunks),
          });
        });

        res.on("error", (err) => {
          if (truncated) return;
          finishError(err);
        });
      },
    );

    req.on("error", (err) => {
      if (isAbortOrTimeout(err)) {
        const timeoutErr = new Error("The request timed out.");
        timeoutErr.name = "TimeoutError";
        finishError(timeoutErr);
        return;
      }

      finishError(err);
    });

    if (body !== undefined) {
      req.write(body);
    }

    req.end();
  });
}

/**
 * GET a public URL with SSRF protection, pinned DNS resolution, a timeout,
 * redirect re-validation and a body size cap (SEC-28).
 */
export async function safeFetch(
  rawUrl: string,
  {
    headers = {},
    timeoutMs = 12_000,
    maxBytes = 2_000_000,
    maxRedirects = 4,
  }: SafeFetchOptions = {},
): Promise<SafeFetchResult> {
  let currentUrl = rawUrl;
  const deadline = Date.now() + timeoutMs;

  for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
    const remainingMs = Math.max(1, deadline - Date.now());
    let response: PinnedResponse;

    try {
      response = await pinnedRequest(currentUrl, {
        method: "GET",
        headers: {
          "User-Agent": "AssistDeskBot/1.0 (+https://assistdesk.ai/bot)",
          ...headers,
        },
        timeoutMs: remainingMs,
        maxBytes,
      });
    } catch (error) {
      if (error instanceof UnsafeUrlError) {
        throw error;
      }

      if (isAbortOrTimeout(error)) {
        throw new Error("The URL took too long to respond.");
      }

      let hostname = currentUrl;
      try {
        hostname = new URL(currentUrl).hostname;
      } catch {
        // Keep fallback
      }
      throw new Error(`Unable to reach ${hostname}.`);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");

      if (!location) {
        throw new Error("The URL redirected without a destination.");
      }

      currentUrl = new URL(location, response.url).toString();
      continue;
    }

    return {
      url: response.url,
      status: response.status,
      ok: response.ok,
      contentType: response.contentType,
      body: response.body,
    };
  }

  throw new Error("The URL redirected too many times.");
}
