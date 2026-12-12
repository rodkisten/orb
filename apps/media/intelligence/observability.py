"""Error-only reporting. Never export media, paths, request data or exception text."""
import os
import re
import time
from urllib.parse import urlsplit

_sdk = None
_window = 0.0
_count = 0


def valid_dsn(value):
    try:
        url = urlsplit(value)
        return (url.scheme == "https" and url.hostname == "errors.migos.club"
                and url.port in (None, 443) and url.password is None
                and re.fullmatch(r"[a-zA-Z0-9]{12,64}", url.username or "")
                and re.fullmatch(r"/\d+", url.path) and not url.query and not url.fragment)
    except (TypeError, ValueError):
        return False


def initialize(service, key):
    global _sdk
    dsn = os.getenv(key) or os.getenv("RUSTRAK_DSN")
    if not dsn or not valid_dsn(dsn):
        return
    try:
        import sentry_sdk
        def sanitize(event, hint):
            global _window, _count
            now = time.monotonic()
            if now - _window >= 60:
                _window, _count = now, 0
            if _count >= 12:
                return None
            _count += 1
            source = event.get("tags", {}).get("source", "uncaught")
            if source not in ("recognition", "transcription", "startup"):
                source = "uncaught"
            safe = {k: event[k] for k in ("event_id", "timestamp", "platform") if k in event}
            safe.update(level="error", environment="production", fingerprint=[service, source],
                        tags={"service": service, "runtime": "python", "source": source},
                        exception={"values": [{"type": "ServiceError", "value": source}]})
            sha = os.getenv("ORB_RELEASE_SHA", "")
            if re.fullmatch(r"[a-fA-F0-9]{40}", sha):
                safe["release"] = sha
            return safe
        sentry_sdk.init(dsn=dsn, default_integrations=False, send_default_pii=False,
                        traces_sample_rate=0, send_client_reports=False, before_send=sanitize)
        _sdk = sentry_sdk
    except Exception:
        pass


def report(source, flush=False):
    if _sdk is None:
        return
    try:
        with _sdk.new_scope() as scope:
            scope.set_tag("source", source)
            _sdk.capture_exception(RuntimeError(source))
        if flush:
            _sdk.flush(timeout=2)
    except Exception:
        pass
