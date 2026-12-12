import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { FetchLike, ProviderError, complete, resolveProvider } from "../src/index";
import { completion, httpError, rawBody, scriptedFetch } from "./fakes";

function withFetch(fetch: FetchLike) {
  return resolveProvider({ name: "openrouter", apiKey: "k", headers: { "X-Title": "app" }, extraBody: { a: 1 }, fetch }, {});
}
function keylessWithFetch(fetch: FetchLike, apiKey?: string) {
  const spec = { name: "local", baseUrl: "https://local.test/v1", model: "m", keyless: true, headers: { "X-Title": "app" } };
  return resolveProvider({ ...spec, apiKey, fetch }, {});
}
const messages = [{ role: "user", content: "hi" }];

describe("complete", () => {
  it("returns the SDK response alongside the summary", async () => {
    const { fetchImpl } = scriptedFetch([completion("hello")]);
    const result = await complete(withFetch(fetchImpl), "m", messages, {});
    assert.equal((result.response as { choices: Array<{ message: { content: string } }> }).choices[0].message.content, "hello");
  });

  it("does not let the SDK retry unless configured", async () => {
    const { fetchImpl, calls } = scriptedFetch([httpError(503), completion("ok")]);
    await assert.rejects(complete(withFetch(fetchImpl), "m", messages, {}));
    assert.equal(calls.length, 1);
  });

  it("passes the SDK stream through when streaming", async () => {
    const events = [
      'data: {"id":"c","object":"chat.completion.chunk","created":0,"model":"m","choices":[{"index":0,"delta":{"content":"Hel"}}]}',
      'data: {"id":"c","object":"chat.completion.chunk","created":0,"model":"m","choices":[{"index":0,"delta":{"content":"lo"},"finish_reason":"stop"}]}',
      "data: [DONE]",
    ];
    const sse = () => new Response(events.join("\n\n") + "\n\n", { status: 200, headers: { "content-type": "text/event-stream" } });
    const { fetchImpl, calls } = scriptedFetch([sse]);
    const streaming = resolveProvider({ name: "nvidia", apiKey: "k", stream: true, fetch: fetchImpl }, {});
    const result = await complete(streaming, "m", messages, {});
    assert.equal(result.text, null);
    let text = "";
    for await (const chunk of result.response as AsyncIterable<{ choices: Array<{ delta: { content?: string } }> }>) {
      text += chunk.choices[0]?.delta.content ?? "";
    }
    assert.equal(text, "Hello");
    assert.equal(calls[0].body.stream, true);
  });

  it("returns a rich result", async () => {
    const { fetchImpl } = scriptedFetch([completion("hello", "stop", { reasoning_content: "thinking" })]);
    const result = await complete(withFetch(fetchImpl), "m", messages, {});
    assert.equal(result.text, "hello");
    assert.equal(result.provider, "openrouter");
    assert.equal(result.model, "m");
    assert.equal(result.finishReason, "stop");
    assert.deepEqual(result.usage, { prompt_tokens: 3, completion_tokens: 5 });
    assert.equal(result.reasoningContent, "thinking");
  });

  it("sends headers and merges extra body with params", async () => {
    const { fetchImpl, calls } = scriptedFetch([completion("ok")]);
    await complete(withFetch(fetchImpl), "m", messages, { max_tokens: 10 });
    assert.equal(calls[0].url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(calls[0].headers.authorization, "Bearer k");
    assert.equal(calls[0].headers["x-title"], "app");
    assert.deepEqual(calls[0].body, { model: "m", messages, a: 1, max_tokens: 10 });
  });

  it("sends no authorization header for a keyless provider", async () => {
    const { fetchImpl, calls } = scriptedFetch([completion("ok")]);
    const result = await complete(keylessWithFetch(fetchImpl), "m", messages, {});
    assert.equal(result.text, "ok");
    assert.equal("authorization" in calls[0].headers, false);
    assert.equal(calls[0].headers["x-title"], "app");
    assert.deepEqual(calls[0].body, { model: "m", messages });
  });

  it("sends the key of a keyless provider that has one", async () => {
    const { fetchImpl, calls } = scriptedFetch([completion("ok")]);
    await complete(keylessWithFetch(fetchImpl, "k"), "m", messages, {});
    assert.equal(calls[0].headers.authorization, "Bearer k");
  });

  it("sends no authorization header for a keyless registry provider", async () => {
    const { fetchImpl, calls } = scriptedFetch([completion("ok")]);
    const provider = resolveProvider({ name: "kilocode", fetch: fetchImpl }, {});
    await complete(provider, provider.model, messages, {});
    assert.equal(calls[0].url, "https://api.kilo.ai/api/gateway/chat/completions");
    assert.equal("authorization" in calls[0].headers, false);
  });

  it("accepts multimodal content parts", async () => {
    const { fetchImpl, calls } = scriptedFetch([completion("ok")]);
    const parts = [
      { type: "text", text: "read this" },
      { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
    ];
    await complete(withFetch(fetchImpl), "m", [{ role: "user", content: parts }], {});
    assert.deepEqual((calls[0].body.messages as Array<{ content: unknown }>)[0].content, parts);
  });

  for (const body of ["<html>gateway</html>", '{"choices":[]}', '{"error":"nope"}']) {
    it(`treats a malformed 200 as a transient ProviderError: ${body}`, async () => {
      const { fetchImpl } = scriptedFetch([rawBody(200, body)]);
      await assert.rejects(complete(withFetch(fetchImpl), "m", messages, {}), (error: ProviderError) => {
        assert.equal(error.status, 200);
        assert.equal(error.transient, true);
        return true;
      });
    });
  }

  it("keeps status, headers and body on HTTP errors", async () => {
    const { fetchImpl } = scriptedFetch([httpError(429, '{"error":"quota RESOURCE_EXHAUSTED"}', { "retry-after": "3" })]);
    await assert.rejects(complete(withFetch(fetchImpl), "m", messages, {}), (error: ProviderError) => {
      assert.equal(error.status, 429);
      assert.equal(error.headers.get("retry-after"), "3");
      assert.match(error.message, /429.*RESOURCE_EXHAUSTED/);
      return true;
    });
  });

  it("wraps network errors as transient", async () => {
    const { fetchImpl } = scriptedFetch([new TypeError("fetch failed")]);
    await assert.rejects(complete(withFetch(fetchImpl), "m", messages, {}), (error: ProviderError) => {
      assert.equal(error.status, undefined);
      assert.equal(error.transient, true);
      assert.match(error.message, /network: .*fetch failed/);
      return true;
    });
  });

  it("aborts after the provider timeout", async () => {
    const hang: FetchLike = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    const slow = resolveProvider({ name: "openrouter", apiKey: "k", timeoutMs: 5, fetch: hang }, {});
    await assert.rejects(complete(slow, "m", messages, {}), /network: /);
  });

  it("classifies transient statuses", () => {
    assert.equal(new ProviderError("x", 400).transient, false);
    assert.equal(new ProviderError("x", 404).transient, false);
    assert.equal(new ProviderError("x", 401).isAuthFailure, true);
    assert.equal(new ProviderError("x", 408).transient, true);
    assert.equal(new ProviderError("x", 503).transient, true);
  });
});
