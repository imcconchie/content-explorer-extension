// sidepanel.js — Scout Inline Prototype
//
// Flow:
//   1. User types a query, hits Ask.
//   2. Generate a scoutSessionId, post {action:"scout:start"} to background.
//   3. Background opens hidden Scout tab, content script hooks fetch, streams
//      events back via chrome.runtime.sendMessage.
//   4. We listen on chrome.runtime.onMessage, filter by scoutSessionId, and
//      render.
//
// The exact shape of Scout's SSE events needs to be learned by observation —
// we handle the known Vercel AI SDK envelope types ("start", "text-delta",
// "data-*", "finish"/"[DONE]") with a best-effort renderer. Anything we don't
// understand gets appended verbatim to the debug log.

const $input  = document.getElementById("scout-input");
const $form   = document.getElementById("scout-form");
const $go     = document.getElementById("scout-go");
const $status = document.getElementById("scout-status");
const $answer = document.getElementById("scout-answer");
const $debug  = document.getElementById("scout-debug");

let currentSessionId = null;

// ---------------------------------------------------------------------------
// Form
// ---------------------------------------------------------------------------

$form.addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $input.value.trim();
  if (!q) return;

  // Cancel any in-flight session.
  if (currentSessionId) {
    chrome.runtime.sendMessage({ action: "scout:cancel", scoutSessionId: currentSessionId })
      .catch(() => {});
  }

  const sid = `sp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  currentSessionId = sid;

  $answer.textContent = "";
  $debug.textContent = "";
  setStatus("live", "Opening hidden tab...");
  setBusy(true);

  chrome.runtime.sendMessage({ action: "scout:start", query: q, scoutSessionId: sid })
    .then((resp) => {
      if (!resp?.ok) {
        setStatus("err", "Failed: " + (resp?.error || "unknown"));
        setBusy(false);
        currentSessionId = null;
        return;
      }
      log(`started session ${sid} (tab ${resp.tabId})`);
    })
    .catch((err) => {
      setStatus("err", "Failed: " + err.message);
      setBusy(false);
      currentSessionId = null;
    });
});

// ---------------------------------------------------------------------------
// Incoming stream
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg !== "object") return;
  if (!msg.action?.startsWith("scout:")) return;
  if (msg.scoutSessionId && msg.scoutSessionId !== currentSessionId) return;

  switch (msg.action) {
    case "scout:ready":
      setStatus("live", `Connected (${msg.transport || "?"})`);
      log(`ready via ${msg.transport}`);
      break;

    case "scout:chunk":
      handleChunk(msg);
      break;

    case "scout:done":
      setStatus("done", "Done");
      setBusy(false);
      currentSessionId = null;
      log("stream complete");
      break;

    case "scout:error":
      setStatus("err", "Error: " + (msg.reason || "unknown"));
      setBusy(false);
      currentSessionId = null;
      log(`error: ${msg.reason}`);
      break;
  }
});

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function handleChunk(msg) {
  const ev = msg.event;
  if (!ev) return;

  // DOM-fallback path: just append the delta text.
  if (msg.transport === "dom" && ev.type === "text") {
    appendAnswer(ev.text);
    log(`[dom] +${ev.text.length} chars`);
    return;
  }

  // fetch-hook path: we have parsed SSE events.
  if (ev.type === "done") {
    // Vercel AI SDK "[DONE]" marker; the hook will also emit chat-done.
    return;
  }

  if (ev.type === "text") {
    appendAnswer(ev.text);
    return;
  }

  if (ev.type !== "data") {
    log(`unknown event: ${JSON.stringify(ev)}`);
    return;
  }

  // ev.payload is the parsed JSON from a Vercel AI SDK data line.
  // Known shapes observed/documented:
  //   {"type":"start", ...}
  //   {"type":"text-delta", "delta":"..."} or {"type":"text", "text":"..."}
  //   {"type":"data-sources", "data":{...}}      — citations, etc.
  //   {"type":"finish"}
  //
  // We handle text-delta as the primary streaming content. Anything else goes
  // to the debug log for learning purposes.
  const p = ev.payload;
  if (!p || typeof p !== "object") return;

  switch (p.type) {
    case "start":
      log(`start`);
      break;

    case "text-delta":
    case "text_delta":
      if (typeof p.delta === "string") appendAnswer(p.delta);
      else if (typeof p.text === "string") appendAnswer(p.text);
      break;

    case "text":
      if (typeof p.text === "string") appendAnswer(p.text);
      break;

    case "finish":
      log("finish");
      break;

    default:
      if (typeof p.type === "string" && p.type.startsWith("data-")) {
        log(`${p.type}: ${JSON.stringify(p).slice(0, 200)}`);
      } else {
        log(`event ${p.type || "?"}`);
      }
  }
}

function appendAnswer(text) {
  if (!text) return;
  $answer.appendChild(document.createTextNode(text));
}

// ---------------------------------------------------------------------------
// UI helpers
// ---------------------------------------------------------------------------

function setStatus(cls, text) {
  $status.className = "status " + cls;
  $status.querySelector(".text").textContent = text;
}

function setBusy(busy) {
  $go.disabled = busy;
  $input.disabled = busy;
}

function log(line) {
  const t = new Date().toISOString().slice(11, 19);
  $debug.textContent += `[${t}] ${line}\n`;
  $debug.scrollTop = $debug.scrollHeight;
}
