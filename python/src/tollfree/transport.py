import json
from dataclasses import dataclass, field
from typing import List, Optional

import requests

AUTH_FAILURE_STATUSES = frozenset({401, 403})
TRANSIENT_STATUSES = frozenset({408, 409, 429})
ERROR_BODY_CHARS = 500
SSE_DATA_PREFIX = "data:"
SSE_DONE = "[DONE]"


class ProviderError(Exception):
    def __init__(self, message, status_code=None, headers=None, body=""):
        super().__init__(message)
        self.status_code = status_code
        self.headers = {str(name).lower(): value for name, value in dict(headers or {}).items()}
        self.body = body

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
    text: str
    provider: str
    model: str
    finish_reason: Optional[str] = None
    usage: Optional[dict] = None
    reasoning_content: Optional[str] = None
    errors: List[str] = field(default_factory=list)
    raw: Optional[dict] = None


def _request_headers(provider):
    return {
        "Authorization": f"Bearer {provider.api_key}",
        "Content-Type": "application/json",
        **provider.headers,
    }


def _request_body(provider, model, messages, params):
    body = {"model": model, "messages": messages, **provider.extra_body, **params}
    if provider.stream:
        body["stream"] = True
    return body


def _post(provider, body, transport):
    send = transport or requests.post
    options = {"headers": _request_headers(provider), "json": body, "timeout": provider.timeout}
    if provider.stream:
        options["stream"] = True
    try:
        return send(f"{provider.base_url}/chat/completions", **options)
    except requests.RequestException as error:
        raise ProviderError(f"network: {error}") from error


def _raise_for_status(response):
    if response.status_code < 400:
        return
    body = response.text or ""
    raise ProviderError(
        f"HTTP {response.status_code}: {body[:ERROR_BODY_CHARS]}",
        response.status_code,
        getattr(response, "headers", None),
        body,
    )


def _malformed(response, error):
    body = getattr(response, "text", "") or ""
    return ProviderError(
        f"malformed response ({error!r}): {body[:ERROR_BODY_CHARS]}",
        response.status_code,
        getattr(response, "headers", None),
        body,
    )


def _parse_completion(provider, model, response):
    try:
        payload = response.json()
        choice = payload["choices"][0]
        message = choice["message"]
        text = message.get("content") or ""
    except (ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
        raise _malformed(response, error) from error
    return ChatResult(
        text=text,
        provider=provider.name,
        model=model,
        finish_reason=choice.get("finish_reason"),
        usage=payload.get("usage"),
        reasoning_content=message.get("reasoning_content"),
        raw=payload,
    )


def _sse_events(response):
    for line in response.iter_lines():
        decoded = line.decode("utf-8") if isinstance(line, bytes) else line
        if not decoded.startswith(SSE_DATA_PREFIX):
            continue
        data = decoded[len(SSE_DATA_PREFIX):].strip()
        if data == SSE_DONE:
            return
        yield json.loads(data)


class _StreamAccumulator:
    def __init__(self):
        self.content = []
        self.reasoning = []
        self.finish_reason = None
        self.usage = None

    def add(self, event):
        if event.get("error"):
            raise ProviderError(f"stream error: {json.dumps(event['error'])[:ERROR_BODY_CHARS]}")
        self.usage = event.get("usage") or self.usage
        for choice in event.get("choices") or []:
            delta = choice.get("delta") or {}
            self.content.append(delta.get("content") or "")
            self.reasoning.append(delta.get("reasoning_content") or "")
            self.finish_reason = choice.get("finish_reason") or self.finish_reason


def _parse_stream(provider, model, response):
    accumulator = _StreamAccumulator()
    try:
        for event in _sse_events(response):
            accumulator.add(event)
    except requests.RequestException as error:
        raise ProviderError(f"network: {error}") from error
    except (ValueError, TypeError, AttributeError) as error:
        raise _malformed(response, error) from error
    return ChatResult(
        text="".join(accumulator.content),
        provider=provider.name,
        model=model,
        finish_reason=accumulator.finish_reason,
        usage=accumulator.usage,
        reasoning_content="".join(accumulator.reasoning) or None,
    )


def complete(provider, model, messages, transport=None, **params):
    body = _request_body(provider, model, messages, params)
    response = _post(provider, body, transport)
    _raise_for_status(response)
    if provider.stream:
        return _parse_stream(provider, model, response)
    return _parse_completion(provider, model, response)
