"""tollfree — one chat() call over free-tier LLM providers, with automatic
model + provider failover. See https://github.com/luarss/tollfree."""

from ._registry import PROVIDERS
from .cooldown import Cooldowns
from .chain import ChainProvider, build_chain, default_chain, resolve_provider
from .probe import probe, probe_all
from .retry import rate_limit_wait
from .router import AllProvidersFailed, JsonResult, chat, chat_json
from .client import ChatResult, ProviderError, build_client, complete

__all__ = [
    "chat",
    "chat_json",
    "complete",
    "build_client",
    "build_chain",
    "default_chain",
    "resolve_provider",
    "rate_limit_wait",
    "probe",
    "probe_all",
    "PROVIDERS",
    "AllProvidersFailed",
    "ChainProvider",
    "ChatResult",
    "Cooldowns",
    "JsonResult",
    "ProviderError",
]
__version__ = "0.3.0"
