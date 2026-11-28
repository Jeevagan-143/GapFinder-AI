from pydantic import BaseModel, Field

from typing import Optional, List


class LoginRequest(BaseModel):
    email: str
    password: str


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user_id: int
    name: str


class DocumentResponse(BaseModel):
    id: int
    filename: str
    doc_type: str


class TopicResponse(BaseModel):
    id: int
    name: str
    parent_topic: Optional[str] = None
    past_paper_frequency: int = 0


class QuizAnswer(BaseModel):
    question: str
    answer: str


class QuizSubmission(BaseModel):
    topic_name: str
    correct: int = Field(ge=0)
    total: int = Field(gt=0)
    answers: List[QuizAnswer] = []


class RevisionRequest(BaseModel):
    days_remaining: int = Field(gt=0, le=365)
    hours_per_day: float = Field(gt=0, le=24)
