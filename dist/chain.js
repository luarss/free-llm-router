"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_MAX_RETRIES = exports.DEFAULT_TIMEOUT_MS = void 0;
exports.isUsable = isUsable;
exports.resolveProvider = resolveProvider;
exports.buildChain = buildChain;
exports.defaultChain = defaultChain;
const node_crypto_1 = require("node:crypto");
const client_1 = require("./client");
const registry_1 = require("./registry");
exports.DEFAULT_TIMEOUT_MS = 60000;
exports.DEFAULT_MAX_RETRIES = 0;
function isUsable(provider) {
    return Boolean(provider.apiKey) || provider.keyless;
}
function envValue(env, name) {
    if (!name)
        return undefined;
    return env[name] || undefined;
}
function specModels(spec, entry) {
    if (spec.models?.length)
        return [...spec.models];
    if (spec.model)
        return [spec.model];
    return [...(entry?.models ?? [])];
}
function specVisionModels(spec, entry, models) {
    if (spec.visionModels)
        return [...spec.visionModels];
    const tagged = new Set(entry?.vision_models ?? []);
    const textOnly = new Set((entry?.models ?? []).filter((model) => !tagged.has(model)));
    return models.filter((model) => !textOnly.has(model));
}
function specKey(spec, entry, env) {
    if (spec.apiKey)
        return { apiKey: spec.apiKey, keyEnv: spec.keyEnv ?? "" };
    const keyEnv = spec.keyEnv ?? entry?.key_env ?? "";
    const candidates = [keyEnv, ...(entry?.key_env_aliases ?? [])];
    const apiKey = candidates.map((name) => envValue(env, name)).find((value) => value !== undefined);
    return { apiKey, keyEnv };
}
function keyFingerprint(apiKey) {
    return (0, node_crypto_1.createHash)("sha256").update(apiKey, "utf8").digest("hex");
}
function specExtraBody(spec, entry, apiKey) {
    const fieldName = entry?.key_fingerprint_field;
    const derived = fieldName && apiKey ? { [fieldName]: keyFingerprint(apiKey) } : {};
    return { ...derived, ...(spec.extraBody ?? {}) };
}
function specBaseUrl(spec, entry, env) {
    const baseUrl = spec.baseUrl || envValue(env, entry?.base_url_env) || entry?.base_url;
    if (!baseUrl)
        throw new Error(`unknown provider "${spec.name}": pass baseUrl`);
    return baseUrl.replace(/\/+$/, "");
}
function resolveProvider(spec, env = process.env) {
    const options = typeof spec === "string" ? { name: spec } : spec;
    const entry = (0, registry_1.findEntry)(options.name);
    const models = specModels(options, entry);
    if (models.length === 0)
        throw new Error(`provider "${options.name}" needs at least one model`);
    const key = specKey(options, entry, env);
    const provider = {
        name: options.name,
        baseUrl: specBaseUrl(options, entry, env),
        model: models[0],
        models,
        visionModels: specVisionModels(options, entry, models),
        ...key,
        keyless: options.keyless ?? entry?.keyless ?? false,
        headers: { ...(options.headers ?? {}) },
        timeoutMs: options.timeoutMs ?? exports.DEFAULT_TIMEOUT_MS,
        extraBody: specExtraBody(options, entry, key.apiKey),
        stream: options.stream ?? false,
        maxRetries: options.maxRetries ?? exports.DEFAULT_MAX_RETRIES,
    };
    return { ...provider, client: options.client ?? clientFor(provider, options.fetch) };
}
function clientFor(provider, fetchImpl) {
    if (!isUsable(provider))
        return undefined;
    return (0, client_1.buildClient)({ ...provider, fetch: fetchImpl });
}
function buildChain(specs, env = process.env) {
    return specs.map((spec) => resolveProvider(spec, env)).filter(isUsable);
}
function defaultChain(env = process.env) {
    return registry_1.PROVIDERS.filter((entry) => !entry.opt_in).map((entry) => resolveProvider(entry.name, env));
}
