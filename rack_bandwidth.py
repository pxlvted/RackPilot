"""Pace Hub response bodies before the Hub buffers large download chunks."""
import os
import threading
import time

_lock = threading.Lock()
_next = _refresh = 0.0
_rate = 512 * 1024
_installed = False


def pace(size):
    global _next, _refresh, _rate
    with _lock:
        now = time.monotonic()
        if now >= _refresh:
            try:
                with open(os.environ["RACK_RATE_FILE"], encoding="ascii") as f:
                    _rate = max(65536, min(33554432, int(f.read(32))))
            except (OSError, ValueError, KeyError):
                _rate = 512 * 1024
            _refresh = now + 1
        start = max(now, _next)
        _next = start + size / _rate
    if start > now:
        time.sleep(start - now)


def install():
    global _installed
    if _installed or not os.environ.get("RACK_RATE_FILE"):
        return
    os.environ["HF_HUB_DISABLE_XET"] = "1"
    from huggingface_hub import set_client_factory
    from huggingface_hub.utils._http import default_client_factory, httpx

    class Paced(httpx.SyncByteStream):
        def __init__(self, stream):
            self.stream = stream

        def __iter__(self):
            for chunk in self.stream:
                for offset in range(0, len(chunk), 32768):
                    part = chunk[offset:offset + 32768]
                    pace(len(part))
                    yield part

        def close(self):
            self.stream.close()

    def limit(response):
        if response.request.method == "GET" and response.status_code in (200, 206):
            if not response.is_stream_consumed:
                response.stream = Paced(response.stream)

    def client():
        session = default_client_factory()
        session.event_hooks["response"].append(limit)
        return session

    set_client_factory(client)
    _installed = True
