import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { buildChain, defaultChain, resolveProvider } from "../src/index";

describe("defaultChain", () => {
  it("excludes opt-in catalog entries", () => {
    const names = defaultChain({}).map((provider) => provider.name);
    assert.deepEqual(names, ["groq", "google", "openrouter", "zai", "runcrate", "requesty", "aihubmix", "vercel", "meganova", "sealion", "vaaya"]);
  });
});

describe("buildChain", () => {
  it("keeps caller order and drops providers without a key", () => {
    const chain = buildChain(["openrouter", "mimo", "deepseek"], { DEEPSEEK_API_KEY: "d", OPENROUTER_API_KEY: "o" });
    assert.deepEqual(
      chain.map((provider) => provider.name),
      ["openrouter", "deepseek"],
    );
  });

  it("applies per-provider overrides", () => {
    const [provider] = buildChain(
      [
        {
          name: "openrouter",
          model: "google/gemma-4-31b-it:free",
          headers: { "X-Title": "app" },
          timeoutMs: 120_000,
          extraBody: { reasoning_effort: "low" },
        },
      ],
      { OPENROUTER_API_KEY: "o" },
    );
    assert.equal(provider.model, "google/gemma-4-31b-it:free");
    assert.deepEqual(provider.models, ["google/gemma-4-31b-it:free"]);
    assert.deepEqual(provider.headers, { "X-Title": "app" });
    assert.equal(provider.timeoutMs, 120_000);
    assert.deepEqual(provider.extraBody, { reasoning_effort: "low" });
  });

  it("treats empty env values as missing", () => {
    assert.deepEqual(buildChain(["deepseek"], { DEEPSEEK_API_KEY: "" }), []);
  });
});

describe("resolveProvider", () => {
  it("accepts the mimo key alias and base URL override", () => {
    const provider = resolveProvider("mimo", { XIAOMI_API_KEY: "x", MIMO_BASE_URL: "https://mimo.example/v1/" });
    assert.equal(provider.apiKey, "x");
    assert.equal(provider.baseUrl, "https://mimo.example/v1");
  });

  it("defaults mimo to the public endpoint", () => {
    assert.equal(resolveProvider("mimo", { MIMO_API_KEY: "m" }).baseUrl, "https://api.xiaomimimo.com/v1");
  });

  it("requires a base URL for unknown providers", () => {
    assert.throws(() => resolveProvider({ name: "nowhere", model: "m", apiKey: "k" }, {}));
    const custom = resolveProvider({ name: "local", baseUrl: "http://localhost:1/v1", model: "m", apiKey: "k" }, {});
    assert.equal(custom.apiKey, "k");
  });
});
