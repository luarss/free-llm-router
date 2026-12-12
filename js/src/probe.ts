/**
 * Probe providers WITHOUT spending completion quota.
 *
 * For each provider that has a key in .env (or needs none), this:
 *   - GET /models          -> verifies the key + auth, lists available models
 *                            (free; does not consume chat/token quota)
 *   - prints any rate-limit headers the provider returns
 *   - for OpenRouter, also GET /key for credit/limit/usage
 */
import OpenAI from "openai";

import { ChainProvider, isUsable, resolveProvider } from "./chain";
import { buildClient } from "./client";
import { PROVIDERS, Provider } from "./registry";

// Header names providers use to advertise limits/quota. Matched loosely.
const LIMIT_HINTS = ["ratelimit", "rate-limit", "retry-after", "x-request", "quota"];

const TIMEOUT_MS = 20_000;

function limitHeaders(headers: Headers): [string, string][] {
  const out: [string, string][] = [];
  headers.forEach((v, k) => {
    const lk = k.toLowerCase();
    if (LIMIT_HINTS.some((h) => lk.includes(h))) out.push([k, v]);
  });
  return out;
}

function pad(name: string): string {
  return name.padEnd(12, " ");
}

function probeTarget(provider: Provider): ChainProvider {
  return resolveProvider({
    name: provider.name,
    baseUrl: provider.base_url,
    models: provider.models,
    keyEnv: provider.key_env,
    keyless: provider.keyless,
    timeoutMs: TIMEOUT_MS,
  });
}

function accessNote(target: ChainProvider): string {
  return target.apiKey ? "key valid" : "no key needed";
}

export async function probe(provider: Provider): Promise<void> {
  const name = provider.name;
  const target = probeTarget(provider);
  if (!isUsable(target)) {
    console.log(`— ${pad(name)} SKIP  (no ${target.keyEnv} in .env)`);
    return;
  }

  const client = buildClient(target);
  let headers: Headers;
  try {
    const { data, response } = await client.models.list().withResponse();
    headers = response.headers;
    console.log(`✔ ${pad(name)} OK    ${accessNote(target)}, ${data.data.length} models visible`);
  } catch (e) {
    reportProbeFailure(name, e);
    return;
  }

  for (const [hk, hv] of limitHeaders(headers)) {
    console.log(`      · ${hk}: ${hv}`);
  }

  // OpenRouter exposes exact limit/usage/credit for free.
  if (name === "openrouter") {
    try {
      const kr = (await client.get("/key")) as { data?: Record<string, unknown> };
      const d = kr.data ?? {};
      console.log(
        `      · usage=$${d.usage} limit=$${d.limit} free_tier=${d.is_free_tier}`,
      );
    } catch {
      // ignore
    }
  }
}

function reportProbeFailure(name: string, error: unknown): void {
  if (error instanceof OpenAI.APIError && (error.status === 401 || error.status === 403)) {
    console.log(`✘ ${pad(name)} AUTH  HTTP ${error.status} — bad/expired key`);
  } else if (error instanceof OpenAI.APIError && error.status !== undefined) {
    console.log(`⚠ ${pad(name)} HTTP ${error.status} — ${error.message.slice(0, 80)}`);
  } else {
    console.log(`✘ ${pad(name)} NET   (${error instanceof Error ? error.message : String(error)})`);
  }
}

export async function probeAll(): Promise<void> {
  console.log("Probing providers (no completion tokens spent)\n");
  for (const p of PROVIDERS) {
    await probe(p);
  }
}
