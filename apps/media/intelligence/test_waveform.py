import unittest
from waveform import summarize, RATE, BINS


class WaveformTests(unittest.TestCase):
    def test_silence(self):
        result = summarize([0.0] * 100, RATE)
        self.assertEqual(result["durationMs"], 1000)
        self.assertEqual(result["peaks"], [0] * BINS)

    def test_impulse(self):
        result = summarize([0.0, 1.0, 0.0], 240)
        self.assertEqual(max(result["peaks"]), 255)
        self.assertEqual(min(result["peaks"]), 0)

    def test_empty(self):
        with self.assertRaises(ValueError):
            summarize([], 0)


if __name__ == "__main__":
    unittest.main()
