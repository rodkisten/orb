import json
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from http.server import HTTPServer
from pathlib import Path
from unittest.mock import patch

import speech_server


class SpeechHTTPTests(unittest.TestCase):
    def setUp(self):
        self.token = "t" * 32
        self.model = tempfile.TemporaryDirectory()
        self.addCleanup(self.model.cleanup)
        token = patch.object(speech_server, "TOKEN", self.token)
        model = patch.object(speech_server, "MODEL_PATH", Path(self.model.name))
        for item in (token, model):
            item.start()
            self.addCleanup(item.stop)
        self.http = HTTPServer(("127.0.0.1", 0), speech_server.Handler)
        thread = threading.Thread(target=self.http.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)

    def request(self, mime="audio/webm", token=None, body=b"audio", length=None):
        connection = HTTPConnection("127.0.0.1", self.http.server_port, timeout=3)
        headers = {
            "Authorization": "Bearer " + (self.token if token is None else token),
            "Content-Type": mime,
        }
        if length is not None:
            headers["Content-Length"] = str(length)
        try:
            connection.request("POST", "/v1/transcribe", body, headers)
            response = connection.getresponse()
            self.assertEqual(response.getheader("Cache-Control"), "no-store")
            return response.status, json.loads(response.read())
        finally:
            connection.close()

    def test_rejects_invalid_requests_before_recognition(self):
        with patch.object(speech_server, "transcribe") as recognize:
            self.assertEqual(self.request(token="wrong")[0], 401)
            self.assertEqual(self.request(mime="image/png")[0], 415)
            self.assertEqual(self.request(body=b"")[0], 413)
            self.assertEqual(self.request(length=speech_server.MAX_BYTES + 1)[0], 413)
            recognize.assert_not_called()

    def test_preserves_segments_and_removes_temporary_audio(self):
        payload = {
            "schemaVersion": 1,
            "engine": "faster-whisper",
            "language": "pt",
            "segments": [{"ordinal": 0, "startMs": 10, "endMs": 100, "body": "Olá"}],
        }
        paths = []

        def recognize(path, model):
            paths.append(path)
            self.assertEqual(path.read_bytes(), b"audio")
            self.assertEqual(model, Path(self.model.name))
            return payload

        with patch.object(speech_server, "transcribe", side_effect=recognize):
            self.assertEqual(self.request(mime="audio/webm; codecs=opus"), (200, payload))
        self.assertFalse(paths[0].exists())

    def test_failure_and_result_limits(self):
        with patch.object(speech_server, "transcribe", side_effect=ValueError):
            self.assertEqual(self.request()[0], 422)
        with patch.object(speech_server, "transcribe", side_effect=RuntimeError):
            self.assertEqual(self.request()[0], 503)
        with patch.object(speech_server, "transcribe", return_value={"text": "a" * 512001}):
            self.assertEqual(self.request(), (422, {"error": "result_too_large"}))

    def test_missing_model(self):
        with patch.object(speech_server, "MODEL_PATH", Path(self.model.name) / "missing"):
            self.assertEqual(self.request()[0], 503)
