# Yahoo Everywhere — Roadmap

Living progress and issues log. Updated on every phase branch PR merge, and whenever a notable failure or open question changes state.

Related documents:
- `CHANGELOG.md` — release notes (what shipped in each version)
- `SEARCH_API.md` — Phase 0 technical reference for the search endpoint we build against (created during Phase 0)
- `~/.claude/plans/it-s-been-a-minute-gleaming-ocean.md` — the approved plan this repo is implementing

## Now (in progress)

- **`phase-0-investigation`** — Search API report landed as `SEARCH_API.md` (see "Known issues" for the architectural tension it surfaced). Scout inline root-cause agent still gated on Iain's briefing.

## Shipped

_No versioned releases yet — pre-v0.1.0._

Phase 0 partial deliverables (on `phase-0-investigation`, not yet merged to `main`):
- `SEARCH_API.md` — Yahoo Search API v3 identified as the target. Contact `skirk` in Consumer Search Core, precedent APIGTWY-976 (Orion iOS).

## Known issues / notable failures

- **Scout inline streaming is broken** in the forked shell. Root cause pending Iain's briefing + Phase 0 diagnosis. Not filed. Workaround: Scout link opens in a new tab; users lose the inline streaming experience.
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
- **Scout inline breakage — root cause unknown.** Likely a rotated `next-action` hash (matches the ScoutMenu failure pattern from `konch/ScoutMenu/ScoutClient.swift`), but pending Iain's briefing.
- **Homepage 3.1.4 coexistence & migration** — clean replacement (coordinate with Curtis Holland's team to sunset 3.1.4) vs. ship independently and prompt users. Needs Curtis conversation before v1.0.
- **Yahoo attribution header** — Homepage 3.1.4 sends a DNR-injected header on main-frame requests to `*.yahoo.com` that identifies the extension to Yahoo backends. Do we need an equivalent? Ask Curtis.
- **Chrome Web Store review** — `<all_urls>` + `chrome_url_overrides.newtab` + `declarativeNetRequestWithHostAccess` is a permission profile that draws scrutiny; expect 2–3 weeks. Internal enterprise-policy distribution as a beta channel would be faster.
- **Property tile latency & CORS from a Chrome extension context** — Lens's direct Yahoo API calls (`query2.finance.yahoo.com/v7/quote`, `graphite.sports.yahoo.com/v1/query`, `ncp-gw-frontpage.media.yahoo.com/api/v1/gql`) worked from its FastAPI backend. Confirm they work from the service worker before committing to them in Phase 1.
- **Scout traffic volume** — Scout is Yahoo-run; heavy extension-driven Scout usage may raise flags with the Scout team. Discuss in Phase 4 outreach.

## Update rules

- Every phase branch PR must include a `ROADMAP.md` diff — "Now" moves to "Shipped", any newly-discovered defects land under "Known issues".
- Notable in-branch failures get logged even if not fixed — future readers (Iain 6 months from now, a teammate, a Curtis-team engineer) should see what worked, what didn't, and why we made each call.
- Answers to "Open questions" get moved into the relevant section (usually "Known issues" or "Shipped") rather than deleted, so the reasoning trail survives.
