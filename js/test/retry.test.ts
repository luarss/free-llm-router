import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { ProviderError, rateLimitWaitMs } from "../src/index";

function rateLimitError(headers: Record<string, string> = {}) {
  return Object.assign(new Error("429 Rate limit exceeded: free-models-per-min."), {
    status: 429,
    headers: new Headers(headers),
  });
}

describe("rateLimitWaitMs", () => {
  it("ignores non-429 errors", () => {
    assert.equal(rateLimitWaitMs(Object.assign(new Error("boom"), { status: 500 }), 1), null);
    assert.equal(rateLimitWaitMs(new Error("boom"), 1), null);
  });

  it("honours retry-after seconds", () => {
    assert.equal(rateLimitWaitMs(rateLimitError({ "retry-after": "7" }), 1), 7000);
  });

  it("honours a retry-after HTTP date", () => {
    const now = Date.parse("2027-01-15T08:00:00Z");
    assert.equal(rateLimitWaitMs(rateLimitError({ "retry-after": "Fri, 15 Jan 2027 08:00:30 GMT" }), 1, now), 30_000);
  });

  it("honours an x-ratelimit-reset epoch in milliseconds", () => {
    const now = 1_800_000_000_000;
    assert.equal(rateLimitWaitMs(rateLimitError({ "x-ratelimit-reset": String(now + 12_000) }), 1, now), 12_000);
  });

  it("honours an x-ratelimit-reset epoch in seconds", () => {
    const now = 1_800_000_000_000;
    assert.equal(rateLimitWaitMs(rateLimitError({ "x-ratelimit-reset": String(now / 1000 + 12) }), 1, now), 12_000);
  });

  it("falls back to capped exponential backoff", () => {
    assert.equal(rateLimitWaitMs(rateLimitError(), 1), 15_000);
    assert.equal(rateLimitWaitMs(rateLimitError(), 2), 30_000);
    assert.equal(rateLimitWaitMs(rateLimitError(), 5), 65_000);
    assert.equal(rateLimitWaitMs(rateLimitError(), 5, Date.now(), 20_000), 20_000);
  });

  it("reads headers from a ProviderError", () => {
    const error = new ProviderError("HTTP 429", 429, new Headers({ "Retry-After": "3" }));
    assert.equal(rateLimitWaitMs(error, 1), 3000);
  });
});
