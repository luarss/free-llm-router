"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.RATE_LIMIT_MAX_WAIT_MS = exports.RATE_LIMIT_BASE_WAIT_MS = void 0;
exports.hintedWaitMs = hintedWaitMs;
exports.rateLimitHintMs = rateLimitHintMs;
exports.rateLimitWaitMs = rateLimitWaitMs;
exports.RATE_LIMIT_BASE_WAIT_MS = 15000;
exports.RATE_LIMIT_MAX_WAIT_MS = 65000;
const EPOCH_MILLISECONDS_THRESHOLD = 1e12;
function readHeader(err, name) {
    const value = err.headers?.get?.(name);
    return value ?? null;
}
function retryAfterMs(retryAfter, now) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds))
        return Math.max(0, seconds * 1000);
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date))
        return Math.max(0, date - now);
    return null;
}
function hintedWaitMs(err, now) {
    const retryAfter = readHeader(err, "retry-after");
    if (retryAfter !== null) {
        const hinted = retryAfterMs(retryAfter, now);
        if (hinted !== null)
            return hinted;
    }
    const reset = Number(readHeader(err, "x-ratelimit-reset"));
    if (Number.isFinite(reset) && reset > 0) {
        const resetMs = reset < EPOCH_MILLISECONDS_THRESHOLD ? reset * 1000 : reset;
        return Math.max(0, resetMs - now);
    }
    return null;
}
function isRateLimit(err) {
    return typeof err === "object" && err !== null && err.status === 429;
}
function rateLimitHintMs(err, now = Date.now()) {
    return isRateLimit(err) ? hintedWaitMs(err, now) : null;
}
function rateLimitWaitMs(err, rateLimitAttempt, now = Date.now(), capMs = exports.RATE_LIMIT_MAX_WAIT_MS) {
    if (!isRateLimit(err))
        return null;
    const hinted = hintedWaitMs(err, now);
    const backoff = exports.RATE_LIMIT_BASE_WAIT_MS * 2 ** (rateLimitAttempt - 1);
    return Math.min(capMs, hinted ?? backoff);
}
