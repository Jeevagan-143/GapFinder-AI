
import hashlib
import json
import secrets
import uuid
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import (
    FastAPI,
    Depends,
    HTTPException,
    UploadFile,
    File,
    Form
)
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from database import (
    get_db,
    init_db,
    User,
    Document,
    Topic,
    QuizAttempt,
    RevisionPlan
)
from models import LoginRequest, LoginResponse
from rag_engine import index_document, retrieve_topic_context
from diagnostic import generate_quiz
from tutor import ask_tutor


# --------------------------------------------------
# APP CONFIGURATION
# --------------------------------------------------

app = FastAPI(
    title="GapFinder AI",
    description="AI Powered Diagnostic Study Assistant",
    version="1.1.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"]
)

ROOT_DIR = Path(__file__).resolve().parent.parent
UPLOAD_DIR = ROOT_DIR / "storage" / "uploads"
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

sessions = {}
active_quizzes = {}


# --------------------------------------------------
# REQUEST MODELS
# --------------------------------------------------

class QuizAnswerItem(BaseModel):
    question_id: str
    answer: str


class QuizSubmitRequest(BaseModel):
    quiz_id: str
    answers: list[QuizAnswerItem]


class RevisionRequest(BaseModel):
    days_remaining: int = Field(gt=0, le=365)
    hours_per_day: float = Field(gt=0, le=24)


class TutorQuestion(BaseModel):
    question: str = Field(min_length=2, max_length=2000)


# --------------------------------------------------
# HELPER FUNCTIONS
# --------------------------------------------------

def hash_password(password):
    return hashlib.sha256(password.encode()).hexdigest()


def get_current_user(token, db):
    session = sessions.get(token)

    if not session or session["expires"] < datetime.utcnow():
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired session. Please login again."
        )

    user = db.query(User).filter(
        User.id == session["user_id"]
    ).first()

    if not user:
        raise HTTPException(
            status_code=401,
            detail="User not found"
        )

    return user


def classify_level(accuracy):
    if accuracy < 50:
        return "Weak"
    elif accuracy < 80:
        return "Medium"
    return "Strong"


def build_topic_report(attempts):
    topic_data = {}

    for attempt in attempts:
        name = attempt.topic_name

        if name not in topic_data:
            topic_data[name] = {
                "correct": 0,
                "total": 0,
                "attempts": 0
            }

        topic_data[name]["correct"] += attempt.correct
        topic_data[name]["total"] += attempt.total
        topic_data[name]["attempts"] += 1

    report = []

    for name, data in topic_data.items():
        accuracy = (
            data["correct"] / data["total"] * 100
            if data["total"] else 0
        )

        accuracy = round(accuracy, 1)

        report.append({
            "topic": name,
            "accuracy": accuracy,
            "level": classify_level(accuracy),
            "attempts": data["attempts"],
            "correct": data["correct"],
            "total_questions": data["total"]
        })

    report.sort(key=lambda item: item["accuracy"])

    return report


# --------------------------------------------------
# STARTUP
# --------------------------------------------------

@app.on_event("startup")
def startup():
    init_db()


# --------------------------------------------------
# HOME AND HEALTH
# --------------------------------------------------

@app.get("/")
def home():
    return {
        "message": "Welcome to GapFinder AI",
        "status": "running",
        "version": "1.1.0",
        "docs": "/docs"
    }


@app.get("/health")
def health():
    return {"status": "healthy"}


# --------------------------------------------------
# AUTHENTICATION
# --------------------------------------------------

@app.post("/api/auth/login", response_model=LoginResponse)
def login(
    data: LoginRequest,
    db: Session = Depends(get_db)
):
    user = db.query(User).filter(
        User.email == data.email
    ).first()

    if not user or user.password_hash != hash_password(data.password):
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password"
        )

    token = secrets.token_urlsafe(32)

    sessions[token] = {
        "user_id": user.id,
        "expires": datetime.utcnow() + timedelta(hours=24)
    }

    return {
        "access_token": token,
        "token_type": "bearer",
        "user_id": user.id,
        "name": user.name
    }


# --------------------------------------------------
# DASHBOARD
# --------------------------------------------------

@app.get("/api/dashboard")
def dashboard(
    token: str,
    db: Session = Depends(get_db)
):
    user = get_current_user(token, db)

    attempts = db.query(QuizAttempt).filter(
        QuizAttempt.user_id == user.id
    ).all()

    documents = db.query(Document).filter(
        Document.user_id == user.id
    ).count()

    topics = db.query(Topic).filter(
        Topic.user_id == user.id
    ).count()

    average = (
        sum(a.accuracy for a in attempts) / len(attempts)
        if attempts else 0
    )

    return {
        "student": user.name,
        "documents_uploaded": documents,
        "topics_count": topics,
        "quiz_attempts": len(attempts),
        "average_accuracy": round(average, 1)
    }


# --------------------------------------------------
# DOCUMENT UPLOAD
# --------------------------------------------------

@app.post("/api/documents/upload")
async def upload_document(
    token: str,
    file: UploadFile = File(...),
    doc_type: str = Form(...),
    db: Session = Depends(get_db)
):
    user = get_current_user(token, db)

    allowed_types = {
        "syllabus": "syllabus",
        "study material": "study_material",
        "study_material": "study_material",
        "past papers": "past_paper",
        "past paper": "past_paper",
        "past_paper": "past_paper"
    }

    normalized_type = allowed_types.get(
        doc_type.strip().lower()
    )

    if not normalized_type:
        raise HTTPException(
            status_code=400,
            detail="Choose Syllabus, Study Material or Past Papers"
        )

    original_name = Path(file.filename or "").name

    if Path(original_name).suffix.lower() not in [".pdf", ".txt"]:
        raise HTTPException(
            status_code=400,
            detail="Only PDF and TXT files are allowed"
        )

    content = await file.read()

    if not content:
        raise HTTPException(
            status_code=400,
            detail="Empty file"
        )

    if len(content) > 20 * 1024 * 1024:
        raise HTTPException(
            status_code=400,
            detail="Maximum file size is 20 MB"
        )

    user_folder = UPLOAD_DIR / f"user_{user.id}"
    user_folder.mkdir(parents=True, exist_ok=True)

    safe_filename = f"{uuid.uuid4().hex}_{original_name}"
    file_path = user_folder / safe_filename

    file_path.write_bytes(content)

    try:
        chunk_count = index_document(
            str(file_path),
            original_name,
            normalized_type,
            user.id
        )

        document = Document(
            user_id=user.id,
            filename=original_name,
            doc_type=normalized_type,
            file_path=str(file_path)
        )

        db.add(document)
        db.commit()
        db.refresh(document)

        return {
            "message": "Document uploaded and indexed successfully",
            "document_id": document.id,
            "filename": original_name,
            "doc_type": normalized_type,
            "chunks_indexed": chunk_count
        }

    except Exception as error:
        db.rollback()
        file_path.unlink(missing_ok=True)

        raise HTTPException(
            status_code=500,
            detail=str(error)
        )


# --------------------------------------------------
# LIST DOCUMENTS
# --------------------------------------------------

@app.get("/api/documents")
def list_documents(
    token: str,
    db: Session = Depends(get_db)
):
    user = get_current_user(token, db)

    documents = db.query(Document).filter(
        Document.user_id == user.id
    ).all()

    return [
        {
            "id": d.id,
            "filename": d.filename,
            "doc_type": d.doc_type
        }
        for d in documents
    ]


# --------------------------------------------------
# LIST TOPICS
# --------------------------------------------------

@app.get("/api/topics")
def list_topics(
    token: str,
    db: Session = Depends(get_db)
):
    user = get_current_user(token, db)

    topics = db.query(Topic).filter(
        Topic.user_id == user.id
    ).all()

    return [
        {
            "id": t.id,
            "name": t.name,
            "parent_topic": t.parent_topic,
            "past_paper_frequency": t.past_paper_frequency
        }
        for t in topics
    ]


# --------------------------------------------------
# RAG RETRIEVAL
# --------------------------------------------------

@app.get("/api/rag/retrieve")
def retrieve_material(
    topic: str,
    token: str,
    db: Session = Depends(get_db)
):
    user = get_current_user(token, db)

    blocks = retrieve_topic_context(
        topic,
        user.id,
        top_k=4
    )

    return {
        "topic": topic,
        "retrieved_chunks": len(blocks),
        "sources": blocks
    }


# --------------------------------------------------
# GENERATE DIAGNOSTIC QUIZ
# --------------------------------------------------

@app.get("/api/diagnostic/generate")
def create_diagnostic_quiz(
    topic: str,
    token: str,
    db: Session = Depends(get_db)
):
    user = get_current_user(token, db)

    sources = retrieve_topic_context(
        topic,
        user.id,
        top_k=4
    )

    if not sources:
        raise HTTPException(
            status_code=404,
            detail="No study material found for this topic. Upload notes first."
        )

    try:
        questions = generate_quiz(
            topic,
            sources,
            count=5
        )

        quiz_id = uuid.uuid4().hex

        active_quizzes[quiz_id] = {
            "user_id": user.id,
            "topic": topic,
            "questions": questions,
            "created_at": datetime.utcnow()
        }

        return {
            "message": "Diagnostic quiz generated successfully",
            "quiz_id": quiz_id,
            "topic": topic,
            "total_questions": len(questions),
            "questions": [
                {
                    "question_id": str(index + 1),
                    "question": question["question"],
                    "options": question["options"],
                    "citation": question["citation"]
                }
                for index, question in enumerate(questions)
            ]
        }

    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail=str(error)
        )


# --------------------------------------------------
# SUBMIT AND EVALUATE QUIZ
# --------------------------------------------------

@app.post("/api/diagnostic/submit")
def submit_diagnostic_quiz(
    data: QuizSubmitRequest,
    token: str,
    db: Session = Depends(get_db)
):
    user = get_current_user(token, db)

    quiz = active_quizzes.get(data.quiz_id)

    if not quiz or quiz["user_id"] != user.id:
        raise HTTPException(
            status_code=404,
            detail="Quiz not found or session expired. Generate a new quiz."
        )

    questions = quiz["questions"]

    submitted = {
        item.question_id: item.answer.strip().upper()
        for item in data.answers
    }

    results = []
    correct_count = 0

    for index, question in enumerate(questions):
        question_id = str(index + 1)
        selected = submitted.get(question_id, "")
        correct_answer = question["correct_answer"].upper()

        is_correct = selected == correct_answer

        if is_correct:
            correct_count += 1

        results.append({
            "question_id": question_id,
            "question": question["question"],
            "your_answer": selected or "Not answered",
            "correct_answer": correct_answer,
            "is_correct": is_correct,
            "explanation": question["explanation"],
            "citation": question["citation"]
        })

    total = len(questions)

    accuracy = (
        round((correct_count / total) * 100, 1)
        if total else 0
    )

    attempt = QuizAttempt(
        user_id=user.id,
        topic_name=quiz["topic"],
        correct=correct_count,
        total=total,
        accuracy=accuracy,
        answers_json=json.dumps(results)
    )

    db.add(attempt)
    db.commit()

    level = classify_level(accuracy)

    active_quizzes.pop(data.quiz_id, None)

    return {
        "message": "Quiz evaluated and result saved",
        "topic": quiz["topic"],
        "correct": correct_count,
        "total": total,
        "accuracy": accuracy,
        "level": level,
        "results": results
    }


# --------------------------------------------------
# GAP ANALYSIS REPORT
# --------------------------------------------------

@app.get("/api/gaps/report")
def gap_analysis_report(
    token: str,
    db: Session = Depends(get_db)
):
    user = get_current_user(token, db)

    attempts = db.query(QuizAttempt).filter(
        QuizAttempt.user_id == user.id
    ).all()

    report = build_topic_report(attempts)

    weak_count = sum(
        1 for item in report
        if item["level"] == "Weak"
    )

    medium_count = sum(
        1 for item in report
        if item["level"] == "Medium"
    )

    strong_count = sum(
        1 for item in report
        if item["level"] == "Strong"
    )

    return {
        "student": user.name,
        "topics_assessed": len(report),
        "weak_topics": weak_count,
        "medium_topics": medium_count,
        "strong_topics": strong_count,
        "topics": report
    }


# --------------------------------------------------
# GENERATE ADAPTIVE REVISION PLAN
# --------------------------------------------------

@app.post("/api/revision/generate")
def generate_revision_plan(
    data: RevisionRequest,
    token: str,
    db: Session = Depends(get_db)
):
    user = get_current_user(token, db)

    attempts = db.query(QuizAttempt).filter(
        QuizAttempt.user_id == user.id
    ).all()

    topics = build_topic_report(attempts)

    if not topics:
        db_topics = db.query(Topic).filter(
            Topic.user_id == user.id
        ).all()

        topics = [
            {
                "topic": topic.name,
                "accuracy": 0,
                "level": "Weak",
                "attempts": 0,
                "correct": 0,
                "total_questions": 0
            }
            for topic in db_topics
        ]

    if not topics:
        raise HTTPException(
            status_code=400,
            detail="No topics found. Upload study material and complete a diagnostic quiz first."
        )

    total_hours = round(
        data.days_remaining * data.hours_per_day,
        2
    )

    daily_plan = []

    for day in range(1, data.days_remaining + 1):
        topic = topics[(day - 1) % len(topics)]

        if topic["level"] == "Weak":
            task = (
                "Review basic concepts, study the source notes, "
                "and practice fundamental questions."
            )
        elif topic["level"] == "Medium":
            task = (
                "Revise important concepts, solve practice questions, "
                "and review mistakes."
            )
        else:
            task = (
                "Revise key points and solve advanced practice questions "
                "to maintain performance."
            )

        daily_plan.append({
            "day": day,
            "topic": topic["topic"],
            "duration_hours": data.hours_per_day,
            "priority": topic["level"],
            "current_accuracy": topic["accuracy"],
            "task": task
        })

    plan_data = {
        "days_remaining": data.days_remaining,
        "hours_per_day": data.hours_per_day,
        "total_hours": total_hours,
        "topics": topics,
        "daily_plan": daily_plan
    }

    saved_plan = RevisionPlan(
        user_id=user.id,
        plan_json=json.dumps(plan_data),
        days_remaining=data.days_remaining,
        hours_per_day=data.hours_per_day
    )

    db.add(saved_plan)
    db.commit()
    db.refresh(saved_plan)

    return {
        "message": "Adaptive revision plan generated and saved",
        "plan_id": saved_plan.id,
        **plan_data
    }


# --------------------------------------------------
# GET LATEST REVISION PLAN
# --------------------------------------------------

@app.get("/api/revision/latest")
def get_latest_revision_plan(
    token: str,
    db: Session = Depends(get_db)
):
    user = get_current_user(token, db)

    plan = db.query(RevisionPlan).filter(
        RevisionPlan.user_id == user.id
    ).order_by(
        RevisionPlan.id.desc()
    ).first()

    if not plan:
        raise HTTPException(
            status_code=404,
            detail="No revision plan found. Generate one first."
        )

    return {
        "plan_id": plan.id,
        "created_at": plan.created_at,
        "plan": json.loads(plan.plan_json)
    }


# --------------------------------------------------
# GROUNDED AI TUTOR CHAT
# --------------------------------------------------

@app.post("/api/tutor/ask")
def tutor_ask(
    data: TutorQuestion,
    token: str,
    db: Session = Depends(get_db)
):
    user = get_current_user(token, db)

    try:
        result = ask_tutor(
            question=data.question,
            user_id=user.id
        )

        return {
            "question": data.question,
            **result
        }

    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail=f"Tutor request failed: {str(error)}"
        )
