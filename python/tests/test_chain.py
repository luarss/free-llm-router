import pytest

from tollfree import build_chain, default_chain, resolve_provider


def test_default_chain_excludes_opt_in_catalog_entries():
    names = [provider.name for provider in default_chain(env={})]
    assert names == ["groq", "google", "openrouter", "zai", "runcrate", "requesty", "aihubmix", "vercel", "meganova", "sealion", "vaaya"]
    assert not {"cloudflare", "cerebras", "mistral", "deepseek", "mimo", "nvidia", "ollama", "kilocode"} & set(names)


def test_build_chain_keeps_caller_order_and_drops_missing_keys():
    env = {"DEEPSEEK_API_KEY": "d", "OPENROUTER_API_KEY": "o"}
    chain = build_chain(["openrouter", "mimo", "deepseek"], env=env)
    assert [provider.name for provider in chain] == ["openrouter", "deepseek"]


def test_build_chain_applies_overrides():
    env = {"OPENROUTER_API_KEY": "o"}
    [provider] = build_chain(
        [
            {
                "name": "openrouter",
                "model": "google/gemma-4-31b-it:free",
                "headers": {"X-Title": "app"},
                "timeout": 120,
                "extra_body": {"reasoning_effort": "low"},
            }
        ],
        env=env,
    )
    assert provider.models == ("google/gemma-4-31b-it:free",)
    assert provider.model == "google/gemma-4-31b-it:free"
    assert provider.headers == {"X-Title": "app"}
    assert provider.timeout == 120
    assert provider.extra_body == {"reasoning_effort": "low"}


def test_mimo_accepts_key_alias_and_base_url_override():
    provider = resolve_provider("mimo", env={"XIAOMI_API_KEY": "x", "MIMO_BASE_URL": "https://mimo.example/v1/"})
    assert provider.api_key == "x"
    assert provider.base_url == "https://mimo.example/v1"


def test_mimo_defaults_to_public_endpoint():
    provider = resolve_provider("mimo", env={"MIMO_API_KEY": "m"})
    assert provider.base_url == "https://api.xiaomimimo.com/v1"
    assert provider.api_key == "m"


def test_custom_provider_needs_base_url():
    with pytest.raises(ValueError):
        resolve_provider({"name": "nowhere", "model": "m", "api_key": "k"})
    provider = resolve_provider({"name": "local", "base_url": "http://localhost:1/v1", "model": "m", "api_key": "k"})
    assert (provider.name, provider.model, provider.api_key) == ("local", "m", "k")


def test_empty_env_value_counts_as_missing():
    assert build_chain(["deepseek"], env={"DEEPSEEK_API_KEY": ""}) == []
