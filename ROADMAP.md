# Yahoo Everywhere — Roadmap

Living progress and issues log. Updated on every phase branch PR merge, and whenever a notable failure or open question changes state.

Related documents:
- `CHANGELOG.md` — release notes (what shipped in each version)
- `SEARCH_API.md` — Phase 0 technical reference for the search endpoint we build against
- `SCOUT_FAILURE.md` / `SCOUT_MAINWORLD.md` / `SCOUT_OUTREACH.md` — Scout inline break analysis, MAIN-world fix design, and outreach drafts
- `PROPERTY_APIS.md` — Phase 1 direct-API reference (Finance, Sports)
- `WATCH_AND_SHOP.md` — research on body-text entity scanning + "Where to Watch"/JustWatch/Yahoo Shopping affiliate findings (not yet buildable)
- `~/.claude/plans/it-s-been-a-minute-gleaming-ocean.md` — the approved plan this repo is implementing

Repository facts:
- Remote: `https://github.com/imcconchie_yahoo/yahoo-everywhere-extension` — repo name carries an `-extension` suffix because `yahoo-everywhere` was taken by an unrelated project; the product name stays "Yahoo Everywhere".
- Local checkout: `~/Documents/DEV/yahoo-everywhere` (matches product name, not repo name).
- History was started fresh on GitHub's init commit + one "Import yahoo-content-guide@d8f9be7 shell" commit — pre-fork yahoo-content-guide history remains intact in `~/Documents/DEV/yahoo-content-guide` for reference and rollback.

## Now (in progress)

- **Phase 1 (property tiles) complete and merged to `main` at `v0.1.31`.** Next: branch `phase-2-newtab-sidebar` — enrich the side panel's existing new-tab/cold-start fallback (`showTrendingFallback()`) into a fuller dashboard (last-visited property tile + more prominent Scout entry point), entirely within the side panel — no `chrome_url_overrides.newtab` page. See the plan (`~/.claude/plans/it-s-been-a-minute-gleaming-ocean.md`) for the full phase sequence: Phase 2 (new-tab/sidebar) → Phase 3 (UI refinement, deletes `prototype-hidden-tab/` first) → Phase 4 (code/performance review, then share with the Lens team) → Phase 5 (Search API v3 official access + Yahoo outreach + launch prep, deliberately last).
- **Iain's homework:** the Search API v3 proxy decision + Curtis Holland conversation are now explicitly Phase 5 work, not blocking anything before then.

## Shipped

_No versioned CWS releases yet — pre-v0.1.0 CWS submission. All versions below run unpacked in Iain's Chrome._

**Phase 1 (property tiles) — merged to `main`, tagged `v0.1.31`.** Finance tile (ticker + news) plus a Sports feature set that grew well past its original scope: team score cards, an offseason content fallback, league-wide division standings, live/trending per-league games in a League/Games tab UI, and a "Trending in Sports" section with real article thumbnails (all detailed further up this file and in `PROPERTY_APIS.md`). Also fixed along the way: a retail/e-commerce search-quality bug (Walmart/Amazon/etc. order pages producing junk results), now routed through a 40-site US/UK/Canada domain map to property tiles + company-news search instead.

**Scout inline — WORKING via iframe embed (v0.1.5 → v0.1.12).** After the API-replay and MAIN-world routes were both 403'd at Envoy, the working approach is embedding Scout's real chat page in the side panel so the fetch rides a genuine user gesture. Details:
- Two display modes, settings toggle "Answer display: Native | Scout UI", **Native (scrape) is default**.
- **Native:** `injected/scout-harvest.js` scrapes the answer container (common ancestor of `.paragraph` nodes) and streams cleaned semantic HTML — paragraphs, bullet lists, tables, headings, inline source links — rendered in our own `.scout-embed-answer` styling with link hover-preview cards. Interleaved section-questions + Scout's bottom suggestions surface as "Ask a follow-up" chips (click launches a fresh embed).
- **Scout UI:** Scout's own page shown in-frame, chrome cropped (header / tab-nav / sign-in nudge hidden).
- DOM selectors (`.paragraph`, `animate-suggestion-in`, citation wrappers) were pinned down by inspecting live Scout via the chrome-devtools MCP.
- DNR rule 2 strips `X-Frame-Options` / CSP `frame-ancestors` on scout.yahoo.com sub_frames so it can be framed at all.

**Phase 0 investigation (v0.1.0 → v0.1.4):**
- `SEARCH_API.md` — Yahoo Search API v3 identified. Contact `skirk` in Consumer Search Core, precedent APIGTWY-976 (Orion iOS). Recommendation: thin proxy, now sequenced as Phase 5 (decision pending Iain) — deliberately last, after Phases 2-4 land.
- `SCOUT_FAILURE.md` + `SCOUT_MAINWORLD.md` + `SCOUT_OUTREACH.md` — full Scout inline diagnosis (API replay + MAIN-world both 403'd; superseded by the working iframe embed above).
- Version stamp mechanism + per-commit patch bump convention established.
- `SCOUT_EMBED.md` marked SUPERSEDED (retained for UI-contract context).

## Known issues / notable failures

- **Direct Scout API + MAIN-world are dead ends (superseded by embed).** `POST /api/v1/chat?fr=sct` returns 403 at Envoy edge for any script-initiated fetch, even from Scout's own realm via MAIN-world injection — the gate is almost certainly transient user activation. The iframe embed sidesteps this by using Scout's real UI. MAIN-world scaffolding (`injected/scout-bridge.js`, `scout-mainworld.js`, the background.js bridge, `SCOUT_INLINE_ENABLED` flag) is retained behind the flag for the fast re-enable path if Scout/sidekick ever expose an extension API. Full detail in `SCOUT_FAILURE.md`.
- **Search API v3 cannot be called directly from the extension.** OAuth2 credentials can't ship in the bundle; Confluence directs client-side callers to the Search L7 team. Contradicts the plan's "no backend service" v1 rule. Three options in `SEARCH_API.md#impact-on-plan`; recommendation is **A — thin Yahoo-hosted search proxy in Phase 2**. Decision pending Iain.
- **Correction to plan input:** Lens's Shopping fetcher does NOT fall back to DDG — it generates direct Amazon / Walmart / Target search URLs; Lens punted on true Yahoo Shopping search. No Yahoo Shopping precedent to lean on.
- **Uncommitted v0.20.0.2 refactor upstream** in `~/Documents/DEV/yahoo-content-guide` (client-side UUIDv7 minting, minimal Scout body, `Sec-Fetch-*` DNR rules) was brought forward into this repo during the Scout work; no longer an open item.
- **RESOLVED (v0.1.21): in-article ads were readable as body text for entity detection.** An AdThrive/Google Ad Manager native ad ("SPONSORED BY ADOBE FOR BUSINESS") got picked up as real article text and matched Adobe's ticker — the ad's own "sponsored by" boilerplate satisfied `YE_FINANCE_CONTEXT_PHRASES`, which deliberately includes "sponsor" for genuine sponsorship-deal reporting. Fixed by reading only semantic prose elements (p/li/blockquote/headings) instead of the article container's flat `innerText`, plus a backstop skip for blocks matching ad keywords or sitting inside `aria-label="Advertisement"`/known ad-network containers. **Any future feature that reads article body text should reuse this same block-filtering approach** — ad units across the web commonly render "Sponsored by", "Advertisement", "Learn More" text directly in the page DOM (not always inside an opaque iframe), so any raw-innerText read is at risk of the same failure mode.
- **RESOLVED (v0.1.29): full-page search produced junk results on e-commerce order/account pages.** Real report: a Walmart order page titled "Jul 07, 2026 order" surfaced "2026 NFL Draft order" articles under Related on Yahoo — completely unrelated to Walmart. Root cause: `buildSearchQuery`'s stop-word filtering reduces that title to "jul 2026 order" (only 3 keywords survive; "07" is filtered as ≤2 chars), and "2026" + "order" happen to score well against the heavily-syndicated "2026 NFL Draft order" phrase that's all over Yahoo Sports right now — a generic-title problem, not a Walmart-specific one, but retail/e-commerce order/cart/account pages are the case where it reliably bites (property tiles were unaffected — Finance's WMT ticker already resolves independently via company-name text matching, not the search query). Fixed by adding a `RETAIL_SITE_NAMES` domain map (single object literal in `sidepanel.js`, easy to extend) — on these domains, `init()` skips the full "is this an article" treatment (info card, paywall check, title-quality gate, content-based search) entirely and instead shows property tiles plus a company-name search (see v0.1.31 for the result-grouping shape). Exempted from the existing homepage/feed rejection too, so a retail domain's root path still gets ticker + news rather than "click on an article to get started."
- **Retail company-news results now grouped the same way as the normal article flow (v0.1.31), instead of one flat list.** Feedback on the v0.1.29 flat "`<Company>` in the News" list: group `viaYahoo` results together as "`<Company>` on Yahoo" (same visual/behavioral pattern as Go Deeper/Related on Yahoo — plain list if ≤5, collapsed accordion with count if more — just one tier since there's no "current article" here to split Go Deeper vs Related against), and include "Other results" the same way the normal flow does, including videos. Extracted three pieces shared between `showResults()` and the new `showRetailCompanyNews()` so both stay in sync going forward: `dedupeResultsByTitle()` (near-duplicate title filtering), `filterStandaloneVideos()` (drops Yahoo-hosted videos and videos duplicating an already-shown article), and `renderOtherResultsSection()` (the Articles/Videos pill-tab accordion, byte-for-byte the same component now, not a re-implementation). `showResults()`'s own Go Deeper/Related on Yahoo tiers and their inputs were left untouched — only its internal dedup/Other-results code was swapped to call the extracted functions, verified by re-reading the refactored function end to end.
- **Retail domain list expanded to 40 sites across US/UK/Canada (v0.1.30).** US: Walmart, Amazon, Target, eBay, Best Buy, Costco, Home Depot, Lowe's, Etsy, Wayfair, Kroger, Macy's, Chewy. UK: Amazon.co.uk, eBay.co.uk, Argos, Tesco, Sainsbury's, Asda, John Lewis, Currys, Very, Next, Marks & Spencer, Boots, B&Q (diy.com), Morrisons, Waitrose, Screwfix. Canada: Amazon.ca, eBay.ca, Walmart.ca, Canadian Tire, Costco.ca, Best Buy.ca, Hudson's Bay, Home Depot.ca, Lowe's.ca, Indigo, Shoppers Drug Mart. Country-TLD variants (amazon.com/.co.uk/.ca) are separate map keys since they're separate hostnames.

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

**Explicitly ruled out (not a post-v1 candidate):** a right-panel widget overlay on yahoo.com pages, like Homepage 3.1.4's own — decided against building this in any form.

Phase 1 property tiles — styling + News NCP deferred:
- **Finance + Sports tile visual polish.** Functional as of v0.1.14 but the styling needs a cleanup pass in a future rev (spacing, typography, dark-mode balance, news-item treatment). Data layer + structure are settled; this is purely visual.

Phase 1 property tiles — offseason team detection, RESOLVED (v0.1.20):
- **A correctly-detected team with no live game now shows a "Latest on \<Team\>" content tile instead of nothing.** Found via a real report: heavy.com's Lakers/Luka Doncic trade-rumor article detected "Lakers" correctly, but the `pills` call returned zero GAME pills (NBA offseason) — the tile silently dropped. The SAME `pills` response also returns ARTICLE/VIDEO content pills tagged with the team's `SourceEntityId` (real Yahoo Sports headlines/videos with a relevance `Score`), which we were discarding entirely. `ydSportsGames` now falls back to the top 3 by score when no game pill exists. This is a genuinely different case from the league-only gap below — here a team WAS detected, it just has no current game.

Phase 1 property tiles — "Where to Watch" + shopping/affiliate (research only, see `WATCH_AND_SHOP.md`):
- **Yahoo's "What to Watch" homepage widget is powered by JustWatch** (third-party streaming-availability aggregator; Yahoo is a licensed content partner via JustWatch's "Content Partner Export API"), not a reusable first-party Yahoo API. Replicating a "where to watch this game/show/movie" card requires either an internal ask (does Yahoo expose a partner-facing Knowledge Graph movie/TV lookup?) or a new commercial JustWatch integration — both out of scope until answered.
- **Yahoo Shopping's affiliate-redirect mechanism is real** (`shopping.yahoo.com/rdlw?merchantId=...&signature=...`, confirmed live wrapping a Ticketmaster link) but merchant-credential-gated — not constructible without partner access.
- **Next step (not started):** bundle a question into the pending Search API v3 / Scout outreach (`SCOUT_OUTREACH.md`) asking Curtis Holland's team whether an internal streaming-availability or shopping-affiliate API exists for partner use.

Phase 1 property tiles — league-level articles, RESOLVED (v0.1.17 trending, v0.1.25 standings, v0.1.26 trending games, v0.1.27 League/Games tabs, v0.1.28 real thumbnails):
- **League-level / player-driven sports articles now get a "Trending in Sports" tile** instead of nothing. A general cross-sport trending feed (`s.yimg.com/ba/sports:trending-items_sports_US_en-US`, CORS-open, no auth) fills the gap — verified live on the NFL/Amazon streaming article that originally exposed this. Gated on `extractSportsLeagues()` (NFL/NBA/MLB/NHL keyword detection) OR team detection; shows alongside a team score card when both are present, deliberately not deduped against it.
- **League-specific standings data.** Found reading Homepage 3.1.4's actual `components/back/sports/*.js` source (not just its assets): `api-secure.sports.yahoo.com/v1/editorial/league/{league}/.../standings` — no auth, no crumb, no origin gating, verified live. Returns full team standings for a league year-round whenever its season is underway (verified for MLB in July with real in-progress records); this is the whole-league counterpart to the `pills` per-team offseason fallback shipped in v0.1.20 — see `PROPERTY_APIS.md`.
- **Still no data in the deep pre-season** (before any games are played — verified live for NBA in July, every team reports `group_position: false`). Correctly treated as "no data" (returns `null`), which the UI shows as "Offseason" rather than an all-zero board.
- **Live per-league games**, also found in Homepage 3.1.4's source: `trending_game_ids` + `scoreboard` endpoints resolve into real scores, filterable to the article's detected league — genuinely different content from the fixed editorial headline feed.
- **Restructured into a League/Games tabbed widget (v0.1.27), superseding v0.1.26's combined accordion + settings toggle.** User feedback on the shipped v0.1.26 card: no indication of *when* trending games are being played, and the games/headlines split worked better as two always-visible surfaces than a global setting. Changes: (1) standings and live games now share one compact in-card tab switcher (League tab first when standings exist, else Games) instead of a standalone standings tile; (2) each game is grouped under a "Today"/"Tomorrow"/date heading (derived from `start_time`, a native-parseable RFC-ish date string distinct from the space-separated format `ytFmtGameTime` handles elsewhere) — closes the "what day is this" gap; (3) the widget is now scoped to the primary detected league regardless of whether a team tile also rendered, so a team's own game and the wider league context both show, nested in one card; (4) the old **Trending content** (Both/Games only) setting is removed entirely — no longer needed once games and headlines are separate surfaces rather than a combined list; (5) Trending in Sports reverts to headline-only and goes edge-to-edge full width (negative-margin breakout from the tile's own padding) instead of reading as an indented sub-block; (6) headline icons sized up ~50% (14px → 21px). All verified live via chrome-devtools: real MLB standings/games in both standalone (league-only) and nested (team-tile) placements, plus the Offseason and "no games right now" empty states with real NHL/MLB data.
- **Trending in Sports headline rows now use real article thumbnails (v0.1.28), not small feed icons.** User feedback: the trending feed's `LinkImageLight`/`LinkImageDark` icons are small category/team badges (a FIFA logo, a team crest), not per-article photos, so they read as low-effort next to the rich thumbnail + source-badge cards used by Go Deeper/Related/Other results. Fix: `ytBuildTrendingItems` now builds each item via `buildResultCard()` — the exact same card sidepanel.js already uses elsewhere — instead of a bespoke row. Every trending item is a `sports.yahoo.com` URL, so `viaYahoo: true` routes it through the existing NCP enrichment pipeline (`getArticleData`/`fetchYahooArticleData`, triggered here via `scheduleEnrichment()`) for a real thumbnail, publisher name, and comment count — zero new fetch logic, 100% reuse of already-shipped infrastructure. Verified the pre-enrichment DOM shape matches exactly what that pipeline expects, and simulated the enrichment step to confirm the final card matches the target style. (Theoretical edge case, not guarded: that pipeline's "promote to Go Deeper" source-match logic is inert here in practice — it only activates when NOT already on a yahoo.com page, which is never true for an article showing a Sports property tile.)

Phase 1 property tiles — News NCP tile deferred:
- **Dedicated entity-keyed News tile via NCP `stream_view`.** Held for a future build because it overlaps with Content Guide's existing "Go Deeper / Related on Yahoo" sections, which already surface Yahoo news for the article. Recon (`PROPERTY_APIS.md`) confirmed the NCP endpoint 200s but returned 0 items with default params. To switch it on later would require: (1) discovering the correct `listId`/namespace (or an entity-query variant of the NCP GraphQL) that returns entity-relevant items rather than the fixed editorial homepage stream; (2) deciding whether it replaces or complements the existing Go Deeper results (avoid showing the same articles twice); (3) a relevance/dedup pass against what Go Deeper already renders. Until then, if we want a distinct news element we can lean on the already-validated Finance `v1/finance/search` endpoint. NCP `stream_view` is still the right source for the Phase 3 New Tab editorial feed.

Scout inline embed — polish deferred to later (working today, these are refinements):
- **Inline section-questions rendered in place.** Scout interleaves a question mid-answer; we currently promote it to the bottom "Ask a follow-up" chips for consistency + robustness. Keeping it styled as a card *in place* needs: a sanitizer marker that survives the allow-list, a post-render click-handler pass, split detection (two question paths), and risks false-positive cards mid-prose. ~30–60 min. Deferred — see chat rationale.
- **Threaded follow-ups.** Follow-up chips currently launch a *fresh* Scout answer (loses prior conversation context), same as the original inline. True threading — where clicking inserts the sub-answer below and Scout remembers the conversation — means driving Scout's own follow-up input inside the frame. Larger effort; the natural companion to inline-in-place questions.
- **Frame-mode crop resilience.** The "Scout UI" mode crop hides header/tab-nav/sign-in-nudge by text heuristic; will need updating if Scout restructures. Native (default) mode is unaffected.

## Open questions

- **Search API v3 / proxy decision — now explicitly Phase 5 (final phase), not blocking Phases 2-4.** Search API v3 exists (see `SEARCH_API.md`) but needs a Yahoo-hosted proxy. Iain to decide: (A) add the thin proxy, (B) stay on SRP scraping for v1 and defer, or (C) push Search L7 for extension-direct access. Bundled with the Curtis Holland conversation below.
- **Scout fix path — RESOLVED via iframe embed.** API replay and MAIN-world both failed (Envoy 403). The shipping approach is embedding Scout's real page (working, v0.1.12). Outreach to Scout/sidekick is now optional (courtesy + potential future API), not a blocker.
- **Homepage 3.1.4 coexistence & migration** — still open; needs the Curtis Holland conversation before v1.0 (clean replacement vs. ship-alongside-and-prompt). Bundled into Phase 5.
- **Yahoo attribution header** — Homepage 3.1.4 sends a DNR-injected header on main-frame requests to `*.yahoo.com` that identifies the extension to Yahoo backends. Do we need an equivalent? Ask Curtis (Phase 5).
- **Chrome Web Store review** — `<all_urls>` + `declarativeNetRequestWithHostAccess` is a permission profile that draws scrutiny; expect 2–3 weeks. Internal enterprise-policy distribution as a beta channel would be faster. (No longer includes `chrome_url_overrides.newtab` — Phase 2 enriches the side panel instead of overriding New Tab.)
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
