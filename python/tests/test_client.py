import pytest

from tollfree import ProviderError, complete
from fakes import ScriptedResponse, ScriptedTransport, completion, scripted_provider

MESSAGES = [{"role": "user", "content": "hi"}]
SPEC = {"name": "openrouter", "api_key": "k", "headers": {"X-Title": "app"}, "timeout": 120, "extra_body": {"a": 1}}


KEYLESS_SPEC = {"name": "local", "base_url": "https://local.test/v1", "model": "m", "keyless": True}


def provider_with(outcomes, **overrides):
    transport = ScriptedTransport(outcomes)
    return scripted_provider({**SPEC, **overrides}, transport), transport


def test_complete_returns_sdk_response_and_summary():
    usage = {"prompt_tokens": 3, "completion_tokens": 5, "total_tokens": 8}
    provider, _ = provider_with([completion("hello", usage=usage, reasoning_content="thinking")])
    result = complete(provider, "m", MESSAGES, temperature=0)
    assert (result.text, result.provider, result.model) == ("hello", "openrouter", "m")
    assert result.finish_reason == "stop"
    assert result.usage == usage
    assert result.reasoning_content == "thinking"
    assert result.response.choices[0].message.content == "hello"


def test_complete_sends_headers_timeout_and_body():
    provider, transport = provider_with([completion("ok")])
    complete(provider, "m", MESSAGES, max_tokens=10)
    [call] = transport.calls
    assert call["url"] == "https://openrouter.ai/api/v1/chat/completions"
    assert call["headers"]["authorization"] == "Bearer k"
    assert call["headers"]["x-title"] == "app"
    assert call["timeout"] == 120
    assert call["json"] == {"model": "m", "messages": MESSAGES, "a": 1, "max_tokens": 10}


def test_caller_extra_body_merges_over_provider_extra_body():
    provider, transport = provider_with([completion("ok")])
    complete(provider, "m", MESSAGES, extra_body={"a": 2, "b": 3})
    body = transport.calls[0]["json"]
    assert (body["a"], body["b"]) == (2, 3)


def test_none_content_becomes_empty_text():
    provider, _ = provider_with([completion(None, "length")])
    result = complete(provider, "m", MESSAGES)
    assert result.text == ""
    assert result.finish_reason == "length"


@pytest.mark.parametrize(
    "response",
    [
        ScriptedResponse(200, text="<html>gateway</html>", headers={"content-type": "text/html"}),
        ScriptedResponse(200, payload={"choices": []}),
    ],
)
def test_malformed_200_raises_transient_provider_error(response):
    provider, _ = provider_with([response])
    with pytest.raises(ProviderError) as caught:
        complete(provider, "m", MESSAGES)
    assert caught.value.status_code == 200
    assert caught.value.transient


def test_http_error_keeps_status_headers_and_body():
    response = ScriptedResponse(429, text='{"error":"quota RESOURCE_EXHAUSTED"}', headers={"Retry-After": "3"})
    provider, _ = provider_with([response])
    with pytest.raises(ProviderError) as caught:
        complete(provider, "m", MESSAGES)
    error = caught.value
    assert error.status_code == 429
    assert error.headers["retry-after"] == "3"
    assert "429" in str(error) and "RESOURCE_EXHAUSTED" in str(error)


@pytest.mark.parametrize("outcome", ["timeout", "conn"])
def test_network_error_is_transient_without_status(outcome):
    provider, _ = provider_with([outcome])
    with pytest.raises(ProviderError) as caught:
        complete(provider, "m", MESSAGES)
    assert caught.value.status_code is None
    assert caught.value.transient


def test_sdk_retries_are_off_unless_configured():
    provider, transport = provider_with([ScriptedResponse(503, text="busy"), completion("ok")])
    with pytest.raises(ProviderError):
        complete(provider, "m", MESSAGES)
    assert len(transport.calls) == 1


@pytest.mark.parametrize("status,transient", [(400, False), (404, False), (401, False), (408, True), (503, True)])
def test_transient_classification(status, transient):
    assert ProviderError("x", status).transient is transient


def test_streaming_passes_the_sdk_stream_through():
    lines = [
        'data: {"id":"c","object":"chat.completion.chunk","created":0,"model":"m","choices":[{"index":0,"delta":{"content":"Hel"}}]}',
        'data: {"id":"c","object":"chat.completion.chunk","created":0,"model":"m","choices":[{"index":0,"delta":{"content":"lo"},"finish_reason":"stop"}]}',
        "data: [DONE]",
    ]
    stream = ScriptedResponse(200, text="\n\n".join(lines) + "\n\n", headers={"content-type": "text/event-stream"})
    provider, transport = provider_with([stream], stream=True)
    result = complete(provider, "m", MESSAGES)
    assert result.text is None
    assert "".join(chunk.choices[0].delta.content or "" for chunk in result.response) == "Hello"
    assert transport.calls[0]["json"]["stream"] is True


def test_keyless_provider_sends_no_authorization_header():
    transport = ScriptedTransport([completion("ok")])
    provider = scripted_provider({**KEYLESS_SPEC, "headers": {"X-Title": "app"}}, transport, env={})
    result = complete(provider, "m", MESSAGES, extra_headers={"X-Trace": "t"})
    [call] = transport.calls
    assert result.text == "ok"
    assert "authorization" not in call["headers"]
    assert (call["headers"]["x-title"], call["headers"]["x-trace"]) == ("app", "t")
    assert call["json"] == {"model": "m", "messages": MESSAGES}


def test_keyless_provider_sends_its_key_when_it_has_one():
    transport = ScriptedTransport([completion("ok")])
    provider = scripted_provider({**KEYLESS_SPEC, "api_key": "k"}, transport, env={})
    complete(provider, "m", MESSAGES)
    assert transport.calls[0]["headers"]["authorization"] == "Bearer k"


def test_registry_keyless_provider_sends_no_authorization_header():
    transport = ScriptedTransport([completion("ok")])
    provider = scripted_provider({"name": "kilocode"}, transport, env={})
    complete(provider, provider.model, MESSAGES)
    [call] = transport.calls
    assert call["url"] == "https://api.kilo.ai/api/gateway/chat/completions"
    assert "authorization" not in call["headers"]
