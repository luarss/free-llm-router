"""
tollfree router: one chat() call, automatic model + provider failover.

Rotation order:
  1. Within a provider, rotate through its models (default first).
  2. When a provider's models are all exhausted, fall over to the next provider.

Usage:
    from tollfree import chat
    reply = chat("Explain CAP theorem in two sentences.")
    print(reply)

    # or with full message history / options
    reply, meta = chat(
        messages=[{"role": "user", "content": "hi"}],
        temperature=0.2,
        return_meta=True,
    )
    print(meta)  # {'provider': 'groq', 'model': 'llama-3.3-70b-versatile'}
"""

import math
import sys
import time
from dataclasses import dataclass, field
from typing import Callable, List, Optional

from .chain import default_chain
from .cooldown import DEFAULT_COOLDOWNS, Cooldowns
from .retry import RATE_LIMIT_CAP_SECONDS, rate_limit_hint, rate_limit_wait
from .client import ChatResult, ProviderError, complete
from .vision import has_image

DEFAULT_BACKOFF_SECONDS = 0.5
DEFAULT_JSON_RATE_LIMIT_RETRIES = 4
JSON_PREVIEW_CHARS = 80


class AllProvidersFailed(Exception):
    """Raised when every configured model on every provider failed."""

    def __init__(self, message, errors=()):
        super().__init__(message)
        self.errors = list(errors)


@dataclass
class JsonResult:
    value: object
    provider: str
    model: Optional[str] = None
    errors: List[str] = field(default_factory=list)
    result: Optional[ChatResult] = None


@dataclass
class _Failure:
    provider: str
    model: str
    reason: str
    notice: Optional[str] = None


class _Rejected(Exception):
    def __init__(self, reason, notice=None):
        super().__init__(reason)
        self.notice = notice


class _SkipProvider(Exception):
    pass


def _silent(message):
    return None


@dataclass
class _Settings:
    attempts: int = 1
    backoff: float = DEFAULT_BACKOFF_SECONDS
    rate_limit_retries: int = 0
    rate_limit_cap: float = RATE_LIMIT_CAP_SECONDS
    sleep: Callable[[float], None] = time.sleep
    before_attempt: Optional[Callable[[str, str], bool]] = None
    after_attempt: Optional[Callable[[str, str, Optional[Exception]], None]] = None
    on_success: Callable[[ChatResult], None] = _silent
    on_exhausted: Callable[[_Failure], None] = _silent
    cooldowns: Cooldowns = DEFAULT_COOLDOWNS


def _next_rate_limit_wait(error, waits_used, settings):
    if waits_used >= settings.rate_limit_retries:
        return None
    hint = rate_limit_hint(error)
    if hint is not None and hint > settings.rate_limit_cap:
        return None
    return rate_limit_wait(error, waits_used + 1, cap=settings.rate_limit_cap)


def _start_cooldown(provider, model, error, settings):
    hint = rate_limit_hint(error)
    if not hint:
        return False
    settings.cooldowns.start(provider, model, hint)
    return True


def _cooling_down(provider, model, settings, failures):
    remaining = settings.cooldowns.remaining(provider, model)
    if remaining <= 0:
        return False
    reason = f"rate limited, retry in {math.ceil(remaining)}s"
    failures.append(_Failure(provider.name, model, reason, "rate limited"))
    return True


def _attempt_allowed(provider, model, settings):
    if settings.before_attempt is None:
        return True
    return settings.before_attempt(provider.name, model) is not False


def _notify_after(provider, model, settings, error):
    if settings.after_attempt is not None:
        settings.after_attempt(provider.name, model, error)


def _attempt(provider, model, messages, params, settings):
    try:
        result = complete(provider, model, messages, **params)
    except ProviderError as error:
        _notify_after(provider, model, settings, error)
        raise
    _notify_after(provider, model, settings, None)
    return result


def _run_model(provider, model, messages, params, settings, accept, failures):
    if _cooling_down(provider, model, settings, failures):
        return None
    rate_limit_waits = 0
    attempt = 1
    while attempt <= settings.attempts:
        if not _attempt_allowed(provider, model, settings):
            raise _SkipProvider()
        try:
            result = _attempt(provider, model, messages, params, settings)
            return result, accept(result)
        except ProviderError as error:
            failed_model = "*" if error.is_auth_failure else model
            failures.append(_Failure(provider.name, failed_model, str(error), "failed"))
            if error.is_auth_failure:
                raise _SkipProvider() from error
            if not error.transient:
                return None
            wait = _next_rate_limit_wait(error, rate_limit_waits, settings)
            if wait is not None:
                rate_limit_waits += 1
                settings.sleep(wait)
                continue
            if _start_cooldown(provider, model, error, settings):
                return None
        except _Rejected as rejection:
            failures.append(_Failure(provider.name, model, str(rejection), rejection.notice))
        if attempt < settings.attempts:
            settings.sleep(settings.backoff * attempt)
        attempt += 1
    return None


def _report_exhausted(provider, failures, settings):
    if failures and failures[-1].provider == provider.name:
        settings.on_exhausted(failures[-1])


def _run_provider(provider, messages, params, settings, accept, failures, needs_vision=False):
    if not provider.usable:
        failures.append(_Failure(provider.name, "*", f"no key ({provider.key_env}) in env"))
        return None
    models = provider.vision_models if needs_vision else provider.models
    if not models:
        failures.append(_Failure(provider.name, "*", "no vision model"))
        return None
    for model in models:
        try:
            outcome = _run_model(provider, model, messages, params, settings, accept, failures)
        except _SkipProvider:
            _report_exhausted(provider, failures, settings)
            return None
        if outcome is not None:
            settings.on_success(outcome[0])
            return outcome
        _report_exhausted(provider, failures, settings)
    return None


def _run_chain(chain, messages, params, settings, accept):
    failures = []
    needs_vision = has_image(messages)
    for provider in chain:
        outcome = _run_provider(provider, messages, params, settings, accept, failures, needs_vision)
        if outcome is not None:
            return outcome, failures
    return None, failures


def _as_messages(prompt, messages):
    if messages is not None:
        return messages
    if prompt is None:
        raise ValueError("provide either `prompt` or `messages`")
    return [{"role": "user", "content": prompt}]


def _chain_errors(failures):
    return [f"{failure.provider}/{failure.model}: {failure.reason}" for failure in failures]


def _chat_logger(log, verbose):
    if log is not None:
        return log
    return print if verbose else _silent


def _chat_settings(log, **options):
    return _Settings(
        on_success=lambda result: log(f"[ok] {result.provider} / {result.model}"),
        on_exhausted=lambda failure: log(f"[next] {failure.provider} / {failure.model}: {failure.reason}"),
        **options,
    )


def chat(
    prompt=None,
    messages=None,
    return_meta=False,
    verbose=False,
    providers=None,
    return_result=False,
    attempts=1,
    backoff=DEFAULT_BACKOFF_SECONDS,
    rate_limit_retries=0,
    rate_limit_cap=RATE_LIMIT_CAP_SECONDS,
    sleep=time.sleep,
    log=None,
    before_attempt=None,
    after_attempt=None,
    cooldowns=None,
    **params,
):
    messages = _as_messages(prompt, messages)
    chain = default_chain() if providers is None else providers
    settings = _chat_settings(
        _chat_logger(log, verbose),
        attempts=max(1, attempts),
        backoff=backoff,
        rate_limit_retries=max(0, rate_limit_retries),
        rate_limit_cap=rate_limit_cap,
        sleep=sleep,
        before_attempt=before_attempt,
        after_attempt=after_attempt,
        cooldowns=DEFAULT_COOLDOWNS if cooldowns is None else cooldowns,
    )
    outcome, failures = _run_chain(chain, messages, params, settings, lambda result: result.text)
    errors = _chain_errors(failures)
    if outcome is None:
        detail = "\n".join(f"  {error}" for error in errors) or "  (no keys found)"
        raise AllProvidersFailed(f"All providers/models failed:\n{detail}", errors)
    result, text = outcome
    result.errors = errors
    if return_result:
        return result
    if return_meta:
        return text, {"provider": result.provider, "model": result.model}
    return text


def _json_acceptor(parse):
    def accept(result):
        if result.finish_reason == "length":
            raise _Rejected("response truncated (finish_reason=length)", "truncated")
        raw = result.text or "{}"
        try:
            value = parse(raw)
        except Exception as error:
            raise _Rejected(str(error), "failed") from error
        if value is None:
            raise _Rejected(f"unparseable response (raw: {raw[:JSON_PREVIEW_CHARS]})")
        return value

    return accept


def _stdout_write(message):
    sys.stdout.write(message)
    sys.stdout.flush()


def _json_notifier(log):
    def notify(failure):
        if failure.notice:
            log(f" [{failure.provider} {failure.notice}, trying next]")

    return notify


def _json_settings(log, **options):
    return _Settings(on_exhausted=_json_notifier(log), **options)


def chat_json(
    providers,
    system,
    user,
    parse,
    attempts=1,
    backoff=DEFAULT_BACKOFF_SECONDS,
    rate_limit_retries=DEFAULT_JSON_RATE_LIMIT_RETRIES,
    rate_limit_cap=RATE_LIMIT_CAP_SECONDS,
    sleep=time.sleep,
    log=_stdout_write,
    before_attempt=None,
    after_attempt=None,
    cooldowns=None,
    **params,
):
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    request_params = {"temperature": 0, "response_format": {"type": "json_object"}, **params}
    settings = _json_settings(
        log,
        attempts=max(1, attempts),
        backoff=backoff,
        rate_limit_retries=max(0, rate_limit_retries),
        rate_limit_cap=rate_limit_cap,
        sleep=sleep,
        before_attempt=before_attempt,
        after_attempt=after_attempt,
        cooldowns=DEFAULT_COOLDOWNS if cooldowns is None else cooldowns,
    )
    outcome, failures = _run_chain(providers, messages, request_params, settings, _json_acceptor(parse))
    errors = [f"{failure.provider}: {failure.reason}" for failure in failures]
    if outcome is None:
        return JsonResult(value=None, provider="none", errors=errors)
    result, value = outcome
    result.errors = errors
    return JsonResult(value=value, provider=result.provider, model=result.model, errors=errors, result=result)
