"use strict";
/**
 * tollfree router: one chat() call, automatic model + provider failover.
 *
 * Rotation order:
 *   1. Within a provider, rotate through its models (default first).
 *   2. When a provider's models are all exhausted, fall over to the next provider.
 *
 * Usage:
 *   import { chat } from "tollfree";
 *   const reply = await chat("Explain CAP theorem in two sentences.");
 *
 *   const { text, meta } = await chat({
 *     messages: [{ role: "user", content: "hi" }],
 *     temperature: 0.2,
 *     returnMeta: true,
 *   });
 *   // meta -> { provider: "groq", model: "llama-3.3-70b-versatile" }
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_JSON_RATE_LIMIT_RETRIES = exports.DEFAULT_BACKOFF_MS = exports.AllProvidersFailed = exports.complete = exports.buildClient = exports.ProviderError = exports.RATE_LIMIT_MAX_WAIT_MS = exports.RATE_LIMIT_BASE_WAIT_MS = exports.rateLimitWaitMs = exports.Cooldowns = exports.resolveProvider = exports.isUsable = exports.defaultChain = exports.buildChain = exports.probeAll = exports.probe = exports.PROVIDERS = void 0;
exports.chat = chat;
exports.callJson = callJson;
const chain_1 = require("./chain");
const cooldown_1 = require("./cooldown");
const retry_1 = require("./retry");
const client_1 = require("./client");
const vision_1 = require("./vision");
var registry_1 = require("./registry");
Object.defineProperty(exports, "PROVIDERS", { enumerable: true, get: function () { return registry_1.PROVIDERS; } });
var probe_1 = require("./probe");
Object.defineProperty(exports, "probe", { enumerable: true, get: function () { return probe_1.probe; } });
Object.defineProperty(exports, "probeAll", { enumerable: true, get: function () { return probe_1.probeAll; } });
var chain_2 = require("./chain");
Object.defineProperty(exports, "buildChain", { enumerable: true, get: function () { return chain_2.buildChain; } });
Object.defineProperty(exports, "defaultChain", { enumerable: true, get: function () { return chain_2.defaultChain; } });
Object.defineProperty(exports, "isUsable", { enumerable: true, get: function () { return chain_2.isUsable; } });
Object.defineProperty(exports, "resolveProvider", { enumerable: true, get: function () { return chain_2.resolveProvider; } });
var cooldown_2 = require("./cooldown");
Object.defineProperty(exports, "Cooldowns", { enumerable: true, get: function () { return cooldown_2.Cooldowns; } });
var retry_2 = require("./retry");
Object.defineProperty(exports, "rateLimitWaitMs", { enumerable: true, get: function () { return retry_2.rateLimitWaitMs; } });
Object.defineProperty(exports, "RATE_LIMIT_BASE_WAIT_MS", { enumerable: true, get: function () { return retry_2.RATE_LIMIT_BASE_WAIT_MS; } });
Object.defineProperty(exports, "RATE_LIMIT_MAX_WAIT_MS", { enumerable: true, get: function () { return retry_2.RATE_LIMIT_MAX_WAIT_MS; } });
var client_2 = require("./client");
Object.defineProperty(exports, "ProviderError", { enumerable: true, get: function () { return client_2.ProviderError; } });
Object.defineProperty(exports, "buildClient", { enumerable: true, get: function () { return client_2.buildClient; } });
Object.defineProperty(exports, "complete", { enumerable: true, get: function () { return client_2.complete; } });
/** Raised when every configured model on every provider failed. */
class AllProvidersFailed extends Error {
    constructor(message, errors = []) {
        super(message);
        this.name = "AllProvidersFailed";
        this.errors = errors;
    }
}
exports.AllProvidersFailed = AllProvidersFailed;
exports.DEFAULT_BACKOFF_MS = 500;
exports.DEFAULT_JSON_RATE_LIMIT_RETRIES = 4;
const JSON_PREVIEW_CHARS = 80;
class Rejected extends Error {
    constructor(message, notice = null) {
        super(message);
        this.notice = notice;
    }
}
class SkipProvider extends Error {
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
function silent() { }
function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
function baseSettings(options) {
    return {
        attempts: Math.max(1, options.attempts ?? 1),
        backoffMs: options.backoffMs ?? exports.DEFAULT_BACKOFF_MS,
        rateLimitRetries: Math.max(0, options.rateLimitRetries ?? 0),
        rateLimitCapMs: options.rateLimitCapMs ?? retry_1.RATE_LIMIT_MAX_WAIT_MS,
        wait: options.wait ?? sleep,
        beforeAttempt: options.beforeAttempt,
        afterAttempt: options.afterAttempt,
        cooldowns: options.cooldowns ?? cooldown_1.DEFAULT_COOLDOWNS,
    };
}
function nextRateLimitWait(error, waitsUsed, settings) {
    if (waitsUsed >= settings.rateLimitRetries)
        return null;
    const hintMs = (0, retry_1.rateLimitHintMs)(error);
    if (hintMs !== null && hintMs > settings.rateLimitCapMs)
        return null;
    return (0, retry_1.rateLimitWaitMs)(error, waitsUsed + 1, Date.now(), settings.rateLimitCapMs);
}
function startCooldown(provider, model, error, settings) {
    const hintMs = (0, retry_1.rateLimitHintMs)(error);
    if (!hintMs)
        return false;
    settings.cooldowns.start(provider, model, hintMs);
    return true;
}
function coolingDown(provider, model, settings, failures) {
    const remainingMs = settings.cooldowns.remainingMs(provider, model);
    if (remainingMs <= 0)
        return false;
    const reason = `rate limited, retry in ${Math.ceil(remainingMs / 1000)}s`;
    failures.push({ provider: provider.name, model, reason, notice: "rate limited" });
    return true;
}
function providerFailure(provider, model, error) {
    if (error instanceof client_1.ProviderError) {
        return { provider: provider.name, model: error.isAuthFailure ? "*" : model, reason: error.message, notice: "failed" };
    }
    if (error instanceof Rejected) {
        return { provider: provider.name, model, reason: error.message, notice: error.notice };
    }
    return { provider: provider.name, model, reason: errorMessage(error), notice: "failed" };
}
async function attemptOnce(provider, model, messages, params, settings) {
    let result;
    try {
        result = await (0, client_1.complete)(provider, model, messages, params);
    }
    catch (error) {
        settings.afterAttempt?.(provider.name, model, error);
        throw error;
    }
    settings.afterAttempt?.(provider.name, model, null);
    return { result, value: settings.accept(result) };
}
function attemptAllowed(provider, model, settings) {
    return settings.beforeAttempt?.(provider.name, model) !== false;
}
async function runModel(provider, model, messages, params, settings, failures) {
    if (coolingDown(provider, model, settings, failures))
        return null;
    let rateLimitWaits = 0;
    let attempt = 1;
    while (attempt <= settings.attempts) {
        if (!attemptAllowed(provider, model, settings))
            throw new SkipProvider(`${provider.name} skipped by beforeAttempt`);
        try {
            return await attemptOnce(provider, model, messages, params, settings);
        }
        catch (error) {
            failures.push(providerFailure(provider, model, error));
            if (error instanceof client_1.ProviderError) {
                if (error.isAuthFailure)
                    throw new SkipProvider(error.message);
                if (!error.transient)
                    return null;
                const waitMs = nextRateLimitWait(error, rateLimitWaits, settings);
                if (waitMs !== null) {
                    rateLimitWaits++;
                    await settings.wait(waitMs);
                    continue;
                }
                if (startCooldown(provider, model, error, settings))
                    return null;
            }
        }
        if (attempt < settings.attempts)
            await settings.wait(settings.backoffMs * attempt);
        attempt++;
    }
    return null;
}
function reportExhausted(provider, failures, settings) {
    const last = failures[failures.length - 1];
    if (last && last.provider === provider.name)
        settings.onExhausted(last);
}
async function runProvider(provider, messages, params, settings, failures, needsVision = false) {
    if (!(0, chain_1.isUsable)(provider)) {
        failures.push({ provider: provider.name, model: "*", reason: `no key (${provider.keyEnv}) in env`, notice: null });
        return null;
    }
    const models = needsVision ? provider.visionModels : provider.models;
    if (models.length === 0) {
        failures.push({ provider: provider.name, model: "*", reason: "no vision model", notice: null });
        return null;
    }
    for (const model of models) {
        let outcome;
        try {
            outcome = await runModel(provider, model, messages, params, settings, failures);
        }
        catch (error) {
            if (!(error instanceof SkipProvider))
                throw error;
            reportExhausted(provider, failures, settings);
            return null;
        }
        if (outcome) {
            settings.onSuccess(outcome.result);
            return outcome;
        }
        reportExhausted(provider, failures, settings);
    }
    return null;
}
async function runChain(chain, messages, params, settings) {
    const failures = [];
    const needsVision = (0, vision_1.hasImage)(messages);
    for (const provider of chain) {
        const outcome = await runProvider(provider, messages, params, settings, failures, needsVision);
        if (outcome)
            return { outcome, failures };
    }
    return { outcome: null, failures };
}
const KNOWN_KEYS = new Set([
    "prompt",
    "messages",
    "returnMeta",
    "returnResult",
    "verbose",
    "providers",
    "attempts",
    "backoffMs",
    "rateLimitRetries",
    "rateLimitCapMs",
    "wait",
    "log",
    "beforeAttempt",
    "afterAttempt",
    "cooldowns",
]);
function extraParams(options) {
    const params = {};
    for (const [k, v] of Object.entries(options)) {
        if (!KNOWN_KEYS.has(k))
            params[k] = v;
    }
    return params;
}
function chatMessages(options) {
    if (options.messages)
        return options.messages;
    if (options.prompt === undefined)
        throw new Error("provide either `prompt` or `messages`");
    return [{ role: "user", content: options.prompt }];
}
function chatLogger(options) {
    if (options.log)
        return options.log;
    return options.verbose ? (message) => console.error(message) : silent;
}
function chatSettings(options) {
    const log = chatLogger(options);
    return {
        ...baseSettings(options),
        accept: (result) => result.text ?? "",
        onSuccess: (result) => log(`[ok] ${result.provider} / ${result.model}`),
        onExhausted: (failure) => log(`[next] ${failure.provider} / ${failure.model}: ${failure.reason}`),
    };
}
async function chat(promptOrOptions, maybeOptions) {
    const options = typeof promptOrOptions === "string" ? { prompt: promptOrOptions, ...maybeOptions } : promptOrOptions;
    const chain = options.providers ?? (0, chain_1.defaultChain)();
    const { outcome, failures } = await runChain(chain, chatMessages(options), extraParams(options), chatSettings(options));
    const errors = failures.map((failure) => `${failure.provider}/${failure.model}: ${failure.reason}`);
    if (!outcome) {
        const detail = errors.length ? errors.map((e) => `  ${e}`).join("\n") : "  (no keys found)";
        throw new AllProvidersFailed(`All providers/models failed:\n${detail}`, errors);
    }
    const result = { ...outcome.result, errors };
    if (options.returnResult)
        return result;
    if (options.returnMeta)
        return { text: outcome.value, meta: { provider: result.provider, model: result.model } };
    return outcome.value;
}
function jsonAcceptor(parse) {
    return (result) => {
        if (result.finishReason === "length")
            throw new Rejected("response truncated (finish_reason=length)", "truncated");
        const raw = result.text || "{}";
        let value;
        try {
            value = parse(raw);
        }
        catch (error) {
            throw new Rejected(errorMessage(error), "failed");
        }
        if (value === null)
            throw new Rejected(`unparseable response (raw: ${raw.slice(0, JSON_PREVIEW_CHARS)})`);
        return value;
    };
}
function jsonSettings(options) {
    const log = options.log ?? ((message) => process.stdout.write(message));
    return {
        ...baseSettings({ ...options, rateLimitRetries: options.rateLimitRetries ?? exports.DEFAULT_JSON_RATE_LIMIT_RETRIES }),
        accept: jsonAcceptor(options.parse),
        onSuccess: silent,
        onExhausted: (failure) => {
            if (failure.notice)
                log(` [${failure.provider} ${failure.notice}, trying next]`);
        },
    };
}
async function callJson(chain, options) {
    const messages = [
        { role: "system", content: options.system },
        { role: "user", content: options.user },
    ];
    const params = { temperature: 0, response_format: { type: "json_object" }, ...options.params };
    const { outcome, failures } = await runChain(chain, messages, params, jsonSettings(options));
    const errors = failures.map((failure) => `${failure.provider}: ${failure.reason}`);
    if (!outcome)
        return { value: null, provider: "none", model: null, errors, result: null };
    return {
        value: outcome.value,
        provider: outcome.result.provider,
        model: outcome.result.model,
        errors,
        result: { ...outcome.result, errors },
    };
}
