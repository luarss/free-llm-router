export const RATE_LIMIT_BASE_WAIT_MS = 15_000;
export const RATE_LIMIT_MAX_WAIT_MS = 65_000;
const EPOCH_MILLISECONDS_THRESHOLD = 1e12;

interface HttpErrorShape {
  status?: unknown;
  headers?: { get?: (name: string) => string | null | undefined };
}

function readHeader(err: HttpErrorShape, name: string): string | null {
  const value = err.headers?.get?.(name);
  return value ?? null;
}

function retryAfterMs(retryAfter: string, now: number): number | null {
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(retryAfter);
  if (Number.isFinite(date)) return Math.max(0, date - now);
  return null;
}

export function hintedWaitMs(err: HttpErrorShape, now: number): number | null {
  const retryAfter = readHeader(err, "retry-after");
  if (retryAfter !== null) {
    const hinted = retryAfterMs(retryAfter, now);
    if (hinted !== null) return hinted;
  }
  const reset = Number(readHeader(err, "x-ratelimit-reset"));
  if (Number.isFinite(reset) && reset > 0) {
    const resetMs = reset < EPOCH_MILLISECONDS_THRESHOLD ? reset * 1000 : reset;
    return Math.max(0, resetMs - now);
  }
  return null;
}

function isRateLimit(err: unknown): err is HttpErrorShape {
  return typeof err === "object" && err !== null && (err as HttpErrorShape).status === 429;
}

export function rateLimitHintMs(err: unknown, now = Date.now()): number | null {
  return isRateLimit(err) ? hintedWaitMs(err, now) : null;
}

export function rateLimitWaitMs(
  err: unknown,
  rateLimitAttempt: number,
  now = Date.now(),
  capMs = RATE_LIMIT_MAX_WAIT_MS,
): number | null {
  if (!isRateLimit(err)) return null;
  const hinted = hintedWaitMs(err, now);
  const backoff = RATE_LIMIT_BASE_WAIT_MS * 2 ** (rateLimitAttempt - 1);
  return Math.min(capMs, hinted ?? backoff);
}
