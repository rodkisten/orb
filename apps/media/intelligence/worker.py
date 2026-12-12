"""Native OCR with versioned word geometry."""
import csv
import io
import subprocess
import time
from pathlib import Path

MAX_BYTES = 12 * 1024 * 1024

def recognize(path: Path) -> dict:
    """Recognize Portuguese and English text using Tesseract TSV."""
    if not path.is_file() or path.stat().st_size > MAX_BYTES:
        raise ValueError("Invalid image")
    started = time.monotonic()
    output = subprocess.run(
        ["tesseract", str(path), "stdout", "-l", "por+eng", "--psm", "3", "tsv"],
        capture_output=True, text=True, check=True, timeout=90,
    )
    words, lines = [], {}
    for row in csv.DictReader(io.StringIO(output.stdout), delimiter="\t"):
        value = row["text"].strip()
        score = float(row["conf"])
        if not value or score < 0:
            continue
        key = tuple(row[k] for k in ("page_num", "block_num", "par_num", "line_num"))
        lines.setdefault(key, []).append(value)
        words.append({"text": value, "confidence": score, "bounds": {
            k: int(row[k]) for k in ("left", "top", "width", "height")
        }})
    return {
        "schemaVersion": 1, "engine": "tesseract", "languages": ["por", "eng"],
        "text": "\n".join(" ".join(line) for line in lines.values()),
        "confidence": sum(w["confidence"] for w in words) / len(words) if words else 0,
        "words": words, "durationMs": round((time.monotonic() - started) * 1000),
    }
