// Runs in scout.yahoo.com's own JavaScript realm (MAIN world) via
// chrome.scripting.executeScript. Its fetch calls originate from
// Scout's own page context, which appears to be what Yahoo's Envoy
// edge (sidekick--mtls-production-usw2) requires to serve
// /api/v1/chat?fr=sct — see SCOUT_FAILURE.md and SCOUT_MAINWORLD.md.
//
// The ISOLATED-world content script (scout-bridge.js) relays messages
// between this script and the extension service worker via
// window.postMessage.

(() => {
  if (window.__yhoocgScoutMainworld) return;
  window.__yhoocgScoutMainworld = true;

  // Capture references at load time so late shadowing of window.fetch
  // or Response.prototype by Scout's own code can't intercept us.
  const _fetch = window.fetch.bind(window);
  const _postMessage = window.postMessage.bind(window);
  const _TextDecoder = window.TextDecoder;

  async function stream(requestId, chatId, msgId, query) {
    let res;
    try {
      res = await _fetch("/api/v1/chat?fr=sct", {
        method: "POST",
        credentials: "include",
        headers: { accept: "*/*", "content-type": "application/json" },
        body: JSON.stringify({
          id: chatId,
          message: { id: msgId, role: "user", parts: [{ type: "text", text: query }] },
          body: {},
          trigger: "submit-message",
        }),
      });
    } catch (err) {
      _postMessage({ type: "scout-bridge-error", requestId, message: String(err) }, "*");
      return;
    }

    if (!res.ok) {
      _postMessage({ type: "scout-bridge-error", requestId, status: res.status }, "*");
      return;
    }

    const reader = res.body.getReader();
    const decoder = new _TextDecoder();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        _postMessage({ type: "scout-bridge-chunk", requestId, text: decoder.decode(value, { stream: true }) }, "*");
      }
      const tail = decoder.decode();
      if (tail) _postMessage({ type: "scout-bridge-chunk", requestId, text: tail }, "*");
      _postMessage({ type: "scout-bridge-done", requestId }, "*");
    } catch (err) {
      _postMessage({ type: "scout-bridge-error", requestId, message: String(err) }, "*");
    }
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window) return;
    const d = e.data;
    if (!d || d.type !== "scout-bridge-request") return;
    stream(d.requestId, d.chatId, d.msgId, d.query);
  });

  _postMessage({ type: "scout-mainworld-ready" }, "*");
})();
