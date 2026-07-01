# SEARCH_API.md — Yahoo Search API for Yahoo Everywhere

Phase 0 investigation output. Answers the question: "What official Yahoo Search API can Yahoo Everywhere use to replace SRP HTML scraping?"

## TL;DR

**An official Yahoo Search API v3 exists and returns structured JSON with `web.algo`, `news.algo`, `image.algo`, `video.algo`, `relatedsearch`, and `trending.story` — a like-for-like replacement for all three current HTML scrapes (`search.yahoo.com`, `news.search.yahoo.com`, `video.search.yahoo.com`).**

Direct precedent: **APIGTWY-976** provisioned an appid for **Orion (Yahoo's AI browser)** in Feb 2026 for the same "enrich content with real search results" use case. Recommended path: file an APIGTWY ticket for a Yahoo Everywhere appid, targeting the SIP internal endpoint, and coordinate with **Sean Kirkpatrick** (`skirk`, Consumer Search Core Engineering, Partner Growth squad).

**⚠ Architectural implication that affects the plan:** The Search API v3 **cannot be called directly from the extension**. Confluence explicitly says "browser or client-side access… contact the Search L7 team," and OAuth2 credentials must not ship in an extension bundle. Calls must route through a Yahoo-hosted proxy (this is how Orion does it). This contradicts the "no backend" v1 goal in the approved plan — see "Impact on plan" below.

## Endpoints discovered

| URL | Response | Auth | Quota / cost | Source |
|---|---|---|---|---|
| `https://api.search.yahoo.com/sdata/v3/search` | JSON (modular: `meta` / `regions` / `modulegroups` / `modules`) | OAuth2 (RSA keypair, per-partner) | Governed by MIT / Legal; must display ≥3 algo results in an SRP if using `web.algo` / `news.algo` (per APIGTWY-976) | Confluence: [Search API: TN & TS External Endpoints](https://ouryahoo.atlassian.net/wiki/spaces/YSEARCH/pages/735053133); [YDN partner docs](https://developer.yahoo.com/search/partner/search-api/) |
| `https://internal-data.search.yahoo.com/sdata/v3/search` | JSON, same schema as public | mTLS / Athenz cert OR appid + OAuth2; internal-network only | Recommended for high-throughput, cacheable use | Same Confluence page |
| `http://api.search.yahoo.com/` (L7 legacy) | JSON | Legacy auth | **Do not use for new integrations** | Same |
| `https://redux-production.search-prod1-use1.omega.aws.yahoo.cloud:4443/redux` | GraphQL over Avengers / GSM parsed SERP data | Internal-network mTLS | Internal SERP consumers only | Confluence: [Redux API](https://ouryahoo.atlassian.net/wiki/spaces/CAKE/pages/1153007641) |
| `https://query2.finance.yahoo.com/v1/finance/search` | JSON (news list) | Cookie + crumb bootstrap | No formal quota | Lens `yahoo_api.py` |
| `https://graphite.sports.yahoo.com/v1/query/{ns}/{query}` | JSON | None observed | Public-ish | Lens `yahoo_api.py` |
| `https://ncp-gw-frontpage.media.yahoo.com/api/v1/gql/stream_view` | JSON | None observed | Public-ish | Lens `yahoo_api.py` |
| `https://ncp-gw-dailymail.media.yahoo.com/api/v1/gql/content_view` | JSON (comment count, thumbnail, provider) | None | Public-ish | Content Guide `background.js` |
| `https://www.yahoo.com/caas/content/article/dataApi` | JSON (article metadata) | None | Public-ish | Content Guide `background.js` |

Search API v3 feature flags: `web.algo`, `news.algo`, `image.algo`, `video.algo`, `relatedsearch`, `trending.story`, `trending.now`, `trending.topics`, `ads`, `ads.north`. Feature-scoped params like `web.algo-count=10`, `image.algo-count=6`.

## What Lens already uses

- `query2.finance.yahoo.com/v7/finance/quote` — stock quotes (cookie + crumb)
- `query2.finance.yahoo.com/v1/finance/search` — news search (used as broad Yahoo News search, not just finance)
- `query2.finance.yahoo.com/v8/finance/chart/{symbol}` — historical price
- `graphite.sports.yahoo.com/v1/query/mrest/{leagueNewsList,gameSummary}` — sports data
- `ncp-gw-frontpage.media.yahoo.com/api/v1/gql/stream_view` — editorial news stream
- **Correction:** Shopping does NOT fall back to DDG (my earlier plan input was wrong). `product_scraper.py` generates direct Amazon / Walmart / Target search URLs — no Yahoo Shopping API is called. Lens punted on true Yahoo Shopping search entirely.

## What Content Guide currently uses

From `~/Documents/DEV/yahoo-content-guide/background.js`:

- `search.yahoo.com/search?p=` — HTML scrape (web SRP)
- `news.search.yahoo.com/search?p=` — HTML scrape (news SRP)
- `video.search.yahoo.com/search/video?p=` — HTML scrape (video SRP, needs `credentials: "omit"` for standard markup)
- `www.yahoo.com/caas/content/article/dataApi` — JSON: thumbnail, provider, canonical URL, premium tier
- `ncp-gw-dailymail.media.yahoo.com/api/v1/gql/content_view` — JSON: comment counts, thumbnails
- `www.yahoo.com/trending/` — HTML scrape of trending storylines
- `cdn.syndication.twimg.com/tweet-result` — X / Twitter thumbnails

The three `search.yahoo.com` / `news.search.yahoo.com` / `video.search.yahoo.com` HTML scrapes are exactly what Search API v3 replaces.

## Recommendation for Phase 2

1. **Adopt Search API v3** with `features=web.algo,news.algo,image.algo,video.algo,relatedsearch,trending.story`. Like-for-like replacement for all three current HTML scrapes, and adds structured images + snippets we currently reconstruct with regex.
2. **File an APIGTWY ticket** modeled on [APIGTWY-976 (Orion iOS)](https://ouryahoo.atlassian.net/browse/APIGTWY-976) — same use case (AI-enriched content, need verified URLs + thumbnails). That ticket got test + prod appids in one sprint.
3. **Architecture — thin Yahoo-hosted proxy** (see impact below). Do NOT call `sdata/v3` directly from the extension. Run a thin proxy (Screwdriver / Omega / equivalent) that holds the appid + OAuth2 client and forwards to SIP. This is how Orion does it.
4. **Confirm with Curtis Holland's team** (Consumer Search Core Engineering, reports to Pravin Neema):
   - Is a consumer Chrome extension routing through a Yahoo backend an approved appid class?
   - Does the Search MIT / Legal display-restriction (min 3 algo results in a SRP) apply to our card-based UI?
   - What `serveUrl` / UA is allowed for extension-origin traffic?
5. **Secondary contacts**: **Sean Kirkpatrick** (`skirk`, actual assignee for APIGTWY tickets), **Jennifer Chang** (`jchang07`, WSO onboarding), **Ray Park** (`pkoarmy`, Search L7).

## Impact on plan — architectural tension

The approved plan (`~/.claude/plans/it-s-been-a-minute-gleaming-ocean.md`) explicitly rules out a hosted backend for v1: *"No backend service. No Bedrock. No overlay. No iframe injection. Everything runs in the extension."* That rule assumed all data endpoints were callable directly from the extension.

Search API v3 breaks that assumption. Three options for Phase 2:

- **A. Add a thin Yahoo-hosted proxy in Phase 2** — smallest possible: forwards search queries, holds the appid + OAuth2 keypair, no user data, no LLM, no state. Reintroduces "hosted backend" but at the smallest scope possible. Requires a Yahoo internal host (Screwdriver / Omega). This is the Orion pattern.
- **B. Stay on SRP scraping for v1**, ship the extension without touching search, and treat Search API v3 as v1.1 or v2.0 work once the proxy is designed. Preserves the "no backend" v1 goal.
- **C. Push Search L7 team on extension-direct** — likely to be rejected per the Confluence guidance, but worth asking during the Curtis conversation.

**Recommendation: A.** The proxy is much smaller in scope than the Bedrock backend we already decided to drop, and it's a documented supported pattern (Orion precedent). Formally reopening the "no backend" rule as a scoped-down "no LLM backend, thin proxy OK" rule is a cleaner shape than deferring the search-API upgrade to a later version. This is a decision for Iain — flag in the roadmap and revisit at Phase 2 start.

## Fallbacks

- **Keep SRP scraping** with an explicit "known-fragile" note — cheapest, matches the current POC state.
- **Bing Search API** (Azure) — official JSON, easy provisioning, but external cost and Yahoo-brand-conflict; APIGTWY-976 also flagged a possible internal Bing appid path via Yahoo Scout's Bing Grounding integration.
- **DuckDuckGo Instant Answers / SerpAPI** — third-party, works from any origin, but no Yahoo attribution and defeats the "Yahoo everywhere" thesis.

## Sources

- Confluence: [Search API: TN & TS External Endpoints](https://ouryahoo.atlassian.net/wiki/spaces/YSEARCH/pages/735053133)
- Confluence: [Redux API (GraphQL SERP wrapper)](https://ouryahoo.atlassian.net/wiki/spaces/CAKE/pages/1153007641)
- JIRA: [APIGTWY-976 — Request appid for Orion iOS (Yahoo Search API)](https://ouryahoo.atlassian.net/browse/APIGTWY-976) — direct precedent, read this first
- JIRA: [WSO-25277 — Bearfoot Capital onboarding](https://ouryahoo.atlassian.net/browse/WSO-25277) (OAuth2 keypair walkthrough)
- JIRA: [WSO-25447 — Nexify onboarding](https://ouryahoo.atlassian.net/browse/WSO-25447)
- JIRA: [WSO-26366 — Internet Equity, `web.algo` response example](https://ouryahoo.atlassian.net/browse/WSO-26366)
- Slack: `#search-apigateway` (`C02K7NAMAMT`) — [Rui-Xian / Sean / David thread](https://slack.com/archives/C02K7NAMAMT/p1767607216819459) on APIGTWY ticket flow + mTLS / Athenz path
- Slack channels to join: `#search-apigateway`, `#search-l7`, `#pst-search`, `#yahoo-consumer-search`, `#search-partnergrowth`
- YDN partner docs: [Search API](https://developer.yahoo.com/search/partner/search-api/), [Auth](https://developer.yahoo.com/search/partner/search-api/authentication/authentication.html)
- Google Doc: [TN external endpoint onboarding](https://docs.google.com/document/d/1a0RfYtEd87L9WDdPLWe4i2nA-6w09EpaJZcnTN7Xp9c)
- GHE: `git.ouryahoo.com/Wizard/config-partner/blob/master/data/app.yaml` — partner appid config
- Local: `~/Documents/DEV/yahoo-cross-property-explorer/backend/utils/yahoo_api.py`, `~/Documents/DEV/yahoo-content-guide/background.js`
