import time
from email.utils import parsedate_to_datetime

RATE_LIMIT_BASE_SECONDS = 15.0
RATE_LIMIT_CAP_SECONDS = 65.0
EPOCH_MILLISECONDS_THRESHOLD = 1e12


def _to_float(value):
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _http_date_seconds(value):
    try:
        return parsedate_to_datetime(value).timestamp()
    except (TypeError, ValueError, IndexError):
        return None


def _retry_after_seconds(retry_after, now):
    seconds = _to_float(retry_after)
    if seconds is not None:
        return max(0.0, seconds)
    moment = _http_date_seconds(retry_after)
    if moment is not None:
        return max(0.0, moment - now)
    return None


def _reset_seconds(reset, now):
    epoch = reset if reset < EPOCH_MILLISECONDS_THRESHOLD else reset / 1000
    return max(0.0, epoch - now)


def hinted_wait(headers, now):
    retry_after = headers.get("retry-after")
    if retry_after is not None:
        seconds = _retry_after_seconds(retry_after, now)
        if seconds is not None:
            return seconds
    reset = _to_float(headers.get("x-ratelimit-reset"))
    if reset is not None and reset > 0:
        return _reset_seconds(reset, now)
    return None


def _is_rate_limit(error):
    return getattr(error, "status_code", None) == 429


def rate_limit_hint(error, now=None):
    if not _is_rate_limit(error):
        return None
    headers = getattr(error, "headers", None) or {}
    return hinted_wait(headers, time.time() if now is None else now)


def rate_limit_wait(error, attempt, now=None, cap=RATE_LIMIT_CAP_SECONDS):
    if not _is_rate_limit(error):
        return None
    hinted = rate_limit_hint(error, now)
    backoff = RATE_LIMIT_BASE_SECONDS * 2 ** (attempt - 1)
    return min(cap, backoff if hinted is None else hinted)
