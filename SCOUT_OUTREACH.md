# SCOUT_OUTREACH.md — drafts to send

Two message drafts prepared for Phase 0 Scout unblock (see `SCOUT_FAILURE.md` for the full technical state and `SCOUT_MAINWORLD.md` for the ruled-out workaround). Send whichever fits — a Slack ask is fastest; a JIRA ticket is more traceable. Both can go out in parallel.

**2026-07-01 update:** MAIN-world workaround has been tried and rejected. Fetch executed from `scout.yahoo.com`'s own JavaScript realm (via `chrome.scripting.executeScript({world: "MAIN"})`) with all the "right" headers, cookies, and origin — still 403'd by Envoy. That narrows the discriminator to something the browser only attaches to fetches with transient user activation. Include this in the outreach — it's a stronger asking-point ("even the officially-supported extension MAIN-world injection can't reach the API") than what we had before.

## Slack — `#scout-eng` (or wherever the Scout frontend team lives)

> Hi — I'm working on the Yahoo Content Guide Chrome extension (side panel that streams inline Scout answers, being merged into the new **Yahoo Everywhere** consumer extension). Since ~2026-05-22, `POST /api/v1/chat?fr=sct` returns HTTP 403 with `content-length: 0` from Envoy edge (`sidekick--mtls-production-usw2.search-aws-sidekick-prod`) for **any script-initiated fetch — even from scout.yahoo.com's own tab console with byte-identical cookies, headers, and body as a working UI submission.** UI-triggered POSTs from the same tab succeed and stream normally.
>
> I've ruled out body shape, header replay (Origin/Referer/Sec-Fetch-*), cookie diffs, anti-abuse SDKs (none present in Scout chunks), and JS-layer differences (Vercel AI SDK's `DefaultChatTransport` — no fetch/XHR overrides, no request signing, no client-side telemetry feeds the chat body). Full analysis + repro in `SCOUT_FAILURE.md` on the yahoo-everywhere repo.
>
> **Latest datapoint (2026-07-01):** even injecting a fetch into scout.yahoo.com's own JavaScript realm via `chrome.scripting.executeScript({world: "MAIN"})` — with correct Origin, cookies, and page context — returns the same 403. This rules out "which realm the fetch originates from" as the discriminator and points at transient user activation state (fetch inside a `message` event handler has no user gesture) as the likely gate.
>
> Two asks:
>
> 1. **Is `/api/v1/chat?fr=sct` intentionally gated on user activation / an HTTP/2 transport signal at the sidekick Envoy layer?** If so, what's the recommended integration path for extension-based Scout clients? Yahoo Everywhere is an internal-team project moving toward a consumer CWS listing.
> 2. **Who owns the sidekick reject rule?** I'd like to file with them directly if it's a separate team.
>
> Happy to hop on a call or share the full repro. Extension is Yahoo-cookie-authenticated (same session as the working UI submission).

## JIRA — new ticket in `SCOUT` project (or the sidekick edge project if it's separate)

**Summary:** `POST /api/v1/chat?fr=sct` returns 403 (Envoy sidekick reject) for all script-initiated fetches; only user-activation-gated UI POSTs succeed

**Issue type:** Bug / Question (whichever the project accepts)

**Priority:** Medium (blocks Yahoo Everywhere v1.0 inline-Scout feature; workaround = open in new tab)

**Description:**

Since approximately 2026-05-22, `POST /api/v1/chat?fr=sct` returns HTTP 403 with empty body from the Envoy edge proxy `sidekick--mtls-production-usw2.search-aws-sidekick-prod` when initiated from any JavaScript context that is not a genuine user-activation event handler. This includes:

- Yahoo Content Guide Chrome extension side panel (`chrome-extension://`, with `Origin` / `Referer` / `Sec-Fetch-*` rewritten via declarativeNetRequest to match `scout.yahoo.com`)
- Scout's own tab DevTools console (`https://scout.yahoo.com/`, no rewrites needed, same session as a working UI query)
- Any `setTimeout`/`setInterval`-scheduled fetch from a Scout page

The response header on 403 includes `x-envoy-decorator-operation: sidekick--mtls-production-usw2.search-aws-sidekick-prod:4080/*` and `x-envoy-upstream-service-time: ~63ms` (vs. ~1200ms for successful UI POSTs), suggesting the reject is upstream of Scout's app handler, at the Envoy layer.

UI-initiated POSTs from the same tab with the same session succeed and stream normally.

**Ruled out** (see full analysis in `SCOUT_FAILURE.md` on Yahoo Everywhere repo):

- Body shape variations (minimal, followup, initial-query `fr2` values — all 403)
- Header replay (byte-identical to captured working request — 403)
- Cookie / session differences (byte-identical Cookie header verified between working UI and failing script POST)
- Anti-abuse SDKs (Scout JS chunks contain no `_abck`, `bm_sz`, `sensor_data`, `perimeterx`, `datadome`, hCaptcha, reCAPTCHA references)
- Client-side JS differences (Vercel AI SDK `DefaultChatTransport` from `@ai-sdk/react` — no fetch/XHR overrides, no request signing, no header injection on the chat path)
- Private State Tokens / Trust Tokens (none issued for `scout.yahoo.com`)
- Service Worker interception (no SW registered)

**Hypothesis (refined 2026-07-01):** the reject rule is inspecting **transient user activation state** — a browser-attached signal that only exists on fetches issued synchronously (or shortly after) a genuine user gesture (KeyboardEvent, PointerEvent, MouseEvent with `isTrusted=true`). Verified: injecting a fetch into scout.yahoo.com's own MAIN-world JavaScript realm via `chrome.scripting.executeScript({world: "MAIN"})` still returns 403, even with correct Origin, cookies, and same-page context. That rules out realm-based gating and points at activation-state as the only remaining differentiator we could construct.

**Asks:**

1. Confirm or deny the transport-layer gating hypothesis.
2. Name the recommended integration path for extension-based Scout clients (Yahoo Everywhere is an internal-team project moving to consumer CWS distribution).
3. If sidekick is owned by a different team, redirect to them.

**Repro (run in scout.yahoo.com DevTools console, authenticated Yahoo session):** see `SCOUT_FAILURE.md#repro-cases`.

**Contact:** iain.mcconchie@yahooinc.com

## After sending

Update `ROADMAP.md`'s "Known issues" entry for Scout with:
- Ticket link (JIRA)
- Slack thread link
- Name of the team / person the ask was routed to
