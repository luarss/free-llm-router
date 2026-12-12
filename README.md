# tollfree

One `chat()` call over free-tier LLM providers, with model-then-provider failover. Python and TypeScript, built on the official `openai` SDK.

LiteLLM routes between any providers; tollfree keeps you on free tiers, and its provider list is maintained so it stays that way.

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

Images work too: pass OpenAI-style `image_url` content parts in `messages`. A request carrying an image only tries the models listed under `vision_models` in [`providers.json`](providers.json), and skips providers that have none.

Set a key for any provider below; providers without a key are skipped. See [python/](python/) and [js/](js/) for custom chains, retries and JSON calls.

## Providers

Tried in this order:

| Provider | Key | Get a key |
|---|---|---|
| Groq | `GROQ_API_KEY` | https://console.groq.com/keys |
| Google Gemini | `GEMINI_API_KEY` | https://aistudio.google.com/apikey |
| OpenRouter | `OPENROUTER_API_KEY` | https://openrouter.ai/keys |
| Z.AI | `ZAI_API_KEY` | https://z.ai/manage-apikey/apikey-list |
| Runcrate | `RUNCRATE_API_KEY` | https://runcrate.ai |
| Requesty | `REQUESTY_API_KEY` | https://app.requesty.ai |
| AIHubMix | `AIHUBMIX_API_KEY` | https://aihubmix.com |
| Vercel AI Gateway | `AI_GATEWAY_API_KEY` | https://vercel.com/ai-gateway |
| MegaNova | `MEGANOVA_API_KEY` | https://meganova.ai |
| SEA-LION | `SEA_LION_API_KEY` | https://playground.sea-lion.ai |
| Vaaya | `VAAYA_API_KEY` | https://vaaya.ai/free-llm-api/key |

Opt-in (only used when named in `build_chain` / `buildChain`):

| Provider | Key | Get a key | Note |
|---|---|---|---|
| Cloudflare Workers AI | `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_AI_BASE_URL` | https://dash.cloudflare.com/profile/api-tokens | free daily quota |
| NVIDIA | `NVIDIA_API_KEY` | https://build.nvidia.com | free |
| Kilo | `KILOCODE_API_KEY` | https://kilo.ai | free models |
| Cohere | `COHERE_API_KEY` | https://dashboard.cohere.com/api-keys | trial key: 1,000 calls/month, non-commercial |
| Cerebras | `CEREBRAS_API_KEY` | https://cloud.cerebras.ai | paid |
| Mistral | `MISTRAL_API_KEY` | https://console.mistral.ai/api-keys | paid |
| DeepSeek | `DEEPSEEK_API_KEY` | https://platform.deepseek.com/api_keys | paid |
| Xiaomi MiMo | `MIMO_API_KEY` | https://platform.xiaomimimo.com | paid |
| Ollama Cloud | `OLLAMA_API_KEY` | https://ollama.com/settings/keys | paid |

[`providers.json`](providers.json) is the single registry. For `cloudflare`, set `CLOUDFLARE_AI_BASE_URL` to your account's `/ai/v1` URL. It is the only copy in git: the npm build and the Python build hook copy it into each package.

A weekly `model-check` workflow compares each configured model with its provider's `/models` list (for providers whose key is a repo secret) and opens a draft PR removing any that disappeared. Run it locally with `python3 scripts/check_models.py`.
