# tollfree (Node / TypeScript)

One `chat()` call over free-tier LLM providers, with automatic failover:
**rotate a provider's models first, then fall over to the next provider.**

Keys are read from the environment. Missing keys are skipped automatically — you
only need one to start. Requires Node 18+. Requests go through the official `openai` SDK.

## Install

```bash
npm install tollfree
```

## Use

```ts
import { chat } from "tollfree";

const reply = await chat("Explain the CAP theorem in two sentences.");

// with metadata about which provider/model actually answered:
const { text, meta } = await chat({ prompt: "hi", returnMeta: true, temperature: 0.2 });
// meta -> { provider: "google", model: "gemini-3.6-flash" }
```

CLI:

```bash
npx tollfree "your prompt here"   # chat
npx tollfree probe                # verify keys + limits, spends no completion tokens
```

## Failover logic

```
for provider of PROVIDERS:          // priority order (providers.json)
  for model of provider.models:     // default = first
    try  -> return on success
    401/403             -> skip whole provider (bad key)
    429/404/5xx/timeout -> next model, then next provider
throw AllProvidersFailed            // only when everything is exhausted
```

## Custom chains, retries and JSON

```ts
import { buildChain, callJson, chat } from "tollfree";

const chain = buildChain([
  { name: "deepseek", model: "deepseek-v4-flash", timeoutMs: 120_000 },
  { name: "openrouter", model: "google/gemma-4-31b-it:free", headers: { "X-Title": "my-app" } },
]);

const result = await chat({ prompt: "hi", providers: chain, returnResult: true, attempts: 3 });
// result.text, provider, model, finishReason, usage, reasoningContent, errors

const verdict = await callJson(chain, { system: "Reply in JSON.", user: "...", parse, params: { max_tokens: 4096 } });
// verdict.value is null when every provider failed; verdict.errors explains why
```

- Opt-in catalog entries (`deepseek`, `mimo`, `nvidia`, `ollama`, `kilocode`) are only used when named.
- `attempts` / `backoffMs`: tries per model, waiting `backoffMs * attempt` between them. Transient
  failures (network, 408/409/429/5xx, malformed 200) are retried; other 4xx move on.
- `rateLimitRetries`: on HTTP 429, wait `Retry-After` / `x-ratelimit-reset` (else 15s doubling,
  capped at `rateLimitCapMs`) without spending an attempt. `callJson` defaults to 4.
- `callJson` sends `temperature: 0` and JSON mode, treats `finish_reason=length` as a failure and
  never throws.
- Each chain entry owns an `OpenAI` client. `maxRetries` (default 0) sets the SDK's own retries;
  `fetch` or a ready-made `client` can be passed per entry (handy for tests).
- Extra options pass straight to `chat.completions.create`; `result.response` is the SDK response.
- `stream: true` (per call, or on a chain entry) returns the SDK stream as `result.response`.
- `beforeAttempt(provider, model)` can return `false` to skip a provider (e.g. a quota ledger);
  `afterAttempt(provider, model, error)` sees every outcome. `wait` and `log` are injectable.
- `complete()` makes a single request and throws `ProviderError` (`status`, `headers`, `transient`).

`.env` is only loaded by the `tollfree` CLI.

## Configuration

Set keys in `.env` (or the environment):

```
GROQ_API_KEY=
CEREBRAS_API_KEY=
GEMINI_API_KEY=
OPENROUTER_API_KEY=
MISTRAL_API_KEY=
ZAI_API_KEY=
```

The provider/model registry is `providers.json`, kept in sync from the
[central repo](https://github.com/luarss/free-llm-router) which is the source of
truth for both the npm and Python packages.
