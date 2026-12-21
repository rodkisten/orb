"""Private HTTP transport for local speech recognition."""
import hmac
import json
import os
import tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

from speech import MAX_BYTES, transcribe

TOKEN = os.environ.get("ASR_SERVICE_TOKEN", "")
MODEL_PATH = Path(os.environ.get("ASR_MODEL_PATH", "/models/whisper"))
MAX_RESULT_BYTES = 512_000
FORMATS = {
    "audio/webm": ".webm",
    "audio/mp4": ".m4a",
    "audio/ogg": ".ogg",
    "audio/mpeg": ".mp3",
    "audio/wav": ".wav",
    "audio/aac": ".aac",
}


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def log_message(self, _format, *_args):
        # Never log private request paths, credentials or speech content.
        pass

    def reply(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        if len(body) > MAX_RESULT_BYTES:
            status = 422
            body = b'{"error":"result_too_large"}'
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != "/health":
            return self.reply(404, {"error": "not_found"})
        ready = MODEL_PATH.is_dir()
        self.reply(200 if ready else 503, {"ok": ready})

    def do_POST(self):
        if self.path != "/v1/transcribe":
            return self.reply(404, {"error": "not_found"})
        if len(TOKEN) < 32 or not hmac.compare_digest(
            self.headers.get("Authorization", "").encode("utf-8"),
            ("Bearer " + TOKEN).encode("utf-8")
        ):
            return self.reply(401, {"error": "unauthorized"})
        content_type = self.headers.get("Content-Type", "").split(";", 1)[0]
        suffix = FORMATS.get(content_type.strip().lower())
        if not suffix:
            return self.reply(415, {"error": "unsupported_type"})
        if self.headers.get("Transfer-Encoding"):
            return self.reply(400, {"error": "unsupported_transfer_encoding"})
        lengths = self.headers.get_all("Content-Length", [])
        try:
            length = int(lengths[0]) if len(lengths) == 1 else 0
        except ValueError:
            length = 0
        if not 0 < length <= MAX_BYTES:
            return self.reply(413, {"error": "invalid_length"})
        if not MODEL_PATH.is_dir():
            return self.reply(503, {"error": "model_unavailable"})
        try:
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / ("audio" + suffix)
                with path.open("wb") as target:
                    remaining = length
                    while remaining:
                        chunk = self.rfile.read(min(remaining, 65536))
                        if not chunk:
                            return self.reply(400, {"error": "incomplete_body"})
                        target.write(chunk)
                        remaining -= len(chunk)
                result = transcribe(path, MODEL_PATH)
        except (TimeoutError, ConnectionError):
            return self.reply(408, {"error": "upload_timeout"})
        except ValueError:
            return self.reply(422, {"error": "invalid_audio"})
        except Exception:
            return self.reply(503, {"error": "transcription_unavailable"})
        self.reply(200, result)


if __name__ == "__main__":
    if len(TOKEN) < 32:
        raise SystemExit("ASR_SERVICE_TOKEN must contain at least 32 characters")
    # A single inference at a time bounds CPU and memory on the VPS.
    HTTPServer(("0.0.0.0", 8080), Handler).serve_forever()
