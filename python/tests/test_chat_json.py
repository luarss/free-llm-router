import json

from tollfree import chat, chat_json
from fakes import RoutedTransport, ScriptedResponse, ScriptedTransport, completion, rate_limited, scripted_provider


def provider(name, transport, models=("m",)):
    spec = {"name": name, "base_url": f"https://{name}.test/v1", "models": models, "api_key": "k"}
    return scripted_provider(spec, transport)


def parse_ok(raw):
    payload = json.loads(raw)
    return payload if payload.get("ok") else None


def route(responses_by_host):
    return RoutedTransport(responses_by_host)


def test_falls_through_truncated_and_failing_providers():
    transport = route(
        {
            "first": [completion('{"ok":true}', finish_reason="length")],
            "second": [ScriptedResponse(503, text="upstream")],
            "third": [completion('{"ok":true}')],
        }
    )
    logged = []
    result = chat_json(
        [provider("first", transport), provider("second", transport), provider("third", transport)],
        "s",
        "u",
        parse_ok,
        log=logged.append,
        sleep=lambda seconds: None,
    )
    assert result.value == {"ok": True}
    assert result.provider == "third"
    assert len(result.errors) == 2
    assert result.errors[0] == "first: response truncated (finish_reason=length)"
    assert logged == [" [first truncated, trying next]", " [second failed, trying next]"]


def test_empty_content_parses_as_empty_object_and_reports_failure():
    transport = ScriptedTransport([completion("")])
    result = chat_json([provider("only", transport)], "s", "u", parse_ok, log=lambda message: None)
    assert result.value is None
    assert result.provider == "none"
    assert "raw: {}" in result.errors[0]


def test_sends_json_mode_defaults_and_caller_params():
    transport = ScriptedTransport([completion('{"ok":true}')])
    chat_json([provider("only", transport)], "sys", "usr", parse_ok, max_tokens=4096)
    body = transport.calls[0]["json"]
    assert body["messages"] == [{"role": "system", "content": "sys"}, {"role": "user", "content": "usr"}]
    assert body["temperature"] == 0
    assert body["response_format"] == {"type": "json_object"}
    assert body["max_tokens"] == 4096


def test_retries_same_provider_up_to_attempts_with_linear_backoff():
    sleeps = []
    transport = ScriptedTransport([ScriptedResponse(500, text="boom"), completion('{"ok":true}')])
    result = chat_json(
        [provider("flaky", transport)], "s", "u", parse_ok, attempts=2, sleep=sleeps.append, log=print
    )
    assert result.value == {"ok": True}
    assert len(transport.calls) == 2
    assert sleeps == [0.5]


def test_parse_exception_counts_as_failure():
    transport = ScriptedTransport([completion("not json")])
    result = chat_json([provider("only", transport)], "s", "u", json.loads, log=lambda message: None)
    assert result.value is None
    assert result.errors[0].startswith("only: ")


def test_waits_out_rate_limit_and_retries_same_provider():
    sleeps = []
    transport = ScriptedTransport([rate_limited({"retry-after": "3"}), completion('{"ok":true}')])
    result = chat_json([provider("fake", transport)], "s", "u", parse_ok, sleep=sleeps.append)
    assert result.value == {"ok": True}
    assert result.provider == "fake"
    assert sleeps == [3]


def test_gives_up_after_rate_limit_budget():
    sleeps = []
    transport = ScriptedTransport([rate_limited()])
    result = chat_json(
        [provider("fake", transport)],
        "s",
        "u",
        parse_ok,
        sleep=sleeps.append,
        rate_limit_retries=2,
        log=lambda message: None,
    )
    assert result.value is None
    assert len(result.errors) == 3
    assert sleeps == [15, 30]


def test_does_not_wait_on_non_rate_limit_failures():
    sleeps = []
    transport = ScriptedTransport([ScriptedResponse(500, text="upstream")])
    result = chat_json(
        [provider("fake", transport)], "s", "u", parse_ok, sleep=sleeps.append, log=lambda message: None
    )
    assert result.value is None
    assert sleeps == []


def test_chat_with_custom_chain_returns_rich_result():
    usage = {"prompt_tokens": 1, "completion_tokens": 2}
    transport = route(
        {
            "primary": [ScriptedResponse(400, text="bad request")],
            "backup": [completion("hi", usage=usage, reasoning_content="r")],
        }
    )
    result = chat(
        "ping",
        providers=[provider("primary", transport, ("a", "b")), provider("backup", transport)],
        return_result=True,
    )
    assert (result.text, result.provider, result.model) == ("hi", "backup", "m")
    assert result.usage == usage
    assert result.reasoning_content == "r"
    assert result.errors == ["primary/a: HTTP 400: bad request", "primary/b: HTTP 400: bad request"]
    assert result.response.choices[0].message.content == "hi"
    assert transport.hosts == ["primary", "primary", "backup"]


def test_chat_retries_transient_errors():
    sleeps = []
    transport = route({"only": [ScriptedResponse(503, text="busy"), completion("ok")]})
    assert chat("ping", providers=[provider("only", transport)], attempts=3, sleep=sleeps.append) == "ok"
    assert sleeps == [0.5]


def test_chat_does_not_retry_client_errors():
    sleeps = []
    transport = route({"only": [ScriptedResponse(422, text="bad")], "next": [completion("ok")]})
    text = chat(
        "ping", providers=[provider("only", transport), provider("next", transport)], attempts=3, sleep=sleeps.append
    )
    assert text == "ok"
    assert transport.hosts == ["only", "next"]
    assert sleeps == []


def test_before_attempt_hook_can_skip_provider():
    seen = []

    def before_attempt(name, model):
        seen.append((name, model))
        return name != "exhausted"

    transport = route({"fresh": [completion("ok")]})
    result = chat(
        "ping",
        providers=[provider("exhausted", transport), provider("fresh", transport)],
        return_result=True,
        before_attempt=before_attempt,
    )
    assert result.provider == "fresh"
    assert seen == [("exhausted", "m"), ("fresh", "m")]
    assert transport.hosts == ["fresh"]


def test_after_attempt_hook_sees_each_outcome():
    seen = []
    transport = route({"flaky": [ScriptedResponse(503, text="busy")], "steady": [completion("ok")]})
    chat(
        "ping",
        providers=[provider("flaky", transport), provider("steady", transport)],
        after_attempt=lambda name, model, error: seen.append((name, model, error is None)),
    )
    assert seen == [("flaky", "m", False), ("steady", "m", True)]


def test_per_call_params_reach_the_sdk_request():
    transport = ScriptedTransport([completion("ok")])
    chat("ping", providers=[provider("only", transport)], temperature=0.4, max_tokens=7)
    body = transport.calls[0]["json"]
    assert (body["temperature"], body["max_tokens"], body["model"]) == (0.4, 7, "m")
