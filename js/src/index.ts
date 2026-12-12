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

import { ChainProvider, defaultChain, isUsable } from "./chain";
import { Cooldowns, DEFAULT_COOLDOWNS } from "./cooldown";
import { RATE_LIMIT_MAX_WAIT_MS, rateLimitHintMs, rateLimitWaitMs } from "./retry";
import { ChatResult, Message, ProviderError, complete } from "./client";
import { hasImage } from "./vision";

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
export class AllProvidersFailed extends Error {
  readonly errors: string[];

  constructor(message: string, errors: string[] = []) {
    super(message);
    this.name = "AllProvidersFailed";
    this.errors = errors;
  }
}

export const DEFAULT_BACKOFF_MS = 500;
export const DEFAULT_JSON_RATE_LIMIT_RETRIES = 4;
const JSON_PREVIEW_CHARS = 80;

interface Failure {
  provider: string;
  model: string;
  reason: string;
  notice: string | null;
}

class Rejected extends Error {
  constructor(message: string, readonly notice: string | null = null) {
    super(message);
  }
}

class SkipProvider extends Error {}

interface Settings<T> {
  attempts: number;
  backoffMs: number;
  rateLimitRetries: number;
  rateLimitCapMs: number;
  wait: (ms: number) => Promise<void>;
  beforeAttempt?: (provider: string, model: string) => boolean | void;
  afterAttempt?: (provider: string, model: string, error: Error | null) => void;
  cooldowns: Cooldowns;
  accept: (result: ChatResult) => T;
  onSuccess: (result: ChatResult) => void;
  onExhausted: (failure: Failure) => void;
}

type Outcome<T> = { result: ChatResult; value: T };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function silent(): void {}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function baseSettings(options: RetryOptions): Omit<Settings<unknown>, "accept" | "onSuccess" | "onExhausted"> {
  return {
    attempts: Math.max(1, options.attempts ?? 1),
    backoffMs: options.backoffMs ?? DEFAULT_BACKOFF_MS,
    rateLimitRetries: Math.max(0, options.rateLimitRetries ?? 0),
    rateLimitCapMs: options.rateLimitCapMs ?? RATE_LIMIT_MAX_WAIT_MS,
    wait: options.wait ?? sleep,
    beforeAttempt: options.beforeAttempt,
    afterAttempt: options.afterAttempt,
    cooldowns: options.cooldowns ?? DEFAULT_COOLDOWNS,
  };
}

function nextRateLimitWait<T>(error: ProviderError, waitsUsed: number, settings: Settings<T>): number | null {
  if (waitsUsed >= settings.rateLimitRetries) return null;
  const hintMs = rateLimitHintMs(error);
  if (hintMs !== null && hintMs > settings.rateLimitCapMs) return null;
  return rateLimitWaitMs(error, waitsUsed + 1, Date.now(), settings.rateLimitCapMs);
}

function startCooldown<T>(provider: ChainProvider, model: string, error: ProviderError, settings: Settings<T>): boolean {
  const hintMs = rateLimitHintMs(error);
  if (!hintMs) return false;
  settings.cooldowns.start(provider, model, hintMs);
  return true;
}

function coolingDown<T>(provider: ChainProvider, model: string, settings: Settings<T>, failures: Failure[]): boolean {
  const remainingMs = settings.cooldowns.remainingMs(provider, model);
  if (remainingMs <= 0) return false;
  const reason = `rate limited, retry in ${Math.ceil(remainingMs / 1000)}s`;
  failures.push({ provider: provider.name, model, reason, notice: "rate limited" });
  return true;
}

function providerFailure(provider: ChainProvider, model: string, error: unknown): Failure {
  if (error instanceof ProviderError) {
    return { provider: provider.name, model: error.isAuthFailure ? "*" : model, reason: error.message, notice: "failed" };
  }
  if (error instanceof Rejected) {
    return { provider: provider.name, model, reason: error.message, notice: error.notice };
  }
  return { provider: provider.name, model, reason: errorMessage(error), notice: "failed" };
}

async function attemptOnce<T>(
  provider: ChainProvider,
  model: string,
  messages: Message[],
  params: Record<string, unknown>,
  settings: Settings<T>,
): Promise<Outcome<T>> {
  let result: ChatResult;
  try {
    result = await complete(provider, model, messages, params);
  } catch (error) {
    settings.afterAttempt?.(provider.name, model, error as Error);
    throw error;
  }
  settings.afterAttempt?.(provider.name, model, null);
  return { result, value: settings.accept(result) };
}

function attemptAllowed<T>(provider: ChainProvider, model: string, settings: Settings<T>): boolean {
  return settings.beforeAttempt?.(provider.name, model) !== false;
}

async function runModel<T>(
  provider: ChainProvider,
  model: string,
  messages: Message[],
  params: Record<string, unknown>,
  settings: Settings<T>,
  failures: Failure[],
): Promise<Outcome<T> | null> {
  if (coolingDown(provider, model, settings, failures)) return null;
  let rateLimitWaits = 0;
  let attempt = 1;
  while (attempt <= settings.attempts) {
    if (!attemptAllowed(provider, model, settings)) throw new SkipProvider(`${provider.name} skipped by beforeAttempt`);
    try {
      return await attemptOnce(provider, model, messages, params, settings);
    } catch (error) {
      failures.push(providerFailure(provider, model, error));
      if (error instanceof ProviderError) {
        if (error.isAuthFailure) throw new SkipProvider(error.message);
        if (!error.transient) return null;
        const waitMs = nextRateLimitWait(error, rateLimitWaits, settings);
        if (waitMs !== null) {
          rateLimitWaits++;
          await settings.wait(waitMs);
          continue;
        }
        if (startCooldown(provider, model, error, settings)) return null;
      }
    }
    if (attempt < settings.attempts) await settings.wait(settings.backoffMs * attempt);
    attempt++;
  }
  return null;
}

function reportExhausted<T>(provider: ChainProvider, failures: Failure[], settings: Settings<T>): void {
  const last = failures[failures.length - 1];
  if (last && last.provider === provider.name) settings.onExhausted(last);
}

async function runProvider<T>(
  provider: ChainProvider,
  messages: Message[],
  params: Record<string, unknown>,
  settings: Settings<T>,
  failures: Failure[],
  needsVision = false,
): Promise<Outcome<T> | null> {
  if (!isUsable(provider)) {
    failures.push({ provider: provider.name, model: "*", reason: `no key (${provider.keyEnv}) in env`, notice: null });
    return null;
  }
  const models = needsVision ? provider.visionModels : provider.models;
  if (models.length === 0) {
    failures.push({ provider: provider.name, model: "*", reason: "no vision model", notice: null });
    return null;
  }
  for (const model of models) {
    let outcome: Outcome<T> | null;
    try {
      outcome = await runModel(provider, model, messages, params, settings, failures);
    } catch (error) {
      if (!(error instanceof SkipProvider)) throw error;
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

async function runChain<T>(
  chain: ChainProvider[],
  messages: Message[],
  params: Record<string, unknown>,
  settings: Settings<T>,
): Promise<{ outcome: Outcome<T> | null; failures: Failure[] }> {
  const failures: Failure[] = [];
  const needsVision = hasImage(messages);
  for (const provider of chain) {
    const outcome = await runProvider(provider, messages, params, settings, failures, needsVision);
    if (outcome) return { outcome, failures };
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

function extraParams(options: ChatOptions): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(options)) {
    if (!KNOWN_KEYS.has(k)) params[k] = v;
  }
  return params;
}

function chatMessages(options: ChatOptions): Message[] {
  if (options.messages) return options.messages;
  if (options.prompt === undefined) throw new Error("provide either `prompt` or `messages`");
  return [{ role: "user", content: options.prompt }];
}

function chatLogger(options: ChatOptions): (message: string) => void {
  if (options.log) return options.log;
  return options.verbose ? (message) => console.error(message) : silent;
}

function chatSettings(options: ChatOptions): Settings<string> {
  const log = chatLogger(options);
  return {
    ...baseSettings(options),
    accept: (result) => result.text ?? "",
    onSuccess: (result) => log(`[ok] ${result.provider} / ${result.model}`),
    onExhausted: (failure) => log(`[next] ${failure.provider} / ${failure.model}: ${failure.reason}`),
  };
}

export async function chat(prompt: string, options?: ChatOptions): Promise<string>;
export async function chat(options: ChatOptions & { returnResult: true }): Promise<ChatResult>;
export async function chat(options: ChatOptions): Promise<string | { text: string; meta: ChatMeta } | ChatResult>;
export async function chat(
  promptOrOptions: string | ChatOptions,
  maybeOptions?: ChatOptions,
): Promise<string | { text: string; meta: ChatMeta } | ChatResult> {
  const options: ChatOptions =
    typeof promptOrOptions === "string" ? { prompt: promptOrOptions, ...maybeOptions } : promptOrOptions;
  const chain = options.providers ?? defaultChain();
  const { outcome, failures } = await runChain(chain, chatMessages(options), extraParams(options), chatSettings(options));
  const errors = failures.map((failure) => `${failure.provider}/${failure.model}: ${failure.reason}`);
  if (!outcome) {
    const detail = errors.length ? errors.map((e) => `  ${e}`).join("\n") : "  (no keys found)";
    throw new AllProvidersFailed(`All providers/models failed:\n${detail}`, errors);
  }
  const result = { ...outcome.result, errors };
  if (options.returnResult) return result;
  if (options.returnMeta) return { text: outcome.value, meta: { provider: result.provider, model: result.model } };
  return outcome.value;
}

function jsonAcceptor<T>(parse: (raw: string) => T | null): (result: ChatResult) => T {
  return (result) => {
    if (result.finishReason === "length") throw new Rejected("response truncated (finish_reason=length)", "truncated");
    const raw = result.text || "{}";
    let value: T | null;
    try {
      value = parse(raw);
    } catch (error) {
      throw new Rejected(errorMessage(error), "failed");
    }
    if (value === null) throw new Rejected(`unparseable response (raw: ${raw.slice(0, JSON_PREVIEW_CHARS)})`);
    return value;
  };
}

function jsonSettings<T>(options: JsonCallOptions<T>): Settings<T> {
  const log = options.log ?? ((message: string) => process.stdout.write(message));
  return {
    ...baseSettings({ ...options, rateLimitRetries: options.rateLimitRetries ?? DEFAULT_JSON_RATE_LIMIT_RETRIES }),
    accept: jsonAcceptor(options.parse),
    onSuccess: silent,
    onExhausted: (failure) => {
      if (failure.notice) log(` [${failure.provider} ${failure.notice}, trying next]`);
    },
  };
}

export async function callJson<T>(chain: ChainProvider[], options: JsonCallOptions<T>): Promise<JsonCallResult<T>> {
  const messages: Message[] = [
    { role: "system", content: options.system },
    { role: "user", content: options.user },
  ];
  const params = { temperature: 0, response_format: { type: "json_object" }, ...options.params };
  const { outcome, failures } = await runChain(chain, messages, params, jsonSettings(options));
  const errors = failures.map((failure) => `${failure.provider}: ${failure.reason}`);
  if (!outcome) return { value: null, provider: "none", model: null, errors, result: null };
  return {
    value: outcome.value,
    provider: outcome.result.provider,
    model: outcome.result.model,
    errors,
    result: { ...outcome.result, errors },
  };
}
