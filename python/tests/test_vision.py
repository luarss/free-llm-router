import pytest

from tollfree import PROVIDERS, AllProvidersFailed, chat
from tollfree.vision import has_image
from fakes import ScriptedTransport, completion, scripted_provider

IMAGE_PART = {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}}
IMAGE_MESSAGES = [{"role": "user", "content": [{"type": "text", "text": "what is this?"}, IMAGE_PART]}]
TEXT_MESSAGES = [{"role": "user", "content": "hi"}]


def run_chat(specs, messages):
    transport = ScriptedTransport([completion("ok")])
    chain = [scripted_provider({"api_key": "k", **spec}, transport) for spec in specs]
    result = chat(messages=messages, providers=chain, return_result=True)
    return result, [call["json"]["model"] for call in transport.calls]


@pytest.mark.parametrize(
    "messages, expected",
    [
        (TEXT_MESSAGES, False),
        ([{"role": "user", "content": [{"type": "text", "text": "hi"}]}], False),
        (IMAGE_MESSAGES, True),
        ([*TEXT_MESSAGES, *IMAGE_MESSAGES], True),
        ([{"role": "assistant", "content": None}], False),
    ],
)
def test_has_image(messages, expected):
    assert has_image(messages) is expected


def test_registry_vision_models_are_configured_models():
    for entry in PROVIDERS:
        assert set(entry.get("vision_models", ())) <= set(entry["models"]), entry["name"]


def test_image_request_skips_text_only_provider():
    result, models = run_chat([{"name": "groq"}, {"name": "google"}], IMAGE_MESSAGES)
    assert (result.provider, result.model) == ("google", "gemini-3.6-flash")
    assert models == ["gemini-3.6-flash"]
    assert result.errors == ["groq/*: no vision model"]


def test_image_request_only_tries_vision_models_within_a_provider():
    result, models = run_chat([{"name": "zai"}], IMAGE_MESSAGES)
    assert models == ["glm-4.6v-flash"]
    assert result.model == "glm-4.6v-flash"


def test_text_request_keeps_the_full_model_order():
    result, models = run_chat([{"name": "zai"}], TEXT_MESSAGES)
    assert models == ["glm-4.7-flash"]


def test_model_outside_the_registry_is_assumed_to_take_images():
    result, models = run_chat([{"name": "groq", "model": "some-new-vision-model"}], IMAGE_MESSAGES)
    assert models == ["some-new-vision-model"]


def test_unknown_provider_is_assumed_to_take_images():
    spec = {"name": "selfhosted", "base_url": "https://llm.example/v1", "model": "local-vlm"}
    result, models = run_chat([spec], IMAGE_MESSAGES)
    assert models == ["local-vlm"]


def test_spec_vision_models_override_the_registry():
    result, models = run_chat([{"name": "groq", "vision_models": ["openai/gpt-oss-20b"]}], IMAGE_MESSAGES)
    assert models == ["openai/gpt-oss-20b"]


def test_image_request_fails_when_no_provider_has_a_vision_model():
    with pytest.raises(AllProvidersFailed) as raised:
        run_chat([{"name": "groq"}], IMAGE_MESSAGES)
    assert raised.value.errors == ["groq/*: no vision model"]
