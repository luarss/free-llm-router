import pytest

from tollfree import AllProvidersFailed, Cooldowns, chat, chat_json
from fakes import ScriptedTransport, completion, rate_limited, scripted_provider

LONG_WAIT = {"retry-after": "1723700"}
SHORT_WAIT = {"retry-after": "3"}


class FakeClock:
    def __init__(self):
        self.now = 1_800_000_000.0

    def __call__(self):
        return self.now


def two_model_provider(transport, api_key="k"):
    spec = {"name": "openrouter", "api_key": api_key, "models": ["first", "second"]}
    return scripted_provider(spec, transport)


def requested_models(transport):
    return [call["json"]["model"] for call in transport.calls]


def test_rate_limited_model_is_not_called_again_until_the_hint_passes():
    clock = FakeClock()
    cooldowns = Cooldowns(clock=clock)
    transport = ScriptedTransport([rate_limited(LONG_WAIT), completion("ok")])
    provider = two_model_provider(transport)

    first = chat("hi", providers=[provider], cooldowns=cooldowns, return_result=True)
    second = chat("hi", providers=[provider], cooldowns=cooldowns, return_result=True)

    assert requested_models(transport) == ["first", "second", "second"]
    assert first.model == second.model == "second"
    assert second.errors == ["openrouter/first: rate limited, retry in 1723700s"]

    clock.now += 1_723_701
    chat("hi", providers=[provider], cooldowns=cooldowns)
    assert requested_models(transport)[-1] == "first"


def test_hint_beyond_the_cap_is_not_waited_out():
    sleeps = []
    transport = ScriptedTransport([rate_limited(LONG_WAIT), completion("ok")])
    provider = two_model_provider(transport)
    chat("hi", providers=[provider], cooldowns=Cooldowns(), rate_limit_retries=4, attempts=3, sleep=sleeps.append)
    assert sleeps == []
    assert requested_models(transport) == ["first", "second"]


def test_hint_within_the_cap_is_waited_out_without_a_cooldown():
    sleeps = []
    cooldowns = Cooldowns()
    transport = ScriptedTransport([rate_limited(SHORT_WAIT), completion("ok")])
    provider = two_model_provider(transport)
    chat("hi", providers=[provider], cooldowns=cooldowns, rate_limit_retries=1, sleep=sleeps.append)
    assert sleeps == [3]
    assert requested_models(transport) == ["first", "first"]
    assert cooldowns.remaining(provider, "first") == 0


def test_short_hint_starts_a_cooldown_when_retries_are_off():
    cooldowns = Cooldowns()
    transport = ScriptedTransport([rate_limited(SHORT_WAIT), completion("ok")])
    provider = two_model_provider(transport)
    chat("hi", providers=[provider], cooldowns=cooldowns)
    assert 0 < cooldowns.remaining(provider, "first") <= 3
    assert cooldowns.remaining(provider, "second") == 0


def test_rate_limit_without_a_hint_starts_no_cooldown():
    cooldowns = Cooldowns()
    transport = ScriptedTransport([rate_limited(), completion("ok")])
    provider = two_model_provider(transport)
    chat("hi", providers=[provider], cooldowns=cooldowns)
    assert cooldowns.remaining(provider, "first") == 0


def test_cooldown_is_per_api_key():
    cooldowns = Cooldowns()
    transport = ScriptedTransport([rate_limited(LONG_WAIT), completion("ok")])
    chat("hi", providers=[two_model_provider(transport, api_key="one")], cooldowns=cooldowns)
    chat("hi", providers=[two_model_provider(transport, api_key="two")], cooldowns=cooldowns)
    assert requested_models(transport) == ["first", "second", "first"]


def test_every_model_cooling_down_fails_without_a_request():
    cooldowns = Cooldowns()
    transport = ScriptedTransport([rate_limited(LONG_WAIT)])
    provider = two_model_provider(transport)
    with pytest.raises(AllProvidersFailed):
        chat("hi", providers=[provider], cooldowns=cooldowns)
    with pytest.raises(AllProvidersFailed) as raised:
        chat("hi", providers=[provider], cooldowns=cooldowns)
    assert len(transport.calls) == 2
    assert all("rate limited, retry in" in error for error in raised.value.errors)


def test_chat_json_skips_a_cooling_model():
    cooldowns = Cooldowns()
    transport = ScriptedTransport([rate_limited(LONG_WAIT), completion('{"ok":true}')])
    provider = two_model_provider(transport)
    sleeps = []
    result = chat_json([provider], "s", "u", parse=lambda raw: raw, cooldowns=cooldowns, sleep=sleeps.append, log=lambda message: None)
    assert result.model == "second"
    assert sleeps == []
    chat_json([provider], "s", "u", parse=lambda raw: raw, cooldowns=cooldowns, log=lambda message: None)
    assert requested_models(transport) == ["first", "second", "second"]
