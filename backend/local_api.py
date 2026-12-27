import json
import hmac
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def make_handler(generate, token):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def _send(self, code, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if self.path.split("?", 1)[0] == "/health":
                self._send(200, {"ok": True})
                return
            self._send(404, {"error": "not found"})

        def do_POST(self):
            if self.path.split("?", 1)[0] != "/generate":
                self._send(404, {"error": "not found"})
                return
            if self.headers.get("Origin") is not None or self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}":
                self._send(403, {"error": "local clients only"})
                return
            auth = self.headers.get("Authorization", "").encode()
            if not token or not hmac.compare_digest(auth, ("Bearer " + token).encode()):
                self._send(401, {"error": "session token required"})
                return
            if self.headers.get_content_type() != "application/json":
                self._send(415, {"error": "expected application/json"})
                return
            raw = self.headers.get("Content-Length", "")
            if not raw.isascii() or not raw.isdigit() or len(raw) > 9:
                self._send(400, {"error": "invalid length"})
                return
            length = int(raw)
            if length > 1_000_000:
                self._send(413, {"error": "payload too large"})
                return
            try:
                payload = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
                text = str(payload.get("text") or "")
                directory = str(payload.get("dir") or "")
                if not text or not directory:
                    self._send(400, {"error": "text and dir are required"})
                    return
                reply = generate(directory, text, payload)
                self._send(200, {"reply": reply})
            except (ValueError, TypeError, AttributeError):
                self._send(400, {"error": "invalid request or model"})
            except Exception:
                self._send(500, {"error": "generation failed"})

    return Handler


def serve_local_api(generate, host="127.0.0.1", port=8765):
    token = os.environ.pop("MIA_API_TOKEN")
    server = ThreadingHTTPServer((host, int(port)), make_handler(generate, token))
    print("MIA_API_READY", flush=True)
    server.serve_forever()
