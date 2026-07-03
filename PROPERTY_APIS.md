# PROPERTY_APIS.md — direct Yahoo APIs for Phase 1 tiles

Phase 1 technical reference. Which Yahoo endpoints the per-property tiles (Finance / Sports / News) call, their auth, and response shapes. **All verified live via the chrome-devtools MCP** against a logged-out browser on `finance.yahoo.com` (2026-07 recon) — every call below returned HTTP 200. Ported conceptually from Lens's `backend/utils/yahoo_api.py`, but re-confirmed for a browser/extension context.

CORS note: all three hosts returned 200 from a page origin (`finance.yahoo.com`). The extension calls them from the service worker with `host_permissions: ["<all_urls>"]`, which bypasses CORS for these hosts regardless — so CORS is a non-issue. Use `credentials: "include"` for Finance (needs cookies), `credentials: "omit"` is fine for Sports/News.

## Finance — WORKING, richest data ✅

Two-step: bootstrap a crumb, then call quote/search with it. Crumb needs `.yahoo.com` cookies, which are present whenever the user has visited any Yahoo property (we're triggering on Yahoo article pages, so this holds).

1. **Crumb:** `GET https://query2.finance.yahoo.com/v1/test/getcrumb` (credentials: include) → `200`, body is the crumb string (e.g. `A00Inx3fS1k`).
2. **Quote:** `GET https://query2.finance.yahoo.com/v7/finance/quote?symbols=AAPL&crumb=<crumb>` (credentials: include) → `200`.
   - Shape: `quoteResponse.result[]` with `symbol`, `shortName`, `regularMarketPrice`, `regularMarketChangePercent`, `regularMarketChange`, `fiftyTwoWeekHigh`, `fiftyTwoWeekLow`, `regularMarketDayHigh/Low`, `marketCap`, `trailingPE`, `fullExchangeName`, `marketState`.
   - Live sample (AAPL): price 308.63, changePct +4.84%, 52w 201.5–317.4, mcap 4.53T, NasdaqGS.
3. **News search:** `GET https://query2.finance.yahoo.com/v1/finance/search?q=<query>&newsCount=3&quotesCount=0&crumb=<crumb>` → `200`.
   - Shape: `news[]` with `title`, `publisher`, `link`, `providerPublishTime`, `thumbnail`.
   - **This is a clean general news-search endpoint** (returns real articles for any query, not just tickers) — a candidate News source (see News section).
4. **Chart** (optional, for sparklines): `GET https://query2.finance.yahoo.com/v8/finance/chart/<symbol>?interval=1d&range=5d&crumb=<crumb>`. Lens notes chart works even without a crumb.

## Sports — WORKING, needs a follow-up call ⚠️

`graphite.sports.yahoo.com/v1/query/<namespace>/<query>` — no auth (credentials: omit).

- **League news list:** `GET .../mrest/leagueNewsList?leagueId=nfl&tz=UTC&lang=en-US&ysp_source=sportacular_cs` → `200`.
  - Shape: `data.leagues[0].newsList.{lang, uuid}`. **Returns only a `uuid` (the list id), not the articles.** Fetching the actual news items needs a second graphite query keyed on that uuid — the exact query name is a Phase 1 impl detail to pin down during build.
- **Game summary:** `.../mrest/gameSummary?gameIds=<id>&tz=UTC&lang=en-US&ysp_source=sportacular_cs` — includes Yahoo's own `aiGameSummary` text. Needs a game id (from a schedule/scoreboard query).
- Practical Phase 1 shape: detect a league/team → show latest standings/scores or the AI game summary. The two-hop nature (metadata → items) makes Sports slightly more work than Finance.

## News (NCP frontpage) — reachable but returned 0 items ⚠️

`GET https://ncp-gw-frontpage.media.yahoo.com/api/v1/gql/stream_view?namespace=abu&id=editorial-list&version=v1&device=desktop&lang=en-US&region=US&site=news` → `200`, but with the default params returned `blendedStream.streamInfo.returnedListCount: 0` (and a `status`/`errors` block). Works as an endpoint; needs a valid `listId`/namespace to return content — tuning required.

**Recommendation:** for a "related news" tile keyed on the current article's entities, prefer the **Finance `v1/finance/search`** endpoint (item 3 above) — it's already validated returning real articles for arbitrary queries, needs no NCP tuning, and shares the Finance crumb session. NCP `stream_view` is better suited to a fixed editorial homepage stream (Phase 3 New Tab dashboard), not entity-keyed article results.

## Implications for Phase 1

- **Finance tile is the high-value, low-effort win** — one crumb bootstrap + one quote call, rich structured data. Build first.
- **Sports tile** is worth it but needs the metadata→items second hop worked out.
- **A dedicated "News" property tile may be redundant** with Content Guide's existing "Go Deeper / Related on Yahoo" search results (which already surface Yahoo news for the article). Consider folding entity-keyed news into the existing sections rather than a separate tile, or use `v1/finance/search` if we want a distinct entity-scoped news tile.
- **Entity detection drives which tiles show.** Finance → detected ticker(s); Sports → detected league/team; both gated so tiles only appear when relevant (no empty Finance tile on a politics article). Client-side heuristics only (regex tickers, team dictionary), no LLM.
- **Crumb/session caching:** cache the crumb in the service worker (~50 min TTL, per Lens) so we bootstrap once, not per request.

## Files to build (Phase 1)

- `lib/yahoo-direct.js` — `getFinanceCrumb()` (cached), `financeQuote(symbols)`, `financeNewsSearch(query)`, `sportsLeagueNews(leagueId)`, `sportsGameSummary(gameId)`.
- `lib/entity-extractor.js` — ticker regex (`$AAPL`, cashtags, known-symbol dictionary), team/league dictionary (MLB/NFL/NHL/NBA), product hints.
- `lib/tile-components.js` — reusable tile renderer (shared with the Phase 3 New Tab dashboard).
- `background.js` — `fetchPropertyTiles` message handler: extract entities → call yahoo-direct → return shaped payload.
- `sidepanel.{html,js}` — `#property-tiles` section above "Go Deeper", property-accent tokens (`--tile-finance`, `--tile-sports`).
