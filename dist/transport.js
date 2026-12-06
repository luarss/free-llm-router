"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProviderError = void 0;
exports.complete = complete;
const AUTH_FAILURE_STATUSES = new Set([401, 403]);
const TRANSIENT_STATUSES = new Set([408, 409, 429]);
const ERROR_BODY_CHARS = 500;
class ProviderError extends Error {
    constructor(message, status, headers, body = "") {
        super(message);
        this.name = "ProviderError";
        this.status = status;
        this.headers = headers ?? new Headers();
        this.body = body;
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
function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
function requestInit(provider, body, signal) {
    return {
        method: "POST",
        headers: {
            Authorization: `Bearer ${provider.apiKey}`,
            "Content-Type": "application/json",
            ...provider.headers,
        },
        body: JSON.stringify(body),
        signal,
    };
}
async function send(provider, body, fetchImpl) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), provider.timeoutMs);
    try {
        const response = await fetchImpl(`${provider.baseUrl}/chat/completions`, requestInit(provider, body, controller.signal));
        return { status: response.status, headers: response.headers, text: await response.text() };
    }
    catch (error) {
        throw new ProviderError(`network: ${errorMessage(error)}`);
    }
    finally {
        clearTimeout(timer);
    }
}
function parseCompletion(status, headers, text) {
    try {
        const payload = JSON.parse(text);
        if (!payload.choices[0].message)
            throw new Error("missing choices[0].message");
        return payload;
    }
    catch (error) {
        throw new ProviderError(`malformed response (${errorMessage(error)}): ${text.slice(0, ERROR_BODY_CHARS)}`, status, headers, text);
    }
}
async function complete(provider, model, messages, params = {}, fetchImpl = fetch) {
    const body = { model, messages, ...provider.extraBody, ...params };
    const { status, headers, text } = await send(provider, body, fetchImpl);
    if (status >= 400) {
        throw new ProviderError(`HTTP ${status}: ${text.slice(0, ERROR_BODY_CHARS)}`, status, headers, text);
    }
    const payload = parseCompletion(status, headers, text);
    const choice = payload.choices[0];
    return {
        text: choice.message.content ?? "",
        provider: provider.name,
        model,
        finishReason: choice.finish_reason ?? null,
        usage: payload.usage ?? null,
        reasoningContent: choice.message.reasoning_content ?? null,
        errors: [],
        raw: payload,
    };
}
