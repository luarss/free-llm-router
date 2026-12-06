import os
from dataclasses import dataclass, field
from typing import Mapping, Optional, Tuple

from ._registry import PROVIDERS, find_entry

DEFAULT_TIMEOUT_SECONDS = 60.0


@dataclass(frozen=True)
class ChainProvider:
    name: str
    base_url: str
    models: Tuple[str, ...]
    api_key: Optional[str] = None
    key_env: str = ""
    headers: Mapping[str, str] = field(default_factory=dict)
    timeout: float = DEFAULT_TIMEOUT_SECONDS
    extra_body: Mapping[str, object] = field(default_factory=dict)
    stream: bool = False

    @property
    def model(self):
        return self.models[0]


def _env_value(env, name):
    if not name:
        return None
    value = os.getenv(name) if env is None else env.get(name)
    return value or None


def _spec_options(spec):
    return {"name": spec} if isinstance(spec, str) else dict(spec)


def _spec_models(options, entry):
    if options.get("models"):
        return tuple(options["models"])
    if options.get("model"):
        return (options["model"],)
    return tuple(entry.get("models", ()))


def _spec_key(options, entry, env):
    if options.get("api_key"):
        return options["api_key"], options.get("key_env", "")
    key_env = options.get("key_env") or entry.get("key_env", "")
    candidates = [key_env, *entry.get("key_env_aliases", ())]
    key = next((value for value in (_env_value(env, name) for name in candidates) if value), None)
    return key, key_env


def _spec_base_url(options, entry, env):
    base_url = (
        options.get("base_url")
        or _env_value(env, entry.get("base_url_env"))
        or entry.get("base_url")
    )
    if not base_url:
        raise ValueError(f"unknown provider {options['name']!r}: pass base_url")
    return base_url.rstrip("/")


def resolve_provider(spec, env=None):
    options = _spec_options(spec)
    entry = find_entry(options["name"]) or {}
    api_key, key_env = _spec_key(options, entry, env)
    models = _spec_models(options, entry)
    if not models:
        raise ValueError(f"provider {options['name']!r} needs at least one model")
    return ChainProvider(
        name=options["name"],
        base_url=_spec_base_url(options, entry, env),
        models=models,
        api_key=api_key,
        key_env=key_env,
        headers=dict(options.get("headers") or {}),
        timeout=float(options.get("timeout") or DEFAULT_TIMEOUT_SECONDS),
        extra_body=dict(options.get("extra_body") or {}),
        stream=bool(options.get("stream", False)),
    )


def build_chain(specs, env=None):
    providers = [resolve_provider(spec, env) for spec in specs]
    return [provider for provider in providers if provider.api_key]


def default_chain(env=None):
    return [resolve_provider(entry["name"], env) for entry in PROVIDERS if not entry.get("opt_in")]
