import threading
import unittest
from http.client import HTTPConnection
from http.server import HTTPServer
from unittest.mock import patch

import server


class WaveformHTTPTests(unittest.TestCase):
    def setUp(self):
        self.token = patch.object(server, "TOKEN", "test-token")
        self.token.start()
        self.addCleanup(self.token.stop)
        self.http = HTTPServer(("127.0.0.1", 0), server.Handler)
        self.thread = threading.Thread(target=self.http.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.http.server_close)
        self.addCleanup(self.http.shutdown)

    def request(self, mime="audio/webm", token="test-token"):
        connection = HTTPConnection("127.0.0.1", self.http.server_port, timeout=3)
        try:
            connection.request("POST", "/v1/waveform", b"audio", {
                "Authorization": "Bearer " + token, "Content-Type": mime,
            })
            response = connection.getresponse()
            return response.status, response.read()
        finally:
            connection.close()

    def test_authentication(self):
        self.assertEqual(self.request(token="wrong")[0], 401)

    def test_reject_image(self):
        self.assertEqual(self.request(mime="image/png")[0], 415)

    def test_extract(self):
        with patch.object(server, "extract", return_value={"peaks": [0]}) as extract:
            self.assertEqual(self.request(mime="audio/webm; codecs=opus")[0], 200)
            extract.assert_called_once()

    def test_invalid_audio(self):
        with patch.object(server, "extract", side_effect=ValueError):
            self.assertEqual(self.request()[0], 422)
