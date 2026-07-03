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

  const contains = (a, b) => a === b || a.contains(b);

  // The answer is a mix of paragraphs, lists, tables and headings. Scout
  // marks each prose paragraph with a stable "paragraph" class token; the
  // tightest element that contains ALL of them is the answer body (its
  // parent starts pulling in the sources/related chrome). So we return the
  // common ancestor of every .paragraph node — that captures lists, tables
  // and headings interleaved between the paragraphs, not just the prose.
  const findAnswerContainer = () => {
    const paras = document.querySelectorAll(ANSWER_SELECTOR);
    if (paras.length) {
      let ca = paras[0];
      for (const p of paras) { while (ca && !contains(ca, p)) ca = ca.parentElement; }
      if (ca) return { node: ca, selector: ANSWER_SELECTOR + " (common ancestor)" };
    }
    for (const sel of ANSWER_HINTS) {
      const nodes = document.querySelectorAll(sel);
      let best = null, bestLen = 0;
      for (const n of nodes) {
        const len = (n.innerText || "").trim().length;
        if (len > bestLen) { best = n; bestLen = len; }
      }
      if (best && bestLen > 40) return { node: best, selector: sel };
    }
    return null;
  };
  // Back-compat shim for looksBroken() / recon: is an answer present?
  const findAnswerNode = () => findAnswerContainer();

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

  // Convert the answer container's DOM into clean semantic HTML that maps
  // onto the side panel's existing .scout-embed-answer styles (which style
  // p / ul / ol / li / table / h3-h6 / a). We:
  //   - drop non-content tags (script/style/svg/buttons/media)
  //   - unwrap Scout's inline-citation wrappers, keeping the real <a>
  //   - rename Scout's <div class="paragraph"> to <p>
  //   - unwrap every other non-semantic wrapper (div/span/section/…) so
  //     lists, tables and headings surface as clean top-level elements
  //   - strip all attributes except href on <a>
  const KILL_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "SVG", "BUTTON", "INPUT", "TEXTAREA", "IFRAME", "FORM", "IMG", "PICTURE", "VIDEO", "NAV"]);
  const KEEP_TAGS = new Set(["P", "UL", "OL", "LI", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD", "H1", "H2", "H3", "H4", "H5", "H6", "A", "STRONG", "B", "EM", "I", "CODE", "PRE", "BLOCKQUOTE", "BR", "HR"]);

  const renameEl = (el, tag) => {
    const n = el.ownerDocument.createElement(tag);
    while (el.firstChild) n.appendChild(el.firstChild);
    el.replaceWith(n);
    return n;
  };

  // Is this element a standalone "section question" Scout interleaves in
  // the answer (a short, leaf-ish block ending in "?" that is NOT one of
  // Scout's prose .paragraph blocks and holds no lists/tables)? We pull
  // these out of the answer body and surface them as question chips
  // alongside the bottom follow-ups, so every question reads as a question.
  const isInlineQuestion = (el, isParagraph) => {
    if (isParagraph) return false;
    const t = (el.innerText || "").trim();
    if (!/[?]\s*$/.test(t) || t.length < 10 || t.length > 200) return false;
    if (el.querySelector(".paragraph, table, ul, ol, h1, h2, h3, h4, h5, h6")) return false;
    return true;
  };

  const extractRichHtml = (node) => {
    const inlineQuestions = [];
    let clone;
    try { clone = node.cloneNode(true); } catch (_) { return { html: "", inlineQuestions }; }
    const walk = (el) => {
      for (const child of Array.from(el.childNodes)) {
        if (child.nodeType !== 1) continue;
        if (KILL_TAGS.has(child.tagName)) { child.remove(); continue; }
        const cls = (child.className && typeof child.className === "string") ? child.className : "";
        const dataIt = (child.getAttribute && child.getAttribute("data-it")) || "";
        const isCitation = /inline-citation/i.test(cls) || /citation/i.test(dataIt);
        const isParagraph = /(^|\s)paragraph(\s|$)/.test(cls);
        // Pull out interleaved section-questions before we strip their markup.
        if (isInlineQuestion(child, isParagraph)) {
          inlineQuestions.push((child.innerText || "").trim());
          child.remove();
          continue;
        }
        // strip attributes (keep href on anchors)
        for (const attr of Array.from(child.attributes)) {
          if (!(child.tagName === "A" && attr.name === "href")) child.removeAttribute(attr.name);
        }
        walk(child);
        const parent = child.parentNode;
        if (isCitation) { while (child.firstChild) parent.insertBefore(child.firstChild, child); child.remove(); continue; }
        if (isParagraph) { renameEl(child, "p"); continue; }
        // unwrap any non-semantic wrapper (div/span/section/…), keep children
        if (!KEEP_TAGS.has(child.tagName)) { while (child.firstChild) parent.insertBefore(child.firstChild, child); child.remove(); }
      }
    };
    walk(clone);
    // Wrap any loose top-level text in <p> so nothing lands unstyled.
    for (const child of Array.from(clone.childNodes)) {
      if (child.nodeType === 3 && child.textContent.trim()) {
        const p = clone.ownerDocument.createElement("p");
        p.textContent = child.textContent.trim();
        child.replaceWith(p);
      }
    }
    const html = (clone.innerHTML || "").replace(/>\s+</g, "><").trim().slice(0, 80000);
    return { html, inlineQuestions };
  };

  // Scout's suggested follow-up questions render as
  // <div role="button" class="animate-suggestion-in …">Question?</div>
  // under an "Ask a follow up" heading. The "animate-suggestion-in" token
  // is the stable hook (same flavour as .paragraph).
  const collectFollowups = () => {
    const qs = [];
    document.querySelectorAll('[role="button"]').forEach((b) => {
      const cls = (b.className && typeof b.className === "string") ? b.className : "";
      if (!/animate-suggestion-in/.test(cls)) return;
      const t = (b.innerText || "").trim();
      if (t && t.length > 8 && t.length < 240) qs.push(t);
    });
    return Array.from(new Set(qs)).slice(0, 6);
  };

  let lastFollowups = "";

  const tick = () => {
    cropChrome();
    if (looksBroken()) {
      send({ type: "scout-harvest-broken", url: location.href });
      return;
    }
    const found = findAnswerContainer();
    if (found) {
      lastAnswerSelector = found.selector;
      const text = (found.node.innerText || "").trim();
      const { html, inlineQuestions } = extractRichHtml(found.node);
      // Merge interleaved section-questions with the bottom follow-ups,
      // de-duplicated, preserving order (inline ones first).
      const followups = Array.from(new Set([...inlineQuestions, ...collectFollowups()])).slice(0, 8);
      const fpKey = followups.join("|");
      if ((text && text !== lastText) || (fpKey && fpKey !== lastFollowups)) {
        lastText = text;
        lastFollowups = fpKey;
        send({
          type: "scout-harvest-answer",
          text,
          html,
          followups,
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
