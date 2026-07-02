# SCOUT_MAINWORLD.md — Scout MAIN-world bridge design

> **Result (2026-07-01): hypothesis falsified.** With MAIN-world injection working correctly — bridge script loads, MAIN-world script loads and signals ready, fetch executes from `scout.yahoo.com` origin with cookies — the POST to `/api/v1/chat?fr=sct` **still returns HTTP 403** from Envoy edge. The discriminator is **not** "which realm the fetch originates from." Most likely cause: transient user activation state (fetch inside a `message` event handler carries no user gesture), which even MAIN-world scripts cannot synthesize without the `chrome.debugger` API (which shows a browser warning bar and is not shippable to consumers). Inline is currently short-circuited via `SCOUT_INLINE_ENABLED = false` in `sidepanel.js`. This scaffolding stays in the tree; flip the flag back if Scout / sidekick enable an extension path, or if we find a way to synthesize trusted user activation. Design below is retained for context.

---

## Attempt 2 (v0.1.5): iframe embed of the real Scout page

Rather than replay the API, embed the **real** Scout chat page in an `<iframe>` inside the side panel and let the user drive Scout's own UI — so the fetch rides a genuine `isTrusted` gesture in scout.yahoo.com's own context, which is exactly what the API-replay approaches could not produce.

Mechanism:
- `dnr_rules.json` rule id 2 strips `X-Frame-Options` and `Content-Security-Policy` (and `-report-only`) on scout.yahoo.com **sub_frame** responses, so Scout can be framed. Scoped to sub_frame so the user's normal top-level Scout browsing keeps its CSP.
- `sidepanel.js` `runScoutEmbed(query)` injects an iframe below the article card, `src = https://scout.yahoo.com/chat?q=<query>&fr=konchYSG&fr2=konchYSGP`, sandboxed `allow-scripts allow-same-origin allow-forms allow-popups allow-storage-access-by-user-activation` (deliberately **no** `allow-top-navigation` so any frame-busting can't escape the panel). Gated behind `SCOUT_EMBED_ENABLED = true`.
- `injected/scout-harvest.js` (content script, `all_frames: true`, `document_start`) runs inside the framed Scout page and: (1) detects logged-out state, (2) streams the rendered answer text out via `chrome.runtime.sendMessage`, (3) dumps a recon snapshot of candidate answer-DOM selectors + `data-testid`s. Only acts when framed (`window.top !== window.self`) so it never touches a normal Scout tab.
- The side panel logs harvest messages to console (`[YE][harvest] …`) — for this first cut the iframe shows Scout's own UI directly; the harvest stream is recon toward a future restyle into our own UI.

**Primary risk — third-party cookie partitioning.** The framed Scout is cross-site to the `chrome-extension://` top origin. If `A1`/`A3`/`A1S` are `SameSite=Lax`, they won't be sent on the cross-site iframe load and Scout renders logged-out (sign-in wall) → no answer. The harvester detects this and the panel shows "Scout loaded logged-out (cookie issue)". If that's what we see, the iframe path is dead for the same underlying reason and the only remaining option is:

## Attempt 3 (not built): chrome.debugger trusted-gesture on the hidden tab

Definitive but **not consumer-shippable** (shows the "Yahoo Everywhere started debugging this browser" infobar; needs the scary `debugger` permission). Attach `chrome.debugger` to a hidden **top-level** scout.yahoo.com tab (first-party cookies → no partitioning issue), use CDP `Input.dispatchMouseEvent` / `Input.insertText` to drive Scout's real send button (these events are `isTrusted` and grant transient activation), then harvest the answer from Scout's DOM via the MAIN-world reader. Build this only if (a) the iframe embed is logged-out AND (b) we accept dev-mode-only distribution, OR as a one-off proof that activation is truly the gate.

---

Phase 0 fix path for the Scout inline break documented in `SCOUT_FAILURE.md`. Injects the Scout chat fetch into scout.yahoo.com's own JavaScript realm so the request originates from a real Scout tab — inheriting whatever transport-layer / activation-state property Envoy edge is gating on.

## Problem recap

Since ~2026-05-22, any script-initiated `POST /api/v1/chat?fr=sct` returns HTTP 403 at Yahoo's Envoy edge (`sidekick--mtls-production-usw2`) — even from Scout's own tab console with byte-identical cookies, headers, and body as a working UI submission. UI-triggered POSTs succeed. The break is invisible at the JavaScript layer; the discriminator lives below `fetch()` (HTTP/2 characteristics, user-activation state, or an equivalent transport-layer signal that Chrome does not expose in DevTools).

Direct-from-extension fetches are 403'd. Direct-from-scout-tab-console fetches are 403'd. **A fetch call issued from Scout's own realm as a side-effect of Scout's own code succeeds** — that's the workaround.

## Design goal

Preserve the current side-panel Scout UX (inline streaming answer, back-bubble, follow-up bar, related-chip clicks) with **zero UI changes**. The only thing that changes is where the network call originates.

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│  Side Panel  (sidepanel.js, chrome-extension:// realm)       │
│                                                               │
│   runScoutInline(query)                                       │
│     ├─ mintScoutIds()   (unchanged)                          │
│     └─ scoutStreamChat(chatId, msgId, query, handlers)       │
│           │                                                   │
│           ▼                                                   │
│   scoutBridgeStream(...)  ← NEW, replaces direct fetch       │
│           │                                                   │
│           │  chrome.runtime.connect({name: "scout-stream"})  │
└───────────┼──────────────────────────────────────────────────┘
            │  Port messages: {type: "start"|"chunk"|"done"|"error"}
            ▼
┌──────────────────────────────────────────────────────────────┐
│  Service Worker  (background.js)                              │
│                                                               │
│   ScoutBridge                                                 │
│     ├─ ensureScoutTab()   (create-or-reuse hidden tab)       │
│     ├─ awaitContentScript(tabId)                             │
│     └─ relay(port, tabId) ── chrome.tabs.sendMessage ───┐    │
└─────────────────────────────────────────────────────────┼────┘
                                                          │
                                                          ▼
┌──────────────────────────────────────────────────────────────┐
│  Hidden Scout Tab  (https://scout.yahoo.com/)                 │
│                                                               │
│   injected/scout-bridge.js  (ISOLATED world content script)  │
│     └─ chrome.runtime.onMessage → window.postMessage         │
│                                                               │
│           ┌──────────────────────────────────────────┐        │
│           │  injected/scout-mainworld.js             │        │
│           │  (MAIN world — Scout's own realm)        │        │
│           │                                          │        │
│           │  window.addEventListener("message", …)   │        │
│           │  await fetch("/api/v1/chat?fr=sct", …)  │        │
│           │  for await (chunk of res.body) {         │        │
│           │    window.postMessage({chunk})           │        │
│           │  }                                       │        │
│           └──────────────────────────────────────────┘        │
└──────────────────────────────────────────────────────────────┘
```

Message topology: 4 hops (side panel → SW → tab isolated → tab MAIN, then reverse). Each hop is a `postMessage`/`port.postMessage`. SSE chunks are typically a few KB; latency should be sub-frame per hop.

## Component-by-component design

### 1. Hidden Scout tab lifecycle (`background.js`)

- **Create-or-reuse.** On first stream request, query for a tab matching `https://scout.yahoo.com/*`. If one exists (real or hidden), use it. If not, create one with `chrome.tabs.create({url: "https://scout.yahoo.com/", active: false, pinned: true})` — pinned so it stays out of the way visually and doesn't get auto-culled by Chrome's tab discarding when memory pressure is low. Active = false keeps the user's current tab focused.
- **Prefer real Scout tabs.** If the user already has a scout.yahoo.com tab open, we use it instead of creating our own. Cheaper and less visible.
- **Session-scoped keepalive.** Track the tab id in a `Map<tabId, {createdByUs: boolean, lastUsedAt: number}>`. If we created it, close it on service-worker shutdown or after 5 minutes of inactivity. If the user had it open, never close it.
- **Ready check.** The content script (`injected/scout-bridge.js`) sends a `{type: "bridge-ready"}` on `document_idle`. Background stores the ready state per tab id; new stream requests wait up to 8s for ready before falling back to `SCOUT.fallbackUrl(query)`.
- **Tab lifecycle events.** On `chrome.tabs.onRemoved`, drop from the map. On `chrome.tabs.onUpdated` with URL change away from scout.yahoo.com, drop the ready state (user navigated).

### 2. MAIN-world injected script (`injected/scout-mainworld.js`)

Loaded via `chrome.scripting.executeScript({target: {tabId}, world: "MAIN", files: ["injected/scout-mainworld.js"]})`, triggered by the content script on `bridge-ready` handshake (not by static manifest — MAIN-world manifest declarations are Chrome 111+ and get flagged in review).

Behavior:

```js
// Runs in Scout's own JavaScript realm. Origin: https://scout.yahoo.com/
window.addEventListener("message", async (e) => {
  if (e.source !== window || e.data?.type !== "scout-bridge-request") return;
  const { requestId, chatId, msgId, query } = e.data;
  try {
    const res = await fetch("/api/v1/chat?fr=sct", {
      method: "POST",
      credentials: "include",
      headers: { "accept": "*/*", "content-type": "application/json" },
      body: JSON.stringify({
        id: chatId,
        message: { id: msgId, role: "user", parts: [{type: "text", text: query}] },
        body: {},
        trigger: "submit-message",
      }),
    });
    if (!res.ok) {
      window.postMessage({type: "scout-bridge-error", requestId, status: res.status});
      return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      window.postMessage({type: "scout-bridge-chunk", requestId, text: decoder.decode(value, {stream: true})});
    }
    window.postMessage({type: "scout-bridge-done", requestId});
  } catch (err) {
    window.postMessage({type: "scout-bridge-error", requestId, message: String(err)});
  }
});

// Signal readiness to the ISOLATED bridge.
window.postMessage({type: "scout-mainworld-ready"}, "*");
```

Notes:
- Uses relative URL (`/api/v1/chat?fr=sct`) — resolves against Scout's origin, no Origin/Referer rewrites needed.
- Uses `credentials: "include"` — picks up scout.yahoo.com's cookies automatically.
- SSE parsing is left to the side panel (existing code already handles the `data: …\n\n` framing). We stream raw text chunks.
- `requestId` (UUIDv4, generated by side panel) lets concurrent Scout queries coexist.

### 3. ISOLATED-world content script (`injected/scout-bridge.js`)

Static content script in `manifest.json` matching `*://scout.yahoo.com/*` at `document_idle`. Responsibilities:

1. On load, ask the background to inject the MAIN-world script into this tab: `chrome.runtime.sendMessage({type: "inject-mainworld"})`. (Background does the `executeScript` call because the content script itself cannot inject into MAIN.)
2. Wait for `window.postMessage({type: "scout-mainworld-ready"})` from the MAIN-world script.
3. On `chrome.runtime.onMessage({type: "scout-bridge-request", …})`: forward via `window.postMessage(msg, "*")`.
4. On `window.addEventListener("message", …)` filtering `scout-bridge-{chunk,done,error}`: forward via `chrome.runtime.sendMessage(msg)` (which the background routes back to the requesting port).

This is a pure relay. ~30 LOC.

### 4. Service worker bridge (`background.js` extension)

Owns:
- Hidden tab lifecycle (§1)
- MAIN-world injection (called on the content script's request)
- Port routing: side panel `chrome.runtime.connect({name: "scout-stream"})` → SW → active Scout tab's content script

```js
// Simplified sketch
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "scout-stream") return;
  port.onMessage.addListener(async (msg) => {
    if (msg.type !== "start") return;
    const tabId = await ensureScoutTab();
    await awaitBridgeReady(tabId);
    const requestId = crypto.randomUUID();
    activeRequests.set(requestId, port);
    chrome.tabs.sendMessage(tabId, {type: "scout-bridge-request", requestId, ...msg.payload});
  });
  port.onDisconnect.addListener(() => {
    // Drop any in-flight requests owned by this port.
    for (const [rid, p] of activeRequests) if (p === port) activeRequests.delete(rid);
  });
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type === "inject-mainworld" && sender.tab) {
    chrome.scripting.executeScript({
      target: {tabId: sender.tab.id},
      world: "MAIN",
      files: ["injected/scout-mainworld.js"],
    });
    markBridgeReady(sender.tab.id);
    return;
  }
  const port = activeRequests.get(msg.requestId);
  if (!port) return;
  if (msg.type === "scout-bridge-chunk") port.postMessage({type: "chunk", text: msg.text});
  else if (msg.type === "scout-bridge-done") { port.postMessage({type: "done"}); activeRequests.delete(msg.requestId); }
  else if (msg.type === "scout-bridge-error") { port.postMessage({type: "error", ...msg}); activeRequests.delete(msg.requestId); }
});
```

### 5. Side panel rewiring (`sidepanel.js`)

Replace the direct `fetch(SCOUT.chatUrl, …)` in `scoutStreamChat` with `chrome.runtime.connect({name: "scout-stream"})` and a port-message loop. Preserve the existing `handlers` API (`onDelta`, `onCitation`, `onRelated`, `onDone`, `onError`) so the outer Scout rendering code doesn't change. SSE parsing (splitting on `data: ...\n\n`) runs on the receiving side just like today.

Rough delta: ~40 LOC replaced with ~30 LOC.

## Manifest changes

```json
"permissions": ["scripting", "sidePanel", "tabs", "storage", "declarativeNetRequestWithHostAccess"],
"host_permissions": ["<all_urls>"],   // already covers scout.yahoo.com
"content_scripts": [
  { "matches": ["<all_urls>"], "js": ["content.js"], "run_at": "document_idle" },
  { "matches": ["*://scout.yahoo.com/*"], "js": ["injected/scout-bridge.js"], "run_at": "document_idle" }
],
"web_accessible_resources": [
  { "resources": ["injected/scout-mainworld.js"], "matches": ["*://scout.yahoo.com/*"] }
]
```

`scripting` and `tabs` are already present. No new permission surface.

## Trade-offs & concerns

- **Persistent hidden tab.** Users may notice a pinned Scout tab in their bar. Mitigation: prefer reusing a real Scout tab; only create one if none exists; auto-close after 5 min idle. Cannot use truly "background pages" in MV3 — this is the least-invasive shape.
- **First-request latency.** Cold path: create tab → wait for `document_idle` + content-script inject + MAIN-world inject + bridge-ready handshake. Realistically 500 ms – 2 s. Warm path (subsequent requests): sub-100 ms. Mitigation: pre-warm on side-panel open (`chrome.runtime.connect` doesn't send `start` until the user clicks a Scout prompt — but the SW can start `ensureScoutTab` in the background as soon as the panel opens).
- **Service-worker termination during streaming.** MV3 SWs die after ~30 s of no port activity, but active `chrome.runtime.Port` messages count as activity. As long as chunks flow, SW stays alive. Long silent gaps in a Scout response could risk termination — measure in practice.
- **Trust boundary.** The MAIN-world script runs in Scout's own realm, meaning Scout's JS could theoretically shadow globals or intercept the fetch. Unlikely (Scout is Yahoo's own product) but noting. Mitigation if it becomes an issue: capture references early (`const _fetch = window.fetch.bind(window);`) at script top.
- **Same-tab UI interference.** If the user is actively typing in the hidden Scout tab (unlikely with `pinned: true, active: false`) our fetch could conceivably interact with their UI state. In practice Scout's UI state is per-page-load, our injected script is separate — no interference expected.
- **Third-party cookies / partitioned storage.** The Scout tab is a first-party context on scout.yahoo.com; all Yahoo cookies flow. No partitioning concern.
- **CWS review.** MAIN-world injection is a supported Chrome API but reviewers flag it. Justify in the CWS listing description: "Yahoo Everywhere streams inline Scout AI answers by leveraging scout.yahoo.com's own request context; no user data is intercepted."

## Testing plan (Iain to execute after implementation lands)

1. Reload `~/Documents/DEV/yahoo-everywhere` unpacked in Chrome.
2. Open the side panel on any article.
3. Click "Ask Scout" — observe:
   - A pinned Scout tab appears (if none existed) in the tab bar.
   - The Scout inline answer streams into the side panel as before.
   - No errors in the side panel DevTools console.
   - No 403s in the Scout tab's Network panel.
4. Trigger a follow-up query in the same session — confirm the tab is reused, latency drops.
5. Close the Scout tab manually — trigger another Scout query — confirm a new tab is created.
6. If the user had a real Scout tab open before enabling: confirm it's reused, not duplicated.

If step 3 shows 403 in the Scout tab's Network: the transport-layer hypothesis is wrong and the MAIN-world workaround doesn't help — fall back to `ship-inline-disabled` (Scout fix path option 4) and pivot to server-side outreach.

## Rollback

The MAIN-world path is behind the same `runScoutInline` entry point. If it errors, the catch already calls `SCOUT.fallbackUrl(query)` and opens a new tab. Users always get an answer, worst case a new-tab experience.
