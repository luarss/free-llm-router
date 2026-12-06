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

const AUTH_FAILURE_STATUSES = new Set([401, 403]);
const TRANSIENT_STATUSES = new Set([408, 409, 429]);
const ERROR_BODY_CHARS = 500;

export class ProviderError extends Error {
  readonly status?: number;
  readonly headers: Headers;
  readonly body: string;

  constructor(message: string, status?: number, headers?: Headers, body = "") {
    super(message);
    this.name = "ProviderError";
    this.status = status;
    this.headers = headers ?? new Headers();
    this.body = body;
  }

  get isAuthFailure(): boolean {
    return this.status !== undefined && AUTH_FAILURE_STATUSES.has(this.status);
  }

  get transient(): boolean {
    if (this.status === undefined || this.status < 400) return true;
    return TRANSIENT_STATUSES.has(this.status) || this.status >= 500;
  }
}

interface CompletionPayload {
  choices: Array<{
    finish_reason?: string | null;
    message: { content?: string | null; reasoning_content?: string | null };
  }>;
  usage?: Usage | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function requestInit(provider: ChainProvider, body: Record<string, unknown>, signal: AbortSignal): RequestInit {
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

async function send(
  provider: ChainProvider,
  body: Record<string, unknown>,
  fetchImpl: FetchLike,
): Promise<{ status: number; headers: Headers; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), provider.timeoutMs);
  try {
    const response = await fetchImpl(`${provider.baseUrl}/chat/completions`, requestInit(provider, body, controller.signal));
    return { status: response.status, headers: response.headers, text: await response.text() };
  } catch (error) {
    throw new ProviderError(`network: ${errorMessage(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

function parseCompletion(status: number, headers: Headers, text: string): CompletionPayload {
  try {
    const payload = JSON.parse(text) as CompletionPayload;
    if (!payload.choices[0].message) throw new Error("missing choices[0].message");
    return payload;
  } catch (error) {
    throw new ProviderError(
      `malformed response (${errorMessage(error)}): ${text.slice(0, ERROR_BODY_CHARS)}`,
      status,
      headers,
      text,
    );
  }
}

export async function complete(
  provider: ChainProvider,
  model: string,
  messages: Message[],
  params: Record<string, unknown> = {},
  fetchImpl: FetchLike = fetch,
): Promise<ChatResult> {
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
