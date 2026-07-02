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
  // Only a genuine redirect to the login host is a reliable "broken"
  // signal. Scout renders a "Sign in" link in its header even when it's
  // working and serving answers, so presence of a sign-in link is NOT
  // evidence of breakage (that heuristic produced false "sign-in wall"
  // messages). The side panel handles "no answer yet" with a timeout +
  // graceful reveal of Scout's own frame instead.
  const looksBroken = () => /login\.yahoo\.com/i.test(location.href);

  // Scout renders each answer paragraph as a <div> carrying a stable
  // "paragraph" class token (confirmed live via chrome-devtools: the rest
  // of the markup is hashed Tailwind utilities with no data-testids, so
  // .paragraph is the one reliable hook). We collect all of them in order
  // — that's the answer body with none of the surrounding chrome (tabs,
  // header, sign-in nudge, sources footer).
  const ANSWER_SELECTOR = ".paragraph";
  // Fallback heuristic if Scout ever drops the .paragraph class.
  const ANSWER_HINTS = ['[class*="markdown"]', '[class*="prose"]', "article", "main"];

  // Returns { nodes: [answer paragraph els], selector } or null.
  const findAnswerNodes = () => {
    const paras = document.querySelectorAll(ANSWER_SELECTOR);
    if (paras.length) return { nodes: Array.from(paras), selector: ANSWER_SELECTOR };
    for (const sel of ANSWER_HINTS) {
      const nodes = document.querySelectorAll(sel);
      let best = null, bestLen = 0;
      for (const n of nodes) {
        const len = (n.innerText || "").trim().length;
        if (len > bestLen) { best = n; bestLen = len; }
      }
      if (best && bestLen > 40) return { nodes: [best], selector: sel };
    }
    return null;
  };
  // Back-compat shim for looksBroken(): any answer node present?
  const findAnswerNode = () => {
    const r = findAnswerNodes();
    return r ? { node: r.nodes[0], selector: r.selector } : null;
  };

  // Frame-mode chrome crop. Hide Scout's own header, the All/Images/Videos/
  // News tab nav, and the "Never lose a chat" sign-in nudge so the framed
  // view shows just the answer. Text-driven (not class-driven) so it
  // survives Tailwind class churn. Harmless in scrape mode (frame offscreen).
  const cropChrome = () => {
    // Tab nav: a <nav> whose trimmed text is exactly the four tab labels.
    document.querySelectorAll("nav").forEach((nav) => {
      const t = (nav.innerText || "").replace(/\s+/g, " ").trim();
      if (/^All Images Videos News/.test(t) && t.length < 40) nav.style.display = "none";
    });
    // Sign-in nudge card.
    document.querySelectorAll("div").forEach((d) => {
      if (d.__yeCropped) return;
      const t = (d.innerText || "").trim();
      if (/^Never lose a chat/.test(t) && t.length < 200) { d.style.display = "none"; d.__yeCropped = true; }
    });
    // Top header/banner containing the Sign in control (only the topmost).
    const signIn = document.querySelector('a[href*="login.yahoo.com"]');
    if (signIn) {
      let el = signIn;
      // Walk up to a bar-like ancestor (short text, near top) and hide it.
      for (let i = 0; i < 5 && el && el !== document.body; i++) {
        const t = (el.innerText || "").trim();
        if (t.length < 60) { el.style.display = "none"; break; }
        el = el.parentElement;
      }
    }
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
          // Scout wraps in-text source links in a citation widget:
          //   <span data-it="citations:…"><div class="inline-citation"><a href="…">term</a></div></span>
          // The <a> is a real source link we want to keep, but the wrapper
          // <div>/<span> only render inline via classes we're about to strip
          // (a bare <div> would break the sentence onto its own line). So we
          // UNWRAP these wrappers after processing — keeping the inline <a>.
          const dataIt = child.getAttribute && child.getAttribute("data-it");
          const cls = (child.className && typeof child.className === "string") ? child.className : "";
          const isCitationWrap = (dataIt && /citation/i.test(dataIt)) || /inline-citation/i.test(cls);
          // strip all attributes except href on anchors
          for (const attr of Array.from(child.attributes)) {
            if (!(child.tagName === "A" && attr.name === "href")) child.removeAttribute(attr.name);
          }
          walk(child);
          if (isCitationWrap) {
            while (child.firstChild) el.insertBefore(child.firstChild, child);
            child.remove();
          }
        }
      }
    };
    walk(clone);
    return (clone.innerHTML || "").slice(0, 60000);
  };

  const tick = () => {
    cropChrome();
    if (looksBroken()) {
      send({ type: "scout-harvest-broken", url: location.href });
      return;
    }
    const found = findAnswerNodes();
    if (found) {
      lastAnswerSelector = found.selector;
      // Join all answer paragraphs in document order.
      const text = found.nodes.map((n) => (n.innerText || "").trim()).filter(Boolean).join("\n\n").trim();
      if (text && text !== lastText) {
        lastText = text;
        const html = found.nodes.map((n) => {
          const inner = extractRichHtml(n);
          return inner ? `<p>${inner}</p>` : "";
        }).join("");
        send({
          type: "scout-harvest-answer",
          text,
          html,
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
