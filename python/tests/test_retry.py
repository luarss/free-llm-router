from email.utils import formatdate

from tollfree import ProviderError, rate_limit_wait

NOW = 1_800_000_000.0


def rate_limit_error(headers=None):
    return ProviderError("HTTP 429", 429, headers or {})


def test_ignores_non_rate_limit_errors():
    assert rate_limit_wait(ProviderError("HTTP 500", 500), 1) is None
    assert rate_limit_wait(ValueError("boom"), 1) is None


def test_retry_after_seconds():
    assert rate_limit_wait(rate_limit_error({"Retry-After": "7"}), 1) == 7


def test_retry_after_http_date():
    headers = {"retry-after": formatdate(NOW + 30, usegmt=True)}
    assert rate_limit_wait(rate_limit_error(headers), 1, now=NOW) == 30


def test_ratelimit_reset_epoch_seconds():
    headers = {"x-ratelimit-reset": str(int(NOW + 12))}
    assert rate_limit_wait(rate_limit_error(headers), 1, now=NOW) == 12


def test_ratelimit_reset_epoch_milliseconds():
    headers = {"x-ratelimit-reset": str(int((NOW + 12) * 1000))}
    assert rate_limit_wait(rate_limit_error(headers), 1, now=NOW) == 12


def test_exponential_backoff_is_capped():
    assert rate_limit_wait(rate_limit_error(), 1) == 15
    assert rate_limit_wait(rate_limit_error(), 2) == 30
    assert rate_limit_wait(rate_limit_error(), 5) == 65
    assert rate_limit_wait(rate_limit_error(), 5, cap=20) == 20


def test_hinted_wait_is_capped():
    assert rate_limit_wait(rate_limit_error({"retry-after": "600"}), 1) == 65
