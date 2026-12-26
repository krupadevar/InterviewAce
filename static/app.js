/*
 * InterviewAce frontend logic (plain JavaScript, no frameworks).
 * Keeps all interview state in memory so API errors or rate limits never lose progress.
 */

const state = {
  demoMode: false,
  resumeFile: null,
  resumeText: "",
  jobDescription: "",
  interviewType: "Mixed",
  difficulty: "Medium",
  matchScore: 0,
  matchedSkills: [],
  missingSkills: [],
  resumeTips: [],
  questions: [],        // 6 base questions: { question, skill_tag }
  currentIndex: 0,      // index into base questions
  activeQuestion: null, // { question, skill_tag, isFollowup }
  followupsUsed: 0,
  transcript: [],       // { question, skill_tag, answer, score, feedback, is_followup }
  voiceMode: false,
  isRecording: false,
  timerSeconds: 0,
  timerHandle: null,
  report: null
};

const RING_CIRCUMFERENCE = 2 * Math.PI * 52; // matches r="52" in index.html

// ---------- DOM Helpers ----------
const $ = (id) => document.getElementById(id);

function showView(viewId, progressPercent) {
  document.querySelectorAll(".view").forEach((el) => el.classList.remove("active"));
  $(viewId).classList.add("active");
  $("globalProgressBar").style.width = `${progressPercent}%`;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showError(msg) {
  $("errorMessage").textContent = msg;
  $("errorBanner").classList.remove("hidden");
}

function clearError() {
  $("errorBanner").classList.add("hidden");
  $("errorMessage").textContent = "";
}

function setLoading(buttonEl, loading, busyText) {
  const label = buttonEl.querySelector(".btn-label");
  const spinner = buttonEl.querySelector(".spinner");
  buttonEl.disabled = loading;
  if (spinner) spinner.classList.toggle("hidden", !loading);
  if (label) {
    if (loading) {
      if (!buttonEl.dataset.origLabel) buttonEl.dataset.origLabel = label.textContent;
      label.textContent = busyText;
    } else if (buttonEl.dataset.origLabel) {
      label.textContent = buttonEl.dataset.origLabel;
    }
  }
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

// ---------- Startup Health Check ----------
async function checkHealth() {
  try {
    const res = await fetch("/api/health");
    const data = await res.json();
    const badge = $("apiStatus");
    if (data.api_key_configured) {
      badge.textContent = `Ready • ${data.model}`;
      badge.className = "badge badge-accent";
    } else {
      badge.textContent = "API Key Missing • Demo Ready";
      badge.className = "badge badge-muted";
    }
  } catch {
    $("apiStatus").textContent = "Server Offline";
  }
}

// ---------- Timer ----------
function startTimer() {
  stopTimer();
  state.timerSeconds = 0;
  updateTimerText();
  state.timerHandle = setInterval(() => {
    state.timerSeconds += 1;
    updateTimerText();
  }, 1000);
}

function stopTimer() {
  if (state.timerHandle) {
    clearInterval(state.timerHandle);
    state.timerHandle = null;
  }
}

function updateTimerText() {
  const mins = String(Math.floor(state.timerSeconds / 60)).padStart(2, "0");
  const secs = String(state.timerSeconds % 60).padStart(2, "0");
  $("timerDisplay").textContent = `${mins}:${secs}`;
}

// ---------- Voice Mode (Web Speech API) ----------
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;

function speakText(text) {
  if (!("speechSynthesis" in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.rate = 1;
  window.speechSynthesis.speak(utter);
}

function stopSpeaking() {
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
}

function setupSpeechRecognition() {
  if (!SpeechRecognition) {
    $("btnMic").disabled = true;
    $("speechHint").textContent = "Voice input not supported in this browser — please type.";
    return;
  }
  recognition = new SpeechRecognition();
  recognition.lang = "en-US";
  recognition.continuous = true;
  recognition.interimResults = true;

  let finalTranscript = "";

  recognition.onstart = () => {
    state.isRecording = true;
    finalTranscript = $("answerInput").value ? $("answerInput").value + " " : "";
    $("btnMic").textContent = "■ Stop Recording";
    $("btnMic").classList.add("btn-recording");
    $("speechHint").textContent = "Listening…";
  };

  recognition.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const piece = event.results[i][0].transcript;
      if (event.results[i].isFinal) {
        finalTranscript += piece + " ";
      } else {
        interim += piece;
      }
    }
    $("answerInput").value = (finalTranscript + interim).trim();
  };

  recognition.onerror = (event) => {
    $("speechHint").textContent = `Mic issue (${event.error}). You can keep typing.`;
    stopRecording();
  };

  recognition.onend = () => {
    stopRecording();
  };
}

function stopRecording() {
  state.isRecording = false;
  $("btnMic").textContent = "🎙 Record Answer";
  $("btnMic").classList.remove("btn-recording");
  if ($("speechHint").textContent === "Listening…") {
    $("speechHint").textContent = "";
  }
}

function toggleRecording() {
  if (!recognition) return;
  if (state.isRecording) {
    recognition.stop();
  } else {
    stopSpeaking();
    try {
      recognition.start();
    } catch {
      $("speechHint").textContent = "Could not start microphone. Please type.";
    }
  }
}

// ---------- File Dropzone ----------
function handleFileSelected(file) {
  if (!file) return;
  clearError();
  if (!file.name.toLowerCase().endsWith(".pdf") && file.type !== "application/pdf") {
    showError("Please upload a valid PDF file (.pdf).");
    state.resumeFile = null;
    $("fileNameLabel").textContent = "Click to choose a PDF or drag it here";
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    showError("PDF must be 5 MB or smaller.");
    state.resumeFile = null;
    $("fileNameLabel").textContent = "Click to choose a PDF or drag it here";
    return;
  }
  state.resumeFile = file;
  const mb = (file.size / (1024 * 1024)).toFixed(2);
  $("fileNameLabel").textContent = `Selected: ${file.name} (${mb} MB)`;
}

// ---------- Step 2 -> 3: Analyze Resume ----------
async function handleAnalyzeSubmit(e) {
  e.preventDefault();
  clearError();

  if (!state.resumeFile) {
    showError("Please upload your resume as a PDF file first.");
    return;
  }
  const jd = $("jdInput").value.trim();
  if (jd.length < 20) {
    showError("Please paste a job description (at least 20 characters).");
    return;
  }

  const formData = new FormData();
  formData.append("resume", state.resumeFile);
  formData.append("job_description", jd);
  formData.append("interview_type", $("typeSelect").value);
  formData.append("difficulty", $("difficultySelect").value);

  const btn = $("btnAnalyze");
  setLoading(btn, true, "Analyzing…");
  try {
    const res = await fetch("/api/analyze", { method: "POST", body: formData });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || "Could not analyze resume.");

    state.demoMode = false;
    $("demoBadge").classList.add("hidden");
    loadAnalysisIntoState(data);
    renderAnalysis();
    showView("viewAnalysis", 40);
    $("btnReset").classList.remove("hidden");
  } catch (err) {
    showError(err.message || "Network error while analyzing resume. Please retry.");
  } finally {
    setLoading(btn, false);
  }
}

function startDemoMode() {
  clearError();
  state.demoMode = true;
  $("demoBadge").classList.remove("hidden");
  $("btnReset").classList.remove("hidden");
  loadAnalysisIntoState(window.DEMO_DATA.analysis);
  renderAnalysis();
  showView("viewAnalysis", 40);
}

function loadAnalysisIntoState(data) {
  state.matchScore = data.match_score;
  state.matchedSkills = data.matched_skills || [];
  state.missingSkills = data.missing_skills || [];
  state.resumeTips = data.resume_tips || [];
  state.questions = data.questions || [];
  state.interviewType = data.interview_type || "Mixed";
  state.difficulty = data.difficulty || "Medium";
  state.resumeText = data.resume_text || "";
  state.jobDescription = data.job_description || "";
  state.summary = data.summary || "";
  state.currentIndex = 0;
  state.followupsUsed = 0;
  state.transcript = [];
  state.report = null;
}

function renderAnalysis() {
  $("analysisMeta").textContent = `${state.interviewType} • ${state.difficulty} • 6 tailored questions ready`;
  $("analysisSummary").textContent = state.summary;

  // Animate circular match score
  const ring = $("matchRingProgress");
  ring.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
  ring.style.strokeDashoffset = `${RING_CIRCUMFERENCE}`;
  const score = Math.max(0, Math.min(100, state.matchScore));
  ring.style.stroke = score >= 75 ? "#22c55e" : score >= 50 ? "#22d3ee" : "#f59e0b";

  requestAnimationFrame(() => {
    const offset = RING_CIRCUMFERENCE * (1 - score / 100);
    ring.style.strokeDashoffset = `${offset}`;
  });

  // Count-up number animation
  let current = 0;
  const step = Math.max(1, Math.ceil(score / 28));
  const timer = setInterval(() => {
    current = Math.min(score, current + step);
    $("matchScoreValue").textContent = String(current);
    if (current >= score) clearInterval(timer);
  }, 24);

  const matchedEl = $("matchedSkills");
  matchedEl.innerHTML = state.matchedSkills.length
    ? state.matchedSkills.map((s) => `<span class="chip chip-good">${escapeHtml(s)}</span>`).join("")
    : `<span class="muted">None detected.</span>`;

  const missingEl = $("missingSkills");
  missingEl.innerHTML = state.missingSkills.length
    ? state.missingSkills.map((s) => `<span class="chip chip-miss">${escapeHtml(s)}</span>`).join("")
    : `<span class="muted">No major gaps detected.</span>`;

  $("resumeTips").innerHTML = state.resumeTips
    .map((tip) => `<li>${escapeHtml(tip)}</li>`)
    .join("");
}

// ---------- Step 4: Interview Chat ----------
function beginInterview() {
  clearError();
  $("chatLog").innerHTML = "";
  state.currentIndex = 0;
  state.followupsUsed = 0;
  state.transcript = [];
  showView("viewInterview", 65);
  askQuestion(state.questions[0].question, state.questions[0].skill_tag, false);
}

function askQuestion(questionText, skillTag, isFollowup) {
  state.activeQuestion = { question: questionText, skill_tag: skillTag, isFollowup };
  const qNum = state.currentIndex + 1;
  $("questionCounter").textContent = isFollowup
    ? `Follow-up on Q${qNum}`
    : `Question ${qNum} of ${state.questions.length}`;
  $("skillTagBadge").textContent = skillTag;
  $("followupCounter").textContent = `Follow-ups: ${state.followupsUsed}/2`;
  $("questionProgressBar").style.width = `${(qNum / state.questions.length) * 100}%`;

  const card = document.createElement("article");
  card.className = "msg msg-interviewer";
  card.innerHTML = `
    <div class="msg-role">
      <span>${isFollowup ? "Interviewer Follow-Up" : `Interviewer • Question ${qNum}`}</span>
      <span>${escapeHtml(skillTag)}</span>
    </div>
    <p>${escapeHtml(questionText)}</p>
  `;
  $("chatLog").appendChild(card);
  card.scrollIntoView({ behavior: "smooth", block: "end" });

  // Reset composer for new answer
  $("answerInput").value = "";
  $("answerInput").disabled = false;
  $("btnSubmitAnswer").classList.remove("hidden");
  $("btnNextQuestion").classList.add("hidden");
  $("btnGenerateReport").classList.add("hidden");
  $("btnMic").disabled = !SpeechRecognition;

  startTimer();
  if (state.voiceMode) speakText(questionText);
}

async function handleSubmitAnswer() {
  clearError();
  if (state.isRecording && recognition) recognition.stop();
  const answer = $("answerInput").value.trim();
  if (!answer) {
    showError("Please type or record an answer before submitting.");
    return;
  }

  const btn = $("btnSubmitAnswer");
  setLoading(btn, true, "Evaluating…");
  stopTimer();

  const { question, skill_tag, isFollowup } = state.activeQuestion;

  try {
    let evaluation;
    if (state.demoMode) {
      evaluation = window.DEMO_DATA.evaluate(answer, isFollowup, state.followupsUsed);
    } else {
      const res = await fetch("/api/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resume_text: state.resumeText,
          job_description: state.jobDescription,
          question,
          answer,
          skill_tag,
          interview_type: state.interviewType,
          difficulty: state.difficulty,
          is_followup: isFollowup,
          followups_used: state.followupsUsed
        })
      });
      evaluation = await res.json();
      if (!res.ok) throw new Error(evaluation.detail || "Could not evaluate answer.");
    }

    // Append user answer bubble
    const userMsg = document.createElement("article");
    userMsg.className = "msg msg-user";
    userMsg.innerHTML = `
      <div class="msg-role"><span>Your Answer</span><span>${$("timerDisplay").textContent}</span></div>
      <p>${escapeHtml(answer)}</p>
    `;
    $("chatLog").appendChild(userMsg);

    // Save to transcript
    state.transcript.push({
      question,
      skill_tag,
      answer,
      score: evaluation.score,
      feedback: evaluation.feedback,
      is_followup: isFollowup
    });

    // Append evaluation bubble
    const scoreClass = evaluation.score >= 7 ? "" : evaluation.score >= 5 ? "score-mid" : "score-low";
    const evalMsg = document.createElement("article");
    evalMsg.className = `msg msg-eval ${scoreClass}`;
    evalMsg.innerHTML = `
      <div class="msg-role"><span>Feedback</span><span>Score: ${evaluation.score}/10</span></div>
      <p>${escapeHtml(evaluation.feedback)}</p>
      ${
        evaluation.better_answer
          ? `<div class="better-box"><strong>Stronger honest answer:</strong> ${escapeHtml(evaluation.better_answer)}</div>`
          : ""
      }
    `;
    $("chatLog").appendChild(evalMsg);
    evalMsg.scrollIntoView({ behavior: "smooth", block: "end" });

    $("answerInput").disabled = true;
    $("btnMic").disabled = true;
    $("btnSubmitAnswer").classList.add("hidden");

    // Decide next step: optional follow-up, next question, or final report
    if (evaluation.followup_question && !isFollowup && state.followupsUsed < 2) {
      state.followupsUsed += 1;
      $("followupCounter").textContent = `Follow-ups: ${state.followupsUsed}/2`;
      askQuestion(evaluation.followup_question, skill_tag, true);
      return;
    }

    if (state.currentIndex + 1 < state.questions.length) {
      $("btnNextQuestion").classList.remove("hidden");
    } else {
      $("btnGenerateReport").classList.remove("hidden");
    }
  } catch (err) {
    // Keep the user's answer intact so they can retry without losing progress
    startTimer();
    showError(err.message || "Error evaluating your answer. Your text is saved — please retry.");
  } finally {
    setLoading(btn, false);
  }
}

function goToNextQuestion() {
  clearError();
  state.currentIndex += 1;
  const next = state.questions[state.currentIndex];
  askQuestion(next.question, next.skill_tag, false);
}

// ---------- Step 5: Report ----------
async function handleGenerateReport() {
  clearError();
  const btn = $("btnGenerateReport");
  setLoading(btn, true, "Building Report…");

  try {
    let report;
    if (state.demoMode) {
      report = window.DEMO_DATA.report(state.transcript);
    } else {
      const res = await fetch("/api/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resume_text: state.resumeText,
          job_description: state.jobDescription,
          interview_type: state.interviewType,
          difficulty: state.difficulty,
          match_score: state.matchScore,
          matched_skills: state.matchedSkills,
          missing_skills: state.missingSkills,
          transcript: state.transcript
        })
      });
      report = await res.json();
      if (!res.ok) throw new Error(report.detail || "Could not generate report.");
    }

    state.report = report;
    renderReport(report);
    showView("viewReport", 100);
  } catch (err) {
    showError(err.message || "Error building report. Your interview progress is saved — please retry.");
  } finally {
    setLoading(btn, false);
  }
}

function renderReport(report) {
  $("overallScoreValue").textContent = String(report.overall_score);
  $("reportVerdict").textContent = report.verdict;

  $("skillChart").innerHTML = (report.skill_scores || [])
    .map(
      (item) => `
      <div class="bar-row">
        <div class="bar-label">
          <span>${escapeHtml(item.skill)}</span>
          <span>${item.score}/10</span>
        </div>
        <div class="bar-track">
          <div class="bar-fill" style="width: ${Math.max(4, item.score * 10)}%"></div>
        </div>
      </div>`
    )
    .join("");

  $("reportStrengths").innerHTML = (report.strengths || [])
    .map((s) => `<li>${escapeHtml(s)}</li>`)
    .join("");

  $("reportWeakAreas").innerHTML = (report.weak_areas || [])
    .map((w) => `<li>${escapeHtml(w)}</li>`)
    .join("");

  $("studyPlan").innerHTML = (report.study_plan || [])
    .map(
      (d) => `
      <div class="plan-item">
        <div class="plan-day">${escapeHtml(d.day)}</div>
        <h4>${escapeHtml(d.focus)}</h4>
        <p>${escapeHtml(d.task)}</p>
      </div>`
    )
    .join("");
}

function downloadReport() {
  if (!state.report) return;
  const r = state.report;
  const lines = [
    "INTERVIEWACE — MOCK INTERVIEW REPORT",
    state.demoMode ? "(DEMO MODE — SAMPLE DATA)" : "",
    "========================================",
    `Mode: ${state.interviewType} | Difficulty: ${state.difficulty}`,
    `Resume Match Score: ${state.matchScore}%`,
    `Overall Interview Score: ${r.overall_score}/100`,
    "",
    `Verdict: ${r.verdict}`,
    "",
    "SKILL-WISE SCORES:",
    ...(r.skill_scores || []).map((s) => `- ${s.skill}: ${s.score}/10`),
    "",
    "STRENGTHS:",
    ...(r.strengths || []).map((s) => `- ${s}`),
    "",
    "WEAK AREAS:",
    ...(r.weak_areas || []).map((w) => `- ${w}`),
    "",
    "7-DAY STUDY PLAN:",
    ...(r.study_plan || []).map((d) => `- ${d.day} (${d.focus}): ${d.task}`),
    "",
    "INTERVIEW TRANSCRIPT:",
    ...state.transcript.flatMap((t, idx) => [
      `Q${idx + 1}${t.is_followup ? " [Follow-up]" : ""} [${t.skill_tag}] (${t.score}/10): ${t.question}`,
      `Answer: ${t.answer}`,
      `Feedback: ${t.feedback}`,
      ""
    ])
  ].filter((line) => line !== undefined);

  const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "interviewace-report.txt";
  a.click();
  URL.revokeObjectURL(url);
}

function resetApp() {
  stopTimer();
  stopSpeaking();
  if (state.isRecording && recognition) recognition.stop();
  clearError();
  state.demoMode = false;
  state.resumeFile = null;
  state.transcript = [];
  state.report = null;
  $("setupForm").reset();
  $("fileNameLabel").textContent = "Click to choose a PDF or drag it here";
  $("demoBadge").classList.add("hidden");
  $("btnReset").classList.add("hidden");
  showView("viewLanding", 10);
}

// ---------- Wire Events ----------
document.addEventListener("DOMContentLoaded", () => {
  checkHealth();
  setupSpeechRecognition();

  $("btnHome").addEventListener("click", () => {
    if (!state.transcript.length && !state.report) showView("viewLanding", 10);
  });
  $("btnReset").addEventListener("click", resetApp);
  $("btnPracticeAgain").addEventListener("click", resetApp);
  $("btnCloseError").addEventListener("click", clearError);

  $("btnStartSetup").addEventListener("click", () => showView("viewSetup", 25));
  $("btnStartDemo").addEventListener("click", startDemoMode);
  $("btnDemoFromSetup").addEventListener("click", startDemoMode);

  const dropZone = $("dropZone");
  $("resumeInput").addEventListener("change", (e) => handleFileSelected(e.target.files[0]));
  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("dragover");
  });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("dragover");
    handleFileSelected(e.dataTransfer.files[0]);
  });

  $("setupForm").addEventListener("submit", handleAnalyzeSubmit);
  $("btnBeginInterview").addEventListener("click", beginInterview);

  $("btnToggleVoice").addEventListener("click", () => {
    state.voiceMode = !state.voiceMode;
    const btn = $("btnToggleVoice");
    btn.textContent = `Voice Mode: ${state.voiceMode ? "On" : "Off"}`;
    btn.setAttribute("aria-pressed", String(state.voiceMode));
    if (state.voiceMode && state.activeQuestion) {
      speakText(state.activeQuestion.question);
    } else {
      stopSpeaking();
    }
  });
  $("btnSpeakQ").addEventListener("click", () => {
    if (state.activeQuestion) speakText(state.activeQuestion.question);
  });
  $("btnMic").addEventListener("click", toggleRecording);

  $("btnSubmitAnswer").addEventListener("click", handleSubmitAnswer);
  $("btnNextQuestion").addEventListener("click", goToNextQuestion);
  $("btnGenerateReport").addEventListener("click", handleGenerateReport);
  $("btnDownloadReport").addEventListener("click", downloadReport);
});

