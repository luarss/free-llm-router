from dataclasses import dataclass, field
from typing import Any, List, Optional

import openai

AUTH_FAILURE_STATUSES = frozenset({401, 403})
TRANSIENT_STATUSES = frozenset({408, 409, 429})
ERROR_BODY_CHARS = 500
UNSENT_API_KEY = "keyless"


class ProviderError(Exception):
    def __init__(self, message, status_code=None, headers=None):
        super().__init__(message)
        self.status_code = status_code
        self.headers = {str(name).lower(): value for name, value in dict(headers or {}).items()}

    @property
    def is_auth_failure(self):
        return self.status_code in AUTH_FAILURE_STATUSES

    @property
    def transient(self):
        if self.status_code is None or self.status_code < 400:
            return True
        return self.status_code in TRANSIENT_STATUSES or self.status_code >= 500


@dataclass
class ChatResult:
    response: Any
    provider: str
    model: str
    text: Optional[str] = None
    finish_reason: Optional[str] = None
    usage: Optional[dict] = None
    reasoning_content: Optional[str] = None
    errors: List[str] = field(default_factory=list)


def auth_headers(provider):
    if provider.api_key:
        return {}
    return {"Authorization": openai.Omit()}


def build_client(provider):
    return openai.OpenAI(
        api_key=provider.api_key or UNSENT_API_KEY,
        base_url=provider.base_url,
        timeout=provider.timeout,
        max_retries=provider.max_retries,
        default_headers=dict(provider.headers) or None,
        http_client=provider.http_client,
    )


def _request(provider, model, messages, params):
    request = {"model": model, "messages": messages, **params}
    if provider.stream:
        request["stream"] = True
    extra_body = {**provider.extra_body, **(params.get("extra_body") or {})}
    if extra_body:
        request["extra_body"] = extra_body
    extra_headers = {**auth_headers(provider), **(params.get("extra_headers") or {})}
    if extra_headers:
        request["extra_headers"] = extra_headers
    return request


def _status_error(error):
    body = (error.response.text or "")[:ERROR_BODY_CHARS]
    return ProviderError(f"HTTP {error.status_code}: {body}", error.status_code, error.response.headers)


def _send(provider, request):
    try:
        return provider.client.chat.completions.create(**request)
    except openai.APIStatusError as error:
        raise _status_error(error) from error
    except openai.APIConnectionError as error:
        raise ProviderError(f"network: {error}") from error


def _usage_dict(usage):
    if usage is None:
        return None
    return usage.model_dump(exclude_none=True) if hasattr(usage, "model_dump") else dict(usage)


def _summarize(provider, model, response):
    try:
        choice = response.choices[0]
        message = choice.message
    except (AttributeError, IndexError, TypeError) as error:
        preview = str(response)[:ERROR_BODY_CHARS]
        raise ProviderError(f"malformed response ({error!r}): {preview}", 200) from error
    return ChatResult(
        response=response,
        provider=provider.name,
        model=model,
        text=message.content or "",
        finish_reason=choice.finish_reason,
        usage=_usage_dict(getattr(response, "usage", None)),
        reasoning_content=getattr(message, "reasoning_content", None),
    )


def complete(provider, model, messages, **params):
    request = _request(provider, model, messages, params)
    response = _send(provider, request)
    if request.get("stream"):
        return ChatResult(response=response, provider=provider.name, model=model)
    return _summarize(provider, model, response)
