// scout-content.js — runs in the ISOLATED world of scout.yahoo.com/chat.
//
// Bridges window.postMessage (from MAIN-world hook) to
// chrome.runtime.sendMessage (which the service worker relays to the sidepanel).
//
// Also implements a DOM-based fallback path (Option B) in case the fetch hook
// misses — e.g. if Scout changes to a WebSocket transport, or if a future
// bundle captures fetch before document_start (shouldn't happen but...).

(function () {
  "use strict";

  const CHANNEL = "scout-proto-v1";
  let hookReady = false;
  let latestStreamId = null;

  // ---- MAIN-world messages --------------------------------------------------

  window.addEventListener("message", (event) => {
    // Only accept same-window messages from our hook.
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.__scoutProto !== CHANNEL) return;

    switch (data.type) {
      case "hook-ready":
        hookReady = true;
        safeSend({ action: "scout:ready", transport: "fetch-hook" });
        break;

      case "chat-start":
        latestStreamId = data.streamId;
        break;

      case "chat-chunk": {
        // Parse the SSE event. Scout uses Vercel AI SDK framing:
        //   data: {"type":"start",...}
        //   data: {"type":"data-...", ...}
        //   data: [DONE]
        const parsed = parseSseEvent(data.raw);
        if (parsed) {
          safeSend({
            action: "scout:chunk",
            streamId: data.streamId,
            event: parsed,
          });
        }
        break;
      }

      case "chat-done":
        safeSend({ action: "scout:done", streamId: data.streamId });
        break;

      case "chat-error":
        safeSend({
          action: "scout:error",
          streamId: data.streamId,
          reason: data.message || `status:${data.status}`,
        });
        break;
    }
  });

  // ---- SSE parsing ----------------------------------------------------------

  function parseSseEvent(raw) {
    // SSE events can have multiple `data:` lines, plus event:/id:/retry:.
    // We care primarily about data:. Join multiple data lines with \n per spec.
    const lines = raw.split(/\r?\n/);
    let dataLines = [];
    let eventName = null;
    for (const line of lines) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      } else if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      }
    }
    if (dataLines.length === 0) return null;
    const dataStr = dataLines.join("\n");

    if (dataStr === "[DONE]") {
      return { type: "done", event: eventName };
    }

    try {
      const json = JSON.parse(dataStr);
      return { type: "data", event: eventName, payload: json };
    } catch {
      // Non-JSON payload — forward as raw text, let sidepanel decide.
      return { type: "text", event: eventName, text: dataStr };
    }
  }

  // ---- DOM fallback (Option B) ---------------------------------------------
  //
  // If the fetch hook hasn't reported `hook-ready` within 2s, or if we see the
  // Scout UI render answer text without any chunks arriving, fall back to
  // watching the DOM for the answer container. This is brittle (DOM selectors
  // will drift) but it's a safety net.
  //
  // NOTE: the exact selector for Scout's answer node needs to be verified in
  // Chrome DevTools. Placeholder below assumes something like:
  //   [data-testid="chat-message-assistant"] or similar.

  setTimeout(() => {
    if (hookReady) return;
    console.warn("[scout-content] fetch hook did not fire; enabling DOM fallback");
    enableDomFallback();
  }, 2500);

  function enableDomFallback() {
    safeSend({ action: "scout:ready", transport: "dom-observer" });

    // Placeholder: adjust to Scout's actual assistant-message selector.
    const ASSISTANT_SELECTOR = [
      '[data-testid="chat-message-assistant"]',
      '[data-role="assistant"]',
      ".assistant-message",
      // Last-resort: watch the main chat pane generically. Risk: false hits.
      'main [role="article"]',
    ].join(",");

    let lastText = "";
    const observer = new MutationObserver(() => {
      const nodes = document.querySelectorAll(ASSISTANT_SELECTOR);
      if (!nodes.length) return;
      // Concatenate all assistant messages; report the delta since last tick.
      const text = Array.from(nodes).map((n) => n.innerText).join("\n\n");
      if (text && text !== lastText) {
        const delta = text.startsWith(lastText)
          ? text.slice(lastText.length)
          : text; // text shrunk — full re-render
        lastText = text;
        safeSend({
          action: "scout:chunk",
          transport: "dom",
          event: { type: "text", text: delta },
        });
      }
    });

    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
    });

    // DOM mode has no clean "done" signal. Heuristic: no new text for 4s
    // after the first chunk = done. This is the weakest link of the fallback.
    let lastChange = Date.now();
    const originalCb = observer.takeRecords;
    void originalCb; // placate linter
    const tick = setInterval(() => {
      if (lastText && Date.now() - lastChange > 4000) {
        clearInterval(tick);
        observer.disconnect();
        safeSend({ action: "scout:done", transport: "dom" });
      }
    }, 500);
    // Track lastChange via a second observer on the same tree — cheap.
    new MutationObserver(() => { lastChange = Date.now(); })
      .observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  }

  // ---- send helper ----------------------------------------------------------

  function safeSend(msg) {
    try {
      if (!chrome.runtime?.id) return;
      chrome.runtime.sendMessage(msg).catch(() => {});
    } catch { /* context invalidated */ }
  }
})();
