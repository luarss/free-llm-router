import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { AllProvidersFailed, ChatResult, FetchLike, callJson, chat, resolveProvider } from "../src/index";
import { completion, httpError, recordingWait, routedFetch, scriptedFetch } from "./fakes";

function provider(name: string, fetch: FetchLike, models = ["m"]) {
  return resolveProvider({ name, baseUrl: `https://${name}.test/v1`, models, apiKey: "k", fetch }, {});
}

const parseOk = (raw: string) => {
  const json = JSON.parse(raw) as { ok?: boolean };
  return json.ok ? (json as { ok: true }) : null;
};

describe("callJson", () => {
  it("falls through truncated and failing providers to the next one", async () => {
    const { fetchImpl } = routedFetch({
      first: [completion('{"ok":true}', "length")],
      second: [httpError(503)],
      third: [completion('{"ok":true}')],
    });
    const logged: string[] = [];
    const result = await callJson([provider("first", fetchImpl), provider("second", fetchImpl), provider("third", fetchImpl)], {
      system: "s",
      user: "u",
      parse: parseOk,
      wait: async () => {},
      log: (message) => logged.push(message),
    });
    assert.deepEqual(result.value, { ok: true });
    assert.equal(result.provider, "third");
    assert.equal(result.errors.length, 2);
    assert.equal(result.errors[0], "first: response truncated (finish_reason=length)");
    assert.deepEqual(logged, [" [first truncated, trying next]", " [second failed, trying next]"]);
  });

  it("treats empty content as {} and reports failure when nothing parses", async () => {
    const { fetchImpl } = scriptedFetch([completion("")]);
    const result = await callJson([provider("only", fetchImpl)], { system: "s", user: "u", parse: parseOk, log: () => {} });
    assert.equal(result.value, null);
    assert.equal(result.provider, "none");
    assert.match(result.errors[0], /raw: \{\}/);
  });

  it("sends JSON mode defaults plus caller params", async () => {
    const { fetchImpl, calls } = scriptedFetch([completion('{"ok":true}')]);
    await callJson([provider("only", fetchImpl)], {
      system: "sys",
      user: "usr",
      parse: parseOk,
      params: { max_tokens: 4096 },
    });
    assert.deepEqual(calls[0].body.messages, [
      { role: "system", content: "sys" },
      { role: "user", content: "usr" },
    ]);
    assert.equal(calls[0].body.temperature, 0);
    assert.deepEqual(calls[0].body.response_format, { type: "json_object" });
    assert.equal(calls[0].body.max_tokens, 4096);
  });

  it("retries the same provider up to the attempts limit", async () => {
    const { fetchImpl, calls } = scriptedFetch([httpError(500), completion('{"ok":true}')]);
    const { waits, wait } = recordingWait();
    const result = await callJson([provider("flaky", fetchImpl)], {
      system: "s",
      user: "u",
      parse: parseOk,
      attempts: 2,
      wait,
      log: () => {},
    });
    assert.deepEqual(result.value, { ok: true });
    assert.equal(calls.length, 2);
    assert.deepEqual(waits, [500]);
  });

  it("counts a throwing parser as a failure", async () => {
    const { fetchImpl } = scriptedFetch([completion("not json")]);
    const result = await callJson([provider("only", fetchImpl)], {
      system: "s",
      user: "u",
      parse: (raw) => JSON.parse(raw) as unknown,
      log: () => {},
    });
    assert.equal(result.value, null);
    assert.match(result.errors[0], /^only: /);
  });

  it("waits out a 429 and retries the same provider", async () => {
    const { fetchImpl } = scriptedFetch([httpError(429, "slow down", { "retry-after": "3" }), completion('{"ok":true}')]);
    const { waits, wait } = recordingWait();
    const result = await callJson([provider("fake", fetchImpl)], { system: "s", user: "u", parse: parseOk, wait, log: () => {} });
    assert.deepEqual(result.value, { ok: true });
    assert.equal(result.provider, "fake");
    assert.deepEqual(waits, [3000]);
  });

  it("gives up after the rate-limit retry budget", async () => {
    const { fetchImpl } = scriptedFetch([httpError(429)]);
    const { waits, wait } = recordingWait();
    const result = await callJson([provider("fake", fetchImpl)], {
      system: "s",
      user: "u",
      parse: parseOk,
      wait,
      rateLimitRetries: 2,
      log: () => {},
    });
    assert.equal(result.value, null);
    assert.equal(result.errors.length, 3);
    assert.deepEqual(waits, [15_000, 30_000]);
  });

  it("does not wait on non-rate-limit failures", async () => {
    const { fetchImpl } = scriptedFetch([httpError(500)]);
    const { waits, wait } = recordingWait();
    const result = await callJson([provider("fake", fetchImpl)], { system: "s", user: "u", parse: parseOk, wait, log: () => {} });
    assert.equal(result.value, null);
    assert.deepEqual(waits, []);
  });
});

describe("chat", () => {
  it("rotates models, then providers, and returns a rich result", async () => {
    const { fetchImpl, hosts } = routedFetch({
      primary: [httpError(400, "bad request")],
      backup: [completion("hi", "stop", { reasoning_content: "r" })],
    });
    const result = (await chat({
      prompt: "ping",
      providers: [provider("primary", fetchImpl, ["a", "b"]), provider("backup", fetchImpl)],
      returnResult: true,
    })) as ChatResult;
    assert.equal(result.text, "hi");
    assert.equal(result.provider, "backup");
    assert.equal(result.reasoningContent, "r");
    assert.deepEqual(result.errors, ["primary/a: HTTP 400: bad request", "primary/b: HTTP 400: bad request"]);
    assert.deepEqual(hosts, ["primary", "primary", "backup"]);
  });

  it("skips the whole provider on auth failure", async () => {
    const { fetchImpl, hosts } = routedFetch({ locked: [httpError(401)], open: [completion("ok")] });
    const text = await chat("ping", { providers: [provider("locked", fetchImpl, ["a", "b"]), provider("open", fetchImpl)] });
    assert.equal(text, "ok");
    assert.deepEqual(hosts, ["locked", "open"]);
  });

  it("does not forward its own options to the API", async () => {
    const { fetchImpl, calls } = scriptedFetch([completion("ok")]);
    await chat("ping", { providers: [provider("only", fetchImpl)], attempts: 2, temperature: 0.2 });
    assert.deepEqual(Object.keys(calls[0].body).sort(), ["messages", "model", "temperature"]);
  });

  it("raises AllProvidersFailed with diagnostics, including missing keys", async () => {
    const withoutKey = resolveProvider({ name: "deepseek" }, {});
    const { fetchImpl } = scriptedFetch([httpError(500)]);
    await assert.rejects(
      chat("ping", { providers: [withoutKey, provider("down", fetchImpl)] }),
      (error: AllProvidersFailed) => {
        assert.deepEqual(error.errors, ["deepseek/*: no key (DEEPSEEK_API_KEY) in env", "down/m: HTTP 500: upstream"]);
        return true;
      },
    );
  });
});

describe("keyless failover", () => {
  function keylessChain(fetch: FetchLike) {
    const local = resolveProvider({ name: "local", baseUrl: "https://local.test/v1", model: "m", keyless: true, fetch }, {});
    return [resolveProvider({ name: "groq", fetch }, {}), local];
  }

  it("attempts a keyless provider when no keys are set", async () => {
    const { fetchImpl, hosts } = routedFetch({ local: [completion("hello")] });
    const result = await chat({ prompt: "ping", providers: keylessChain(fetchImpl), returnResult: true });
    assert.deepEqual([result.provider, result.model, result.text], ["local", "m", "hello"]);
    assert.deepEqual(result.errors, ["groq/*: no key (GROQ_API_KEY) in env"]);
    assert.deepEqual(hosts, ["local"]);
  });

  it("reports a failing keyless provider like any other", async () => {
    const { fetchImpl, hosts } = routedFetch({ local: [httpError(500)] });
    await assert.rejects(chat("ping", { providers: keylessChain(fetchImpl) }), (error: AllProvidersFailed) => {
      assert.deepEqual(error.errors, ["groq/*: no key (GROQ_API_KEY) in env", "local/m: HTTP 500: upstream"]);
      return true;
    });
    assert.deepEqual(hosts, ["local"]);
  });
});

describe("attempt hooks", () => {
  it("beforeAttempt returning false skips the provider", async () => {
    const seen: string[] = [];
    const { fetchImpl, hosts } = routedFetch({ fresh: [completion("ok")] });
    const result = await chat({
      prompt: "ping",
      providers: [provider("exhausted", fetchImpl), provider("fresh", fetchImpl)],
      returnResult: true,
      beforeAttempt: (name, model) => {
        seen.push(`${name}/${model}`);
        return name !== "exhausted";
      },
    });
    assert.equal(result.provider, "fresh");
    assert.deepEqual(seen, ["exhausted/m", "fresh/m"]);
    assert.deepEqual(hosts, ["fresh"]);
  });

  it("afterAttempt sees every outcome", async () => {
    const seen: Array<[string, boolean]> = [];
    const { fetchImpl } = routedFetch({ flaky: [httpError(503)], steady: [completion("ok")] });
    await chat("ping", {
      providers: [provider("flaky", fetchImpl), provider("steady", fetchImpl)],
      afterAttempt: (name, _model, error) => void seen.push([name, error === null]),
    });
    assert.deepEqual(seen, [
      ["flaky", false],
      ["steady", true],
    ]);
  });
});
