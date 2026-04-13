// content.js — MCQ Detector & Page Highlighter (v2 — robust rewrite)

(function () {
  "use strict";

  if (window.__mcqSolverInjected) return;
  window.__mcqSolverInjected = true;

  let detectedQuestions = [];
  let floatingBtn = null;
  let mutationDebounce = null;

  // ─── Helpers ──────────────────────────────────────────────────────────────

  function stableId(text, index) {
    let hash = 0;
    const str = (text || "").slice(0, 100) + "::" + index;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i);
      hash |= 0;
    }
    return "mcq-" + Math.abs(hash).toString(36);
  }

  function cleanText(el) {
    if (!el) return "";
    // Clone element, remove inputs/buttons/svgs, get remaining text
    const clone = el.cloneNode(true);
    clone.querySelectorAll("input, button, svg, script, style").forEach(x => x.remove());
    return (clone.innerText || clone.textContent || "").trim().replace(/\s+/g, " ");
  }

  function getDirectText(el) {
    if (!el) return "";
    let text = "";
    for (const node of el.childNodes) {
      if (node.nodeType === 3) { // Text node
        text += node.textContent;
      }
    }
    return text.trim();
  }

  // ─── Radio Group Detection (Strategy 1) ───────────────────────────────────

  function detectRadioGroups() {
    const allRadios = Array.from(document.querySelectorAll('input[type="radio"]'));
    if (!allRadios.length) return [];

    // Group radios by name attribute
    const namedGroups = new Map();
    const unnamedRadios = [];

    allRadios.forEach(radio => {
      const name = radio.getAttribute("name");
      if (name && name.length > 0) {
        if (!namedGroups.has(name)) namedGroups.set(name, []);
        namedGroups.get(name).push(radio);
      } else {
        unnamedRadios.push(radio);
      }
    });

    // For unnamed radios, group by nearest shared container
    if (unnamedRadios.length > 0) {
      const visited = new Set();
      unnamedRadios.forEach(radio => {
        if (visited.has(radio)) return;
        // Find siblings: other radios in the same parent/grandparent container
        let container = radio.parentElement;
        for (let depth = 0; depth < 5; depth++) {
          if (!container) break;
          const siblingsInContainer = unnamedRadios.filter(r => container.contains(r));
          if (siblingsInContainer.length >= 2) {
            const key = "__unnamed_" + Math.random().toString(36).slice(2);
            namedGroups.set(key, siblingsInContainer);
            siblingsInContainer.forEach(r => visited.add(r));
            break;
          }
          container = container.parentElement;
        }
      });
    }

    const results = [];
    let qIndex = 0;

    namedGroups.forEach((radios) => {
      if (radios.length < 2 || radios.length > 10) return;

      // Extract label text for each radio
      const options = radios.map(radio => {
        let text = "";

        // Method 1: label[for="id"]
        if (radio.id) {
          const label = document.querySelector(`label[for="${CSS.escape(radio.id)}"]`);
          if (label) text = cleanText(label);
        }

        // Method 2: Wrapping <label>
        if (!text) {
          const label = radio.closest("label");
          if (label) {
            text = cleanText(label);
          }
        }

        // Method 3: Next sibling element
        if (!text) {
          let sib = radio.nextElementSibling;
          if (sib) text = cleanText(sib);
        }

        // Method 4: Direct text nodes next to the radio
        if (!text && radio.parentElement) {
          const parent = radio.parentElement;
          text = cleanText(parent);
        }

        // Method 5: Closest option-like container text
        if (!text) {
          const optContainer = radio.closest("[class*='option'], [class*='choice'], [class*='answer'], li, td");
          if (optContainer) text = cleanText(optContainer);
        }

        return { text: text || "(empty option)", element: radio };
      });

      // Find the question text — look for the nearest question-like element
      const questionText = findQuestionText(radios[0], radios);
      if (!questionText || questionText.length < 3) return;

      // Skip if question text is same as an option (misdetection)
      const optTexts = options.map(o => o.text.toLowerCase());
      if (optTexts.includes(questionText.toLowerCase())) return;

      results.push({
        id: stableId(questionText, qIndex++),
        question: questionText,
        options,
        type: "radio",
        container: findQuestionContainer(radios[0]),
        elements: radios,
      });
    });

    return results;
  }

  // ─── Find Question Text ───────────────────────────────────────────────────

  function findQuestionText(firstOption, allOptions) {
    // Walk up the DOM to find the question container, then find question text within it
    let node = firstOption;

    for (let depth = 0; depth < 8; depth++) {
      const parent = node.parentElement;
      if (!parent || parent === document.body) break;

      // Check if this parent/ancestor contains all options
      const containsAll = allOptions ? allOptions.every(r => parent.contains(r)) : true;

      if (containsAll) {
        // Look for question text elements within this container
        // but NOT inside option elements

        // Try common question selectors first
        const questionSelectors = [
          "legend", ".question", ".question-text", ".stem",
          '[class*="question"]', '[class*="stem"]', '[class*="prompt"]',
          '[class*="Question"]',
        ];

        for (const sel of questionSelectors) {
          try {
            const qEl = parent.querySelector(sel);
            if (qEl && !isInsideOption(qEl)) {
              const text = cleanText(qEl);
              if (text.length > 10) return text;
            }
          } catch(e) {}
        }

        // Try heading/paragraph elements before the options
        const children = Array.from(parent.children);
        for (const child of children) {
          // Skip if this child contains radio buttons (it's options, not question)
          if (allOptions && allOptions.some(r => child.contains(r))) continue;

          const tag = child.tagName.toLowerCase();
          if (["h1","h2","h3","h4","h5","h6","p","legend","label","span","div"].includes(tag)) {
            const text = cleanText(child);
            if (text.length > 10 && !isInsideOption(child)) {
              return text;
            }
          }
        }
      }

      node = parent;
    }

    // Fallback: look for any preceding text element
    let prev = firstOption.closest("div, fieldset, form, section");
    if (prev) {
      const textEls = prev.querySelectorAll("p, h1, h2, h3, h4, h5, h6, legend, label, span, div");
      for (const el of textEls) {
        if (isInsideOption(el)) continue;
        const text = cleanText(el);
        if (text.length > 10 && text.includes("?")) return text;
      }
      for (const el of textEls) {
        if (isInsideOption(el)) continue;
        const text = cleanText(el);
        if (text.length > 10) return text;
      }
    }

    return null;
  }

  function isInsideOption(el) {
    return !!(el.closest("label[for], [class*='option'], [class*='choice'], [class*='answer'], [role='radio']") || 
              (el.querySelector && el.querySelector('input[type="radio"]')));
  }

  function findQuestionContainer(el) {
    return el.closest("form, fieldset, section, article, .question, [class*='question'], [class*='quiz']") || 
           el.closest("div") || 
           el.parentElement;
  }

  // ─── List-Based MCQ Detection (Strategy 2) ────────────────────────────────

  function detectListBasedMCQs() {
    const lists = document.querySelectorAll("ol, ul");
    const results = [];
    let qIndex = 0;

    lists.forEach((list) => {
      const items = Array.from(list.querySelectorAll(":scope > li"));
      if (items.length < 2 || items.length > 8) return;

      const optionPattern = /^([A-Ea-e][.\):]|[1-4][.\):]|\([A-Ea-e1-4]\))\s/;
      const matchingItems = items.filter(li => optionPattern.test(cleanText(li)));

      if (matchingItems.length < Math.max(2, items.length * 0.5)) return;

      const question = findQuestionText(list, null) ||
        (list.previousElementSibling ? cleanText(list.previousElementSibling) : null);

      if (!question || question.length < 5) return;

      const options = items.map(li => {
        let text = cleanText(li).replace(optionPattern, "").trim();
        return { text: text || cleanText(li), element: li };
      });

      results.push({
        id: stableId(question, qIndex++),
        question,
        options,
        type: "list",
        container: list,
        elements: items,
      });
    });

    return results;
  }

  // ─── Class-Based MCQ Detection (Strategy 3) ───────────────────────────────

  function detectClassBasedMCQs() {
    // Try to find question containers on popular quiz platforms
    const containerSelectors = [
      ".question", ".quiz-question", ".mcq-item", ".quiz-item",
      '[class*="question-container"]', '[class*="questionContainer"]',
      '[class*="quiz-question"]', '[data-question]',
      '[class*="question-wrapper"]', '[class*="questionWrapper"]',
    ];

    const results = [];
    const seen = new Set();
    let qIndex = 0;

    // Strategy 3a: Find question containers
    for (const containerSel of containerSelectors) {
      try {
        document.querySelectorAll(containerSel).forEach(container => {
          if (seen.has(container)) return;
          const mcq = extractMCQFromContainer(container);
          if (mcq) {
            seen.add(container);
            results.push({
              ...mcq,
              id: stableId(mcq.question, qIndex++),
            });
          }
        });
      } catch(e) {}
    }

    // Strategy 3b: Find question text elements and then look for nearby options
    if (results.length === 0) {
      const questionSelectors = [
        ".question", ".stem", ".question-text",
        '[class*="QuestionText"]', '[class*="question-text"]',
        '[class*="questionStem"]', '[data-testid*="question"]',
      ];

      for (const qSel of questionSelectors) {
        try {
          document.querySelectorAll(qSel).forEach(qEl => {
            if (seen.has(qEl)) return;
            const questionText = cleanText(qEl);
            if (!questionText || questionText.length < 5) return;

            // Look for options nearby — check various parent levels
            let parent = qEl.parentElement;
            for (let depth = 0; depth < 4; depth++) {
              if (!parent || parent === document.body) break;
              const mcq = extractOptionsFromContainer(parent, questionText, qEl);
              if (mcq && mcq.options.length >= 2) {
                seen.add(qEl);
                results.push({
                  ...mcq,
                  id: stableId(questionText, qIndex++),
                });
                break;
              }
              parent = parent.parentElement;
            }
          });
        } catch(e) {}
      }
    }

    return results;
  }

  function extractMCQFromContainer(container) {
    // Find question text within the container
    const questionSelectors = [
      ".question-text", ".stem", ".prompt", "legend",
      '[class*="question"]', '[class*="stem"]', '[class*="prompt"]',
      "h1", "h2", "h3", "h4", "h5", "h6", "p",
    ];

    let questionText = null;
    let questionEl = null;

    for (const sel of questionSelectors) {
      try {
        const el = container.querySelector(sel);
        if (el && !el.querySelector('input[type="radio"]')) {
          const text = cleanText(el);
          if (text.length > 10) {
            questionText = text;
            questionEl = el;
            break;
          }
        }
      } catch(e) {}
    }

    if (!questionText) return null;

    return extractOptionsFromContainer(container, questionText, questionEl);
  }

  function extractOptionsFromContainer(container, questionText, questionEl) {
    // Find individual option elements
    const optionSelectors = [
      ".option", ".choice", ".answer-choice", ".quiz-option",
      '[class*="option"]', '[class*="choice"]', '[class*="answer"]',
      '[role="radio"]', '[role="option"]',
      '[data-testid*="option"]', '[data-testid*="answer"]',
    ];

    let bestOptions = [];
    let bestSelector = "";

    for (const oSel of optionSelectors) {
      try {
        const found = Array.from(container.querySelectorAll(oSel));
        // Filter out elements that are ancestors of each other (keep deepest)
        const filtered = found.filter(el => {
          // Skip if it contains the question text element
          if (questionEl && el.contains(questionEl)) return false;
          // Skip if it IS the question element
          if (questionEl && el === questionEl) return false;
          // Skip if too large (probably a wrapper, not individual option)
          const text = cleanText(el);
          if (text.length > 500) return false;
          if (text.length < 1) return false;
          // Skip if text equals the question
          if (text === questionText) return false;
          return true;
        });

        // Remove nested duplicates: if option A is inside option B, keep only A
        const deduped = filtered.filter(el => {
          return !filtered.some(other => other !== el && other.contains(el));
        });

        if (deduped.length >= 2 && deduped.length > bestOptions.length) {
          bestOptions = deduped;
          bestSelector = oSel;
        }
      } catch(e) {}
    }

    if (bestOptions.length < 2) return null;

    const options = bestOptions.slice(0, 8).map(el => ({
      text: cleanText(el),
      element: el,
    }));

    // Verify options have unique, meaningful text
    const uniqueTexts = new Set(options.map(o => o.text));
    if (uniqueTexts.size < 2) return null;

    return {
      question: questionText,
      options,
      type: "class",
      container,
      elements: bestOptions,
    };
  }

  // ─── Coding Challenge Detection ───────────────────────────────────────────

  function detectCodingChallenge() {
    // Detect popular web editors (Monaco, CodeMirror)
    const editors = document.querySelectorAll(".monaco-editor, .react-codemirror2, .CodeMirror, [class*='editor-container']");
    const editorEls = Array.from(editors).filter(e => e.offsetHeight > 100);

    if (editorEls.length === 0) return null;

    // Find instructions. FCC typically uses these classes/ids
    let instructions = "";
    const instructionBlocks = document.querySelectorAll("#project-body, .description-container, [id*='description'], section[class*='instructions'], [data-cy='instructions-panel']");
    
    if (instructionBlocks.length > 0) {
      instructions = cleanText(instructionBlocks[0]);
    } else {
      // Generic fallback: grab readable text from the page but exclude the editor itself
      const clone = document.body.cloneNode(true);
      clone.querySelectorAll("input, button, svg, script, style, nav, footer, aside, .monaco-editor, .CodeMirror").forEach(x => x.remove());
      instructions = cleanText(clone).slice(0, 3000);
    }

    if (instructions.length < 50) return null; // Too short to be meaningful instructions

    let currentCode = "";
    try {
      const lines = editorEls[0].querySelectorAll(".view-line, .CodeMirror-line");
      if (lines.length > 0) {
        currentCode = Array.from(lines).map(l => l.textContent || "").join("\n");
      }
    } catch(e) {}

    return {
      id: "code-challenge-" + Math.abs(stableId(instructions, 0).replace("mcq-", "")),
      type: "code",
      instructions,
      currentCode,
      editorElement: editorEls[0]
    };
  }

  function injectCodeIntoEditor(code, editorEl) {
    if (!editorEl) return false;

    try {
      const textarea = editorEl.querySelector("textarea");
      if (textarea) {
        textarea.focus();
        
        // Simulating Ctrl+A down to select all
        textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true }));
        textarea.select();
        
        // Using execCommand is the most reliable way to trigger the editor's internal change events
        document.execCommand("insertText", false, code);
        return true;
      }
      
      // Fallback: Copy to clipboard
      navigator.clipboard.writeText(code).then(() => {
         alert("[MCQ Solver AI] Code copied to clipboard! Paste it into the editor.");
      });
      return true;
    } catch(e) {
      console.error("[MCQ Solver] Injection failed", e);
      return false;
    }
  }

  // ─── Main Detection ───────────────────────────────────────────────────────

  function deduplicateQuestions(questions) {
    const seen = new Set();
    return questions.filter(q => {
      const key = q.question.slice(0, 80).toLowerCase().replace(/\s+/g, " ");
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function detectAllMCQs() {
    const radioQ = detectRadioGroups();
    const listQ = detectListBasedMCQs();
    const classQ = detectClassBasedMCQs();

    console.log("[MCQ Solver] Detection results — Radio:", radioQ.length, "List:", listQ.length, "Class:", classQ.length);

    // Prefer radio detection over class detection for the same question
    const all = [...radioQ, ...listQ, ...classQ];
    const deduped = deduplicateQuestions(all);

    console.log("[MCQ Solver] After dedup:", deduped.length, "questions");
    deduped.forEach((q, i) => {
      console.log(`[MCQ Solver] Q${i+1}: "${q.question.slice(0,60)}" | ${q.options.length} options | type=${q.type}`);
      q.options.forEach((o, j) => console.log(`  Option ${String.fromCharCode(65+j)}: "${o.text.slice(0,60)}"`));
    });

    return deduped;
  }

  // ─── Highlighting ─────────────────────────────────────────────────────────

  function clearHighlights() {
    document.querySelectorAll(".mcq-solver-highlight").forEach(el => {
      el.classList.remove("mcq-solver-highlight");
      el.style.removeProperty("border");
      el.style.removeProperty("background");
      el.style.removeProperty("box-shadow");
      el.style.removeProperty("outline");
    });
    document.querySelectorAll(".mcq-solver-wrong").forEach(el => {
      el.classList.remove("mcq-solver-wrong");
      el.style.removeProperty("opacity");
      el.style.removeProperty("filter");
    });
    document.querySelectorAll(".mcq-solver-badge").forEach(el => el.remove());
  }

  function highlightAnswer(question, answerIndex) {
    if (!question || answerIndex < 0 || answerIndex >= question.options.length) {
      console.warn("[MCQ Solver] Cannot highlight — invalid index", answerIndex, "for", question?.options?.length, "options");
      return;
    }

    console.log("[MCQ Solver] Highlighting answer", answerIndex, "for:", question.question.slice(0, 50));

    question.options.forEach((opt, i) => {
      const el = opt.element;
      if (!el) return;

      // Find the best visible element to highlight
      const target = findHighlightTarget(el);

      if (i === answerIndex) {
        // Apply CSS class
        target.classList.add("mcq-solver-highlight");

        // ALSO apply inline styles to guarantee visibility regardless of page CSS
        target.style.setProperty("border", "3px solid #22c55e", "important");
        target.style.setProperty("background", "rgba(34, 197, 94, 0.15)", "important");
        target.style.setProperty("box-shadow", "0 0 15px rgba(34, 197, 94, 0.5), inset 0 0 8px rgba(34, 197, 94, 0.1)", "important");
        target.style.setProperty("outline", "none", "important");
        target.style.setProperty("border-radius", "8px", "important");
        target.style.setProperty("position", "relative", "important");

        // Add AI Answer badge
        if (!target.querySelector(".mcq-solver-badge")) {
          const badge = document.createElement("span");
          badge.className = "mcq-solver-badge";
          badge.textContent = "✓ AI Answer";
          badge.style.cssText = `
            display: inline-flex !important;
            align-items: center !important;
            margin-left: 10px !important;
            padding: 3px 10px !important;
            background: #22c55e !important;
            color: #fff !important;
            border-radius: 20px !important;
            font-size: 11px !important;
            font-weight: 700 !important;
            font-family: -apple-system, system-ui, sans-serif !important;
            box-shadow: 0 2px 8px rgba(34,197,94,0.5) !important;
            white-space: nowrap !important;
            vertical-align: middle !important;
            animation: none !important;
            z-index: 9999 !important;
          `;
          target.appendChild(badge);
        }

        // Scroll into view
        target.scrollIntoView({ behavior: "smooth", block: "center" });

      } else {
        // Dim wrong options
        target.classList.add("mcq-solver-wrong");
        target.style.setProperty("opacity", "0.45", "important");
        target.style.setProperty("filter", "grayscale(0.3)", "important");
      }
    });
  }

  function findHighlightTarget(el) {
    // For radio inputs, find the visible container (label, li, option div, etc.)
    if (el.tagName === "INPUT") {
      // Try wrapping label first
      const label = el.closest("label");
      if (label) return label;

      // Try label[for]
      if (el.id) {
        const forLabel = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (forLabel) return forLabel;
      }

      // Try closest option-like container
      const optContainer = el.closest(
        "li, [class*='option'], [class*='choice'], [class*='answer'], [role='radio'], [role='option']"
      );
      if (optContainer) return optContainer;

      // Try parent div (but not too high)
      let parent = el.parentElement;
      for (let i = 0; i < 3; i++) {
        if (!parent || parent === document.body) break;
        const hasText = cleanText(parent).length > 0;
        const isSmall = parent.children.length <= 5;
        if (hasText && isSmall) return parent;
        parent = parent.parentElement;
      }

      return el.parentElement || el;
    }

    // For non-input elements (like divs, lis), the element itself is usually the target
    return el;
  }

  // ─── Floating Button ──────────────────────────────────────────────────────

  let lastChallenge = null;

  function createFloatingButton() {
    if (floatingBtn) return;

    floatingBtn = document.createElement("div");
    floatingBtn.id = "mcq-solver-fab";
    floatingBtn.innerHTML = `
      <div class="mcq-fab-icon">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
          <path d="M9 12l2 2 4-4" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
          <path d="M21 12c0 4.97-4.03 9-9 9s-9-4.03-9-9 4.03-9 9-9 9 4.03 9 9z" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>
      </div>
      <span class="mcq-fab-label" id="mcq-fab-text">Auto Solve</span>
      <span class="mcq-fab-count" id="mcq-fab-count">0</span>
    `;

    floatingBtn.addEventListener("click", async () => {
      chrome.runtime.sendMessage({ type: "OPEN_SIDE_PANEL" });
      
      const label = floatingBtn.querySelector(".mcq-fab-label");
      const icon = floatingBtn.querySelector(".mcq-fab-icon");
      const badge = floatingBtn.querySelector(".mcq-fab-count");
      const originalText = label.textContent;
      const originalIcon = icon.innerHTML;

      // Determine task type (Code vs MCQ)
      if (lastChallenge) {
        // --- Handle Coding Challenge ---
        label.textContent = "Writing Code...";
        badge.style.display = "none";
        icon.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.5" stroke-dasharray="14 42" stroke-linecap="round"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite"/></circle></svg>`;
        
        try {
          const response = await chrome.runtime.sendMessage({
            type: "SOLVE_CODE",
            payload: { instructions: lastChallenge.instructions, currentCode: lastChallenge.currentCode }
          });

          if (response && response.code) {
            const injected = injectCodeIntoEditor(response.code, lastChallenge.editorElement);
            label.textContent = injected ? "Code Injected!" : "Copied!";
            icon.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M20 6L9 17l-5-5" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
            
            // Auto click 'Check Your Code' / 'Run' if it exists
            setTimeout(() => {
              const runBtns = Array.from(document.querySelectorAll("button")).filter(b => 
                b.textContent && (
                  b.textContent.toLowerCase().includes("check your code") || 
                  b.textContent.toLowerCase().includes("run code") ||
                  b.textContent.toLowerCase().includes("run test")
                )
              );
              if (runBtns.length > 0) runBtns[0].click();
            }, 800);

          } else {
            label.textContent = "Failed";
          }
        } catch (e) {
          console.error(e);
          label.textContent = "Error";
        }
      } 
      else {
        // --- Handle MCQs ---
        const questions = detectAllMCQs();
        detectedQuestions = questions;
        updateFabCount(questions.length);

        if (questions.length === 0) {
          alert("No MCQs or Code Challenges detected!");
          return;
        }

        label.textContent = "Solving...";
        icon.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.5" stroke-dasharray="14 42" stroke-linecap="round"><animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite"/></circle></svg>`;

        try {
          const response = await chrome.runtime.sendMessage({
            type: "SOLVE_ALL",
            payload: { questions: serializeQuestions(questions) }
          });

          if (response && response.results) {
            let solvedCount = 0;
            response.results.forEach(res => {
              if (!res.error) {
                const q = detectedQuestions.find(q => q.id === res.id);
                if (q) {
                  highlightAnswer(q, res.answerIndex);
                  
                  // Auto-click the correct option
                  const optionEl = q.options[res.answerIndex]?.element;
                  if (optionEl) {
                    try {
                      if (optionEl.tagName === "INPUT" && optionEl.type === "radio") {
                        optionEl.checked = true;
                        optionEl.dispatchEvent(new Event("change", { bubbles: true }));
                        optionEl.dispatchEvent(new Event("click", { bubbles: true }));
                      } else {
                        const radio = optionEl.querySelector('input[type="radio"]');
                        if (radio) {
                          radio.checked = true;
                          radio.dispatchEvent(new Event("change", { bubbles: true }));
                          radio.click();
                        } else {
                          optionEl.click();
                        }
                      }
                    } catch(e) {}
                  }
                  solvedCount++;
                }
              }
            });
            label.textContent = solvedCount > 0 ? `Solved ${solvedCount}!` : "Failed";
            icon.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M20 6L9 17l-5-5" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
          } else {
            label.textContent = "Failed";
          }
        } catch (e) {
          console.error("[MCQ Solver] Background solve failed:", e);
          label.textContent = "Error";
        }
      }

      setTimeout(() => {
        setupFabDisplay(); 
      }, 3000);
    });

    document.body.appendChild(floatingBtn);
  }

  function setupFabDisplay() {
    if (!floatingBtn) return;
    
    const label = floatingBtn.querySelector(".mcq-fab-label");
    const icon = floatingBtn.querySelector(".mcq-fab-icon");
    const badge = floatingBtn.querySelector(".mcq-fab-count");

    if (lastChallenge) {
      label.textContent = "Solve Code";
      icon.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>`;
      badge.style.display = "none";
    } else {
      label.textContent = "Solve MCQs";
      icon.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M9 12l2 2 4-4" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M21 12c0 4.97-4.03 9-9 9s-9-4.03-9-9 4.03-9 9-9 9 4.03 9 9z" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`;
      badge.style.display = detectedQuestions.length > 0 ? "flex" : "none";
      badge.textContent = detectedQuestions.length;
    }
  }

  function updateFabCount(count) {
    const badge = document.getElementById("mcq-fab-count");
    if (badge) {
      badge.textContent = count;
      badge.style.display = count > 0 ? "flex" : "none";
    }
  }

  // ─── Serialization ────────────────────────────────────────────────────────

  function serializeQuestions(questions) {
    return questions.map(q => ({
      id: q.id,
      question: q.question,
      options: q.options.map(o => ({ text: o.text })),
      type: q.type,
    }));
  }

  // ─── Message Listener ─────────────────────────────────────────────────────

  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.type === "GET_MCQ_DATA") {
      const challenge = detectCodingChallenge();
      
      if (challenge) {
        lastChallenge = challenge;
        detectedQuestions = [];
        if (!floatingBtn) createFloatingButton();
        setupFabDisplay();
        
        sendResponse({ type: "code", payload: { id: challenge.id, instructions: challenge.instructions, currentCode: challenge.currentCode } });
        return true;
      }
      
      lastChallenge = null;
      const questions = detectAllMCQs();
      detectedQuestions = questions;
      
      if (!floatingBtn && questions.length > 0) createFloatingButton();
      setupFabDisplay();
      
      sendResponse({ type: "mcq", questions: serializeQuestions(questions) });
      return true;
    }

    if (request.type === "HIGHLIGHT_ANSWER") {
      const { questionId, answerIndex } = request.payload;
      console.log("[MCQ Solver] >>> HIGHLIGHT request:", questionId, "answer:", answerIndex);
      console.log("[MCQ Solver] Available IDs:", detectedQuestions.map(q => q.id));

      const question = detectedQuestions.find(q => q.id === questionId);
      if (question) {
        highlightAnswer(question, answerIndex);

        // Auto-click if it's a radio button
        const optionEl = question.options[answerIndex]?.element;
        if (optionEl) {
          try {
            if (optionEl.tagName === "INPUT" && optionEl.type === "radio") {
              optionEl.checked = true;
              optionEl.dispatchEvent(new Event("change", { bubbles: true }));
              optionEl.dispatchEvent(new Event("click", { bubbles: true }));
            } else {
              const radio = optionEl.querySelector('input[type="radio"]');
              if (radio) {
                radio.checked = true;
                radio.dispatchEvent(new Event("change", { bubbles: true }));
                radio.click();
              } else {
                optionEl.click();
              }
            }
          } catch(e) {
            console.warn("[MCQ Solver] Auto-click failed:", e);
          }
        }

        sendResponse({ ok: true, highlighted: true });
      } else {
        console.warn("[MCQ Solver] Question NOT found for highlight:", questionId);
        sendResponse({ ok: false, error: "Question not found" });
      }
      return true;
    }

    if (request.type === "CLEAR_HIGHLIGHTS") {
      clearHighlights();
      sendResponse({ ok: true });
      return true;
    }

    if (request.type === "PING") {
      sendResponse({ ok: true });
      return true;
    }
  });

  // ─── Init ─────────────────────────────────────────────────────────────────

  function init() {
    console.log("[MCQ Solver] Content script initialized on:", location.href);

    const challenge = detectCodingChallenge();
    if (challenge) {
      lastChallenge = challenge;
      createFloatingButton();
      setupFabDisplay();
      console.log("[MCQ Solver] Auto-detected coding challenge on page load");
    } else {
      const questions = detectAllMCQs();
      detectedQuestions = questions;
      if (questions.length > 0) {
        createFloatingButton();
        setupFabDisplay();
        console.log("[MCQ Solver] Auto-detected", questions.length, "MCQs on page load");
      }
    }

    // Debounced MutationObserver
    const observer = new MutationObserver(() => {
      clearTimeout(mutationDebounce);
      mutationDebounce = setTimeout(() => {
        const hasChallenge = detectCodingChallenge();
        if (hasChallenge) {
          if (!lastChallenge) {
            lastChallenge = hasChallenge;
            if (!floatingBtn) createFloatingButton();
            setupFabDisplay();
          }
        } else {
          lastChallenge = null;
          const newQuestions = detectAllMCQs();
          if (newQuestions.length !== detectedQuestions.length) {
            detectedQuestions = newQuestions;
            if (newQuestions.length > 0 && !floatingBtn) createFloatingButton();
            setupFabDisplay();
          }
        }
      }, 2000);
    });

    observer.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    setTimeout(init, 500); // Small delay to let dynamic content render
  }
})();
