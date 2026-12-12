import { strict as assert } from "node:assert";
import { describe, it } from "node:test";

import { AllProvidersFailed, ChainSpec, Message, PROVIDERS, chat, resolveProvider } from "../src/index";
import { hasImage } from "../src/vision";
import { completion, scriptedFetch } from "./fakes";

const imagePart = { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } };
const imageMessages: Message[] = [{ role: "user", content: [{ type: "text", text: "what is this?" }, imagePart] }];
const textMessages: Message[] = [{ role: "user", content: "hi" }];

async function runChat(specs: ChainSpec[], messages: Message[]) {
  const { fetchImpl, calls } = scriptedFetch([completion("ok")]);
  const providers = specs.map((spec) => resolveProvider({ apiKey: "k", fetch: fetchImpl, ...spec }, {}));
  const result = await chat({ messages, providers, returnResult: true });
  return { result, models: calls.map((call) => call.body.model) };
}

describe("hasImage", () => {
  it("detects image parts only", () => {
    assert.equal(hasImage(textMessages), false);
    assert.equal(hasImage([{ role: "user", content: [{ type: "text", text: "hi" }] }]), false);
    assert.equal(hasImage(imageMessages), true);
    assert.equal(hasImage([...textMessages, ...imageMessages]), true);
  });
});

describe("vision routing", () => {
  it("keeps registry vision models inside the configured models", () => {
    for (const entry of PROVIDERS) {
      for (const model of entry.vision_models ?? []) assert.ok(entry.models.includes(model), `${entry.name}: ${model}`);
    }
  });

  it("skips a text-only provider for an image request", async () => {
    const { result, models } = await runChat([{ name: "groq" }, { name: "google" }], imageMessages);
    assert.equal(result.provider, "google");
    assert.deepEqual(models, ["gemini-3.6-flash"]);
    assert.deepEqual(result.errors, ["groq/*: no vision model"]);
  });

  it("only tries vision models within a provider", async () => {
    const { models } = await runChat([{ name: "zai" }], imageMessages);
    assert.deepEqual(models, ["glm-4.6v-flash"]);
  });

  it("keeps the full model order for a text request", async () => {
    const { models } = await runChat([{ name: "zai" }], textMessages);
    assert.deepEqual(models, ["glm-4.7-flash"]);
  });

  it("assumes models outside the registry take images", async () => {
    const known = await runChat([{ name: "groq", model: "some-new-vision-model" }], imageMessages);
    assert.deepEqual(known.models, ["some-new-vision-model"]);
    const unknown = await runChat([{ name: "selfhosted", baseUrl: "https://llm.example/v1", model: "local-vlm" }], imageMessages);
    assert.deepEqual(unknown.models, ["local-vlm"]);
  });

  it("lets a spec override the registry", async () => {
    const { models } = await runChat([{ name: "groq", visionModels: ["openai/gpt-oss-20b"] }], imageMessages);
    assert.deepEqual(models, ["openai/gpt-oss-20b"]);
  });

  it("fails when no provider has a vision model", async () => {
    await assert.rejects(runChat([{ name: "groq" }], imageMessages), (error: unknown) => {
      assert.ok(error instanceof AllProvidersFailed);
      assert.deepEqual(error.errors, ["groq/*: no vision model"]);
      return true;
    });
  });
});
