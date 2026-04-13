// background.js — Service Worker for MCQ Solver AI Extension

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

// Open side panel when extension icon is clicked
chrome.action.onClicked.addListener((tab) => {
  chrome.sidePanel.open({ tabId: tab.id });
});

// Listen for messages from content script or popup
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "SOLVE_MCQ") {
    handleSolveMCQ(request.payload).then(sendResponse).catch((err) => {
      sendResponse({ error: err.message });
    });
    return true; // keep channel open for async
  }

  if (request.type === "SOLVE_ALL") {
    handleSolveAll(request.payload).then(sendResponse).catch((err) => {
      sendResponse({ error: err.message });
    });
    return true;
  }

  if (request.type === "SOLVE_CODE") {
    handleSolveCode(request.payload).then(sendResponse).catch((err) => {
      sendResponse({ error: err.message });
    });
    return true;
  }

  if (request.type === "GET_API_KEY") {
    chrome.storage.sync.get(["geminiApiKey"], (result) => {
      sendResponse({ apiKey: result.geminiApiKey || null });
    });
    return true;
  }
});

async function getApiKey() {
  return new Promise((resolve) => {
    chrome.storage.sync.get(["apiProvider", "apiKey", "geminiApiKey", "geminiModel"], (result) => {
      resolve({
        provider: result.apiProvider || "gemini",
        key: result.apiKey || result.geminiApiKey || null,
        model: result.geminiModel || "gemini-2.0-flash",
      });
    });
  });
}

async function handleSolveMCQ({ question, options }) {
  const { provider, key, model } = await getApiKey();

  if (!key) {
    return {
      error: "No API key found. Please set your API key in the extension options.",
    };
  }

  const optionLines = options
    .map((opt, i) => `${String.fromCharCode(65 + i)}) ${opt.text}`)
    .join("\n");

  const systemPrompt = `You are an expert academic quiz solver with deep knowledge across all subjects including science, math, history, geography, literature, computer science, and general knowledge.

INSTRUCTIONS:
1. Read the question very carefully — pay attention to keywords like "NOT", "EXCEPT", "ALWAYS", "NEVER", "MOST", "LEAST", "BEST", etc.
2. Think step by step about each option.
3. Eliminate obviously wrong answers first.
4. Select the BEST correct answer.

You MUST respond with ONLY a valid JSON object — no markdown, no commentary, no code fences. Use this exact format:
{"answer": "A", "confidence": 0.95, "explanation": "Short reason why this is correct"}

The "answer" field MUST be exactly one letter matching the correct option (A, B, C, D, etc.). Do NOT include the parenthesis or option text, only the letter.`;

  const userPrompt = `QUESTION:\n${question}\n\nOPTIONS:\n${optionLines}`;

  try {
    let response;
    
    if (provider === "gemini") {
      response = await fetch(
        `${GEMINI_API_BASE}/${model}:generateContent?key=${key}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: systemPrompt + "\n\n" + userPrompt }] }],
            generationConfig: {
              temperature: 0.0,
              maxOutputTokens: 300,
            },
          }),
        }
      );
    } else {
      // Groq and OpenRouter (OpenAI Format)
      const baseUrl = provider === "groq" 
        ? "https://api.groq.com/openai/v1/chat/completions"
        : "https://openrouter.ai/api/v1/chat/completions";

      response = await fetch(baseUrl, {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "Authorization": `Bearer ${key}`
        },
        body: JSON.stringify({
          model: model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ],
          temperature: 0.0,
          max_tokens: 300
        }),
      });
    }

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      throw new Error(
        errBody?.error?.message || errBody?.message || `API error: ${response.status}`
      );
    }

    const data = await response.json();
    
    let rawText = "";
    if (provider === "gemini") {
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    } else {
      rawText = data?.choices?.[0]?.message?.content || "";
    }

    console.log("[MCQ Solver] Raw AI response:", rawText);

    // Extract JSON from the response (handle markdown code blocks)
    const jsonMatch = rawText.match(/\{[\s\S]*?\}/);
    if (!jsonMatch) throw new Error("Could not parse AI response: " + rawText.slice(0, 200));

    const parsed = JSON.parse(jsonMatch[0]);

    // Convert letter to index — handle both "A" and "A)" etc.
    const letterStr = (parsed.answer || "").replace(/[^A-Za-z]/g, "").toUpperCase();
    const letterIndex = letterStr.length === 1
      ? letterStr.charCodeAt(0) - 65
      : -1;

    if (letterIndex < 0 || letterIndex >= options.length) {
      throw new Error(`AI returned invalid answer letter: "${parsed.answer}" for ${options.length} options`);
    }

    return {
      answerLetter: letterStr,
      answerIndex: letterIndex,
      confidence: parsed.confidence || 0,
      explanation: parsed.explanation || "",
    };
  } catch (err) {
    console.error("[MCQ Solver] API error:", err);
    return { error: err.message };
  }
}

async function handleSolveAll({ questions }) {
  const results = [];
  for (const q of questions) {
    const result = await handleSolveMCQ(q);
    results.push({ id: q.id, ...result });
  }
  return { results };
}

async function handleSolveCode({ instructions, currentCode }) {
  const { provider, key, model } = await getApiKey();

  if (!key) {
    return { error: "No API key found. Please set your API key in the extension options." };
  }

  const systemPrompt = `You are an expert programmer. Your task is to solve a coding challenge based on the provided instructions.
You must output ONLY the raw executable code that solves the challenge.
DO NOT wrap the code in markdown formatting like \`\`\`python or \`\`\`.
DO NOT provide any explanations or commentary.
Your output should be ONLY the code itself, exactly as it should be pasted directly into a raw text code editor.`;

  const userPrompt = `INSTRUCTIONS:\n${instructions}\n\nCURRENT EDITOR CODE:\n${currentCode || "(empty)"}\n\nProvide the final completed code following the instructions exactly.`;

  try {
    let response;
    
    if (provider === "gemini") {
      response = await fetch(
        `${GEMINI_API_BASE}/${model}:generateContent?key=${key}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: systemPrompt + "\n\n" + userPrompt }] }],
            generationConfig: {
              temperature: 0.0,
              maxOutputTokens: 2048,
            },
          }),
        }
      );
    } else {
      const baseUrl = provider === "groq" 
        ? "https://api.groq.com/openai/v1/chat/completions"
        : "https://openrouter.ai/api/v1/chat/completions";

      response = await fetch(baseUrl, {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "Authorization": `Bearer ${key}`
        },
        body: JSON.stringify({
          model: model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt }
          ],
          temperature: 0.0,
          max_tokens: 2048
        }),
      });
    }

    if (!response.ok) {
      const errBody = await response.json().catch(() => ({}));
      throw new Error(
        errBody?.error?.message || errBody?.message || `API error: ${response.status}`
      );
    }

    const data = await response.json();
    
    let rawText = "";
    if (provider === "gemini") {
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    } else {
      rawText = data?.choices?.[0]?.message?.content || "";
    }

    console.log("[MCQ Solver] Raw AI Code response length:", rawText.length);

    // Strip out markdown code blocks if the AI disobeyed
    let cleanCode = rawText.trim();
    cleanCode = cleanCode.replace(/^```[a-zA-Z]*\n/g, ""); // Remove starting ```python
    cleanCode = cleanCode.replace(/\n```$/g, "");          // Remove ending ```
    
    return { code: cleanCode.trim() };

  } catch (err) {
    console.error("[MCQ Solver] Code API error:", err);
    return { error: err.message };
  }
}
