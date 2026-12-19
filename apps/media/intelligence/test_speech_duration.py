"""Exercise the decoder's limits without installing a real speech model."""
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from speech import MAX_SECONDS, validate_audio_duration


class SpeechDurationTests(unittest.TestCase):
    def source(self, frames, duration=None):
        source = MagicMock()
        source.duration = duration
        source.streams.audio = [object()]
        source.decode.return_value = iter(frames)
        source.__enter__.return_value = source
        av = SimpleNamespace(open=lambda _: source, time_base=1_000_000)
        return patch.dict(sys.modules, {"av": av})

    def test_missing_duration_is_accepted_for_short_recorder_audio(self):
        frames = [SimpleNamespace(samples=48000, sample_rate=48000)]
        with self.source(frames):
            validate_audio_duration(Path("fixture.webm"))

    def test_missing_or_misleading_header_cannot_bypass_decoded_limit(self):
        frames = [
            SimpleNamespace(samples=48000 * MAX_SECONDS, sample_rate=48000),
            SimpleNamespace(samples=48000, sample_rate=48000),
        ]
        for duration in (None, 1_000_000):
            with self.subTest(duration=duration), self.source(frames, duration):
                with self.assertRaisesRegex(ValueError, "Unsupported audio duration"):
                    validate_audio_duration(Path("fixture.webm"))

    def test_empty_decoded_audio_is_rejected(self):
        with self.source([]):
            with self.assertRaisesRegex(ValueError, "Empty audio"):
                validate_audio_duration(Path("fixture.webm"))


if __name__ == "__main__":
    unittest.main()
