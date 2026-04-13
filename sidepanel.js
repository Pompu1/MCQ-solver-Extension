// sidepanel.js — Side panel logic for MCQ Solver AI (v2 — robust)

const $ = (id) => document.getElementById(id);

// ─── State ────────────────────────────────────────────────────────────────
let questions = [];
let answers = {}; // { questionId: { answerIndex, answerLetter, confidence, explanation, error? } }
let activeTabId = null;

// ─── Init ─────────────────────────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) activeTabId = tab.id;

  checkApiKey();

  $("scan-btn").addEventListener("click", scanPage);
  $("solve-all-btn").addEventListener("click", solveAll);
  $("clear-btn").addEventListener("click", clearAll);
  $("settings-btn").addEventListener("click", openSettings);

  const goSettings = $("go-settings");
  if (goSettings) goSettings.addEventListener("click", (e) => { e.preventDefault(); openSettings(); });
});

chrome.tabs.onActivated.addListener(async (info) => {
  activeTabId = info.tabId;
  questions = [];
  answers = {};
  renderQuestions();
  setStatus("Ready to scan");
  checkApiKey();
});

async function checkApiKey() {
  try {
    const res = await chrome.runtime.sendMessage({ type: "GET_API_KEY" });
    const alert = $("api-key-alert");
    if (!res?.apiKey) {
      alert.style.display = "flex";
    } else {
      alert.style.display = "none";
    }
  } catch(e) {
    console.error("[MCQ Solver] Error checking API key:", e);
  }
}

function openSettings() {
  chrome.runtime.openOptionsPage();
}

// ─── Scanning ─────────────────────────────────────────────────────────────
async function scanPage() {
  if (!activeTabId) return;

  showLoading("Scanning page for MCQ questions...");
  setStatus("Scanning...");

  try {
    const response = await chrome.tabs.sendMessage(activeTabId, {
      type: "GET_MCQ_DATA",
    });

    console.log("[MCQ Solver Panel] Scan response:", response);

    if (response?.type === "code") {
      handleCodeChallenge(response.payload);
      return;
    }

    questions = response?.questions || [];
    answers = {};
    updateStats();
    renderQuestions();

    if (questions.length === 0) {
      setStatus("No MCQs found on this page.");
    } else {
      setStatus(`Found ${questions.length} question${questions.length !== 1 ? "s" : ""}`);
      $("solve-all-btn").disabled = false;
    }
  } catch (err) {
    setStatus("Could not scan — try refreshing the page.");
    console.error("[MCQ Solver Panel] Scan error:", err);
  } finally {
    hideLoading();
  }
}

// ─── Solve Single ─────────────────────────────────────────────────────────
async function solveSingle(questionId) {
  const question = questions.find((q) => q.id === questionId);
  if (!question) return;

  // Mark card as loading
  const card = document.querySelector(`[data-id="${questionId}"]`);
  if (card) {
    const btn = card.querySelector(".solve-btn");
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = `<div class="btn-spinner"></div> Thinking...`;
    }
  }

  try {
    console.log("[MCQ Solver Panel] Solving:", question.question.slice(0, 50), "with", question.options.length, "options");

    const result = await chrome.runtime.sendMessage({
      type: "SOLVE_MCQ",
      payload: { question: question.question, options: question.options },
    });

    console.log("[MCQ Solver Panel] Solve result:", result);

    if (!result || result.error) {
      renderCardError(questionId, result?.error || "No response from AI");
      return;
    }

    answers[questionId] = result;
    renderCard(question, questions.indexOf(question));
    updateStats();

    // Highlight on the page
    try {
      const highlightResult = await chrome.tabs.sendMessage(activeTabId, {
        type: "HIGHLIGHT_ANSWER",
        payload: { questionId, answerIndex: result.answerIndex },
      });
      console.log("[MCQ Solver Panel] Highlight result:", highlightResult);
    } catch (hlErr) {
      console.warn("[MCQ Solver Panel] Highlight failed:", hlErr);
    }
  } catch (err) {
    console.error("[MCQ Solver Panel] Solve error:", err);
    renderCardError(questionId, "Failed to solve: " + err.message);
  }
}

// ─── Solve All ────────────────────────────────────────────────────────────
async function solveAll() {
  if (!questions.length) return;

  const unsolvedQuestions = questions.filter((q) => !answers[q.id]);
  if (!unsolvedQuestions.length) {
    setStatus("All questions already solved!");
    return;
  }

  showLoading(`Solving ${unsolvedQuestions.length} question${unsolvedQuestions.length !== 1 ? "s" : ""}...`);
  setStatus("Solving with AI...");

  let successCount = 0;
  let errorCount = 0;

  for (let i = 0; i < unsolvedQuestions.length; i++) {
    const q = unsolvedQuestions[i];
    $("loading-text").textContent = `Solving question ${i + 1} of ${unsolvedQuestions.length}...`;

    try {
      console.log(`[MCQ Solver Panel] Solving ${i+1}/${unsolvedQuestions.length}:`, q.question.slice(0, 50));

      const result = await chrome.runtime.sendMessage({
        type: "SOLVE_MCQ",
        payload: { question: q.question, options: q.options },
      });

      console.log(`[MCQ Solver Panel] Result for Q${i+1}:`, result);

      if (result && !result.error) {
        answers[q.id] = result;
        renderCard(q, questions.indexOf(q));
        successCount++;

        // Highlight on page
        try {
          await chrome.tabs.sendMessage(activeTabId, {
            type: "HIGHLIGHT_ANSWER",
            payload: { questionId: q.id, answerIndex: result.answerIndex },
          });
        } catch(hlErr) {
          console.warn("[MCQ Solver Panel] Highlight failed for", q.id, hlErr);
        }
      } else {
        errorCount++;
        renderCardError(q.id, result?.error || "Unknown error");
      }
    } catch (err) {
      errorCount++;
      console.error(`[MCQ Solver Panel] Error solving Q${i+1}:`, err);
      renderCardError(q.id, "Request failed: " + err.message);
    }

    updateStats();
  }

  hideLoading();

  // Accurate status message
  if (errorCount === 0) {
    setStatus(`Solved ${successCount}/${questions.length} questions ✓`);
  } else if (successCount === 0) {
    setStatus(`All ${errorCount} questions failed — check API key`);
  } else {
    setStatus(`Solved ${successCount}, failed ${errorCount} of ${questions.length}`);
  }
}

// ─── Clear ────────────────────────────────────────────────────────────────
async function clearAll() {
  questions = [];
  answers = {};
  currentChallenge = null;
  renderQuestions();
  updateStats();
  setStatus("Cleared");
  $("solve-all-btn").disabled = true;

  if (activeTabId) {
    try {
      await chrome.tabs.sendMessage(activeTabId, { type: "CLEAR_HIGHLIGHTS" });
    } catch(e) {}
  }
}

// ─── Code Challenge UI ────────────────────────────────────────────────────
let currentChallenge = null;

function handleCodeChallenge(challenge) {
  currentChallenge = challenge;
  questions = [];
  answers = {};
  
  $("stats-bar").style.display = "none";
  $("empty-state").style.display = "none";
  $("solve-all-btn").disabled = true;
  
  const list = $("questions-list");
  list.innerHTML = `
    <div class="question-card" style="border-left: 3px solid #8b5cf6;">
      <div class="card-header">
        <div class="card-question">
          <div style="font-weight: 700; color: #fff; margin-bottom: 5px;">Interactive Coding Challenge</div>
          <span class="type-badge" style="background:#8b5cf6; color:white;">Code Mode</span>
        </div>
      </div>
      <div style="font-size: 13px; color: var(--text-muted); margin-bottom: 15px; padding: 10px; background: var(--bg-dark); border-radius: 6px; max-height: 150px; overflow-y: auto;">
        ${escapeHtml(challenge.instructions.slice(0, 1000))}${challenge.instructions.length > 1000 ? '...' : ''}
      </div>
      <div class="card-footer" style="display:flex; flex-direction:column; gap:10px;">
        <button class="solve-btn solve-code-btn" style="background-color: var(--primary); width: 100%; justify-content: center;">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:6px;"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>
          Generate Code Solution
        </button>
        <div id="code-result" style="display:none; width: 100%;">
           <pre style="background:#111; padding:12px; border-radius:6px; font-size:12px; overflow-x:auto; margin:0; border: 1px solid var(--border);"><code id="code-output" style="color:#a5d6ff;"></code></pre>
           <button id="copy-code-btn" class="solve-btn" style="margin-top:10px; width:100%; background:var(--bg-card); border:1px solid var(--border); justify-content:center;">Copy code to clipboard</button>
        </div>
      </div>
    </div>
  `;

  list.querySelector(".solve-code-btn").addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = `<div class="btn-spinner"></div> Writing Code...`;
    
    try {
      const result = await chrome.runtime.sendMessage({
        type: "SOLVE_CODE",
        payload: { instructions: challenge.instructions, currentCode: challenge.currentCode }
      });
      
      if (result && result.code) {
        btn.innerHTML = `✓ Solution Generated`;
        btn.style.backgroundColor = "#22c55e";
        $("code-result").style.display = "block";
        $("code-output").textContent = result.code;
        
        $("copy-code-btn").addEventListener("click", () => {
          navigator.clipboard.writeText(result.code);
          $("copy-code-btn").textContent = "✓ Copied to clipboard!";
          setTimeout(() => $("copy-code-btn").textContent = "Copy code to clipboard", 2500);
        });

      } else {
        btn.innerHTML = `Error: ${result.error || "Failed"}`;
        btn.disabled = false;
      }
    } catch(err) {
      btn.innerHTML = `Failed to generate`;
      console.error(err);
      btn.disabled = false;
    }
  });

  setStatus("Coding Challenge Mode");
  hideLoading();
}

// ─── Rendering ────────────────────────────────────────────────────────────
function renderQuestions() {
  const list = $("questions-list");
  const empty = $("empty-state");

  list.innerHTML = "";

  if (questions.length === 0) {
    empty.style.display = "flex";
    $("stats-bar").style.display = "none";
    return;
  }

  empty.style.display = "none";
  $("stats-bar").style.display = "flex";

  questions.forEach((q, i) => renderCard(q, i));
}

function renderCard(question, index) {
  const list = $("questions-list");
  const existingCard = list.querySelector(`[data-id="${question.id}"]`);
  const answer = answers[question.id];
  const isSolved = answer && !answer.error;
  const hasError = answer && answer.error;

  const typeLabels = { radio: "Radio", list: "List", class: "Custom" };
  const typeBadge = typeLabels[question.type] || question.type;

  const optionsHtml = question.options
    .map((opt, i) => {
      const letter = String.fromCharCode(65 + i);
      const isCorrect = isSolved && i === answer.answerIndex;
      const isWrong = isSolved && i !== answer.answerIndex;
      return `
        <div class="card-option ${isCorrect ? "correct" : ""} ${isWrong ? "wrong-opt" : ""}">
          <span class="opt-letter">${isCorrect ? "✓" : letter}</span>
          <span>${escapeHtml(opt.text.slice(0, 120))}</span>
        </div>
      `;
    })
    .join("");

  let explanationHtml = "";

  if (isSolved) {
    const pct = Math.round((answer.confidence || 0) * 100);
    const cls = pct >= 80 ? "high" : pct >= 50 ? "medium" : "low";
    const confidenceHtml = `<span class="confidence-pill ${cls}">● ${pct}% confident</span>`;

    explanationHtml = `
      <div class="explanation-box show">
        ${confidenceHtml}
        ${answer.explanation ? `<div><strong>Why:</strong> ${escapeHtml(answer.explanation)}</div>` : ""}
      </div>
    `;
  }

  const solvedStateCls = isSolved ? "solved-state" : "";
  const solvedBtnLabel = isSolved
    ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M20 6L9 17l-5-5" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg> Solved`
    : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M13 10V3L4 14h7v7l9-11h-7z" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg> Solve`;

  const cardHtml = `
    <div class="question-card ${isSolved ? "solved" : ""} ${hasError ? "error" : ""}" data-id="${question.id}" style="animation-delay: ${index * 0.04}s">
      <div class="card-header">
        <div class="card-num">${index + 1}</div>
        <div class="card-question">
          ${escapeHtml(question.question)}
          <span class="type-badge">${typeBadge}</span>
        </div>
      </div>
      <div class="card-options">${optionsHtml}</div>
      ${explanationHtml}
      ${hasError ? `<div class="error-box">⚠ ${escapeHtml(answer.error)}</div>` : ""}
      <div class="card-footer">
        <button class="solve-btn ${solvedStateCls}" data-qid="${question.id}" ${isSolved ? "disabled" : ""}>
          ${solvedBtnLabel}
        </button>
        ${isSolved ? `
          <button class="highlight-btn" data-qid="${question.id}" title="Re-highlight on page">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
              <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" stroke="currentColor" stroke-width="2"/>
              <path d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" stroke="currentColor" stroke-width="2"/>
            </svg>
          </button>
        ` : ""}
      </div>
    </div>
  `;

  if (existingCard) {
    existingCard.outerHTML = cardHtml;
  } else {
    list.insertAdjacentHTML("beforeend", cardHtml);
  }

  // Wire up buttons
  const newCard = list.querySelector(`[data-id="${question.id}"]`);
  newCard?.querySelector(".solve-btn")?.addEventListener("click", (e) => {
    solveSingle(e.currentTarget.dataset.qid);
  });
  newCard?.querySelector(".highlight-btn")?.addEventListener("click", async (e) => {
    const qid = e.currentTarget.dataset.qid;
    const ans = answers[qid];
    if (ans && !ans.error) {
      try {
        await chrome.tabs.sendMessage(activeTabId, {
          type: "HIGHLIGHT_ANSWER",
          payload: { questionId: qid, answerIndex: ans.answerIndex },
        });
      } catch(err) {
        console.warn("[MCQ Solver Panel] Re-highlight failed:", err);
      }
    }
  });
}

function renderCardError(questionId, errorMsg) {
  const q = questions.find((q) => q.id === questionId);
  if (!q) return;
  answers[questionId] = { error: errorMsg };
  renderCard(q, questions.indexOf(q));
}

// ─── Stats ────────────────────────────────────────────────────────────────
function updateStats() {
  const total = questions.length;
  const solved = Object.values(answers).filter((a) => !a.error).length;
  const errors = Object.values(answers).filter((a) => a.error).length;
  const pending = total - solved - errors;

  $("stat-total").textContent = total;
  $("stat-solved").textContent = solved;
  $("stat-pending").textContent = pending;

  if (total > 0) {
    $("stats-bar").style.display = "flex";
  }
}

// ─── UI Helpers ───────────────────────────────────────────────────────────
function setStatus(text) {
  $("status-text").textContent = text;
}

function showLoading(text = "Loading...") {
  $("loading-text").textContent = text;
  $("loading-overlay").style.display = "flex";
}

function hideLoading() {
  $("loading-overlay").style.display = "none";
}

function escapeHtml(str) {
  const d = document.createElement("div");
  d.appendChild(document.createTextNode(str || ""));
  return d.innerHTML;
}
