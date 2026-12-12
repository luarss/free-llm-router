import json

try:
    import httpx2 as httpx
except ImportError:
    import httpx

from tollfree import resolve_provider


class ScriptedResponse:
    def __init__(self, status=200, payload=None, headers=None, text=None):
        self.status_code = status
        self.payload = payload
        self.headers = headers or {}
        self.text = text if text is not None else json.dumps(payload)

    def to_httpx(self, request):
        headers = {"content-type": "application/json", **self.headers}
        return httpx.Response(self.status_code, headers=headers, text=self.text, request=request)


def completion(content, finish_reason="stop", usage=None, reasoning_content=None):
    message = {"role": "assistant", "content": content}
    if reasoning_content is not None:
        message["reasoning_content"] = reasoning_content
    payload = {
        "id": "cmpl",
        "object": "chat.completion",
        "created": 0,
        "model": "served-model",
        "choices": [{"index": 0, "message": message, "finish_reason": finish_reason}],
    }
    if usage is not None:
        payload["usage"] = usage
    return ScriptedResponse(payload=payload)


def rate_limited(headers=None):
    return ScriptedResponse(429, text='{"error":"rate limited"}', headers=headers or {})


def _recorded_call(request):
    return {
        "url": str(request.url),
        "host": request.url.host.split(".")[0],
        "headers": request.headers,
        "json": json.loads(request.content or b"null"),
        "timeout": request.extensions.get("timeout", {}).get("read"),
    }


def _to_httpx(outcome, request):
    if outcome == "timeout":
        raise httpx.ReadTimeout("simulated timeout", request=request)
    if outcome == "conn":
        raise httpx.ConnectError("simulated connection drop", request=request)
    if isinstance(outcome, int):
        return ScriptedResponse(outcome, text=f'{{"error":"simulated HTTP {outcome}"}}').to_httpx(request)
    return outcome.to_httpx(request)


class ScriptedTransport:
    def __init__(self, outcomes):
        self.outcomes = list(outcomes)
        self.calls = []

    def next_outcome(self, request):
        return self.outcomes.pop(0) if len(self.outcomes) > 1 else self.outcomes[0]

    def handle(self, request):
        self.calls.append(_recorded_call(request))
        return _to_httpx(self.next_outcome(request), request)

    def http_client(self):
        return httpx.Client(transport=httpx.MockTransport(self.handle))

    @property
    def hosts(self):
        return [call["host"] for call in self.calls]


class RoutedTransport(ScriptedTransport):
    def __init__(self, outcomes_by_host):
        super().__init__([])
        self.outcomes_by_host = {host: list(queue) for host, queue in outcomes_by_host.items()}

    def next_outcome(self, request):
        queue = self.outcomes_by_host[request.url.host.split(".")[0]]
        return queue.pop(0) if len(queue) > 1 else queue[0]


def scripted_provider(spec, transport, env=None):
    return resolve_provider({**spec, "http_client": transport.http_client()}, env=env)
