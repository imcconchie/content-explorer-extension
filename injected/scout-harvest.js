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

  // Conservative: the only reliable "logged out / broken" signal is being
  // redirected to the login host, or a login wall with no answer content.
  // A generic profile/sign-in icon is NOT enough — Scout serves answers to
  // anonymous users too, so "answer content present" is the real proof it
  // works. findAnswerNode() is defined below; this runs after.
  const looksBroken = () => {
    if (/login\.yahoo\.com/i.test(location.href)) return true;
    // Only if there's genuinely no answer AND the page is a short shell
    // with a sign-in CTA do we call it broken.
    const found = findAnswerNode();
    if (found) return false;
    const body = document.body ? document.body.innerText : "";
    const signIn = document.querySelector('a[href*="login.yahoo.com"]');
    return !!signIn && body.length < 800;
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

  // Build a stable-ish CSS path for a node (tag + first class + testid),
  // walking up to <body>. Used so we can target the answer container from
  // our own code later without guessing.
  const describeChain = (node) => {
    const chain = [];
    let el = node;
    while (el && el !== document.body && chain.length < 12) {
      chain.push({
        tag: el.tagName ? el.tagName.toLowerCase() : "?",
        cls: (el.className && typeof el.className === "string") ? el.className.slice(0, 80) : "",
        testid: el.getAttribute ? el.getAttribute("data-testid") : null,
        role: el.getAttribute ? el.getAttribute("role") : null,
      });
      el = el.parentElement;
    }
    return chain;
  };

  const dumpRecon = () => {
    if (reconSent) return;
    reconSent = true;
    const candidates = ANSWER_HINTS.map((sel) => {
      const nodes = document.querySelectorAll(sel);
      let maxLen = 0;
      nodes.forEach((n) => { maxLen = Math.max(maxLen, (n.innerText || "").length); });
      return { sel, count: nodes.length, maxTextLen: maxLen };
    });
    const testids = Array.from(document.querySelectorAll("[data-testid]"))
      .slice(0, 60)
      .map((n) => n.getAttribute("data-testid"));
    const found = findAnswerNode();
    send({
      type: "scout-harvest-recon",
      url: location.href,
      broken: looksBroken(),
      matchedSelector: found ? found.selector : null,
      answerChain: found ? describeChain(found.node) : null,
      candidates,
      testids: Array.from(new Set(testids)),
      bodyLen: document.body ? document.body.innerText.length : 0,
    });
  };

  // Produce a lightly-cleaned HTML fragment from the answer node for the
  // native (scrape) render mode: clone, drop non-content elements, strip
  // every attribute except href on <a>. The side panel sanitizes again
  // against an allow-list before inserting, so this is defense-in-depth,
  // not the only guard.
  const KILL_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "BUTTON", "INPUT", "TEXTAREA", "IFRAME", "FORM", "IMG", "PICTURE", "VIDEO"]);
  const extractRichHtml = (node) => {
    let clone;
    try { clone = node.cloneNode(true); } catch (_) { return ""; }
    const walk = (el) => {
      const kids = Array.from(el.childNodes);
      for (const child of kids) {
        if (child.nodeType === 1) {
          if (KILL_TAGS.has(child.tagName)) { child.remove(); continue; }
          // strip all attributes except href on anchors
          for (const attr of Array.from(child.attributes)) {
            if (!(child.tagName === "A" && attr.name === "href")) child.removeAttribute(attr.name);
          }
          walk(child);
        }
      }
    };
    walk(clone);
    return (clone.innerHTML || "").slice(0, 60000);
  };

  const tick = () => {
    if (looksBroken()) {
      send({ type: "scout-harvest-broken", url: location.href });
      return;
    }
    const found = findAnswerNode();
    if (found) {
      lastAnswerSelector = found.selector;
      const text = (found.node.innerText || "").trim();
      if (text && text !== lastText) {
        lastText = text;
        send({
          type: "scout-harvest-answer",
          text,
          html: extractRichHtml(found.node),
          selector: found.selector,
          url: location.href,
        });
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
