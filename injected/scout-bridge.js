// ISOLATED-world content script on *://scout.yahoo.com/*. Pure relay
// between the extension service worker (chrome.runtime.sendMessage /
// onMessage) and the MAIN-world scout-mainworld.js (window.postMessage).
// See SCOUT_MAINWORLD.md.

(() => {
  if (window.__yhoocgScoutBridge) return;
  window.__yhoocgScoutBridge = true;

  let mainworldReady = false;
  const pending = [];

  // Ask the SW to inject the MAIN-world script into this tab; the SW
  // does the executeScript call because content scripts cannot inject
  // into MAIN world themselves.
  chrome.runtime.sendMessage({ type: "scout-inject-mainworld" });

  window.addEventListener("message", (e) => {
    if (e.source !== window) return;
    const d = e.data;
    if (!d || typeof d !== "object") return;

    if (d.type === "scout-mainworld-ready") {
      mainworldReady = true;
      // Report readiness to the SW so it stops holding queued requests.
      chrome.runtime.sendMessage({ type: "scout-bridge-ready" });
      // Drain anything that arrived before MAIN-world was live.
      while (pending.length) window.postMessage(pending.shift(), "*");
      return;
    }

    // Chunks / done / error flowing from MAIN → SW.
    if (d.type === "scout-bridge-chunk" || d.type === "scout-bridge-done" || d.type === "scout-bridge-error") {
      chrome.runtime.sendMessage(d);
    }
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || msg.type !== "scout-bridge-request") return;
    if (mainworldReady) window.postMessage(msg, "*");
    else pending.push(msg);
  });
})();
