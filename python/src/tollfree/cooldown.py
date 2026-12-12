import time


def _slot(provider, model):
    return (provider.base_url, provider.api_key, model)


class Cooldowns:
    def __init__(self, clock=time.time):
        self._clock = clock
        self._ready_at = {}

    def start(self, provider, model, seconds):
        self._ready_at[_slot(provider, model)] = self._clock() + seconds

    def remaining(self, provider, model):
        ready_at = self._ready_at.get(_slot(provider, model))
        if ready_at is None:
            return 0.0
        remaining = ready_at - self._clock()
        if remaining <= 0:
            self._ready_at.pop(_slot(provider, model), None)
            return 0.0
        return remaining

    def clear(self):
        self._ready_at.clear()


DEFAULT_COOLDOWNS = Cooldowns()
