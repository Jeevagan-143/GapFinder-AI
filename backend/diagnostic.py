
import json
import os
import time
import random
from pathlib import Path

from dotenv import load_dotenv
from google import genai

load_dotenv(Path(__file__).resolve().parent / ".env")

API_KEY = os.getenv("GEMINI_API_KEY")


def generate_quiz(topic: str, sources: list, count: int = 5):
    if not API_KEY:
        raise ValueError("GEMINI_API_KEY missing. Check backend/.env")

    if not sources:
        raise ValueError("No study material found for this topic.")

    context = "\n\n".join(
        f"SOURCE: {item['citation']}\n{item['content']}"
        for item in sources
    )

    prompt = f"""
You are an educational diagnostic quiz generator.
Use ONLY the study material below. Do not add outside facts.

TOPIC: {topic}
NUMBER OF QUESTIONS: {count}

STUDY MATERIAL:
{context}

Return ONLY valid JSON in this exact structure:
{{
  "questions": [
    {{
      "question": "Question text",
      "options": {{
        "A": "Option A",
        "B": "Option B",
        "C": "Option C",
        "D": "Option D"
      }},
      "correct_answer": "A",
      "explanation": "Short explanation grounded in the material",
      "citation": "Exact source filename and page"
    }}
  ]
}}

Rules:
- Generate exactly {count} different questions.
- Each question must have exactly four options.
- correct_answer must be A, B, C, or D.
- Ground every question in the supplied material.
- Use exact source citations.
"""

    client = genai.Client(api_key=API_KEY)

    # Retry the primary model, then try the fallback model.
    models = [
        "gemini-3.8-flash",
        "gemini-3.6-flash"
    ]

    last_error = None
    response = None

    for model in models:
        for attempt in range(3):
            try:
                print(f"Trying {model}, attempt {attempt + 1}/3")

                response = client.models.generate_content(
                    model=model,
                    contents=prompt
                )

                if response and response.text:
                    break

                raise ValueError("Gemini returned an empty response.")

            except Exception as error:
                last_error = error
                error_text = str(error).upper()

                is_temporary = (
                    "503" in error_text
                    or "UNAVAILABLE" in error_text
                    or "429" in error_text
                    or "RESOURCE_EXHAUSTED" in error_text
                    or "500" in error_text
                    or "INTERNAL" in error_text
                )

                if not is_temporary:
                    raise

                if attempt < 2:
                    delay = (2 ** (attempt + 1)) + random.uniform(0, 1)
                    print(f"Gemini busy. Retrying in {delay:.1f} seconds.")
                    time.sleep(delay)

        if response and response.text:
            break

    if not response or not response.text:
        raise RuntimeError(
            f"Gemini models are temporarily unavailable. "
            f"Please try again later. Last error: {last_error}"
        )

    raw = response.text.strip()
    raw = raw.removeprefix("```json").removeprefix("```")
    raw = raw.removesuffix("```").strip()

    data = json.loads(raw)
    questions = data.get("questions", [])

    if len(questions) != count:
        raise ValueError(
            f"Expected {count} questions but received {len(questions)}."
        )

    for question in questions:
        if question.get("correct_answer") not in ["A", "B", "C", "D"]:
            raise ValueError("Invalid correct answer returned by Gemini.")

        if not all(
            key in question.get("options", {})
            for key in ["A", "B", "C", "D"]
        ):
            raise ValueError("Incomplete question options returned by Gemini.")

    return questions
