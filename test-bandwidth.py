from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os, threading, tempfile, time
from pathlib import Path
import rack_bandwidth

payload = bytes(range(256)) * 1024

class File(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(206)
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *args):
        pass

with tempfile.TemporaryDirectory() as folder:
    rate = Path(folder) / "limit"
    rate.write_text("131072")
    os.environ.update(RACK_RATE_FILE=str(rate), HF_HOME=folder, NO_PROXY="127.0.0.1")
    rack_bandwidth.install()
    from huggingface_hub import get_session, constants
    assert constants.HF_HUB_DISABLE_XET
    with ThreadingHTTPServer(("127.0.0.1", 0), File) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        client = get_session()
        start = time.monotonic()
        response = client.get("http://127.0.0.1:%d/file" % server.server_port)
        elapsed = time.monotonic() - start
        assert response.content == payload and elapsed >= 1.7, elapsed
        print("Hub range response intact and paced in %.2fs" % elapsed)
        server.shutdown()
