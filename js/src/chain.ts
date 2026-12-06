import { ChatClient, FetchLike, buildClient } from "./client";
import { PROVIDERS, Provider, findEntry } from "./registry";

export type Env = Record<string, string | undefined>;

export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_RETRIES = 0;

export interface ChainSpec {
  name: string;
  model?: string;
  models?: string[];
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
  apiKey?: string;
  keyEnv: string;
  headers: Record<string, string>;
  timeoutMs: number;
  extraBody: Record<string, unknown>;
  stream: boolean;
  maxRetries: number;
  client?: ChatClient;
}

function envValue(env: Env, name: string | undefined): string | undefined {
  if (!name) return undefined;
  return env[name] || undefined;
}

function specModels(spec: ChainSpec, entry: Provider | undefined): string[] {
  if (spec.models?.length) return [...spec.models];
  if (spec.model) return [spec.model];
  return [...(entry?.models ?? [])];
}

function specKey(spec: ChainSpec, entry: Provider | undefined, env: Env): { apiKey?: string; keyEnv: string } {
  if (spec.apiKey) return { apiKey: spec.apiKey, keyEnv: spec.keyEnv ?? "" };
  const keyEnv = spec.keyEnv ?? entry?.key_env ?? "";
  const candidates = [keyEnv, ...(entry?.key_env_aliases ?? [])];
  const apiKey = candidates.map((name) => envValue(env, name)).find((value) => value !== undefined);
  return { apiKey, keyEnv };
}

function specBaseUrl(spec: ChainSpec, entry: Provider | undefined, env: Env): string {
  const baseUrl = spec.baseUrl || envValue(env, entry?.base_url_env) || entry?.base_url;
  if (!baseUrl) throw new Error(`unknown provider "${spec.name}": pass baseUrl`);
  return baseUrl.replace(/\/+$/, "");
}

export function resolveProvider(spec: string | ChainSpec, env: Env = process.env): ChainProvider {
  const options: ChainSpec = typeof spec === "string" ? { name: spec } : spec;
  const entry = findEntry(options.name);
  const models = specModels(options, entry);
  if (models.length === 0) throw new Error(`provider "${options.name}" needs at least one model`);
  const provider: ChainProvider = {
    name: options.name,
    baseUrl: specBaseUrl(options, entry, env),
    model: models[0],
    models,
    ...specKey(options, entry, env),
    headers: { ...(options.headers ?? {}) },
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    extraBody: { ...(options.extraBody ?? {}) },
    stream: options.stream ?? false,
    maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
  };
  return { ...provider, client: options.client ?? clientFor(provider, options.fetch) };
}

function clientFor(provider: ChainProvider, fetchImpl: FetchLike | undefined): ChatClient | undefined {
  if (!provider.apiKey) return undefined;
  return buildClient({ ...provider, fetch: fetchImpl });
}

export function buildChain(specs: Array<string | ChainSpec>, env: Env = process.env): ChainProvider[] {
  return specs.map((spec) => resolveProvider(spec, env)).filter((provider) => provider.apiKey);
}

export function defaultChain(env: Env = process.env): ChainProvider[] {
  return PROVIDERS.filter((entry) => !entry.opt_in).map((entry) => resolveProvider(entry.name, env));
}
