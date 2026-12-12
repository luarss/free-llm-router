"""
Shared test harness for the failover suite.

We never hit a real API. Instead we build the default chain from a fake env, so we
control which providers "have keys", and give every provider an httpx client
backed by a MockTransport that scripts an HTTP outcome per provider / per model

`router_sim` yields a helper that runs router.chat() against a rule set and
returns the parsed result, so each test reads as: given these outcomes, the
router should land on this provider/model (or raise AllProvidersFailed).
"""

import json

import pytest

from fakes import httpx

from tollfree import chain, router
from tollfree.cooldown import DEFAULT_COOLDOWNS

DEFAULT_CHAIN = chain.default_chain(env={})


def _provider_of(url):
    return next(p.name for p in DEFAULT_CHAIN if url.startswith(p.base_url))


def _resolve(rules, provider, model):
    """First matching rule wins; 'provider/model' beats 'provider'. Default 200."""
    return rules.get(f"{provider}/{model}", rules.get(provider, 200))


def _reply(status, model, request):
    if status != 200:
        return httpx.Response(status, text=f'{{"error":"simulated HTTP {status}"}}', request=request)
    payload = {
        "id": "cmpl",
        "object": "chat.completion",
        "created": 0,
        "model": model,
        "choices": [{"index": 0, "message": {"role": "assistant", "content": f"<reply via {model}>"}, "finish_reason": "stop"}],
    }
    return httpx.Response(200, json=payload, request=request)


def _scripted_http_client(rules):
    def handle(request):
        model = json.loads(request.content)["model"]
        outcome = _resolve(rules, _provider_of(str(request.url)), model)
        if outcome == "timeout":
            raise httpx.ReadTimeout("simulated timeout", request=request)
        if outcome == "conn":
            raise httpx.ConnectError("simulated connection drop", request=request)
        return _reply(outcome, model, request)

    return httpx.Client(transport=httpx.MockTransport(handle))


@pytest.fixture(autouse=True)
def fresh_cooldowns():
    DEFAULT_COOLDOWNS.clear()


@pytest.fixture
def router_sim():
    """
    Return run(rules, keys=...) -> ("ok", provider, model) | ("fail", AllProvidersFailed).

    rules maps a matcher to an outcome:
      matcher: "provider" | "provider/model"
      outcome: int status code | "timeout" | "conn"
    keys: iterable of key_env names that are "present" (default: all providers).
    """

    def run(rules, keys=None):
        present = (
            {p.key_env for p in DEFAULT_CHAIN} if keys is None else set(keys)
        )
        env = {p.key_env: "sk-fake" for p in DEFAULT_CHAIN if p.key_env in present}
        http_client = _scripted_http_client(rules)
        providers = [
            chain.resolve_provider({"name": p.name, "http_client": http_client}, env=env)
            for p in DEFAULT_CHAIN
        ]

        try:
            text, meta = router.chat("ping", providers=providers, return_meta=True)
            return ("ok", meta["provider"], meta["model"], text)
        except router.AllProvidersFailed as e:
            return ("fail", str(e))

    return run
