# SCOUT_FAILURE.md — Scout inline integration current state

This is the current investigation state for Scout inline streaming (the feature that renders scout.yahoo.com answers directly in the extension side panel instead of opening a new tab). Landed as Phase 0 output alongside `SEARCH_API.md`.

**Status:** broken since ~2026-05-22 due to two coordinated Scout-side changes. Extension currently falls back to opening `scout.yahoo.com` in a new tab via `SCOUT.fallbackUrl(query)` in `sidepanel.js`.

**Prior architecture doc:** `SCOUT_EMBED.md` — describes the retired two-step flow. Marked SUPERSEDED at the top; retained for context on how the previous integration worked and what the UI contract was.

**Companion doc:** `SCOUT_OUTREACH.md` — Slack + JIRA drafts to send to the teams who can unblock us.

---

## Context

The Yahoo Content Guide Chrome extension (MV3, side-panel) embeds inline Yahoo Scout answers into its side panel. Scout is Yahoo's LLM chat product at `scout.yahoo.com`. The integration reverse-engineers Scout's frontend API rather than using an official SDK (none exists internally).

- Upstream repo: `git.ouryahoo.com/imcconchie/yahoo-content-guide` (Yahoo internal git)
- Working checkout for reference: `~/Documents/DEV/yahoo-content-guide` (a stale duplicate exists at `~/yahoo-content-guide` at v0.19.0 — ignore it)
- Head branch as of 2026-05-22: `main` at v0.20.0 (`d8f9be7 v0.20.0: UDS-aligned primitives pass`); working-tree modifications for v0.20.0.2 not yet committed upstream
- Extension permissions: `scripting`, `sidePanel`, `tabs`, `storage`, `declarativeNetRequestWithHostAccess`, `host_permissions: ["<all_urls>"]`
- Content script: `content.js` matches `<all_urls>` at `document_idle`

## Original working architecture (pre-2026-05-22)

Two-call Scout submission flow, mirroring Scout's own Next.js 14 App Router frontend at the time:

### Step 1 — Next.js Server Action to mint chat/message IDs

```
POST https://scout.yahoo.com/
Headers:
  next-action: 405a0868442cdf2d013b11a2657a97d21620c05651
  next-router-state-tree: %5B%22%22%2C%7B%22children%22%3A%5B%22__PAGE__%22%2C%7B%7D%5D%7D%2Cnull%2Cnull%2Ctrue%5D
  content-type: multipart/form-data; boundary=----WebKitFormBoundary<hex>
  accept: text/x-component
Body (multipart):
  1_query = <user query text>
  1_fr    = sct
  0       = ["$K1"]
Response: text/x-component (RSC Flight payload) containing:
  "flow":{"id":"<uuidv7>-a", ...}
  "messages":[{"id":"<uuidv7>", ...}]
```

Extension parsed `flow.id` (chat_id, UUIDv7 with `-a` suffix) and `messages[0].id` (msg_id, UUIDv7) via regex from the RSC payload.

### Step 2 — Streaming chat POST

```
POST https://scout.yahoo.com/api/v1/chat?fr=sct
Headers:
  content-type: application/json
  accept: */*
Body (JSON):
  {
    id: chatId,
    message: {id: msgId, role: "user", parts: [{type:"text", text: query}]},
    body: {quotedText: null},
    trigger: "submit-message"
  }
Response: text/event-stream, SSE frames:
  data: {"type":"text-delta","delta":"..."}
  data: {"type":"data-inline-citation-link-entry", ...}
  data: {"type":"data-readMore", ...}
  data: {"type":"data-related-queries", ...}
  data: {"type":"finish","replyToId":"..."}
  data: [DONE]
```

### CSRF sidestep via declarativeNetRequest

Scout's Next.js 14 Server Action runtime enforces a CSRF check on `Origin` header (must match host). Extension fetches carry `Origin: chrome-extension://<id>` by default → 500 with digest `2039344110@E80`. Workaround: `dnr_rules.json` rewrites `Origin: https://scout.yahoo.com` and `Referer: https://scout.yahoo.com/` before the request leaves the browser, using `declarativeNetRequestWithHostAccess`. Same-site `.yahoo.com` cookies (`A1`, `A3`, `A1S`) ride along automatically.

Extension code that implements the above lives in `sidepanel.js`:

- `scoutSubmitNewQuery(query, signal)` — step 1
- `scoutStreamChat(chatId, msgId, query, handlers, signal)` — step 2
- `runScoutInline(query, displayQuery, kind)` — orchestrator + UI
- `parseScoutSubmitResponse(text)` — regex extraction of `flow.id` / `messages[].id`
- `buildScoutBoundary`, `buildScoutSubmitBody` — multipart body construction

Full architectural doc at `SCOUT_EMBED.md`. It anticipated action-hash rotation as the top operational risk ("Known risks / Stale Next.js action hash").

## What broke (Scout-side changes, ~2026-05-22)

Two changes appear to have shipped together:

### 1. `next-action` hash `405a08…c05651` retired

Direct verification via curl:

```
POST https://scout.yahoo.com/ with next-action: 405a08…c05651
→ HTTP 404, body: "Server action not found."
```

New live hash on the same route: `40acbd7864911a8eedbc133f5f0ed3674ad5f865cc`. But this action now returns a stubbed empty response:

```
POST https://scout.yahoo.com/ with next-action: 40acbd…5f865cc
→ HTTP 200, content-type: text/x-component
   Body: 0:{"a":"$@1","f":"","q":"","i":false,"b":"a4XYIwp7YZOUJxYNS2WGh"}
         1:"$undefined"
```

`b` is the Next.js deploy build ID (nanoid-format, constant across requests). No `flow.id`, no `messages[].id`. The action is a stub — it no longer mints chat state. Scout's own frontend no longer calls it either; the network trace of a working UI submission shows no `POST /` at all, only the direct `POST /api/v1/chat?fr=sct`.

### 2. Chat/message IDs now minted client-side; edge middleware rejects non-UI POSTs

Scout's own frontend (Vercel AI SDK's `DefaultChatTransport` from `@ai-sdk/react`) now:

- Generates chat_id (UUIDv7 + `"-a"` suffix) and msg_id (UUIDv7) client-side via the `@-uuidv7` module. No server round-trip.
- POSTs directly to `/api/v1/chat?fr=sct` with a minimal body (4 top-level fields):

```json
{
  "id": "019e5263-5911-7bf9-8547-dc32bee7d3be-a",
  "message": {"id":"019e5263-5910-7817-ab07-2c7e59b4fd49","role":"user","parts":[{"type":"text","text":"tell more about what scout is"}]},
  "body": {},
  "trigger": "submit-message"
}
```

`fr` and `fr2` are query-param-only in the page URL (`/chat/<chat_id>?fr=sct&fr2=<encoded>`) and included in the body only for follow-ups (with values like `"p:s,v:sct,pg:conv,m:followupBottom,pos:1"`). Initial queries omit `fr`/`fr2` from body.

**Any script-initiated POST to `/api/v1/chat?fr=sct` — even from scout.yahoo.com's own tab console with identical cookies, body, and headers as a working UI submission — returns HTTP 403 with `Content-Length: 0` (empty body) in ~63ms.** UI-triggered POSTs from the same tab succeed and stream normally.

Response header on 403:

- `x-envoy-decorator-operation: sidekick--mtls-production-usw2.search-aws-sidekick-prod:4080/*`
- `x-envoy-upstream-service-time: 63` (successful UI POST: ~1200)
- `content-length: 0`
- `cache-control: private, no-store, must-revalidate`

Reject is at Yahoo's Envoy edge proxy (sidekick), before Scout's app handler. Fast reject, empty body, no error string.

## What we've tried and ruled out

### Body shape variations

| Attempt | Result |
|---|---|
| Body with `fr: "sct"` and `fr2: "p:s,v:sct,pg:conv"` at top level | 403 |
| Minimal body (only `id`, `message`, `body`, `trigger`) | 403 |
| `body: {}` vs `body: {quotedText: null}` vs `body: null` | 403 in all |
| Body with `fr2: "p:s,v:sct,pg:home,m:sb"` (initial-query fr2) | 403 |
| Body with `fr2: "p:s,v:sct,pg:conv,m:followupBottom,pos:1"` (followup fr2) | 403 |
| `message.parts[0]` order variations | Irrelevant (JSON parse) |
| Client-minted UUIDv7 chat_id with `-a` suffix | Confirmed correct format, still 403 |

### Header variations

| Attempt | Result |
|---|---|
| `Origin: https://scout.yahoo.com` (via DNR rewrite) | Rewrite confirmed applied, still 403 |
| `Referer: https://scout.yahoo.com/` (root) | Applied, 403 |
| `Referer: https://scout.yahoo.com/chat/<chatId>?fr=sct&fr2=...` (path with chat_id) | Applied via `referrer` fetch option and via DNR, 403 |
| `Sec-Fetch-Site: same-origin` (via DNR — worked despite MV3 forbidden-headers docs) | Applied, 403 |
| `Sec-Fetch-Mode: cors` and `Sec-Fetch-Dest: empty` (via DNR) | Applied, 403 |
| Full replay of a captured working request's headers verbatim | 403 |

### Context variations

| Attempt | Result |
|---|---|
| Fetch from extension side panel (chrome-extension:// with DNR rewrites) | 403 |
| Fetch from scout.yahoo.com tab console (same origin, no DNR) | 403 |
| Fetch from scout.yahoo.com home page (`/`) | 403 |
| Fetch from a chat page (`/chat/<id>`) | 403 |
| Pre-flight `GET /chat/<chatId>?fr=sct&fr2=...` to warm state, then POST | 403 |
| Sequential POSTs re-using same chat_id | 403 |

### Session / auth

- All Yahoo cookies (`A1`, `A3`, `A1S`, `GUC`, `_ga_*`, `axids`, `apeaf`, `cmp`, `gpp`, etc.) confirmed present in both successful UI POST and failing script POST. Byte-identical Cookie header.
- No `_abck`, `bm_sz`, `bm_sv`, `sensor_data`, `ak_bmsc` (Akamai Bot Manager cookies) in the jar or referenced in any Scout chunk.
- No Private State Tokens (Trust Tokens) issued for `scout.yahoo.com` (DevTools → Application → Private state tokens: empty).
- No Service Worker registered for `scout.yahoo.com`.
- User is authenticated Yahoo employee; UI queries work in the same session concurrently with our failing script POSTs.

### Reverse engineering (two thorough agent passes over ~3MB of Scout JS bundles)

Chunk inventory: `webpack`, `polyfills`, `main-app`, 32 numbered chunks (e.g., `9876-4430847c10763360.js`, `7918-d2342f5341b86a29.js`), plus RSC page chunks under `app/(with-layout)/(home)/`.

Findings:

- The chat POST is issued by Vercel AI SDK's `DefaultChatTransport` (`@ai-sdk/react`), constructed in chunk `9876-…js` at offset 8400–9400. Configuration:
  ```js
  new DefaultChatTransport({
    api: url,  // = "/api/v1/chat?" + filterParams(searchParams, allowedUrlParams)
               // allowedUrlParams: lat,lon,radius,locupdate,fr,fp,type,.tsrc,vm,ncid,utm_*
    fetch: async (e, t) => {
      // Only wrapping is stripping an "ai-sdk/..." User-Agent that browsers ignore
      if (t?.headers) {
        const r = new Headers(t.headers);
        if (r.get("user-agent")?.startsWith("ai-sdk")) {
          r.delete("user-agent");
          return fetch(e, {...t, headers: r});
        }
      }
      return fetch(e, t);
    },
    prepareSendMessagesRequest({messages, trigger, body}) {
      const last = messages[messages.length - 1];
      return {body: {
        id: chatId,
        message: last,
        ...body && {body},
        trigger,
        ...nextMessageFr.current && {fr: nextMessageFr.current},
        ...nextMessageFr2.current && {fr2: nextMessageFr2.current},
        ...pendingClickInfo.current && {click_info: pendingClickInfo.current}
      }};
    }
  })
  ```
- **No global `window.fetch` override** in any chunk. Only `self.fetch` reference is the IE polyfill pattern in `polyfills-42372ed130431b0a.js` (no-op on modern browsers).
- **No `XMLHttpRequest.prototype.open`/`.send` override**.
- **No client-side cookie writes** anywhere in Scout's chunks (only in the cookie-consent SDK at `https://s.yimg.com/oa/consent.js`, unrelated to chat).
- **No custom request headers** on the chat path. `X-Oath-YmReqId` exists but only for Yahoo Mail fetches; `x-crumb` exists but only for Yahoo Finance portfolio PUTs; `x-deployment-id` is Next.js's own thing for RSC fetches.
- **No WebCrypto sign/HMAC** on the chat path. `crypto.subtle.digest("SHA-256")` exists only inside Next.js's `computeCacheBustingSearchParam` for RSC/Server-Action `?_rsc=<hash>` URL param — not applicable to `/api/v1/chat`.
- **No storage reads feed the chat body or headers**. localStorage keys used: `myscout:home-mode`, `scout-myscout-tooltip-seen`, `scout-tiles-onboarding-dismissed` — none read at fetch construction time.
- **No mouse/keyboard telemetry** feeding into requests. `mousemove`/`mousedown`/`keydown` listeners exist but are Radix UI primitives (hover-cards, combobox blur, Esc dismissals).
- **No anti-abuse SDK** loaded: no Akamai Bot Manager, PerimeterX, DataDome, hCaptcha, Google reCAPTCHA. Verified by grepping chunks for `_abck`, `bm_sz`, `bm_sv`, `sensor_data`, `perimeterx`, `datadome` as literal strings — zero hits.
- **No `navigator.webdriver` checks** in any chunk.
- Inline scripts on the page HTML: only `next-themes` dark/light IIFE and Next.js Flight stream data (`self.__next_f.push`). No anti-bot inline.
- External scripts loaded: only `https://s.yimg.com/oa/consent.js` (Yahoo cookie consent) and all Next.js chunks from `https://s.yimg.com/fg/efb4c4/_next/static/chunks/…`.

**Conclusion of the JS analysis: the UI-triggered fetch and a script-initiated fetch are byte-equivalent at the JavaScript layer.** The gate is not something the frontend code adds. It must be at a lower layer or an intrinsic browser signal that Chrome differentiates between event-triggered and script-initiated fetches.

## Current hypothesis (highest confidence)

Yahoo's Envoy edge (`sidekick--mtls-production-usw2.search-aws-sidekick-prod`) enforces a transport-layer or activation-state check that differs between:

- Fetches initiated from a React event handler in response to a genuine `KeyboardEvent`/`PointerEvent`/etc.
- Fetches initiated from JavaScript with no transient user activation (console eval, `setTimeout`, extension background code).

Chrome's fetch implementation attaches slightly different HTTP/2 stream priorities, header ordering, or request-property combinations based on the initiator context. `priority: u=1, i` is identical for both in DevTools, but the underlying HPACK dynamic-table state, HTTP/2 stream dependency, or SETTINGS frame history could differ. This is invisible in DevTools by design. Envoy is capable of gating on these signals via connection-level policy.

Alternative (lower confidence):

- A user-activation-gated header that Chrome adds when the fetch is called synchronously inside an event handler within the transient activation window (~5s). No such header is currently in the HTTP spec, but Chrome experiments periodically add these.
- A cookie with a very specific `Path=/api/v1/chat` that is only sent for fetches from a specific browsing context — but we've verified the Cookie header is identical byte-for-byte between working and failing requests.

## Extension current working-tree state (uncommitted in upstream yahoo-content-guide)

```
manifest.json:      version 0.20.0 → 0.20.0.2
sidepanel.js:       Removed submitNewQuery + buildScoutSubmitBody + parseScoutSubmitResponse + buildScoutBoundary.
                    Added buildScoutUuidv7 (RFC 9562) + mintScoutIds.
                    scoutStreamChat body reduced to {id, message, body:{}, trigger}. No fr/fr2.
                    Caller at line 3066 updated.
                    Version stamp populated from chrome.runtime.getManifest().version at init.
sidepanel.html:     Added .version-stamp CSS + <span id="version-stamp"> in .header-text.
dnr_rules.json:     Added Sec-Fetch-Site="same-origin", Sec-Fetch-Mode="cors", Sec-Fetch-Dest="empty"
                    to the modifyHeaders rule.
```

Extension currently fails with `POST /api/v1/chat HTTP 403` from `scoutStreamChat`. The `submitNewQuery HTTP 404` and `Could not locate chat_id in Scout response` errors from the old two-step flow are no longer reachable (that flow is deleted).

`yahoo-everywhere` was cloned from `yahoo-content-guide@d8f9be7 (v0.20.0)` — it does NOT yet have this uncommitted refactor. Bringing it forward is a Phase 0 decision (see next-steps).

## Suggested next steps

1. **Yahoo internal ask (fastest)** — Query the team that owns `sidekick--mtls-production-usw2.search-aws-sidekick-prod` about the reject rule on `POST /api/v1/chat?fr=sct` when the request lacks user-activation / has a specific HTTP/2 characteristic. They may name the header/cookie/property immediately. Alternative contact: Scout frontend engineers (whoever imports `DefaultChatTransport` from `@ai-sdk/react` in the Scout Next.js repo). Message drafts in `SCOUT_OUTREACH.md`.
2. **Content-script MAIN-world injection (architectural fix if no server-side answer)** — Extension opens a hidden `scout.yahoo.com` tab, injects a script into `world: "MAIN"` via `chrome.scripting.executeScript`. The injected script calls fetch from Scout's own JS realm — inheriting whatever transport-layer property the UI fetch has. Extension proxies requests/responses via `chrome.runtime.Port` for the streaming SSE. Trade-off: requires a persistent hidden tab; SSE streaming through the message port adds complexity. ~150 lines of new content-script/background code.
3. **HAR-level diff** — Save a HAR of a successful UI submission AND a failing script fetch, byte-diff them at the HTTP/2 frame level using Wireshark with `SSLKEYLOGFILE` decryption. Confirms or rules out the transport-layer hypothesis.
4. **Ship v0.1.0 with inline mode disabled** — Fall back to opening `scout.yahoo.com` in a new tab (extension already has this path via `SCOUT.fallbackUrl(query)` in `sidepanel.js` ~line 2370). Document the regression here + in `SCOUT_EMBED.md`. Re-enable inline when the gate is understood.

## Repro cases

### Failing (403) — run in scout.yahoo.com's own DevTools console

```js
(async () => {
  const u7 = () => {
    const ts = BigInt(Date.now());
    const r = crypto.getRandomValues(new Uint8Array(10));
    const b = new Uint8Array(16);
    for (let i = 0; i < 6; i++) b[i] = Number((ts >> BigInt((5 - i) * 8)) & 0xffn);
    for (let i = 0; i < 10; i++) b[6 + i] = r[i];
    b[6] = (b[6] & 0x0f) | 0x70;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, x => x.toString(16).padStart(2, "0")).join("");
    return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
  };
  const chatId = u7() + "-a";
  const r = await fetch("https://scout.yahoo.com/api/v1/chat?fr=sct", {
    method: "POST", credentials: "include",
    headers: { "accept": "*/*", "content-type": "application/json" },
    body: JSON.stringify({
      id: chatId,
      message: { id: u7(), role: "user", parts: [{ type: "text", text: "hello" }] },
      body: {},
      trigger: "submit-message",
    }),
  });
  console.log("status:", r.status, "content-length:", r.headers.get("content-length"));
  console.log("body:", (await r.text()).slice(0, 400));
})();
// Result: status: 403, content-length: 0, body: (empty)
```

### Working (200) — Scout's own UI

Type any question in the Scout home-page text input, press Enter → observe the `POST /api/v1/chat?fr=sct` in DevTools Network. `text/event-stream` response streams normally. Payload is functionally identical to the above (only chat_id/msg_id and query text differ).

## Files / paths for reference

- `/tmp/scout-home.html` — cached Scout home HTML from most recent fetch
- `/tmp/scout-chunks/` and `/tmp/scout-chunks2/` — downloaded Scout JS chunks
- `~/Documents/DEV/yahoo-content-guide/SCOUT_EMBED.md` — original architecture doc (out of date: describes the retired two-step flow) — mirrored in this repo as `SCOUT_EMBED.md` with a SUPERSEDED banner
- `~/Documents/DEV/yahoo-content-guide/sidepanel.js:2510-2600` — current chat submission code (upstream)
- `~/Documents/DEV/yahoo-content-guide/dnr_rules.json` — DNR header-rewrite rule (upstream)
- `~/Documents/DEV/yahoo-content-guide/manifest.json` — extension manifest, current v0.20.0.2 (upstream, uncommitted)
