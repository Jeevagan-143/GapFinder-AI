
import fitz
from pathlib import Path


def extract_chunks_with_metadata(
    file_path: str,
    filename: str,
    doc_type: str,
    chunk_size: int = 600,
    overlap: int = 100
):
    path = Path(file_path)
    chunks = []

    if path.suffix.lower() == ".pdf":
        doc = fitz.open(file_path)

        for page_index, page in enumerate(doc):
            text = page.get_text("text").strip()

            if not text:
                continue

            for start in range(0, len(text), chunk_size - overlap):
                content = text[start:start + chunk_size]

                if content.strip():
                    chunks.append({
                        "text": content,
                        "metadata": {
                            "filename": filename,
                            "doc_type": doc_type,
                            "page": page_index + 1
                        }
                    })

        doc.close()

    elif path.suffix.lower() == ".txt":
        text = path.read_text(encoding="utf-8", errors="ignore")

        for start in range(0, len(text), chunk_size - overlap):
            content = text[start:start + chunk_size]

            if content.strip():
                chunks.append({
                    "text": content,
                    "metadata": {
                        "filename": filename,
                        "doc_type": doc_type,
                        "page": 1
                    }
                })

    else:
        raise ValueError("Only PDF and TXT files are supported")

    return chunks
