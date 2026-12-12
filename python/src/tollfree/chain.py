import hashlib
import os
from dataclasses import dataclass, field, replace
from typing import Any, Mapping, Optional, Tuple

from ._registry import PROVIDERS, find_entry
from .client import build_client

DEFAULT_TIMEOUT_SECONDS = 60.0
DEFAULT_MAX_RETRIES = 0


@dataclass(frozen=True)
class ChainProvider:
    name: str
    base_url: str
    models: Tuple[str, ...]
    vision_models: Tuple[str, ...] = ()
    api_key: Optional[str] = None
    key_env: str = ""
    keyless: bool = False
    headers: Mapping[str, str] = field(default_factory=dict)
    timeout: float = DEFAULT_TIMEOUT_SECONDS
    extra_body: Mapping[str, object] = field(default_factory=dict)
    stream: bool = False
    max_retries: int = DEFAULT_MAX_RETRIES
    http_client: Any = field(default=None, compare=False, repr=False)
    client: Any = field(default=None, compare=False, repr=False)

    @property
    def model(self):
        return self.models[0]

    @property
    def usable(self):
        return bool(self.api_key) or self.keyless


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


def _spec_vision_models(options, entry, models):
    if options.get("vision_models") is not None:
        return tuple(options["vision_models"])
    text_only = set(entry.get("models", ())) - set(entry.get("vision_models", ()))
    return tuple(model for model in models if model not in text_only)


def _spec_key(options, entry, env):
    if options.get("api_key"):
        return options["api_key"], options.get("key_env", "")
    key_env = options.get("key_env") or entry.get("key_env", "")
    candidates = [key_env, *entry.get("key_env_aliases", ())]
    key = next((value for value in (_env_value(env, name) for name in candidates) if value), None)
    return key, key_env


def _key_fingerprint(api_key):
    return hashlib.sha256(api_key.encode("utf-8")).hexdigest()


def _spec_extra_body(options, entry, api_key):
    field_name = entry.get("key_fingerprint_field")
    derived = {field_name: _key_fingerprint(api_key)} if field_name and api_key else {}
    return {**derived, **(options.get("extra_body") or {})}


def _spec_keyless(options, entry):
    if options.get("keyless") is not None:
        return bool(options["keyless"])
    return bool(entry.get("keyless", False))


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
    provider = ChainProvider(
        name=options["name"],
        base_url=_spec_base_url(options, entry, env),
        models=models,
        vision_models=_spec_vision_models(options, entry, models),
        api_key=api_key,
        key_env=key_env,
        keyless=_spec_keyless(options, entry),
        headers=dict(options.get("headers") or {}),
        timeout=float(options.get("timeout") or DEFAULT_TIMEOUT_SECONDS),
        extra_body=_spec_extra_body(options, entry, api_key),
        stream=bool(options.get("stream", False)),
        max_retries=int(options.get("max_retries", DEFAULT_MAX_RETRIES)),
        http_client=options.get("http_client"),
        client=options.get("client"),
    )
    return _with_client(provider)


def _with_client(provider):
    if provider.client is not None or not provider.usable:
        return provider
    return replace(provider, client=build_client(provider))


def build_chain(specs, env=None):
    providers = [resolve_provider(spec, env) for spec in specs]
    return [provider for provider in providers if provider.usable]


def default_chain(env=None):
    return [resolve_provider(entry["name"], env) for entry in PROVIDERS if not entry.get("opt_in")]
