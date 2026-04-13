// popup.js — Extension popup logic

const $ = (id) => document.getElementById(id);

document.addEventListener("DOMContentLoaded", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  // Check API key status
  await checkStatus();

  // Open side panel
  $("open-panel-btn").addEventListener("click", async () => {
    if (tab) {
      await chrome.sidePanel.open({ tabId: tab.id });
      window.close();
    }
  });

  // Quick scan
  $("scan-btn").addEventListener("click", async () => {
    if (!tab) return;
    $("scan-btn").textContent = "Scanning...";
    $("scan-btn").disabled = true;

    try {
      const response = await chrome.tabs.sendMessage(tab.id, { type: "GET_MCQ_DATA" });
      const count = response?.questions?.length || 0;

      $("quick-result").style.display = "block";
      $("result-count").textContent = count > 0
        ? `${count} MCQ question${count !== 1 ? "s" : ""} found on this page`
        : "No MCQ questions detected on this page";
    } catch {
      $("quick-result").style.display = "block";
      $("result-count").textContent = "Could not scan — try refreshing the page";
    } finally {
      $("scan-btn").innerHTML = `
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none">
          <path d="M21 21l-6-6m2-5A7 7 0 1 1 3 10a7 7 0 0 1 14 0z" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
        </svg>
        Quick Scan`;
      $("scan-btn").disabled = false;
    }
  });

  // Options
  $("options-btn").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });

  // Clear highlights
  $("clear-btn").addEventListener("click", async () => {
    if (tab) {
      await chrome.tabs.sendMessage(tab.id, { type: "CLEAR_HIGHLIGHTS" }).catch(() => {});
      window.close();
    }
  });
});

async function checkStatus() {
  const dot = $("status-dot");
  const label = $("status-label");

  const res = await chrome.runtime.sendMessage({ type: "GET_API_KEY" });

  if (res?.apiKey) {
    dot.className = "status-dot ok";
    label.textContent = "API key configured · Ready";
  } else {
    dot.className = "status-dot warn";
    label.textContent = "API key missing — open Settings";
  }
}
