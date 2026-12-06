# tollfree (Python)

One `chat()` call over free-tier LLM providers, with automatic failover:
**rotate a provider's models first, then fall over to the next provider.**

Keys are read from the environment. Missing keys are skipped automatically — you
only need one to start.

## Install

```bash
pip install tollfree     # or: uv add tollfree
```

## Use

```python
from tollfree import chat

reply = chat("Explain the CAP theorem in two sentences.")

# with metadata about which provider/model actually answered:
reply, meta = chat("hi", return_meta=True, temperature=0.2)
# meta -> {'provider': 'google', 'model': 'gemini-3.6-flash'}
```

CLI:

```bash
tollfree "your prompt here"   # chat
tollfree probe                # verify keys + limits, spends no completion tokens
```

## Failover logic

```
for provider in PROVIDERS:          # priority order (providers.json)
  for model in provider.models:     # default = first
    try  -> return on success
    401/403             -> skip whole provider (bad key)
    429/404/5xx/timeout -> next model, then next provider
raise AllProvidersFailed            # only when everything is exhausted
```

## Custom chains, retries and JSON

Pass your own ordered chain when the default free-tier order does not fit. Opt-in
catalog entries (`deepseek`, `mimo`, `nvidia`, `ollama`, `kilocode`) are only used
when you name them. Providers without a key are dropped.

```python
from tollfree import build_chain, chat, chat_json

chain = build_chain([
    {"name": "deepseek", "model": "deepseek-v4-flash", "timeout": 120},
    {"name": "openrouter", "model": "google/gemma-4-31b-it:free", "headers": {"X-Title": "my-app"}},
])

result = chat("hi", providers=chain, return_result=True, attempts=3)
# result.response is the openai SDK ChatCompletion; also result.text, result.provider,
# result.model, result.finish_reason, result.usage, result.reasoning_content, result.errors

verdict = chat_json(chain, system="Reply in JSON.", user="...", parse=my_parser, max_tokens=4096)
# verdict.value is None when every provider failed; verdict.errors explains why
```

- `attempts` / `backoff`: tries per model, sleeping `backoff * attempt` seconds between them.
  Transient failures (network, 408/409/429/5xx, malformed 200) are retried; other 4xx move on.
- `rate_limit_retries`: on HTTP 429, wait `Retry-After` / `x-ratelimit-reset` (else 15s doubling,
  capped at `rate_limit_cap`=65s) and retry without spending an attempt. `chat_json` defaults to 4.
- `chat_json` sends `temperature=0` and JSON mode, treats `finish_reason=length` as a failure and
  never raises.
- Requests go through the official `openai` SDK. Each chain entry owns an `OpenAI` client;
  `max_retries` (default 0) sets the SDK's own retries, and `http_client` or a ready-made
  `client` can be passed per entry (handy for tests).
- Extra keyword arguments pass straight to `chat.completions.create`.
- `stream=True` (per call, or on a chain entry) returns the SDK stream as `result.response`.
- `before_attempt(provider, model)` can return `False` to skip a provider (e.g. a quota ledger);
  `after_attempt(provider, model, error)` sees every outcome. `sleep` is injectable for tests.
- `complete(provider, model, messages)` makes one request and raises `ProviderError`
  (`status_code`, `headers`, `transient`) so you can keep your own routing.

Keys are read from the environment; `.env` is only loaded by the `tollfree` CLI.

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
truth for both the Python and npm packages.
