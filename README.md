# tollfree

One `chat()` call over free-tier LLM providers, with model-then-provider failover. Python and TypeScript, built on the official `openai` SDK.

## Install

```bash
pip install tollfree                                        # or: uv add tollfree
npm install "github:luarss/tollfree#<npm-dist commit>"     # not on npm yet
```

## Use

```python
from tollfree import chat
reply = chat("Explain the CAP theorem in two sentences.")
```

```ts
import { chat } from "tollfree";
const reply = await chat("Explain the CAP theorem in two sentences.");
```

Set any of `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `ZAI_API_KEY`, `RUNCRATE_API_KEY`, `REQUESTY_API_KEY`, `AIHUBMIX_API_KEY`, `AI_GATEWAY_API_KEY`, `MEGANOVA_API_KEY`, `SEA_LION_API_KEY`; providers without a key are skipped. See [python/](python/) and [js/](js/) for custom chains, retries and JSON calls.

## Providers

[`providers.json`](providers.json) is the single registry. Opt-in entries are only used when named; `cloudflare` also needs `CLOUDFLARE_AI_BASE_URL` set to your account's `/ai/v1` URL. It is the only copy in git: the npm build and the Python build hook copy it into each package.

A weekly `model-check` workflow compares each configured model with its provider's `/models` list (for providers whose key is a repo secret) and opens a draft PR removing any that disappeared. Run it locally with `python3 scripts/check_models.py`.
