"""
InterviewAce - FastAPI backend for AI resume screening and mock interviews.
Resumes are read in memory and never saved to disk. The Gemini API key stays
on the server only.
"""

import io
import json
import os
import re
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from google import genai
from google.genai import types
from pydantic import BaseModel, Field
from pypdf import PdfReader

# Load variables from .env (safe if .env does not exist yet)
load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite").strip()

MAX_PDF_BYTES = 5 * 1024 * 1024  # 5 MB limit
MIN_RESUME_CHARS = 80            # Fewer characters usually means a scanned PDF
MAX_TEXT_CHARS = 12000           # Keep prompts concise to save tokens
VALID_TYPES = {"Technical", "HR", "Mixed"}
VALID_DIFFICULTIES = {"Easy", "Medium", "Hard"}

STATIC_DIR = Path(__file__).parent / "static"

app = FastAPI(title="InterviewAce API")
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


# ---------- Request Models ----------

class EvaluateRequest(BaseModel):
    resume_text: str = Field(..., min_length=1)
    job_description: str = Field(..., min_length=1)
    question: str = Field(..., min_length=1)
    answer: str = Field(..., min_length=1)
    skill_tag: str = "General"
    interview_type: str = "Mixed"
    difficulty: str = "Medium"
    is_followup: bool = False
    followups_used: int = Field(0, ge=0, le=2)


class TranscriptItem(BaseModel):
    question: str
    skill_tag: str = "General"
    answer: str
    score: int = Field(0, ge=0, le=10)
    feedback: str = ""
    is_followup: bool = False


class ReportRequest(BaseModel):
    resume_text: str = Field(..., min_length=1)
    job_description: str = Field(..., min_length=1)
    interview_type: str = "Mixed"
    difficulty: str = "Medium"
    match_score: int = Field(0, ge=0, le=100)
    matched_skills: list[str] = []
    missing_skills: list[str] = []
    transcript: list[TranscriptItem] = Field(..., min_length=1)


# ---------- Helper Functions ----------

def get_client() -> genai.Client:
    """Create a Gemini client using the server-side API key."""
    if not GEMINI_API_KEY or GEMINI_API_KEY == "your_api_key_here":
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY is not configured. Add it to your .env file, or use Demo Mode.",
        )
    return genai.Client(api_key=GEMINI_API_KEY)


def call_gemini_json(prompt: str) -> dict[str, Any]:
    """Call Gemini once, request JSON output, and map common API errors."""
    client = get_client()
    try:
        response = client.models.generate_content(
            model=GEMINI_MODEL,
            contents=prompt,
            config=types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=0.4,
            ),
        )
    except HTTPException:
        raise
    except Exception as exc:
        msg = str(exc)
        low = msg.lower()
        if "429" in msg or "quota" in low or "rate limit" in low or "resource_exhausted" in low:
            raise HTTPException(
                status_code=429,
                detail="Rate limit reached on the Gemini API free tier. Wait a minute and try again — your progress is saved.",
            )
        if "api_key" in low or "unauthorized" in low or "403" in msg or "401" in msg:
            raise HTTPException(
                status_code=401,
                detail="Invalid Gemini API key. Check GEMINI_API_KEY in your .env file.",
            )
        if "not found" in low or "404" in msg:
            raise HTTPException(
                status_code=502,
                detail=f"Model '{GEMINI_MODEL}' was not found. Update GEMINI_MODEL in .env to a current model from Google AI Studio.",
            )
        raise HTTPException(
            status_code=502,
            detail="The AI service returned an error. Please retry — your progress is saved.",
        )

    raw = (getattr(response, "text", None) or "").strip()
    if not raw:
        raise HTTPException(status_code=502, detail="AI returned an empty response. Please retry.")

    # Strip accidental markdown code fences before parsing JSON
    cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw, flags=re.IGNORECASE | re.DOTALL).strip()
    try:
        data = json.loads(cleaned)
    except json.JSONDecodeError:
        raise HTTPException(status_code=502, detail="AI returned invalid JSON. Please retry.")

    if not isinstance(data, dict):
        raise HTTPException(status_code=502, detail="Unexpected AI response format. Please retry.")
    return data


def clamp_int(value: Any, low: int, high: int, default: int = 0) -> int:
    """Safely convert a value to an integer within [low, high]."""
    try:
        return max(low, min(high, int(round(float(value)))))
    except (TypeError, ValueError):
        return default


def clean_str_list(value: Any, limit: int = 12) -> list[str]:
    """Keep only non-empty trimmed strings up to a limit."""
    if not isinstance(value, list):
        return []
    out = [str(item).strip() for item in value if str(item).strip()]
    return out[:limit]


def extract_pdf_text(file_bytes: bytes) -> str:
    """Extract text from PDF bytes strictly in memory (never written to disk)."""
    try:
        reader = PdfReader(io.BytesIO(file_bytes))
    except Exception:
        raise HTTPException(status_code=400, detail="Could not read this file as a valid PDF.")

    pages_text = []
    for page in reader.pages:
        try:
            text = page.extract_text() or ""
            if text.strip():
                pages_text.append(text.strip())
        except Exception:
            continue

    combined = "\n".join(pages_text).strip()
    if len(combined) < MIN_RESUME_CHARS:
        raise HTTPException(
            status_code=400,
            detail="This PDF appears to be scanned or has very little selectable text. Upload a text-based PDF.",
        )
    return combined[:MAX_TEXT_CHARS]


# ---------- Routes ----------

@app.get("/")
async def home():
    """Serve the single-page frontend."""
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/health")
async def health():
    """Lightweight status endpoint for startup checks and UI hints."""
    configured = bool(GEMINI_API_KEY and GEMINI_API_KEY != "your_api_key_here")
    return {
        "status": "ok",
        "model": GEMINI_MODEL,
        "api_key_configured": configured,
    }


@app.post("/api/analyze")
async def analyze_resume(
    resume: UploadFile = File(...),
    job_description: str = Form(...),
    interview_type: str = Form("Mixed"),
    difficulty: str = Form("Medium"),
):
    """
    Single API call: analyze the resume against the job description AND
    generate 6 tailored interview questions.
    """
    filename = (resume.filename or "").lower()
    content_type = (resume.content_type or "").lower()
    if not filename.endswith(".pdf") and "pdf" not in content_type:
        raise HTTPException(status_code=400, detail="Please upload a PDF file (.pdf).")

    file_bytes = await resume.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="The uploaded PDF file is empty.")
    if len(file_bytes) > MAX_PDF_BYTES:
        raise HTTPException(status_code=400, detail="PDF must be 5 MB or smaller.")

    jd = job_description.strip()
    if len(jd) < 20:
        raise HTTPException(status_code=400, detail="Please paste a job description (at least 20 characters).")
    jd = jd[:MAX_TEXT_CHARS]

    if interview_type not in VALID_TYPES:
        interview_type = "Mixed"
    if difficulty not in VALID_DIFFICULTIES:
        difficulty = "Medium"

    resume_text = extract_pdf_text(file_bytes)

    prompt = f"""
You are an honest, practical career coach and technical interviewer.
Analyze the candidate's resume against the job description, and generate exactly 6 interview questions.

Rules:
- Be strictly honest. Never suggest claiming, inventing, or exaggerating skills the candidate does not have.
- Tips must focus on clearer wording, measurable outcomes from real projects, structure, or genuine learning steps.
- Base all 6 questions directly on the resume and the job description.
- Match interview type: {interview_type} (Technical = technical/project depth; HR = behavioral/situational; Mixed = balanced).
- Match difficulty: {difficulty}.

Return ONLY a valid JSON object with this exact shape:
{{
  "match_score": <integer 0 to 100>,
  "summary": "<1-2 sentence honest summary of fit>",
  "matched_skills": ["<skill>", ...],
  "missing_skills": ["<skill>", ...],
  "resume_tips": ["<tip 1>", "<tip 2>", "<tip 3>"],
  "questions": [
    {{"question": "<question text>", "skill_tag": "<short skill/topic label>"}},
    ... (exactly 6 items)
  ]
}}

RESUME:
{resume_text}

JOB DESCRIPTION:
{jd}
""".strip()

    data = call_gemini_json(prompt)

    # Validate and normalize AI JSON before returning to client
    raw_tips = clean_str_list(data.get("resume_tips"), limit=3)
    while len(raw_tips) < 3:
        raw_tips.append("Highlight concrete outcomes from the projects already listed on your resume.")

    raw_questions = data.get("questions")
    questions = []
    if isinstance(raw_questions, list):
        for q in raw_questions:
            if isinstance(q, dict) and str(q.get("question", "")).strip():
                questions.append({
                    "question": str(q["question"]).strip(),
                    "skill_tag": str(q.get("skill_tag", "General")).strip()[:40] or "General",
                })
            elif isinstance(q, str) and q.strip():
                questions.append({"question": q.strip(), "skill_tag": "General"})

    if len(questions) < 6:
        raise HTTPException(
            status_code=502,
            detail="AI did not return 6 valid interview questions. Please retry.",
        )

    return {
        "match_score": clamp_int(data.get("match_score"), 0, 100, 50),
        "summary": str(data.get("summary", "Resume analyzed against the job description.")).strip(),
        "matched_skills": clean_str_list(data.get("matched_skills"), limit=15),
        "missing_skills": clean_str_list(data.get("missing_skills"), limit=15),
        "resume_tips": raw_tips[:3],
        "questions": questions[:6],
        "interview_type": interview_type,
        "difficulty": difficulty,
        "resume_text": resume_text,
        "job_description": jd,
    }


@app.post("/api/evaluate")
async def evaluate_answer(req: EvaluateRequest):
    """
    Single API call: score one interview answer out of 10, give feedback,
    write an honest better answer, and optionally ask 1 follow-up for a weak answer.
    """
    answer = req.answer.strip()
    if not answer:
        raise HTTPException(status_code=400, detail="Please enter or record an answer first.")

    can_followup = (not req.is_followup) and (req.followups_used < 2)

    prompt = f"""
You are an honest, constructive interviewer evaluating a candidate's answer.

Context:
- Interview type: {req.interview_type}
- Difficulty: {req.difficulty}
- Question topic: {req.skill_tag}
- Is this already a follow-up question: {req.is_followup}
- Follow-ups allowed to propose now: {can_followup}

Rules:
- Score fairly from 0 to 10.
- Feedback must be concise (2-3 sentences), specific, and constructive.
- "better_answer" MUST ONLY use facts from what the candidate ACTUALLY said or what is genuinely in their resume. Do NOT invent employers, tools, frameworks, metrics, or results they do not have. For anything the candidate has not done, phrase it honestly with "I would" based on their real fundamentals.
- Only include a "followup_question" if follow-ups are allowed ({can_followup}) AND the score is below 7. Otherwise set "followup_question" to "".

Return ONLY a valid JSON object:
{{
  "score": <integer 0 to 10>,
  "feedback": "<concise feedback>",
  "better_answer": "<honest improved answer grounded in resume/answer>",
  "followup_question": "<optional follow-up or empty string>"
}}

RESUME (source of truth for candidate's real background):
{req.resume_text[:MAX_TEXT_CHARS]}

JOB DESCRIPTION:
{req.job_description[:4000]}

QUESTION:
{req.question}

CANDIDATE ANSWER:
{answer[:4000]}
""".strip()

    data = call_gemini_json(prompt)
    score = clamp_int(data.get("score"), 0, 10, 5)
    followup = ""
    if can_followup and score < 7:
        followup = str(data.get("followup_question") or "").strip()

    return {
        "score": score,
        "feedback": str(data.get("feedback", "Good attempt. Keep your answer focused and structured.")).strip(),
        "better_answer": str(data.get("better_answer", "")).strip(),
        "followup_question": followup,
    }


@app.post("/api/report")
async def generate_report(req: ReportRequest):
    """
    Single API call: generate the final interview report with skill-wise scores,
    strengths, weak areas, and a 7-day study plan.
    """
    transcript_lines = []
    for i, item in enumerate(req.transcript, start=1):
        tag = " (Follow-up)" if item.is_followup else ""
        transcript_lines.append(
            f"Q{i}{tag} [{item.skill_tag}] ({item.score}/10): {item.question}\n"
            f"Answer: {item.answer[:700]}"
        )
    transcript_text = "\n\n".join(transcript_lines)

    prompt = f"""
You are a supportive, honest career coach writing a final mock interview report.
Interview type: {req.interview_type} | Difficulty: {req.difficulty}
Resume match score: {req.match_score}/100
Matched skills: {", ".join(req.matched_skills) or "None listed"}
Missing skills: {", ".join(req.missing_skills) or "None listed"}

Rules:
- Base everything on the actual transcript and resume. Do not invent achievements.
- Provide 4 to 6 skill_scores for a bar chart (score 0 to 10 each).
- Provide a practical 7-day study plan with exactly 7 items (Day 1 to Day 7).

Return ONLY a valid JSON object:
{{
  "overall_score": <integer 0 to 100>,
  "verdict": "<1-2 sentence honest summary>",
  "skill_scores": [
    {{"skill": "<skill name>", "score": <integer 0 to 10>}}
  ],
  "strengths": ["<strength>", ...],
  "weak_areas": ["<weak area>", ...],
  "study_plan": [
    {{"day": "Day 1", "focus": "<short title>", "task": "<specific actionable task>"}},
    ... (exactly 7 items)
  ]
}}

INTERVIEW TRANSCRIPT:
{transcript_text}
""".strip()

    data = call_gemini_json(prompt)

    raw_skills = data.get("skill_scores")
    skill_scores = []
    if isinstance(raw_skills, list):
        for s in raw_skills[:8]:
            if isinstance(s, dict) and str(s.get("skill", "")).strip():
                skill_scores.append({
                    "skill": str(s["skill"]).strip()[:36],
                    "score": clamp_int(s.get("score"), 0, 10, 5),
                })

    raw_plan = data.get("study_plan")
    study_plan = []
    if isinstance(raw_plan, list):
        for idx, day_item in enumerate(raw_plan[:7], start=1):
            if isinstance(day_item, dict):
                study_plan.append({
                    "day": str(day_item.get("day", f"Day {idx}")).strip(),
                    "focus": str(day_item.get("focus", "Focused Practice")).strip(),
                    "task": str(day_item.get("task", "Review weak areas from the interview transcript.")).strip(),
                })

    # Fallback overall score if AI returned a 0-10 score instead of 0-100
    avg_q = sum(t.score for t in req.transcript) / max(len(req.transcript), 1)
    overall = clamp_int(data.get("overall_score"), 0, 100, int(round(avg_q * 10)))

    return {
        "overall_score": overall,
        "verdict": str(data.get("verdict", "Solid practice session. Focus on the study plan below.")).strip(),
        "skill_scores": skill_scores,
        "strengths": clean_str_list(data.get("strengths"), limit=5),
        "weak_areas": clean_str_list(data.get("weak_areas"), limit=5),
        "study_plan": study_plan,
    }

