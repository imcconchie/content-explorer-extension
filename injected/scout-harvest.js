// Runs in EVERY frame on scout.yahoo.com (all_frames: true). Only acts
// when it detects it's running inside an iframe embed (window.top !==
// window.self) created by the Yahoo Everywhere side panel — see the
// iframe-embed path in sidepanel.js (runScoutEmbed).
//
// Three jobs:
//   1. Detect logged-out state (third-party-cookie partitioning is the
//      main risk of embedding Scout cross-site) and report it up.
//   2. Stream the rendered answer text out of Scout's own DOM to the
//      side panel, so we can (later) restyle it into our own UI.
//   3. On first mutation, dump a compact recon snapshot of the DOM so we
//      can learn the real selectors from a live session (the cached
//      Scout bundles that would have told us this are gone).
//
// This is deliberately heuristic: we don't have confirmed selectors, so
// we look for the largest growing text block plus common testid/role
// hints, and we log what we find. All findings go to the SW/side panel
// via chrome.runtime.sendMessage; nothing is assumed to be correct yet.

(() => {
  if (window.__yhoocgScoutHarvest) return;
  // Only harvest when we're inside a frame (the embed). A top-level Scout
  // tab is the user's own browsing — leave it alone.
  if (window.top === window.self) return;
  window.__yhoocgScoutHarvest = true;

  const send = (msg) => { try { chrome.runtime.sendMessage(msg); } catch (_) {} };

  const looksLoggedOut = () => {
    // Heuristics: sign-in affordances or a redirect to the login host.
    if (/login\.yahoo\.com|\/(login|signin)\b/i.test(location.href)) return true;
    const t = document.body ? document.body.innerText.slice(0, 4000) : "";
    if (/\bsign in\b/i.test(t) && /\byahoo\b/i.test(t) && t.length < 1500) return true;
    const signInLink = document.querySelector('a[href*="login.yahoo.com"], a[href*="/signin"], [data-ylk*="sign-in"]');
    return !!signInLink;
  };

  // Best-effort: find the element that holds the streamed answer. We look
  // for the deepest element whose text grows over time, biased toward
  // common assistant-message containers.
  const ANSWER_HINTS = [
    '[data-testid*="message"]',
    '[data-testid*="answer"]',
    '[data-role="assistant"]',
    '[class*="answer"]',
    '[class*="message"]',
    'article',
    'main',
  ];

  const findAnswerNode = () => {
    for (const sel of ANSWER_HINTS) {
      const nodes = document.querySelectorAll(sel);
      if (!nodes.length) continue;
      // pick the one with the most text
      let best = null, bestLen = 0;
      for (const n of nodes) {
        const len = (n.innerText || "").trim().length;
        if (len > bestLen) { best = n; bestLen = len; }
      }
      if (best && bestLen > 40) return { node: best, selector: sel, len: bestLen };
    }
    return null;
  };

  let reconSent = false;
  let lastText = "";
  let lastAnswerSelector = null;

  const dumpRecon = () => {
    if (reconSent) return;
    reconSent = true;
    // Compact structural snapshot: candidate selectors + their text length.
    const candidates = ANSWER_HINTS.map((sel) => {
      const nodes = document.querySelectorAll(sel);
      let maxLen = 0;
      nodes.forEach((n) => { maxLen = Math.max(maxLen, (n.innerText || "").length); });
      return { sel, count: nodes.length, maxTextLen: maxLen };
    });
    // Also grab any data-testid values present, for future targeting.
    const testids = Array.from(document.querySelectorAll("[data-testid]"))
      .slice(0, 40)
      .map((n) => n.getAttribute("data-testid"));
    send({
      type: "scout-harvest-recon",
      url: location.href,
      loggedOut: looksLoggedOut(),
      candidates,
      testids: Array.from(new Set(testids)),
      bodyLen: document.body ? document.body.innerText.length : 0,
    });
  };

  const tick = () => {
    if (looksLoggedOut()) {
      send({ type: "scout-harvest-loggedout", url: location.href });
      return; // no point scraping a login wall
    }
    const found = findAnswerNode();
    if (found) {
      lastAnswerSelector = found.selector;
      const text = (found.node.innerText || "").trim();
      if (text && text !== lastText) {
        lastText = text;
        send({ type: "scout-harvest-answer", text, selector: found.selector, url: location.href });
      }
    }
  };

  const start = () => {
    dumpRecon();
    tick();
    const obs = new MutationObserver(() => {
      // Debounce-ish: MutationObserver can fire rapidly during streaming.
      if (start._raf) return;
      start._raf = requestAnimationFrame(() => { start._raf = 0; tick(); });
    });
    obs.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    // Safety: re-dump recon after 3s in case the answer container only
    // appears post-hydration.
    setTimeout(() => { reconSent = false; dumpRecon(); }, 3000);
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
