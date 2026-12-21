"""Local speech recognition with bounded input and timestamped segments."""
import json
import math
import os
import sys
from functools import lru_cache
from pathlib import Path

MAX_BYTES = 24 * 1024 * 1024
MAX_SECONDS = 1800
MAX_SEGMENTS = 4000


def validate_audio_duration(path: Path) -> None:
    """WebM from MediaRecorder may not declare duration; bound decoded samples."""
    import av

    with av.open(str(path)) as source:
        duration = source.duration
        if duration is not None and not 0 < duration / av.time_base <= MAX_SECONDS:
            raise ValueError("Unsupported audio duration")
        if not source.streams.audio:
            raise ValueError("Audio stream required")

        seconds = 0.0
        for frame in source.decode(audio=0):
            if frame.sample_rate <= 0 or frame.samples < 0:
                raise ValueError("Invalid audio frame")
            seconds += frame.samples / frame.sample_rate
            if seconds > MAX_SECONDS:
                raise ValueError("Unsupported audio duration")
        if seconds <= 0:
            raise ValueError("Empty audio")


@lru_cache(maxsize=1)
def load_model(model_path: Path):
    """The single-request ASR service reuses its model until restarted."""
    from faster_whisper import WhisperModel

    return WhisperModel(
        str(model_path),
        device="cpu",
        compute_type="int8",
        cpu_threads=2,
        num_workers=1,
        local_files_only=True,
    )


def transcribe(path: Path, model_path: Path) -> dict:
    if not path.is_file() or not 0 < path.stat().st_size <= MAX_BYTES:
        raise ValueError("Invalid audio size")
    if not model_path.is_dir():
        raise ValueError("Local model required")

    validate_audio_duration(path)
    model = load_model(model_path)
    language = os.environ.get("ASR_LANGUAGE", "pt").strip().lower()
    segments, info = model.transcribe(str(path), beam_size=3,
                                      language=None if language == "auto" else language,
                                      vad_filter=True, condition_on_previous_text=False)
    output = []
    for segment in segments:
        if len(output) >= MAX_SEGMENTS:
            raise ValueError("Segment limit exceeded")
        if not math.isfinite(segment.start) or not math.isfinite(segment.end):
            raise ValueError("Invalid timestamp")
        start = max(0, round(segment.start * 1000))
        end = round(segment.end * 1000)
        body = segment.text.strip()
        if body and end > start:
            output.append({"ordinal": len(output), "startMs": start,
                           "endMs": end, "body": body})
    return {"schemaVersion": 1, "engine": "faster-whisper",
            "language": info.language, "segments": output}


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: speech.py AUDIO LOCAL_MODEL")
    try:
        print(json.dumps(transcribe(Path(sys.argv[1]), Path(sys.argv[2])),
                         ensure_ascii=False))
    except Exception as error:
        print(type(error).__name__, file=sys.stderr)
        raise SystemExit(1)
