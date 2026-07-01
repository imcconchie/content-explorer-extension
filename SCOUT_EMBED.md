# ScoutEmbed

> **SUPERSEDED — 2026-05-22.** This document describes the two-step Scout submission flow that Scout retired on or around 2026-05-22. The `next-action` hash it references (`405a0868…`) returns 404; its replacement returns a stub with no chat state. Chat/message IDs are now minted client-side, and all script-initiated POSTs to `/api/v1/chat?fr=sct` are 403'd at Envoy edge — even from Scout's own tab.
>
> For the current state, failure analysis, hypothesis, and fix paths, see **`SCOUT_FAILURE.md`** and **`SCOUT_OUTREACH.md`** in this repo.
>
> Retained below for context on the previous integration's UI contract and design choices (much of the settings-dropdown / back-bubble / related-chip UI still applies once the underlying transport is fixed).

---

Inline Yahoo Scout answers in the Yahoo Content Guide sidepanel. Currently at v0.17.3 on the `ScoutEmbed` branch.

## What it does

When a user hovers the Scout star in the search footer and clicks, instead of opening `scout.yahoo.com/chat?q=...` in a new tab, the Scout response streams directly inline in the sidepanel. After the answer renders, a **Continue in Scout** button deep-links to the minted chat so the user can follow up in the full app with conversation context intact.

Since v0.16.0, inline Scout also covers follow-up questions asked from the sidepanel bottom bar and the related-query chips surfaced below the streamed answer — both gated behind user-facing toggles that default OFF (see "Scout settings dropdown" below).

### UI

```
┌───────────────────────────────────┐
│ Yahoo Content Guide       ⟳  ⚙    │  ← refresh + gear-icon settings
├───────────────────────────────────┤
│ ╭─ Current article ─────────────╮ │  ← sticky; pins while Scout scrolls
│ ╰───────────────────────────────╯ │
│ ╭─ ★ Overview / ← back-bubble ──╮ │  ← v0.17.1 back-bubble on follow-ups
│ │ Tell me more about X          │ │
│ │                               │ │
│ │ Answer streams here with      │ │
│ │ **bold text**, [links](url),  │ │
│ │ and citations                 │ │
│ │                               │ │
│ │ [chip 1] [chip 2] [chip 3]    │ │  ← related queries
│ │                               │ │
│ │ [ Continue in Scout ↗ ]       │ │
│ ╰───────────────────────────────╯ │
│ (existing results below)          │
├───────────────────────────────────┤
│ ╭ Ask a follow-up...          → ╮ │  ← follow-up bar (v0.17.3 trimmed)
│ ╰───────────────────────────────╯ │
└───────────────────────────────────┘
```

The gear-icon dropdown holds the two inline-behavior toggles (see "Scout settings dropdown"). Both default OFF so follow-ups and related-chip clicks route externally until the user opts in.

### Scout settings dropdown (v0.16.0)

A gear icon sits next to the refresh icon in the sidepanel header. Clicking it opens a small dropdown with a "Scout" header and two toggles:

- **Answer related inline** — when ON, clicking a related-query chip under a streamed Scout answer runs the follow-up inline. When OFF (default), the chip opens scout.yahoo.com with the query pre-filled.
- **Answer follow up inline** — when ON, submitting text in the sidepanel's bottom follow-up bar runs the query inline. When OFF (default), it routes to scout.yahoo.com.

Both toggles default to OFF. This was a deliberate choice: routing externally by default reduces the blast radius if Scout rotates its server-action hash or tightens CORS/auth on its endpoints (see "Known risks" below). Preferences persist via `chrome.storage.local`.

The older `Inline | New tab` toggle (v0.12.0) has been superseded by this dropdown.

### Back-bubble navigation (v0.17.1)

When a user asks a follow-up — whether by clicking a related-query chip or submitting from the bottom bar — the "Overview" pill that sits above the streamed answer is replaced in-place by a **back-bubble**:

- Left side shows a straight back arrow (instead of the purple Scout star used on the Overview pill).
- The label shows the current question text.
- On hover, a hover-swap reveals "Back to overview" (or "Back to [previous question]" if the user is two levels deep).
- Clicking the back-bubble pops one entry off the navigation stack.

This is implemented via a `scoutNavStack` array and a `navigateScoutBack()` function in `sidepanel.js`. The nav stack lets the UI walk back through inline follow-ups without losing the Scout answer the user came from.

### UI density (v0.17.3)

The top "Ask Scout" bar and the bottom follow-up bar/form were each trimmed by 4px to tighten vertical rhythm. Concretely:

- Star 28 → 24
- Top-bar submit 32 → 28, clear 22 → 20, input padding 8 → 6
- Follow-up bar/form buttons 28 → 24 with their svg 12 → 10
- Arrow icon 14 → 12

### Limitations (current)

- **Inline follow-ups are gated.** By default, follow-ups and related-chip clicks route to scout.yahoo.com. Users must opt in via the settings dropdown to stream them inline.
- **Requires prior Yahoo visit.** Scout's anonymous session uses `A1`/`A3`/`A1S` cookies set on `.yahoo.com`. If the user has never visited any Yahoo property, the first submit will 401 and fall back to new-tab mode.
- **Server-stateful.** Related-query chips work because Scout minted a fresh `chat_id` for that new question; they are not server follow-ups to the original thread.

---

## How it works

### The two-step flow

Every Scout query is two calls:

1. **`POST /` (React Server Action `submitNewQuery`)** — sends a multipart/form-data body with the user's query; returns a `text/x-component` (RSC Flight) payload containing a server-minted `chat_id` (uuidv7 + `-a` suffix) and `msg_id`.
2. **`POST /api/v1/chat?fr=sct`** — sends JSON with the chat_id + msg_id + query text; returns `text/event-stream`. Each `data: {...}` frame is one of:
   - `text-delta` → incremental text chunks (markdown: `**bold**`, `[text](url)`, `- lists`)
   - `data-inline-citation-link-entry` → citation metadata (renderer pulls URLs inline from the markdown links)
   - `data-readMore` → one featured source link (Wikipedia, MarketBeat, etc.)
   - `data-related-queries` → five follow-up suggestions
   - `finish` → end-of-answer marker (with `replyToId`)
   - `[DONE]` → stream sentinel

Implementation lives in `sidepanel.js`:
- `scoutSubmitNewQuery(query)` — step 1
- `scoutStreamChat(chatId, msgId, query, handlers)` — step 2
- `runScoutInline(query, displayQuery)` — orchestrator + UI
- `renderScoutAnswerHTML(text)` — minimal inline markdown

### The Origin-rewrite workaround

Scout's Next.js 14 Server Action runtime enforces a CSRF check that rejects any `Origin` header other than `https://scout.yahoo.com` — including `Origin: chrome-extension://<id>`, which Chrome automatically sets for fetches from extension contexts (sidepanel, background, popup).

Without mitigation, the very first call (step 1) fails with:

```
HTTP 500
Content-Type: text/x-component
Body: 0:{"a":"$@1","f":"","b":"..."}
      1:E{"digest":"2039344110@E80"}
```

(The digest `2039344110@E80` is the Next.js Server Action CSRF rejection code.)

#### Workaround

Use Chrome's `declarativeNetRequest` API (MV3) to rewrite the `Origin` header **before the request leaves the browser**. The rule lives in `dnr_rules.json`:

```json
[{
  "id": 1,
  "priority": 1,
  "action": {
    "type": "modifyHeaders",
    "requestHeaders": [
      { "header": "Origin",  "operation": "set", "value": "https://scout.yahoo.com" },
      { "header": "Referer", "operation": "set", "value": "https://scout.yahoo.com/" }
    ]
  },
  "condition": {
    "urlFilter": "||scout.yahoo.com/",
    "resourceTypes": ["xmlhttprequest"]
  }
}]
```

Activated via the manifest's `declarativeNetRequestWithHostAccess` permission. Requires `host_permissions: ["<all_urls>"]` (already present for the extension's existing functionality).

With the rule active, Scout sees `Origin: https://scout.yahoo.com` and accepts the server action. Cookies (`A1`, `A3`, `A1S`) ride along same-site because they are set on `.yahoo.com` (not the subdomain), so any user who has visited any Yahoo property is already authenticated.

---

## Known risks / concerns for the Scout team

This feature relies on sidestepping Scout's server-action Origin check, which is the de-facto CSRF defense for Next.js 14 Server Actions. The sections below cover both the original CSRF-bypass concern and the operational risks the Scout team should be aware of.

### The weakness

Next.js Server Actions' built-in CSRF protection validates that the `Origin` header matches the server's `Host`. For Scout this means `Origin: https://scout.yahoo.com` is required. Any other origin (including `chrome-extension://...`, `null`, or a different host) returns HTTP 500 with digest `2039344110@E80`.

**The check is single-factor and header-only.** Chrome's `declarativeNetRequest.modifyHeaders` action can freely rewrite `Origin` on requests initiated by an extension. Any extension with `declarativeNetRequestWithHostAccess` permission plus `scout.yahoo.com` (or `<all_urls>`) host access can bypass the check in ~10 lines of JSON. This is by design in the Chrome extension platform; MV3 intentionally kept header rewriting for non-forbidden headers.

### Reproducing

```python
import urllib.request, secrets, json

COOKIES = "A1=...; A3=...; A1S=..."  # any anonymous Yahoo cookies from .yahoo.com

def submit_new_query(origin):
    boundary = "----WebKitFormBoundary" + secrets.token_hex(8)
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="1_query"\r\n\r\nhello\r\n'
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="1_fr"\r\n\r\nsct\r\n'
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="0"\r\n\r\n["$K1"]\r\n'
        f"--{boundary}--\r\n"
    ).encode()
    req = urllib.request.Request(
        "https://scout.yahoo.com/",
        data=body, method="POST",
        headers={
            "accept": "text/x-component",
            "content-type": f"multipart/form-data; boundary={boundary}",
            "next-action": "405a0868442cdf2d013b11a2657a97d21620c05651",
            "next-router-state-tree": "%5B%22%22%2C%7B%22children%22%3A%5B%22__PAGE__%22%2C%7B%7D%5D%7D%2Cnull%2Cnull%2Ctrue%5D",
            "origin": origin,
            "cookie": COOKIES,
        },
    )
    try:
        return urllib.request.urlopen(req, timeout=10).status
    except urllib.error.HTTPError as e:
        return e.code

print(submit_new_query("https://scout.yahoo.com"))              # → 200
print(submit_new_query("chrome-extension://abcdef"))            # → 500
```

### Suggested hardening

A single-factor Origin check is weak because the attacker controls the Origin header (via an extension, a custom client, or any non-browser HTTP tool). Stronger defenses:

1. **Double-submit cookie token.** Set a `__scout-csrf` cookie with SameSite=Lax and a random value on first visit. Require the same value in an `x-csrf-token` header on all Server Action requests. An extension cannot read cookies from a cross-origin context without `cookies` permission and an explicit user disclosure; even with it, an extension cannot exfiltrate to itself silently in the way header-rewriting works.
2. **Synchronizer token per session.** Embed a nonce in the initial HTML page (or in `__NEXT_DATA__`) and require it in the action payload. Extensions can still read the page DOM, but this at least requires the extension to scrape the page first — meaningfully raising the bar and creating telemetry opportunities.
3. **Action-hash rotation + short TTL.** The current action hash `405a0868442cdf2d013b11a2657a97d21620c05651` appears stable across deploys. Rotating it per-deploy plus aggressive hash-binding to a session would make tools like this one break on every deploy, turning the exploit into maintenance burden.

Of these, option (1) is the cleanest and is what Next.js itself recommends in the Server Actions security docs.

### Stale Next.js action hash

`SCOUT.actionHash` in `sidepanel.js` is a Next.js server-action hash. Next.js rotates this on every scout.yahoo.com deploy. When it rotates, every inline Scout call fails silently until the hash is manually updated in the extension source.

**Recovery procedure:** open scout.yahoo.com, open DevTools Network tab, submit any query, find the POST that carries the `next-action` request header, and paste that value into `SCOUT.actionHash` in `sidepanel.js`.

This is fragile. A supported or stable Scout endpoint — even a minimal one — would let us retire the hash entirely. In the meantime, this is the top operational risk for inline mode.

### Undocumented endpoint use

We are calling scout.yahoo.com server actions directly from an extension. If Scout adds auth, tightens CORS, or introduces rate limiting on the server-action surface, inline mode breaks silently (no user-visible error state beyond "Scout failed"). The defaults-off toggles introduced in v0.16.0 reduce blast radius by routing related-chip clicks and follow-up submissions externally to scout.yahoo.com unless the user opts in.

### DOM scraping for article metadata

The extension reads the host page's DOM to identify the current article (title, canonical URL, paywall status). Any Yahoo News markup change can break detection, which in turn breaks the Scout query context that gets sent.

### Side panel is shared across tabs in a window

Chrome MV3 side panel is window-scoped, not tab-scoped. v0.17.2 mitigates the UX hit by snapshotting the full `contentEl` DOM per URL in a `uiSnapshotCache` Map, but any memory held in `sidepanel.js` — including `uiSnapshotCache` itself — is shared across all tabs in that window. The cache is bounded at 10 entries, so long browsing sessions will silently evict older entries. Users should not assume infinite history.

### Host permissions `<all_urls>`

Broad host permissions are required because the content script and background need to read arbitrary article pages across the open web. This is worth flagging for any external review.

### No telemetry on hash rotation

We have no visibility into when the Next.js action hash rotates — the first signal is typically a user reporting that Scout is broken. A lightweight periodic health-check ping (submit a known-good query, expect 200 + stream start) would give us a leading indicator instead of waiting for user reports.

### Contact

For Yahoo internal: this lives on the `ScoutEmbed` branch of `yahoo-article-finder`. Happy to demo the two paths (before/after the rewrite) and compare them side-by-side.
