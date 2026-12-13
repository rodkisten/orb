"""Extract real waveform peaks from local audio, without browser decoding."""
import json
import math
import sys
from pathlib import Path

RATE = 8000
MAX_SECONDS = 1800
MAX_BYTES = 24 * 1024 * 1024
WINDOW = 80
BINS = 1024


def summarize(windows, samples):
    if not samples or not windows:
        raise ValueError("Empty audio")
    peaks = []
    for i in range(BINS):
        start = i * len(windows) // BINS
        end = max(start + 1, (i + 1) * len(windows) // BINS)
        peaks.append(round(255 * min(1, max(windows[start:end]))))
    return {"schemaVersion": 1, "durationMs": round(samples * 1000 / RATE),
            "sampleRate": RATE, "peaks": peaks}


def extract(path: Path):
    if not path.is_file() or not 0 < path.stat().st_size <= MAX_BYTES:
        raise ValueError("Invalid audio size")
    import av
    windows = []
    samples = count = 0
    peak = 0.0
    resampler = av.AudioResampler(format="flt", layout="mono", rate=RATE)

    def consume(frame):
        nonlocal samples, count, peak
        for value in frame.to_ndarray().ravel():
            samples += 1
            if samples > RATE * MAX_SECONDS:
                raise ValueError("Audio duration limit exceeded")
            if not math.isfinite(value):
                raise ValueError("Invalid PCM")
            peak = max(peak, abs(float(value)))
            count += 1
            if count == WINDOW:
                windows.append(peak)
                count = 0
                peak = 0.0

    with av.open(str(path)) as source:
        if not source.streams.audio:
            raise ValueError("Audio stream required")
        for frame in source.decode(audio=0):
            for converted in resampler.resample(frame):
                consume(converted)
        for converted in resampler.resample(None):
            consume(converted)
    if count:
        windows.append(peak)
    return summarize(windows, samples)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: waveform.py AUDIO")
    try:
        print(json.dumps(extract(Path(sys.argv[1]))))
    except Exception as error:
        print(type(error).__name__, file=sys.stderr)
        raise SystemExit(1)
