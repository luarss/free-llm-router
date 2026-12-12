import { createHash } from "node:crypto";

import { ChatClient, FetchLike, buildClient } from "./client";
import { PROVIDERS, Provider, findEntry } from "./registry";

export type Env = Record<string, string | undefined>;

export const DEFAULT_TIMEOUT_MS = 60_000;
export const DEFAULT_MAX_RETRIES = 0;

export interface ChainSpec {
  name: string;
  model?: string;
  models?: string[];
  visionModels?: string[];
  baseUrl?: string;
  keyEnv?: string;
  apiKey?: string;
  keyless?: boolean;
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
  keyless: boolean;
  headers: Record<string, string>;
  timeoutMs: number;
  extraBody: Record<string, unknown>;
  stream: boolean;
  maxRetries: number;
  client?: ChatClient;
}

export function isUsable(provider: Pick<ChainProvider, "apiKey" | "keyless">): boolean {
  return Boolean(provider.apiKey) || provider.keyless;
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

function specVisionModels(spec: ChainSpec, entry: Provider | undefined, models: string[]): string[] {
  if (spec.visionModels) return [...spec.visionModels];
  const tagged = new Set(entry?.vision_models ?? []);
  const textOnly = new Set((entry?.models ?? []).filter((model) => !tagged.has(model)));
  return models.filter((model) => !textOnly.has(model));
}

function specKey(spec: ChainSpec, entry: Provider | undefined, env: Env): { apiKey?: string; keyEnv: string } {
  if (spec.apiKey) return { apiKey: spec.apiKey, keyEnv: spec.keyEnv ?? "" };
  const keyEnv = spec.keyEnv ?? entry?.key_env ?? "";
  const candidates = [keyEnv, ...(entry?.key_env_aliases ?? [])];
  const apiKey = candidates.map((name) => envValue(env, name)).find((value) => value !== undefined);
  return { apiKey, keyEnv };
}

function keyFingerprint(apiKey: string): string {
  return createHash("sha256").update(apiKey, "utf8").digest("hex");
}

function specExtraBody(spec: ChainSpec, entry: Provider | undefined, apiKey: string | undefined): Record<string, unknown> {
  const fieldName = entry?.key_fingerprint_field;
  const derived = fieldName && apiKey ? { [fieldName]: keyFingerprint(apiKey) } : {};
  return { ...derived, ...(spec.extraBody ?? {}) };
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
  const key = specKey(options, entry, env);
  const provider: ChainProvider = {
    name: options.name,
    baseUrl: specBaseUrl(options, entry, env),
    model: models[0],
    models,
    visionModels: specVisionModels(options, entry, models),
    ...key,
    keyless: options.keyless ?? entry?.keyless ?? false,
    headers: { ...(options.headers ?? {}) },
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    extraBody: specExtraBody(options, entry, key.apiKey),
    stream: options.stream ?? false,
    maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
  };
  return { ...provider, client: options.client ?? clientFor(provider, options.fetch) };
}

function clientFor(provider: ChainProvider, fetchImpl: FetchLike | undefined): ChatClient | undefined {
  if (!isUsable(provider)) return undefined;
  return buildClient({ ...provider, fetch: fetchImpl });
}

export function buildChain(specs: Array<string | ChainSpec>, env: Env = process.env): ChainProvider[] {
  return specs.map((spec) => resolveProvider(spec, env)).filter(isUsable);
}

export function defaultChain(env: Env = process.env): ChainProvider[] {
  return PROVIDERS.filter((entry) => !entry.opt_in).map((entry) => resolveProvider(entry.name, env));
}
