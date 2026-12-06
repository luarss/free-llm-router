# tollfree

One `chat()` call over free-tier LLM providers, with model-then-provider failover. Python and TypeScript, built on the official `openai` SDK.

## Install

Not published to PyPI/npm yet; pin a commit:

```bash
uv add "tollfree @ git+https://github.com/luarss/tollfree@<sha>#subdirectory=python"
npm install "github:luarss/tollfree#<npm-dist sha>"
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

Set any of `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`, `ZAI_API_KEY`; providers without a key are skipped. See [python/](python/) and [js/](js/) for custom chains, retries and JSON calls.

## Providers

[`providers.json`](providers.json) is the single registry. After editing it, run `./scripts/sync-providers.sh`.
