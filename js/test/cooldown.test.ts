import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { AllProvidersFailed, Cooldowns, callJson, chat, resolveProvider } from "../src/index";
import { completion, httpError, recordingWait, scriptedFetch, Reply } from "./fakes";

const longWait = { "retry-after": "1723700" };
const shortWait = { "retry-after": "3" };

function scripted(replies: Reply[], apiKey = "k") {
  const { fetchImpl, calls } = scriptedFetch(replies);
  const provider = (key = apiKey) =>
    resolveProvider({ name: "openrouter", apiKey: key, models: ["first", "second"], fetch: fetchImpl }, {});
  return { provider, requested: () => calls.map((call) => call.body.model) };
}

describe("rate-limit cooldowns", () => {
  it("does not call a rate-limited model again until the hint passes", async () => {
    let now = 1_800_000_000_000;
    const cooldowns = new Cooldowns(() => now);
    const { provider, requested } = scripted([httpError(429, "slow", longWait), completion("ok")]);
    const providers = [provider()];

    await chat({ prompt: "hi", providers, cooldowns });
    const second = await chat({ prompt: "hi", providers, cooldowns, returnResult: true });
    assert.deepEqual(requested(), ["first", "second", "second"]);
    assert.deepEqual(second.errors, ["openrouter/first: rate limited, retry in 1723700s"]);

    now += 1_723_701_000;
    await chat({ prompt: "hi", providers, cooldowns });
    assert.equal(requested().at(-1), "first");
  });

  it("does not wait out a hint beyond the cap", async () => {
    const { waits, wait } = recordingWait();
    const { provider, requested } = scripted([httpError(429, "slow", longWait), completion("ok")]);
    await chat({ prompt: "hi", providers: [provider()], cooldowns: new Cooldowns(), rateLimitRetries: 4, attempts: 3, wait });
    assert.deepEqual(waits, []);
    assert.deepEqual(requested(), ["first", "second"]);
  });

  it("waits out a hint within the cap without a cooldown", async () => {
    const { waits, wait } = recordingWait();
    const cooldowns = new Cooldowns();
    const { provider, requested } = scripted([httpError(429, "slow", shortWait), completion("ok")]);
    const target = provider();
    await chat({ prompt: "hi", providers: [target], cooldowns, rateLimitRetries: 1, wait });
    assert.deepEqual(waits, [3000]);
    assert.deepEqual(requested(), ["first", "first"]);
    assert.equal(cooldowns.remainingMs(target, "first"), 0);
  });

  it("starts a cooldown for a short hint when retries are off", async () => {
    const cooldowns = new Cooldowns();
    const { provider } = scripted([httpError(429, "slow", shortWait), completion("ok")]);
    const target = provider();
    await chat({ prompt: "hi", providers: [target], cooldowns });
    assert.ok(cooldowns.remainingMs(target, "first") > 0);
    assert.equal(cooldowns.remainingMs(target, "second"), 0);
  });

  it("starts no cooldown without a hint", async () => {
    const cooldowns = new Cooldowns();
    const { provider } = scripted([httpError(429), completion("ok")]);
    const target = provider();
    await chat({ prompt: "hi", providers: [target], cooldowns });
    assert.equal(cooldowns.remainingMs(target, "first"), 0);
  });

  it("keeps cooldowns per API key", async () => {
    const cooldowns = new Cooldowns();
    const { provider, requested } = scripted([httpError(429, "slow", longWait), completion("ok")]);
    await chat({ prompt: "hi", providers: [provider("one")], cooldowns });
    await chat({ prompt: "hi", providers: [provider("two")], cooldowns });
    assert.deepEqual(requested(), ["first", "second", "first"]);
  });

  it("fails without a request when every model is cooling down", async () => {
    const cooldowns = new Cooldowns();
    const { provider, requested } = scripted([httpError(429, "slow", longWait)]);
    const providers = [provider()];
    await assert.rejects(chat({ prompt: "hi", providers, cooldowns }), AllProvidersFailed);
    await assert.rejects(chat({ prompt: "hi", providers, cooldowns }), AllProvidersFailed);
    assert.equal(requested().length, 2);
  });

  it("applies to callJson", async () => {
    const cooldowns = new Cooldowns();
    const { waits, wait } = recordingWait();
    const { provider, requested } = scripted([httpError(429, "slow", longWait), completion('{"ok":true}')]);
    const providers = [provider()];
    const options = { system: "s", user: "u", parse: (raw: string) => raw, cooldowns, wait, log: () => {} };
    const result = await callJson(providers, options);
    await callJson(providers, options);
    assert.equal(result.model, "second");
    assert.deepEqual(waits, []);
    assert.deepEqual(requested(), ["first", "second", "second"]);
  });
});
