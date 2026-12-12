import { ChatClient, FetchLike } from "./client";
export type Env = Record<string, string | undefined>;
export declare const DEFAULT_TIMEOUT_MS = 60000;
export declare const DEFAULT_MAX_RETRIES = 0;
export interface ChainSpec {
    name: string;
    model?: string;
    models?: string[];
    visionModels?: string[];
    baseUrl?: string;
    keyEnv?: string;
    apiKey?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
    extraBody?: Record<string, unknown>;
    stream?: boolean;
    maxRetries?: number;
    fetch?: FetchLike;
    client?: ChatClient;
}
export interface ChainProvider {
    name: string;
    baseUrl: string;
    model: string;
    models: string[];
    visionModels: string[];
    apiKey?: string;
    keyEnv: string;
    headers: Record<string, string>;
    timeoutMs: number;
    extraBody: Record<string, unknown>;
    stream: boolean;
    maxRetries: number;
    client?: ChatClient;
}
export declare function resolveProvider(spec: string | ChainSpec, env?: Env): ChainProvider;
export declare function buildChain(specs: Array<string | ChainSpec>, env?: Env): ChainProvider[];
export declare function defaultChain(env?: Env): ChainProvider[];
