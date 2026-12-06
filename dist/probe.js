"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.probe = probe;
exports.probeAll = probeAll;
/**
 * Probe providers WITHOUT spending completion quota.
 *
 * For each provider that has a key in .env, this:
 *   - GET /models          -> verifies the key + auth, lists available models
 *                            (free; does not consume chat/token quota)
 *   - prints any rate-limit headers the provider returns
 *   - for OpenRouter, also GET /key for credit/limit/usage
 */
const openai_1 = __importDefault(require("openai"));
const registry_1 = require("./registry");
// Header names providers use to advertise limits/quota. Matched loosely.
const LIMIT_HINTS = ["ratelimit", "rate-limit", "retry-after", "x-request", "quota"];
const TIMEOUT_MS = 20000;
function limitHeaders(headers) {
    const out = [];
    headers.forEach((v, k) => {
        const lk = k.toLowerCase();
        if (LIMIT_HINTS.some((h) => lk.includes(h)))
            out.push([k, v]);
    });
    return out;
}
function pad(name) {
    return name.padEnd(12, " ");
}
async function probe(provider) {
    const key = process.env[provider.key_env];
    const name = provider.name;
    if (!key) {
        console.log(`— ${pad(name)} SKIP  (no ${provider.key_env} in .env)`);
        return;
    }
    const client = new openai_1.default({ apiKey: key, baseURL: provider.base_url, timeout: TIMEOUT_MS, maxRetries: 0 });
    let headers;
    try {
        const { data, response } = await client.models.list().withResponse();
        headers = response.headers;
        console.log(`✔ ${pad(name)} OK    key valid, ${data.data.length} models visible`);
    }
    catch (e) {
        reportProbeFailure(name, e);
        return;
    }
    for (const [hk, hv] of limitHeaders(headers)) {
        console.log(`      · ${hk}: ${hv}`);
    }
    // OpenRouter exposes exact limit/usage/credit for free.
    if (name === "openrouter") {
        try {
            const kr = (await client.get("/key"));
            const d = kr.data ?? {};
            console.log(`      · usage=$${d.usage} limit=$${d.limit} free_tier=${d.is_free_tier}`);
        }
        catch {
            // ignore
        }
    }
}
function reportProbeFailure(name, error) {
    if (error instanceof openai_1.default.APIError && (error.status === 401 || error.status === 403)) {
        console.log(`✘ ${pad(name)} AUTH  HTTP ${error.status} — bad/expired key`);
    }
    else if (error instanceof openai_1.default.APIError && error.status !== undefined) {
        console.log(`⚠ ${pad(name)} HTTP ${error.status} — ${error.message.slice(0, 80)}`);
    }
    else {
        console.log(`✘ ${pad(name)} NET   (${error instanceof Error ? error.message : String(error)})`);
    }
}
async function probeAll() {
    console.log("Probing providers (no completion tokens spent)\n");
    for (const p of registry_1.PROVIDERS) {
        await probe(p);
    }
}
