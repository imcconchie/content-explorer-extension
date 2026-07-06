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

## Sports — WORKING via the `pills` REST endpoint ✅ (2026-07 update)

**Use `mrest.sports.yahoo.com/api/v8/common/pills`** — a clean REST endpoint (NOT graphite's opaque saved-queries), verified live returning rich data with `Access-Control-Allow-Origin: *` (works from any origin, including the extension, `credentials: "omit"`).

`GET https://mrest.sports.yahoo.com/api/v8/common/pills?teamIds=<id>[,<id>...]&addTeamLogos=true&lang=en-US&region=US&tz=UTC&ysp_source=next-app-sports` → `200`.

- Keyed by **team ids** (`nfl.t.14`, `mlb.t.19`, `nba.t.12`, `nhl.t.8`). A `leagueIds`/`leagues` param is NOT supported (404) — team ids are required.
- Returns `Pills[]`, each with a `Game` object containing everything a tile needs:
  - Teams: `AwayTeamFullName`/`HomeTeamFullName`, `AwayTeamAbbrev`/`HomeTeamAbbrev`, primary/secondary colors, `AwayTeamLogoLightUrl`/`...DarkUrl` (light+dark logos!).
  - Score + status: `AwayScore`, `HomeScore`, `GameStatus` (SCHEDULED/FINAL/live), `Inning`/`PeriodTimeDisplayAbbr`, `StartTime`, `TvStations`, `Venue`.
  - Records/standings: `HomeWins`/`HomeLosses`/`HomePlace`/`HomeDivision` (+ Away equivalents).
  - Editorial: `GameTeaser` (a real headline, e.g. "Dodgers score 12 unanswered runs, rout NL West rival Padres"), `GameUrl` (link to the Yahoo game page), odds.
- Confirmed: `teamIds=nfl.t.14` → 200 with 8 pills (that team's recent + upcoming games).

**Remaining build task — team-name → team-id map.** The tile detects a team in the article and needs its `<league>.t.<n>` id. Team ids are stable and harvestable: a league standings page (e.g. `sports.yahoo.com/nfl/standings/`) embeds all of them (confirmed: 32 NFL ids `nfl.t.1..30,33,34`). Build step: assemble a static `lib/sports-teams.js` map of team name / nickname / city / abbrev → id for NFL/NBA/MLB/NHL (~124 teams), either by parsing standings pages or calling `pills` with harvested ids (its `Game` objects return full names + abbrevs per id). Static + stable, no runtime dependency.

Also available (secondary): graphite `mrest/leagueNewsList` (→ news-list uuid) and `mrest/gameSummary?gameIds=<id>` (Yahoo's own `aiGameSummary` text). Not needed for the core tile now that `pills` provides scores + teaser directly.

## News (NCP frontpage) — reachable but returned 0 items ⚠️

`GET https://ncp-gw-frontpage.media.yahoo.com/api/v1/gql/stream_view?namespace=abu&id=editorial-list&version=v1&device=desktop&lang=en-US&region=US&site=news` → `200`, but with the default params returned `blendedStream.streamInfo.returnedListCount: 0` (and a `status`/`errors` block). Works as an endpoint; needs a valid `listId`/namespace to return content — tuning required.

**Recommendation:** for a "related news" tile keyed on the current article's entities, prefer the **Finance `v1/finance/search`** endpoint (item 3 above) — it's already validated returning real articles for arbitrary queries, needs no NCP tuning, and shares the Finance crumb session. NCP `stream_view` is better suited to a fixed editorial homepage stream (Phase 3 New Tab dashboard), not entity-keyed article results.

## Implications for Phase 1

- **Finance tile is the high-value, low-effort win** — one crumb bootstrap + one quote call, rich structured data. Build first.
- **Sports tile** is a solid win via the `pills` endpoint (scores + records + logos + teaser, CORS `*`). Only build dependency is the static team-id map.
- **A dedicated "News" property tile may be redundant** with Content Guide's existing "Go Deeper / Related on Yahoo" search results (which already surface Yahoo news for the article). Consider folding entity-keyed news into the existing sections rather than a separate tile, or use `v1/finance/search` if we want a distinct entity-scoped news tile.
- **Entity detection drives which tiles show.** Finance → detected ticker(s); Sports → detected league/team; both gated so tiles only appear when relevant (no empty Finance tile on a politics article). Client-side heuristics only (regex tickers, team dictionary), no LLM.
- **Crumb/session caching:** cache the crumb in the service worker (~50 min TTL, per Lens) so we bootstrap once, not per request.

## Team + league logo assets (2026-07 addition)

- **Team logo — reliable, dynamic, works for any team:** `https://sports.yahoo.com/assets/og/team/<league>/<teamId>/` (e.g. `.../nba/nba.t.13/`) resolves to a real PNG (Yahoo's own team share-card image, ~1200×630, several hundred KB) for any valid team id across NFL/NBA/MLB/NHL. Verified live across all 4 leagues. No harvesting or hardcoding needed — construct at request time from `teamId`. This is notably heavier than a purpose-built icon; no smaller equivalent could be found. **Do not** try to bulk-scrape smaller `500x500`/`70x70` team logos from standings/team-index pages — this was attempted and returned the WRONG team's logo for most requests (a rotating promo/featured-team widget elsewhere on those pages was matched instead of the actual team), which is a worse failure mode than a large-but-correct image.
- **League badge — no systematic pattern; 3 of 4 hardcoded:** every league's small icon lives at a completely different, unrelated CDN path with no shared naming convention (confirmed by testing several guessable patterns per league). Found via ad-hoc discovery (trending feed items, hub page assets):
  - NFL: `https://s.yimg.com/cv/apiv2/ybar/icons/logo_nfl@3x.png`
  - NBA: `https://s.yimg.com/cv/apiv2/sports/icons/image-nba-png_1679078955570.png`
  - MLB: `https://s.yimg.com/cv/apiv2/default/20230830/70x70/MLB.png`
  - NHL: none found — text-only label remains for this league.

## Files to build (Phase 1)

- `lib/yahoo-direct.js` — `getFinanceCrumb()` (cached), `financeQuote(symbols)`, `financeNewsSearch(query)`, `sportsLeagueNews(leagueId)`, `sportsGameSummary(gameId)`.
- `lib/entity-extractor.js` — ticker regex (`$AAPL`, cashtags, known-symbol dictionary), team/league dictionary (MLB/NFL/NHL/NBA), product hints.
- `lib/tile-components.js` — reusable tile renderer (shared with the Phase 3 New Tab dashboard).
- `background.js` — `fetchPropertyTiles` message handler: extract entities → call yahoo-direct → return shaped payload.
- `sidepanel.{html,js}` — `#property-tiles` section above "Go Deeper", property-accent tokens (`--tile-finance`, `--tile-sports`).
