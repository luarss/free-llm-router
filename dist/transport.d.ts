import { ChainProvider } from "./chain";
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
export interface ContentPart {
    type: string;
    [field: string]: unknown;
}
export interface Message {
    role: string;
    content: string | ContentPart[];
    [field: string]: unknown;
}
export interface Usage {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    [field: string]: unknown;
}
export interface ChatResult {
    text: string;
    provider: string;
    model: string;
    finishReason: string | null;
    usage: Usage | null;
    reasoningContent: string | null;
    errors: string[];
    raw: unknown;
}
export declare class ProviderError extends Error {
    readonly status?: number;
    readonly headers: Headers;
    readonly body: string;
    constructor(message: string, status?: number, headers?: Headers, body?: string);
    get isAuthFailure(): boolean;
    get transient(): boolean;
}
export declare function complete(provider: ChainProvider, model: string, messages: Message[], params?: Record<string, unknown>, fetchImpl?: FetchLike): Promise<ChatResult>;
