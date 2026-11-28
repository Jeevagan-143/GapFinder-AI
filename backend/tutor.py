
import os
import time

from google import genai
from dotenv import load_dotenv
from rag_engine import retrieve_topic_context

load_dotenv()

api_key = os.getenv("GEMINI_API_KEY")

if not api_key:
    raise ValueError("GEMINI_API_KEY missing in backend/.env")

client = genai.Client(api_key=api_key)


def ask_tutor(question: str, user_id: int):
    """Answer student questions using uploaded study materials with citations."""

    context_blocks = retrieve_topic_context(
        topic_name=question,
        user_id=user_id,
        top_k=5
    )

    if not context_blocks:
        return {
            "answer": "No relevant information found. Please upload your study materials first.",
            "citations": []
        }

    context = "\n\n".join(
        f"Source: {item['citation']}\nContent: {item['content']}"
        for item in context_blocks
    )

    prompt = f"""
You are GapFinder AI, a helpful study tutor.

Answer using ONLY the supplied study material.
Do not invent facts or use outside knowledge.
If the answer is unavailable in the context, clearly say so.
Explain in simple student-friendly language.

STUDY MATERIAL:
{context}

STUDENT QUESTION:
{question}

Give a clear and helpful answer.
"""

    models = [
        "gemini-3.8-flash",
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite"
    ]

    last_error = None

    for model_name in models:
        for attempt in range(2):
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=prompt
                )

                if response.text:
                    citations = list(dict.fromkeys(
                        item["citation"] for item in context_blocks
                    ))

                    return {
                        "answer": response.text,
                        "citations": citations,
                        "model": model_name
                    }

            except Exception as error:
                last_error = error
                error_text = str(error)

                if "503" in error_text or "UNAVAILABLE" in error_text:
                    time.sleep(2)
                    continue

                if "429" in error_text or "RESOURCE_EXHAUSTED" in error_text:
                    break

                raise

    raise RuntimeError(
        f"All Gemini models are temporarily unavailable. Try again later. {last_error}"
    )
