// background.js — Scout Inline Prototype (hidden-tab approach)
//
// Responsibilities:
//   1. Open the sidepanel when the toolbar icon is clicked.
//   2. On request from the sidepanel, open a hidden Scout tab in a minimized
//      window and track its state.
//   3. Relay streaming chunks from the Scout content script back to the
//      sidepanel (via chrome.runtime.sendMessage — all extension pages receive
//      it, the sidepanel filters by scoutSessionId).
//   4. Close the hidden tab/window when streaming completes, errors, or the
//      sidepanel cancels.
//
// ASSUMPTIONS (call out anywhere we haven't verified live in Chrome):
//   - `chrome.windows.create({focused: false, state: 'minimized'})` creates a
//     window that loads the URL but never steals focus. Docs say `state`
//     accepts 'minimized'. On macOS minimized windows still appear briefly in
//     the Dock — we accept that for prototype.
//   - An alternative is `chrome.tabs.create({active: false})` in the CURRENT
//     window. That's less visible to the user *visually* (no new window chrome)
//     but it DOES pollute the user's tab strip. We implement both and default
//     to the minimized-window path; see MODE below.

const SCOUT_CHAT_URL = "https://scout.yahoo.com/chat";

// Map<scoutSessionId, { tabId, windowId, createdAt, timer }>
const activeSessions = new Map();

// Maximum time we'll leave a hidden tab open before assuming something went
// wrong and force-closing it. Scout answers typically stream < 30s; give a big
// buffer for slow connections.
const SESSION_TIMEOUT_MS = 90_000;

// "window" | "tab"
//   window — open scout in a new minimized window (less tab-strip pollution)
//   tab    — open scout as a background tab in the current window (faster, no
//            new-window Dock bounce on macOS, but user sees it in their strip)
const MODE = "window";

// ---------------------------------------------------------------------------
// Sidepanel wiring
// ---------------------------------------------------------------------------

chrome.sidePanel
  ?.setPanelBehavior({ openPanelOnActionClick: true })
  .catch(() => { /* older Chrome — no-op */ });

// ---------------------------------------------------------------------------
// Message router
// ---------------------------------------------------------------------------

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== "object") return false;

  switch (msg.action) {
    case "scout:start": {
      // From sidepanel — begin a new query.
      startScoutSession(msg.query, msg.scoutSessionId)
        .then((info) => sendResponse({ ok: true, ...info }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true; // async
    }

    case "scout:cancel": {
      // From sidepanel — user dismissed / started a new query.
      cleanupSession(msg.scoutSessionId, "cancelled");
      sendResponse({ ok: true });
      return false;
    }

    case "scout:chunk":
    case "scout:done":
    case "scout:error":
    case "scout:ready": {
      // From content script (sender.tab is the hidden Scout tab).
      // Validate the sender tab belongs to a session we created.
      const session = findSessionByTabId(sender.tab?.id);
      if (!session) {
        // Stray message from a tab we don't own; ignore.
        return false;
      }

      // Fan out to the sidepanel. Sidepanel filters by scoutSessionId.
      const forward = { ...msg, scoutSessionId: session.scoutSessionId };
      chrome.runtime.sendMessage(forward).catch(() => { /* no listeners */ });

      if (msg.action === "scout:done" || msg.action === "scout:error") {
        cleanupSession(session.scoutSessionId, msg.action);
      }
      return false;
    }

    default:
      return false;
  }
});

// Kill any sessions whose tab gets closed externally (defensive).
chrome.tabs.onRemoved.addListener((tabId) => {
  for (const [id, session] of activeSessions.entries()) {
    if (session.tabId === tabId) {
      clearTimeout(session.timer);
      activeSessions.delete(id);
      chrome.runtime
        .sendMessage({ action: "scout:error", scoutSessionId: id, reason: "tab-closed" })
        .catch(() => {});
    }
  }
});

// ---------------------------------------------------------------------------
// Session lifecycle
// ---------------------------------------------------------------------------

async function startScoutSession(query, scoutSessionId) {
  if (!query) throw new Error("empty query");
  if (!scoutSessionId) throw new Error("missing scoutSessionId");

  // Append fr/fr2 to stay on-brand with the existing extension's analytics.
  const url = `${SCOUT_CHAT_URL}?q=${encodeURIComponent(query)}&fr=konchYSG&fr2=konchYSGP`;

  let tabId, windowId;

  if (MODE === "window") {
    // Open a minimized, unfocused window. `state: 'minimized'` + `focused: false`
    // should mean no user-visible flash. NOTE: on some platforms you cannot
    // combine focused:false with state:'normal' reliably, but minimized is fine.
    const win = await chrome.windows.create({
      url,
      focused: false,
      state: "minimized",
      // Small size so if Chrome ever un-minimizes it briefly, it's unobtrusive.
      width: 400,
      height: 300,
      // left/top off-screen as a belt-and-braces measure. Chrome may clamp
      // these to the visible desktop; this is best-effort.
      left: -2000,
      top: -2000,
    });
    windowId = win.id;
    tabId = win.tabs?.[0]?.id;
  } else {
    // Background-tab mode: opens in the user's current window without
    // switching focus. Visible in tab strip — noisier UX, but no Dock bounce.
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab.id;
    windowId = tab.windowId;
  }

  if (!tabId) throw new Error("failed to open hidden tab");

  const timer = setTimeout(() => {
    cleanupSession(scoutSessionId, "timeout");
    chrome.runtime
      .sendMessage({ action: "scout:error", scoutSessionId, reason: "timeout" })
      .catch(() => {});
  }, SESSION_TIMEOUT_MS);

  activeSessions.set(scoutSessionId, {
    scoutSessionId,
    tabId,
    windowId,
    createdAt: Date.now(),
    timer,
  });

  return { tabId, windowId };
}

function findSessionByTabId(tabId) {
  if (tabId == null) return null;
  for (const session of activeSessions.values()) {
    if (session.tabId === tabId) return session;
  }
  return null;
}

function cleanupSession(scoutSessionId, reason) {
  const session = activeSessions.get(scoutSessionId);
  if (!session) return;
  activeSessions.delete(scoutSessionId);
  clearTimeout(session.timer);

  // Prefer closing the whole hidden window if we created one; otherwise just
  // the tab.
  if (MODE === "window" && session.windowId != null) {
    chrome.windows.remove(session.windowId).catch(() => {});
  } else if (session.tabId != null) {
    chrome.tabs.remove(session.tabId).catch(() => {});
  }

  // Debug — remove in production.
  console.debug("[scout-bg] session closed", scoutSessionId, reason);
}
