import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def make_handler(generate):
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
            length = int(self.headers.get("Content-Length") or 0)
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
            except Exception as exc:
                self._send(500, {"error": str(exc) or exc.__class__.__name__})

    return Handler


def serve_local_api(generate, host="127.0.0.1", port=8765):
    server = ThreadingHTTPServer((host, int(port)), make_handler(generate))
    server.serve_forever()
