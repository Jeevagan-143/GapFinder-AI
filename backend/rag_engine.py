
import chromadb
from pathlib import Path
from ingestion import extract_chunks_with_metadata

ROOT_DIR = Path(__file__).resolve().parent.parent
CHROMA_PATH = ROOT_DIR / "storage" / "chroma_db"

client = chromadb.PersistentClient(path=str(CHROMA_PATH))

collection = client.get_or_create_collection(
    name="gapfinder_student_materials",
    metadata={"hnsw:space": "cosine"}
)


def index_document(file_path, filename, doc_type, user_id):
    chunks = extract_chunks_with_metadata(
        file_path,
        filename,
        doc_type
    )

    if not chunks:
        raise ValueError("No readable text found in document")

    ids = []
    documents = []
    metadatas = []

    for index, chunk in enumerate(chunks):
        ids.append(f"user_{user_id}_{filename}_{index}_{len(collection.get()['ids'])}")
        documents.append(chunk["text"])

        metadata = chunk["metadata"].copy()
        metadata["user_id"] = user_id
        metadatas.append(metadata)

    collection.add(
        ids=ids,
        documents=documents,
        metadatas=metadatas
    )

    return len(chunks)


# STAGE A: RETRIEVAL ONLY
def retrieve_topic_context(topic_name, user_id, top_k=4):

    results = collection.query(
        query_texts=[topic_name],
        n_results=top_k,
        where={
            "$and": [
                {"user_id": user_id},
                {"doc_type": "study_material"}
            ]
        }
    )

    retrieved_blocks = []

    if not results["documents"]:
        return retrieved_blocks

    for document, metadata in zip(
        results["documents"][0],
        results["metadatas"][0]
    ):
        retrieved_blocks.append({
            "content": document,
            "citation": (
                f"{metadata['filename']}, "
                f"Page {metadata['page']}"
            ),
            "filename": metadata["filename"],
            "page": metadata["page"]
        })

    return retrieved_blocks
