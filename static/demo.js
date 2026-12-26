/*
 * Clearly labelled Demo Mode sample data.
 * Running Demo Mode makes ZERO backend/API calls so anyone can test InterviewAce immediately.
 */

window.DEMO_DATA = {
  analysis: {
    match_score: 74,
    summary:
      "DEMO DATA: Good alignment on Python, FastAPI, SQL, and REST APIs. Cloud deployment and automated testing experience are lighter compared to the job description.",
    matched_skills: ["Python", "FastAPI", "REST APIs", "SQL", "Git", "HTML/CSS/JS"],
    missing_skills: ["Docker", "CI/CD Pipelines", "Pytest Automation", "AWS / Cloud Deploy"],
    resume_tips: [
      "Add concrete numbers from your real student or internship projects (for example, number of endpoints built or response time measured locally).",
      "Group your technical skills cleanly into Languages, Backend, Databases, and Tools so recruiters can scan your real strengths in seconds.",
      "Clarify your personal contribution on team projects rather than listing only what the whole team built."
    ],
    questions: [
      {
        question: "Walk me through the FastAPI project on your resume and explain how you structured the routes and error handling.",
        skill_tag: "FastAPI"
      },
      {
        question: "How do you validate user input and keep sensitive data like API keys safe in a web backend?",
        skill_tag: "API Security"
      },
      {
        question: "Tell me about a time a bug blocked your project right before a deadline. How did you debug it?",
        skill_tag: "Problem Solving"
      },
      {
        question: "What SQL concepts do you feel most comfortable with, and how would you optimize a slow query?",
        skill_tag: "SQL"
      },
      {
        question: "This role mentions Docker and automated testing, which aren't listed on your resume. How would you ramp up on them?",
        skill_tag: "Learning Agility"
      },
      {
        question: "Why are you interested in this junior backend role, and what do you hope to learn in the first 90 days?",
        skill_tag: "Motivation"
      }
    ],
    interview_type: "Mixed",
    difficulty: "Medium",
    resume_text: "Demo candidate resume with Python, FastAPI, SQL, REST APIs, Git, and HTML/CSS/JS.",
    job_description: "Demo Junior Backend Developer role requiring Python, FastAPI, SQL, Docker, Pytest, and CI/CD."
  },

  evaluate(answer, isFollowup, followupsUsed) {
    const words = answer.trim().split(/\s+/).filter(Boolean).length;
    if (words < 18) {
      const followup =
        !isFollowup && followupsUsed < 2
          ? "Could you give one specific example from a project you actually worked on to make that answer clearer?"
          : "";
      return {
        score: 5,
        feedback:
          "DEMO EVALUATION: Your answer is quite brief and could use more structure and concrete detail from your real experience.",
        better_answer:
          `Start with the core point you made ("${answer.trim().slice(0, 80)}"), then briefly explain the steps you took, the tool you used from your resume, and the real outcome you observed.`,
        followup_question: followup
      };
    }
    return {
      score: 8,
      feedback:
        "DEMO EVALUATION: Clear, well-structured response! You stayed grounded in your actual experience and addressed the question directly. Mentioning one measurable result would make it even stronger.",
      better_answer:
        "Keep the exact facts you shared, and organize them in three short parts: Context (what problem you faced), Action (the exact steps you took), and Result (what improved or what you learned).",
      followup_question: ""
    };
  },

  report(transcript) {
    const avg =
      transcript.reduce((sum, item) => sum + item.score, 0) / Math.max(transcript.length, 1);
    const overall = Math.round(avg * 10);
    return {
      overall_score: overall,
      verdict:
        "DEMO REPORT: Solid mock interview! You communicated clearly on your core stack and can boost confidence by tightening project stories and practicing testing/deployment basics.",
      skill_scores: [
        { skill: "FastAPI & APIs", score: Math.min(10, Math.max(4, Math.round(avg + 0.5))) },
        { skill: "API Security", score: Math.min(10, Math.max(4, Math.round(avg))) },
        { skill: "SQL Fundamentals", score: Math.min(10, Math.max(4, Math.round(avg - 0.5))) },
        { skill: "Problem Solving", score: Math.min(10, Math.max(4, Math.round(avg + 0.2))) },
        { skill: "Cloud / Testing", score: Math.min(10, Math.max(3, Math.round(avg - 1.5))) }
      ],
      strengths: [
        "Honest communication about skills you know vs skills you are still learning.",
        "Good understanding of backend request/response flow and keeping secrets server-side.",
        "Willingness to learn unfamiliar tools like Docker and automated testing."
      ],
      weak_areas: [
        "Adding concise STAR structure (Situation, Task, Action, Result) to behavioral answers.",
        "Hands-on familiarity with Docker, pytest, and basic CI workflows.",
        "Being more specific when explaining trade-offs and debugging steps."
      ],
      study_plan: [
        { day: "Day 1", focus: "STAR Stories", task: "Write 3 short stories from your real projects using Situation, Task, Action, Result." },
        { day: "Day 2", focus: "FastAPI Polish", task: "Review Pydantic validation, HTTP status codes, and exception handlers." },
        { day: "Day 3", focus: "SQL Practice", task: "Practice JOINs, indexes, GROUP BY, and explaining query plans." },
        { day: "Day 4", focus: "Pytest Basics", task: "Write 5 unit tests for one of your existing API endpoints." },
        { day: "Day 5", focus: "Docker Intro", task: "Write a simple Dockerfile and run your FastAPI app in a container." },
        { day: "Day 6", focus: "CI/CD Overview", task: "Set up a basic GitHub Actions workflow that runs your tests on push." },
        { day: "Day 7", focus: "Full Mock Retry", task: "Retake this mock interview with Voice Mode enabled and compare your scores." }
      ]
    };
  }
};

