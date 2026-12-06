import pytest

from tollfree import ProviderError, complete, resolve_provider
from fakes import ScriptedResponse, ScriptedTransport, completion

PROVIDER = resolve_provider(
    {"name": "openrouter", "api_key": "k", "headers": {"X-Title": "app"}, "timeout": 120, "extra_body": {"a": 1}}
)
MESSAGES = [{"role": "user", "content": "hi"}]


def test_complete_returns_rich_result():
    usage = {"prompt_tokens": 3, "completion_tokens": 5, "completion_tokens_details": {"reasoning_tokens": 2}}
    transport = ScriptedTransport([completion("hello", usage=usage, reasoning_content="thinking")])
    result = complete(PROVIDER, "m", MESSAGES, transport=transport, temperature=0)
    assert (result.text, result.provider, result.model) == ("hello", "openrouter", "m")
    assert result.finish_reason == "stop"
    assert result.usage == usage
    assert result.reasoning_content == "thinking"


def test_complete_sends_headers_timeout_and_body():
    transport = ScriptedTransport([completion("ok")])
    complete(PROVIDER, "m", MESSAGES, transport=transport, max_tokens=10)
    [call] = transport.calls
    assert call["url"] == "https://openrouter.ai/api/v1/chat/completions"
    assert call["headers"]["Authorization"] == "Bearer k"
    assert call["headers"]["X-Title"] == "app"
    assert call["timeout"] == 120
    assert call["json"] == {"model": "m", "messages": MESSAGES, "a": 1, "max_tokens": 10}


def test_none_content_becomes_empty_text():
    result = complete(PROVIDER, "m", MESSAGES, transport=ScriptedTransport([completion(None, "length")]))
    assert result.text == ""
    assert result.finish_reason == "length"


@pytest.mark.parametrize(
    "response",
    [
        ScriptedResponse(200, payload=None, text="<html>gateway</html>"),
        ScriptedResponse(200, payload={"choices": []}),
        ScriptedResponse(200, payload={"error": "nope"}),
    ],
)
def test_malformed_200_raises_transient_provider_error(response):
    with pytest.raises(ProviderError) as caught:
        complete(PROVIDER, "m", MESSAGES, transport=ScriptedTransport([response]))
    assert caught.value.status_code == 200
    assert caught.value.transient


def test_http_error_keeps_status_headers_and_body():
    response = ScriptedResponse(429, text='{"error":"quota RESOURCE_EXHAUSTED"}', headers={"Retry-After": "3"})
    with pytest.raises(ProviderError) as caught:
        complete(PROVIDER, "m", MESSAGES, transport=ScriptedTransport([response]))
    error = caught.value
    assert error.status_code == 429
    assert error.headers == {"retry-after": "3"}
    assert "429" in str(error) and "RESOURCE_EXHAUSTED" in str(error)


def test_network_error_is_transient_without_status():
    with pytest.raises(ProviderError) as caught:
        complete(PROVIDER, "m", MESSAGES, transport=ScriptedTransport(["timeout"]))
    assert caught.value.status_code is None
    assert caught.value.transient


@pytest.mark.parametrize("status,transient", [(400, False), (404, False), (401, False), (408, True), (503, True)])
def test_transient_classification(status, transient):
    assert ProviderError("x", status).transient is transient


def test_streaming_collects_deltas_and_usage():
    provider = resolve_provider({"name": "nvidia", "api_key": "k", "stream": True})
    lines = [
        b'data: {"choices":[{"delta":{"content":"Hel"}}]}',
        b"",
        b": keep-alive",
        b'data: {"choices":[{"delta":{"content":"lo"},"finish_reason":"stop"}]}',
        b'data: {"choices":[],"usage":{"total_tokens":9}}',
        b"data: [DONE]",
    ]
    transport = ScriptedTransport([ScriptedResponse(200, text="", lines=lines)])
    result = complete(provider, "m", MESSAGES, transport=transport)
    assert result.text == "Hello"
    assert result.finish_reason == "stop"
    assert result.usage == {"total_tokens": 9}
    assert transport.calls[0]["stream"] is True
    assert transport.calls[0]["json"]["stream"] is True


def test_streaming_error_event_raises():
    provider = resolve_provider({"name": "nvidia", "api_key": "k", "stream": True})
    lines = [b'data: {"error":{"message":"overloaded"}}']
    with pytest.raises(ProviderError):
        complete(provider, "m", MESSAGES, transport=ScriptedTransport([ScriptedResponse(200, text="", lines=lines)]))
