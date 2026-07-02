# Yahoo Everywhere — Roadmap

Living progress and issues log. Updated on every phase branch PR merge, and whenever a notable failure or open question changes state.

Related documents:
- `CHANGELOG.md` — release notes (what shipped in each version)
- `SEARCH_API.md` — Phase 0 technical reference for the search endpoint we build against
- `SCOUT_FAILURE.md` / `SCOUT_MAINWORLD.md` / `SCOUT_OUTREACH.md` — Scout inline break analysis, MAIN-world fix design, and outreach drafts
- `~/.claude/plans/it-s-been-a-minute-gleaming-ocean.md` — the approved plan this repo is implementing

Repository facts:
- Remote: `https://github.com/imcconchie_yahoo/yahoo-everywhere-extension` — repo name carries an `-extension` suffix because `yahoo-everywhere` was taken by an unrelated project; the product name stays "Yahoo Everywhere".
- Local checkout: `~/Documents/DEV/yahoo-everywhere` (matches product name, not repo name).
- History was started fresh on GitHub's init commit + one "Import yahoo-content-guide@d8f9be7 shell" commit — pre-fork yahoo-content-guide history remains intact in `~/Documents/DEV/yahoo-content-guide` for reference and rollback.

## Now (in progress)

- **Scout iframe-embed WORKS (branch `scout-iframe-embed`, v0.1.7).** Iain confirmed Scout loads and answers inside the side-panel iframe — cookies survive, query auto-runs. Inline Scout is back, via embedding rather than API replay. Two display modes with a settings toggle ("Answer display: Native | Scout UI"), **Native (scrape) is default**:
  - **Native (B):** harvester streams cleaned answer HTML out of the frame; rendered in our own styled container; iframe parked offscreen but live.
  - **Scout UI (C):** Scout's own UI shown in the frame. Chrome-cropping (hiding Scout's header/tabs) still TODO — needs the `[YE][harvest] RECON` selector dump from a live session.
- **Recon obtained via chrome-devtools MCP (no screenshot needed).** Inspected live Scout DOM directly: answers render as `<div class="… paragraph …">` blocks (stable `.paragraph` token — the rest is hashed Tailwind, zero `data-testid`s). In-text source links are `<a href>` wrapped in `<span data-it="citations…"><div class="inline-citation">`. Scrape now targets `.paragraph` precisely and unwraps citation wrappers to keep inline source links. Frame-mode crop hides the header / tab-nav / sign-in nudge by text heuristic. Also confirmed: **Scout answers anonymously** (rendered fine logged-out in the isolated devtools browser), so the embed doesn't hard-depend on the user's cookies for basic answers.
- **Iain's homework:** send `SCOUT_OUTREACH.md` drafts — now a courtesy heads-up (we're embedding Scout) rather than a blocker.

## Shipped

_No versioned CWS releases yet — pre-v0.1.0 CWS submission._

**Phase 0 — merged to `main` at `28e9a72`, currently v0.1.4** (running unpacked in Iain's Chrome; not yet on CWS):
- `SEARCH_API.md` — Yahoo Search API v3 identified. Contact `skirk` in Consumer Search Core, precedent APIGTWY-976 (Orion iOS). Recommendation: thin proxy in Phase 2 (decision pending Iain).
- `SCOUT_FAILURE.md` + `SCOUT_MAINWORLD.md` + `SCOUT_OUTREACH.md` — full Scout inline diagnosis. MAIN-world workaround built and rejected (Envoy still 403s even from Scout's own realm). Inline disabled behind `SCOUT_INLINE_ENABLED = false` in `sidepanel.js`; Ask Scout / follow-ups / related chips all fall through to new-tab `scout.yahoo.com` via `SCOUT.fallbackUrl`.
- MAIN-world scaffolding (`injected/scout-bridge.js`, `injected/scout-mainworld.js`, background.js bridge) retained behind the flag — cheap to keep and the fastest re-enable path if Scout/sidekick unblock us.
- Version stamp mechanism working; per-commit patch bump convention established.
- `SCOUT_EMBED.md` marked SUPERSEDED (retained for UI-contract context).

## Known issues / notable failures

- **Scout inline streaming — MAIN-world workaround failed; inline disabled in v0.1.2.** Iain manually verified: MAIN-world injection works (bridge and mainworld scripts load, fetch runs from `scout.yahoo.com` origin with cookies), but the POST to `/api/v1/chat?fr=sct` still returns HTTP 403. Discriminator is NOT "which realm" — most likely **transient user activation state** (fetch in a `message` event handler carries no user gesture). Falsification note added to top of `SCOUT_MAINWORLD.md`. Inline behavior in `sidepanel.js` is now guarded by `SCOUT_INLINE_ENABLED = false`; Ask Scout / follow-up / related chips all fall through to new-tab Scout via `SCOUT.fallbackUrl(query)`. MAIN-world scaffolding retained in the tree behind the flag. **Next step:** send `SCOUT_OUTREACH.md` drafts to Scout eng / sidekick owners — this is now Phase 0's critical unblock, not a nice-to-have.
- **Search API v3 cannot be called directly from the extension.** OAuth2 credentials can't ship in the bundle; Confluence explicitly directs client-side would-be callers to the Search L7 team. This contradicts the approved plan's "no backend service" rule for v1. Three options documented in `SEARCH_API.md#impact-on-plan`; recommendation is **A — add a thin Yahoo-hosted search proxy in Phase 2**, at much smaller scope than the Bedrock backend we already ruled out. Decision pending Iain.
- **Correction to plan input:** Lens's Shopping fetcher does NOT fall back to DDG (my exploration agent had that wrong). It generates direct Amazon / Walmart / Target search URLs. Lens punted on true Yahoo Shopping search entirely. No Phase change needed, but the plan's `SHOPPING` framing should not assume there's a Yahoo Shopping precedent to lean on.
- **Uncommitted v0.20.0.2 refactor upstream.** Iain's local `~/Documents/DEV/yahoo-content-guide` has uncommitted changes (client-side UUIDv7 minting, minimal Scout body, `Sec-Fetch-*` DNR rules) that migrate Scout to the new one-step flow. Still 403s. `yahoo-everywhere` was cloned from `d8f9be7 v0.20.0` and doesn't have these changes yet — bring them forward as part of whichever Scout fix path we choose (unless we ship with inline disabled, in which case we don't need them).
- **Search API v3 cannot be called directly from the extension.** OAuth2 credentials can't ship in the bundle; Confluence explicitly directs client-side would-be callers to the Search L7 team. This contradicts the approved plan's "no backend service" rule for v1. Three options documented in `SEARCH_API.md#impact-on-plan`; recommendation is **A — add a thin Yahoo-hosted search proxy in Phase 2**, at much smaller scope than the Bedrock backend we already ruled out. Decision pending Iain.
- **Correction to plan input:** Lens's Shopping fetcher does NOT fall back to DDG (my exploration agent had that wrong). It generates direct Amazon / Walmart / Target search URLs. Lens punted on true Yahoo Shopping search entirely. No Phase change needed, but the plan's `SHOPPING` framing should not assume there's a Yahoo Shopping precedent to lean on.

## Deferred (post-v1)

Explicitly out of scope for v1.0 — see the plan's "Roadmap — what was scoped OUT" table for full rationale:

- Bedrock LLM enrichment (Lens's per-property agents, Opus synthesis, Haiku critic, confidence scoring). Cost prohibitive for consumer scale.
- FastAPI backend service. Not needed once LLM is dropped.
- Injected in-page sidebar / iframe overlay on Yahoo pages. Side panel is the only content surface — overlays cover ads and break small viewports.
- LLM-generated Scout handoff with property-specific chips + context block. Replaced with a simpler Scout prompt bar in Phase 3's New Tab dashboard.

Post-v1 candidates to revisit if the extension gets traction:
- On-demand LLM enrichment (user-clicked "Explain this" button — cost scales with intent).
- Property-tile personalization (favorite teams, watchlist tickers) via `chrome.storage.sync`.
- Real Scout handoff with structured context, once we understand the current Scout API shape.
- Right-panel widget as a user-choice alternative to the side panel — only if it can avoid covering ads.

## Open questions

- **Search API v2 / proxy decision** — Search API v3 exists (see `SEARCH_API.md`) but needs a Yahoo-hosted proxy. Iain to decide: (A) add the thin proxy in Phase 2, (B) stay on SRP scraping for v1 and defer, or (C) push Search L7 for extension-direct access.
- **Scout fix path** — Iain to pick: (1) send outreach and wait for a server-side answer; (2) prototype MAIN-world content-script injection into a hidden Scout tab (~150 LOC); (3) HAR-level diff with `SSLKEYLOGFILE` decryption to confirm the transport-layer hypothesis; (4) ship v0.1.0 with inline disabled and fall back to new-tab Scout. Combinations valid — (1)+(4) is the fastest safe posture.
- **Homepage 3.1.4 coexistence & migration** — clean replacement (coordinate with Curtis Holland's team to sunset 3.1.4) vs. ship independently and prompt users. Needs Curtis conversation before v1.0.
- **Yahoo attribution header** — Homepage 3.1.4 sends a DNR-injected header on main-frame requests to `*.yahoo.com` that identifies the extension to Yahoo backends. Do we need an equivalent? Ask Curtis.
- **Chrome Web Store review** — `<all_urls>` + `chrome_url_overrides.newtab` + `declarativeNetRequestWithHostAccess` is a permission profile that draws scrutiny; expect 2–3 weeks. Internal enterprise-policy distribution as a beta channel would be faster.
- **Property tile latency & CORS from a Chrome extension context** — Lens's direct Yahoo API calls (`query2.finance.yahoo.com/v7/quote`, `graphite.sports.yahoo.com/v1/query`, `ncp-gw-frontpage.media.yahoo.com/api/v1/gql`) worked from its FastAPI backend. Confirm they work from the service worker before committing to them in Phase 1.
- **Scout traffic volume** — Scout is Yahoo-run; heavy extension-driven Scout usage may raise flags with the Scout team. Discuss in Phase 4 outreach.

## Update rules

- Every phase branch PR must include a `ROADMAP.md` diff — "Now" moves to "Shipped", any newly-discovered defects land under "Known issues".
- Notable in-branch failures get logged even if not fixed — future readers (Iain 6 months from now, a teammate, a Curtis-team engineer) should see what worked, what didn't, and why we made each call.
- Answers to "Open questions" get moved into the relevant section (usually "Known issues" or "Shipped") rather than deleted, so the reasoning trail survives.

## Versioning convention

The extension header renders `chrome.runtime.getManifest().version` as a small monospace stamp so a reload can be visually confirmed. For that stamp to be useful, the manifest version must be kept in sync with each meaningful change:

- **Bump `manifest.json` `version` patch (`0.1.N` → `0.1.N+1`) on every commit that changes an extension file** — `manifest.json`, `background.js`, `content.js`, `sidepanel.{html,js,css}`, `injected/*`, `dnr_rules.json`, `theme-boot.js`, icons, or any other file loaded by Chrome at runtime.
- **Do NOT bump for docs-only commits** (`ROADMAP.md`, `CHANGELOG.md`, `SEARCH_API.md`, `SCOUT_*.md`, other `.md` files). A reload wouldn't show anything different, so a bump would create false positives.
- **At phase-branch cutover** (Phase 1 → Phase 2 etc.), the merge commit into `main` bumps the minor and resets patch to `0` (e.g. `0.1.7` → `0.2.0`), with a matching `CHANGELOG.md` entry and a git tag.
- **CWS submissions** cut a git tag at the current version, no extra bump. CWS won't accept a downgrade, so once a version is submitted, going backward requires a fresh higher version.

Iain's rule of thumb when pulling: reload the extension, glance at the header stamp, compare to the tip commit's `manifest.json` version. If they match, you're on the latest.
