/**
 * `fetch` with a hard deadline.
 *
 * A provider that accepts the connection and then never answers would otherwise
 * hold a serverless invocation until the platform kills it, turning one slow
 * search into a failed request with no useful error.
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1000, timeoutMs));
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
