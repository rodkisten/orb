"""Local speech recognition with bounded input and timestamped segments."""
import json
import math
import os
import sys
from pathlib import Path
from observability import initialize, report

MAX_BYTES = 24 * 1024 * 1024
MAX_SECONDS = 1800
MAX_SEGMENTS = 4000


def transcribe(path: Path, model_path: Path) -> dict:
    if not path.is_file() or not 0 < path.stat().st_size <= MAX_BYTES:
        raise ValueError("Invalid audio size")
    if not model_path.is_dir():
        raise ValueError("Local model required")

    import av
    from faster_whisper import WhisperModel

    with av.open(str(path)) as source:
        duration = source.duration
        if duration is None or not 0 < duration / av.time_base <= MAX_SECONDS:
            raise ValueError("Unsupported audio duration")
        if not source.streams.audio:
            raise ValueError("Audio stream required")

    model = WhisperModel(str(model_path), device="cpu", compute_type="int8",
                         cpu_threads=2, num_workers=1, local_files_only=True)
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
    initialize("orb-media-asr", "RUSTRAK_ASR_DSN")
    if len(sys.argv) != 3:
        raise SystemExit("Usage: speech.py AUDIO LOCAL_MODEL")
    try:
        print(json.dumps(transcribe(Path(sys.argv[1]), Path(sys.argv[2])),
                         ensure_ascii=False))
    except Exception as error:
        report("transcription", flush=True)
        print(type(error).__name__, file=sys.stderr)
        raise SystemExit(1)
