import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { ProviderError, complete, resolveProvider } from "../src/index";
import { completion, httpError, rawBody, scriptedFetch } from "./fakes";

const provider = resolveProvider(
  { name: "openrouter", apiKey: "k", headers: { "X-Title": "app" }, extraBody: { a: 1 } },
  {},
);
const messages = [{ role: "user", content: "hi" }];

describe("complete", () => {
  it("returns a rich result", async () => {
    const { fetchImpl } = scriptedFetch([completion("hello", "stop", { reasoning_content: "thinking" })]);
    const result = await complete(provider, "m", messages, {}, fetchImpl);
    assert.equal(result.text, "hello");
    assert.equal(result.provider, "openrouter");
    assert.equal(result.model, "m");
    assert.equal(result.finishReason, "stop");
    assert.deepEqual(result.usage, { prompt_tokens: 3, completion_tokens: 5 });
    assert.equal(result.reasoningContent, "thinking");
  });

  it("sends headers and merges extra body with params", async () => {
    const { fetchImpl, calls } = scriptedFetch([completion("ok")]);
    await complete(provider, "m", messages, { max_tokens: 10 }, fetchImpl);
    assert.equal(calls[0].url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(calls[0].headers.Authorization, "Bearer k");
    assert.equal(calls[0].headers["X-Title"], "app");
    assert.deepEqual(calls[0].body, { model: "m", messages, a: 1, max_tokens: 10 });
  });

  it("accepts multimodal content parts", async () => {
    const { fetchImpl, calls } = scriptedFetch([completion("ok")]);
    const parts = [
      { type: "text", text: "read this" },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
    ];
    await complete(provider, "m", [{ role: "user", content: parts }], {}, fetchImpl);
    assert.deepEqual((calls[0].body.messages as Array<{ content: unknown }>)[0].content, parts);
  });

  for (const body of ["<html>gateway</html>", '{"choices":[]}', '{"error":"nope"}']) {
    it(`treats a malformed 200 as a transient ProviderError: ${body}`, async () => {
      const { fetchImpl } = scriptedFetch([rawBody(200, body)]);
      await assert.rejects(complete(provider, "m", messages, {}, fetchImpl), (error: ProviderError) => {
        assert.equal(error.status, 200);
        assert.equal(error.transient, true);
        return true;
      });
    });
  }

  it("keeps status, headers and body on HTTP errors", async () => {
    const { fetchImpl } = scriptedFetch([httpError(429, '{"error":"quota RESOURCE_EXHAUSTED"}', { "retry-after": "3" })]);
    await assert.rejects(complete(provider, "m", messages, {}, fetchImpl), (error: ProviderError) => {
      assert.equal(error.status, 429);
      assert.equal(error.headers.get("retry-after"), "3");
      assert.match(error.message, /429.*RESOURCE_EXHAUSTED/);
      return true;
    });
  });

  it("wraps network errors as transient", async () => {
    const { fetchImpl } = scriptedFetch([new TypeError("fetch failed")]);
    await assert.rejects(complete(provider, "m", messages, {}, fetchImpl), (error: ProviderError) => {
      assert.equal(error.status, undefined);
      assert.equal(error.transient, true);
      assert.match(error.message, /network: fetch failed/);
      return true;
    });
  });

  it("aborts after the provider timeout", async () => {
    const slow = resolveProvider({ name: "openrouter", apiKey: "k", timeoutMs: 5 }, {});
    const hang = (_url: string, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    await assert.rejects(complete(slow, "m", messages, {}, hang), /network: aborted/);
  });

  it("classifies transient statuses", () => {
    assert.equal(new ProviderError("x", 400).transient, false);
    assert.equal(new ProviderError("x", 404).transient, false);
    assert.equal(new ProviderError("x", 401).isAuthFailure, true);
    assert.equal(new ProviderError("x", 408).transient, true);
    assert.equal(new ProviderError("x", 503).transient, true);
  });
});
