import OpenAI from "openai";
import type { ChainProvider } from "./chain";
export type ChatClient = Pick<OpenAI, "chat">;
export type FetchLike = (url: string | URL | Request, init?: RequestInit) => Promise<Response>;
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
    response: unknown;
    text: string | null;
    provider: string;
    model: string;
    finishReason: string | null;
    usage: Usage | null;
    reasoningContent: string | null;
    errors: string[];
}
export declare class ProviderError extends Error {
    readonly status?: number;
    readonly headers: Headers;
    constructor(message: string, status?: number, headers?: Headers);
    get isAuthFailure(): boolean;
    get transient(): boolean;
}
interface ClientSettings {
    apiKey?: string;
    baseUrl: string;
    headers: Record<string, string>;
    timeoutMs: number;
    maxRetries: number;
    fetch?: FetchLike;
}
export declare function buildClient(settings: ClientSettings): ChatClient;
export declare function complete(provider: ChainProvider, model: string, messages: Message[], params?: Record<string, unknown>): Promise<ChatResult>;
export {};
