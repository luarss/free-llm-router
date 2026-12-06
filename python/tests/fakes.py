import json

import requests


class ScriptedResponse:
    def __init__(self, status=200, payload=None, headers=None, text=None, lines=None):
        self.status_code = status
        self._payload = payload
        self.headers = headers or {}
        self.text = text if text is not None else json.dumps(payload)
        self._lines = lines or []

    def json(self):
        if self._payload is None:
            raise ValueError("no json body")
        return self._payload

    def iter_lines(self):
        return iter(self._lines)


def completion(content, finish_reason="stop", usage=None, reasoning_content=None):
    message = {"role": "assistant", "content": content}
    if reasoning_content is not None:
        message["reasoning_content"] = reasoning_content
    return ScriptedResponse(
        payload={
            "model": "served-model",
            "choices": [{"message": message, "finish_reason": finish_reason}],
            "usage": usage,
        }
    )


def rate_limited(headers=None):
    return ScriptedResponse(429, text='{"error":"rate limited"}', headers=headers or {})


class ScriptedTransport:
    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.calls = []

    def __call__(self, url, headers=None, json=None, timeout=None, stream=False):
        self.calls.append({"url": url, "headers": headers, "json": json, "timeout": timeout, "stream": stream})
        outcome = self.outcomes.pop(0) if len(self.outcomes) > 1 else self.outcomes[0]
        if outcome == "timeout":
            raise requests.Timeout("simulated timeout")
        return outcome
