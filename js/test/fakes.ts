import type { FetchLike } from "../src/index";

export type Reply = () => Response;

const JSON_HEADERS = { "content-type": "application/json" };

export interface RecordedCall {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

export function completion(content: string | null, finishReason = "stop", extra: Record<string, unknown> = {}): Reply {
  const payload = {
    choices: [{ message: { role: "assistant", content, ...extra }, finish_reason: finishReason }],
    usage: { prompt_tokens: 3, completion_tokens: 5 },
  };
  return () => new Response(JSON.stringify(payload), { status: 200, headers: JSON_HEADERS });
}

export function httpError(status: number, body = "upstream", headers: Record<string, string> = {}): Reply {
  return () => new Response(body, { status, headers: { ...JSON_HEADERS, ...headers } });
}

export function rawBody(status: number, body: string): Reply {
  return () => new Response(body, { status });
}

export function scriptedFetch(replies: Array<Reply | Error>) {
  const calls: RecordedCall[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({
      url: String(url),
      headers: Object.fromEntries(new Headers(init?.headers as ConstructorParameters<typeof Headers>[0]).entries()),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    const next = replies.length > 1 ? replies.shift()! : replies[0];
    if (next instanceof Error) throw next;
    return next();
  };
  return { fetchImpl, calls };
}

export function routedFetch(repliesByHost: Record<string, Array<Reply | Error>>) {
  const hosts: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    const host = new URL(String(url)).hostname.split(".")[0];
    hosts.push(host);
    const queue = repliesByHost[host];
    const next = queue.length > 1 ? queue.shift()! : queue[0];
    if (next instanceof Error) throw next;
    return next();
  };
  return { fetchImpl, hosts };
}

export function recordingWait() {
  const waits: number[] = [];
  return { waits, wait: async (ms: number) => void waits.push(ms) };
}
