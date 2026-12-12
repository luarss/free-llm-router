"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProviderError = void 0;
exports.buildClient = buildClient;
exports.complete = complete;
const openai_1 = __importDefault(require("openai"));
const AUTH_FAILURE_STATUSES = new Set([401, 403]);
const TRANSIENT_STATUSES = new Set([408, 409, 429]);
const ERROR_BODY_CHARS = 500;
const UNSENT_API_KEY = "keyless";
class ProviderError extends Error {
    constructor(message, status, headers) {
        super(message);
        this.name = "ProviderError";
        this.status = status;
        this.headers = headers ?? new Headers();
    }
    get isAuthFailure() {
        return this.status !== undefined && AUTH_FAILURE_STATUSES.has(this.status);
    }
    get transient() {
        if (this.status === undefined || this.status < 400)
            return true;
        return TRANSIENT_STATUSES.has(this.status) || this.status >= 500;
    }
}
exports.ProviderError = ProviderError;
function defaultHeaders(settings) {
    if (settings.apiKey)
        return settings.headers;
    return { Authorization: null, ...settings.headers };
}
function buildClient(settings) {
    return new openai_1.default({
        apiKey: settings.apiKey || UNSENT_API_KEY,
        baseURL: settings.baseUrl,
        defaultHeaders: defaultHeaders(settings),
        timeout: settings.timeoutMs,
        maxRetries: settings.maxRetries,
        fetch: settings.fetch,
    });
}
function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
function errorBody(error) {
    return error.message.replace(/^\d{3}\s+/, "").slice(0, ERROR_BODY_CHARS);
}
function networkMessage(error) {
    const { cause } = error;
    const detail = cause instanceof Error ? ` (${cause.message})` : "";
    return `network: ${error.message}${detail}`;
}
function asProviderError(error) {
    if (error instanceof openai_1.default.APIConnectionError)
        return new ProviderError(networkMessage(error));
    if (error instanceof openai_1.default.APIError && error.status !== undefined) {
        return new ProviderError(`HTTP ${error.status}: ${errorBody(error)}`, error.status, error.headers);
    }
    if (error instanceof ProviderError)
        return error;
    return new ProviderError(`network: ${errorMessage(error)}`);
}
function requestBody(provider, model, messages, params) {
    const body = { model, messages, ...provider.extraBody, ...params };
    if (provider.stream)
        body.stream = true;
    return body;
}
function summarize(provider, model, response) {
    const completion = response;
    const choice = completion?.choices?.[0];
    if (!choice?.message) {
        const preview = JSON.stringify(response ?? null).slice(0, ERROR_BODY_CHARS);
        throw new ProviderError(`malformed response (missing choices[0].message): ${preview}`, 200);
    }
    return {
        response,
        text: choice.message.content ?? "",
        provider: provider.name,
        model,
        finishReason: choice.finish_reason ?? null,
        usage: completion.usage ?? null,
        reasoningContent: choice.message.reasoning_content ?? null,
        errors: [],
    };
}
function streamResult(provider, model, response) {
    return {
        response,
        text: null,
        provider: provider.name,
        model,
        finishReason: null,
        usage: null,
        reasoningContent: null,
        errors: [],
    };
}
async function send(provider, body) {
    if (!provider.client)
        throw new ProviderError(`no client for ${provider.name} (missing key)`, 401);
    try {
        const create = provider.client.chat.completions.create;
        return await create.call(provider.client.chat.completions, body);
    }
    catch (error) {
        throw asProviderError(error);
    }
}
async function complete(provider, model, messages, params = {}) {
    const body = requestBody(provider, model, messages, params);
    const response = await send(provider, body);
    if (body.stream)
        return streamResult(provider, model, response);
    return summarize(provider, model, response);
}
