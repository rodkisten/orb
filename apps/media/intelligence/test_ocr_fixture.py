"""Synthetic Portuguese OCR regression, without production credentials."""
import base64
import resource
import tempfile
from pathlib import Path

from worker import recognize


def main():
    data = base64.b64decode(Path(__file__).with_name("fixture-pt.png.b64").read_text())
    with tempfile.TemporaryDirectory() as directory:
        image = Path(directory) / "fixture.png"
        image.write_bytes(data)
        result = recognize(image)
    text = result["text"]
    assert result["schemaVersion"] == 1 and result["engine"] == "tesseract"
    assert "Memória visual" in text and "sabedoria floresce no jardim" in text
    assert "precisão" in text
    print({"text": text, "durationMs": result["durationMs"],
           "maxRssKiB": resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss})


if __name__ == "__main__":
    main()
