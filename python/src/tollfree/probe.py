"""
Probe providers WITHOUT spending completion quota.

For each provider that has a key in .env, this:
  - GET /models          -> verifies the key + auth, lists available models
                            (free; does not consume chat/token quota)
  - prints any rate-limit headers the provider returns (real remaining quota)
  - for OpenRouter, also GET /key for credit/limit/usage
"""

import os

import openai

from ._registry import PROVIDERS

# Header names providers use to advertise limits/quota. We match loosely.
_LIMIT_HINTS = ("ratelimit", "rate-limit", "retry-after", "x-request", "quota")

_TIMEOUT = 20


def _limit_headers(headers):
    out = {}
    for k, v in headers.items():
        lk = k.lower()
        if any(h in lk for h in _LIMIT_HINTS):
            out[k] = v
    return out


def probe(provider):
    """Probe a single provider dict; prints a status line (and any limit headers)."""
    key = os.getenv(provider["key_env"])
    name = provider["name"]
    if not key:
        print(f"— {name:12s} SKIP  (no {provider['key_env']} in .env)")
        return

    client = openai.OpenAI(api_key=key, base_url=provider["base_url"], timeout=_TIMEOUT, max_retries=0)
    try:
        r = client.models.with_raw_response.list()
    except openai.APIStatusError as e:
        if e.status_code in (401, 403):
            print(f"✘ {name:12s} AUTH  HTTP {e.status_code} — bad/expired key")
        else:
            print(f"⚠ {name:12s} HTTP {e.status_code} — {e.response.text[:80]}")
        return
    except openai.APIConnectionError as e:
        print(f"✘ {name:12s} NET   ({e})")
        return

    try:
        n = len(r.parse().data)
    except (ValueError, AttributeError, TypeError):
        n = "?"
    print(f"✔ {name:12s} OK    key valid, {n} models visible")

    for hk, hv in _limit_headers(r.headers).items():
        print(f"      · {hk}: {hv}")

    # OpenRouter exposes exact limit/usage/credit for free.
    if name == "openrouter":
        try:
            kr = client.get("/key", cast_to=object).get("data", {})
            print(
                f"      · usage=${kr.get('usage')} limit=${kr.get('limit')} "
                f"free_tier={kr.get('is_free_tier')}"
            )
        except (openai.OpenAIError, AttributeError):
            pass


def probe_all():
    """Probe every provider in the registry."""
    print("Probing providers (no completion tokens spent)\n")
    for p in PROVIDERS:
        probe(p)
