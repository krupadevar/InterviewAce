# InterviewAce

AI resume screener and mock interviewer built with **Python 3.13, FastAPI, pypdf, google-genai**, and plain **HTML/CSS/JS** (no React, database, or login).

## Features
- **Resume Screening:** Upload a PDF (up to 5 MB) and paste a job description to get an animated AI-estimated match score, matched vs missing skills, and **3 honest resume tips** (never suggesting skills you don't have).
- **Adaptive Mock Interview:** Choose **Technical, HR, or Mixed** and **Easy, Medium, or Hard**. Answer 6 tailored questions one at a time, with up to **2 follow-ups** for weak answers (score `< 7/10`).
- **Voice Mode & Timer:** Uses the browser **Web Speech API** to read questions aloud and transcribe answers, with typing as a fallback and a live per-question timer.
- **Grounded Answer Feedback:** Each answer gets a score out of 10, concise feedback, and a stronger answer based only on what you actually said or have in your resume.
- **Final Report:** Overall score, CSS-only skill bar chart, strengths, weak areas, a 7-day study plan, and one-click `.txt` download.
- **Demo Mode:** Clearly labelled sample mode that makes **zero API calls**.

## How It Works (Minimal API Calls)
1. `POST /api/analyze` — **1 call** parses the PDF in memory (never saved to disk), scores the resume match, and generates all 6 questions.
2. `POST /api/evaluate` — **1 call per answer** scores the response, gives honest feedback, and optionally asks 1 follow-up.
3. `POST /api/report` — **1 call** builds the final summary, skill scores, and 7-day study plan.

## Setup
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
```
Open `.env` and set your free key from [Google AI Studio](https://aistudio.google.com/apikey):
```env
GEMINI_API_KEY=your_actual_key_here
GEMINI_MODEL=gemini-3.1-flash-lite
```
You can change `GEMINI_MODEL` to any active free-tier model listed in Google AI Studio.

## Run
```powershell
uvicorn main:app --reload
```
Open `http://127.0.0.1:8000` in your browser.

