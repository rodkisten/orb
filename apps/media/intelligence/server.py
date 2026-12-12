"""Private, bounded OCR HTTP transport."""
import hmac
import json
import os
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from worker import MAX_BYTES, recognize
from observability import initialize, report

TOKEN = os.environ.get("OCR_SERVICE_TOKEN", "")
FORMATS = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}

class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def reply(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.reply(200 if self.path == "/health" else 404,
                   {"ok": self.path == "/health"})

    def do_POST(self):
        if self.path != "/v1/ocr":
            return self.reply(404, {"error": "not_found"})
        if not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + TOKEN):
            return self.reply(401, {"error": "unauthorized"})
        suffix = FORMATS.get(self.headers.get("Content-Type", ""))
        if not suffix:
            return self.reply(415, {"error": "unsupported_type"})
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            length = 0
        if not 0 < length <= MAX_BYTES:
            return self.reply(413, {"error": "invalid_length"})
        try:
            data = self.rfile.read(length)
            if len(data) != length:
                return self.reply(400, {"error": "incomplete_body"})
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / ("image" + suffix)
                path.write_bytes(data)
                result = recognize(path)
            self.reply(200, result)
        except Exception:
            report("recognition")
            self.reply(422, {"error": "recognition_failed"})

if __name__ == "__main__":
    initialize("orb-media-ocr", "RUSTRAK_OCR_DSN")
    if len(TOKEN) < 32:
        report("startup", flush=True)
        raise SystemExit("OCR_SERVICE_TOKEN must contain at least 32 characters")
    HTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
