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
import { ChainProvider } from "./chain";
import { Cooldowns } from "./cooldown";
import { ChatResult, Message } from "./client";
export { PROVIDERS, Provider } from "./registry";
export { probe, probeAll } from "./probe";
export { ChainProvider, ChainSpec, Env, buildChain, defaultChain, isUsable, resolveProvider } from "./chain";
export { Cooldowns } from "./cooldown";
export { rateLimitWaitMs, RATE_LIMIT_BASE_WAIT_MS, RATE_LIMIT_MAX_WAIT_MS } from "./retry";
export { ChatClient, ChatResult, ContentPart, FetchLike, Message, ProviderError, Usage, buildClient, complete } from "./client";
export interface ChatMeta {
    provider: string;
    model: string;
}
export interface RetryOptions {
    attempts?: number;
    backoffMs?: number;
    rateLimitRetries?: number;
    rateLimitCapMs?: number;
    wait?: (ms: number) => Promise<void>;
    log?: (message: string) => void;
    beforeAttempt?: (provider: string, model: string) => boolean | void;
    afterAttempt?: (provider: string, model: string, error: Error | null) => void;
    cooldowns?: Cooldowns;
}
export interface ChatOptions extends RetryOptions {
    prompt?: string;
    messages?: Message[];
    returnMeta?: boolean;
    returnResult?: boolean;
    verbose?: boolean;
    providers?: ChainProvider[];
    /** Extra params (temperature, max_tokens, ...) forwarded to the API verbatim. */
    [param: string]: unknown;
}
export interface JsonCallOptions<T> extends RetryOptions {
    system: string;
    user: string;
    parse: (raw: string) => T | null;
    params?: Record<string, unknown>;
}
export interface JsonCallResult<T> {
    value: T | null;
    provider: string;
    model: string | null;
    errors: string[];
    result: ChatResult | null;
}
/** Raised when every configured model on every provider failed. */
export declare class AllProvidersFailed extends Error {
    readonly errors: string[];
    constructor(message: string, errors?: string[]);
}
export declare const DEFAULT_BACKOFF_MS = 500;
export declare const DEFAULT_JSON_RATE_LIMIT_RETRIES = 4;
export declare function chat(prompt: string, options?: ChatOptions): Promise<string>;
export declare function chat(options: ChatOptions & {
    returnResult: true;
}): Promise<ChatResult>;
export declare function chat(options: ChatOptions): Promise<string | {
    text: string;
    meta: ChatMeta;
} | ChatResult>;
export declare function callJson<T>(chain: ChainProvider[], options: JsonCallOptions<T>): Promise<JsonCallResult<T>>;
