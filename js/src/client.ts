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

const AUTH_FAILURE_STATUSES = new Set([401, 403]);
const TRANSIENT_STATUSES = new Set([408, 409, 429]);
const ERROR_BODY_CHARS = 500;
const UNSENT_API_KEY = "keyless";

export class ProviderError extends Error {
  readonly status?: number;
  readonly headers: Headers;

  constructor(message: string, status?: number, headers?: Headers) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
    this.headers = headers ?? new Headers();
  }

  get isAuthFailure(): boolean {
    return this.status !== undefined && AUTH_FAILURE_STATUSES.has(this.status);
  }

  get transient(): boolean {
    if (this.status === undefined || this.status < 400) return true;
    return TRANSIENT_STATUSES.has(this.status) || this.status >= 500;
  }
}

interface ClientSettings {
  apiKey?: string;
  baseUrl: string;
  headers: Record<string, string>;
  timeoutMs: number;
  maxRetries: number;
  fetch?: FetchLike;
}

function defaultHeaders(settings: ClientSettings): Record<string, string | null> {
  if (settings.apiKey) return settings.headers;
  return { Authorization: null, ...settings.headers };
}

export function buildClient(settings: ClientSettings): OpenAI {
  return new OpenAI({
    apiKey: settings.apiKey || UNSENT_API_KEY,
    baseURL: settings.baseUrl,
    defaultHeaders: defaultHeaders(settings),
    timeout: settings.timeoutMs,
    maxRetries: settings.maxRetries,
    fetch: settings.fetch,
  });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function errorBody(error: InstanceType<typeof OpenAI.APIError>): string {
  return error.message.replace(/^\d{3}\s+/, "").slice(0, ERROR_BODY_CHARS);
}

function networkMessage(error: Error): string {
  const { cause } = error as Error & { cause?: unknown };
  const detail = cause instanceof Error ? ` (${cause.message})` : "";
  return `network: ${error.message}${detail}`;
}

function asProviderError(error: unknown): ProviderError {
  if (error instanceof OpenAI.APIConnectionError) return new ProviderError(networkMessage(error));
  if (error instanceof OpenAI.APIError && error.status !== undefined) {
    return new ProviderError(`HTTP ${error.status}: ${errorBody(error)}`, error.status, error.headers);
  }
  if (error instanceof ProviderError) return error;
  return new ProviderError(`network: ${errorMessage(error)}`);
}

function requestBody(
  provider: ChainProvider,
  model: string,
  messages: Message[],
  params: Record<string, unknown>,
): Record<string, unknown> {
  const body: Record<string, unknown> = { model, messages, ...provider.extraBody, ...params };
  if (provider.stream) body.stream = true;
  return body;
}

interface CompletionShape {
  choices?: Array<{
    finish_reason?: string | null;
    message?: { content?: string | null; reasoning_content?: string | null };
  }>;
  usage?: Usage | null;
}

function summarize(provider: ChainProvider, model: string, response: unknown): ChatResult {
  const completion = response as CompletionShape;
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

function streamResult(provider: ChainProvider, model: string, response: unknown): ChatResult {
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

async function send(provider: ChainProvider, body: Record<string, unknown>): Promise<unknown> {
  if (!provider.client) throw new ProviderError(`no client for ${provider.name} (missing key)`, 401);
  try {
    const create = provider.client.chat.completions.create as (body: unknown) => Promise<unknown>;
    return await create.call(provider.client.chat.completions, body);
  } catch (error) {
    throw asProviderError(error);
  }
}

export async function complete(
  provider: ChainProvider,
  model: string,
  messages: Message[],
  params: Record<string, unknown> = {},
): Promise<ChatResult> {
  const body = requestBody(provider, model, messages, params);
  const response = await send(provider, body);
  if (body.stream) return streamResult(provider, model, response);
  return summarize(provider, model, response);
}
