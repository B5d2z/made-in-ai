import json
import hmac
import math
import threading
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class LocalServer(ThreadingHTTPServer):
    def __init__(self, *args, **kwargs):
        self.slots = threading.BoundedSemaphore(12)
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()


def make_handler(generate, token):
    generating = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        timeout = 15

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

        def _reject(self, code, message):
            # Consume small pending bodies so Winsock can deliver the HTTP error before close.
            length = self.headers.get("Content-Length", "")
            if length.isascii() and length.isdigit() and len(length) <= 5 and int(length) <= 16384:
                self.connection.settimeout(0.5)
                try:
                    self.rfile.read(int(length))
                except OSError:
                    pass
            self._send(code, {"error": message})

        def do_POST(self):
            if self.path.split("?", 1)[0] != "/generate":
                self._send(404, {"error": "not found"})
                return
            if self.headers.get("Origin") is not None or self.headers.get("Host") != f"127.0.0.1:{self.server.server_port}":
                self._reject(403, "local clients only")
                return
            auth = self.headers.get("Authorization", "").encode()
            if not token or not hmac.compare_digest(auth, ("Bearer " + token).encode()):
                self._reject(401, "session token required")
                return
            if self.headers.get_content_type() != "application/json":
                self._reject(415, "expected application/json")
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
                if not isinstance(payload, dict):
                    raise ValueError()
                text, directory = payload.get("text"), payload.get("dir")
                limit, temp = payload.get("max", 80), payload.get("temperature", 0.7)
                if type(limit) is not int or not 1 <= limit <= 4096:
                    self._send(400, {"error": "max must be an integer between 1 and 4096"})
                    return
                if type(temp) not in (int, float) or not 0 <= temp <= 2 or not math.isfinite(temp):
                    self._send(400, {"error": "temperature must be between 0 and 2"})
                    return
                if not (isinstance(text, str) and text.strip() and isinstance(directory, str) and directory.strip()):
                    self._send(400, {"error": "text and dir are required"})
                    return
                if not generating.acquire(blocking=False):
                    self._send(429, {"error": "model busy, retry later"})
                    return
                try:
                    reply = generate(directory, text, payload)
                finally:
                    generating.release()
                self._send(200, {"reply": reply})
            except (ValueError, TypeError, AttributeError):
                self._send(400, {"error": "invalid request or model"})
            except Exception:
                self._send(500, {"error": "generation failed"})

    return Handler


def serve_local_api(generate, host="127.0.0.1", port=8765):
    token = os.environ.pop("MIA_API_TOKEN")
    server = LocalServer((host, int(port)), make_handler(generate, token))
    print("MIA_API_READY", flush=True)
    server.serve_forever()
