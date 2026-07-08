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

## Sports standings — league-only fallback (2026-07 addition, sourced from Homepage 3.1.4)

Reading Homepage 3.1.4's actual `components/back/sports/*.js` (not just its assets) surfaced an endpoint Lens never used and our own recon hadn't found:

`GET https://api-secure.sports.yahoo.com/v1/editorial/league/{league};enable_structure=1;out=seasons;season=standings/teams;season=;division=;top_division_only=;conf_id=;out=images:only_type=image.type.team_logo_sportacular_white_bg,standings/stat_categories;alias=full_standings;season=;season_period=/stat_types/stats?lang=en-US&region=US&tz=America%2FLos_Angeles&ysp_grand_slam=1&ysp_redesign=1&format=json&ssl=true&ysp_new_tab=1`

- `{league}` = lowercase `nfl`/`nba`/`mlb`/`nhl`. **Verified live, no auth, no crumb, no origin gating** (plain curl succeeds).
- Returns `league.teams["0"][]`, each `{team: {team_id, full_name, display_name, abbr, images, team_standing: {group_name, group_position, team_record: {wins, losses}, ...}}}`. `team_id` matches our own `<league>.t.<n>` scheme exactly (`nba.t.2`, `mlb.t.30`, ...), so `ydTeamLogoUrl()` slots in directly for the higher-quality static logo instead of the API's own 70x70 image.
- **This is the whole-league counterpart to the `pills` offseason gap.** `pills` goes empty per-TEAM once there's no live/recent game; this endpoint stays populated for the whole LEAGUE whenever its season is actually underway — verified live for MLB (mid-July, real in-progress records like Dodgers 60-32). It does **not** solve the deep pre-season case: every team reports `group_position: false` before any games are played (verified live for NBA in July) — `ydSportsStandings()` treats that as "no data" and returns `null` rather than showing an all-zero board.
- Division leaders = teams where `team_standing.group_position === "1"` (string, not number). One row per division (NBA/MLB: 6, NFL: 8, NHL: 4).
- Used by `ydSportsStandings(league)` in `lib/yahoo-direct.js`, rendered by the League tab of `renderSportsLeagueGamesContent()` (v0.1.27) — fills the "league-only article, no specific team" gap logged in ROADMAP.md.

`partner-query.finance.yahoo.com` — confirmed cookie-gated (401 "Invalid Cookie") the same way `query2.finance.yahoo.com` is; no clear win over what we already ship, not pursued.

## Sports trending games — live per-league scores (2026-07 addition, sourced from Homepage 3.1.4)

`SPORTS_TRENDING_GAME_IDS_API` (`api-secure.sports.yahoo.com/v1/editorial/s/trending_game_ids?trending_config=new_tab&ysp_new_tab=1`) returns `{service: {trending_game_ids: {live, other, live_video}}}` — game ids like `mlb.g.460707224`, filterable per-league by string prefix (`mlb.g.`, `nba.g.`, ...). **This is a different data type from `ydSportsTrending`'s editorial headline feed** — it's live/notable GAMES, not curated articles — so it isn't a like-for-like source swap; it became a second, complementary content type in the Trending accordion.

Resolving a game id into an actual score requires a second call: `SPORTS_SCOREBOARD_API` (`api-secure.sports.yahoo.com/v1/editorial/s/scoreboard?...&leagues={league}&date=current&v=2...`) returns `{service: {scoreboard: {games, teams, teamsportacularLogo, teamrecord, ...}}}`, keyed by the same game id. Both endpoints verified live, no auth, no origin gating.

- `status_type` is the stable field to bucket on (`status.type.in_progress` / `status.type.final` / `status.type.pregame`) — the human `status_description` varies by sport/context (MLB showed "Live", not Homepage's hardcoded "In progress" constant).
- `away_team_id`/`home_team_id` match our own `<league>.t.<n>` scheme, so `ydTeamLogoUrl()` slots in directly.
- `navigation_links.match_page.url` is relative; prefix with `https://sports.yahoo.com`.
- Used by `ydSportsTrendingGames(league)` in `lib/yahoo-direct.js`, rendered by the Games tab of `renderSportsLeagueGamesContent()` (`lib/tile-components.js`) — a compact League/Games tab switcher shared with the standings data above, replacing an earlier (v0.1.26) design that combined games into the Trending in Sports accordion behind a settings toggle. Games are grouped under a "Today"/"Tomorrow"/date heading derived from `start_time` (see `ytFmtGameDateHeading` — this field is a different, natively Date-parseable string format from the one `ytFmtGameTime` handles elsewhere in the codebase, don't reuse that helper here). Trending in Sports itself reverted to headline-only.

## Team + league logo assets (2026-07 addition)

- **Team logo — small, correct, static (SHIPPED):** all 124 team logos live in `YE_TEAM_LOGOS` (lib/sports-teams.js), harvested once from the **Yahoo Search knowledge card**. The reliable source: `GET https://search.yahoo.com/search?p=<City Nick>` returns a knowledge-card header logo (`<img class="…logo…" src="https://s.yimg.com/cv/apiv2/default/.../500px|500x500/<slug>.png">`). The search *query* entity-resolves to the exact team, so it's correct even for same-city teams (Lakers vs Clippers, Yankees vs Mets, Giants vs Jets — all verified distinct). These are ~500px white-background (`_wbg`) PNGs → render on a white chip. `ydTeamLogoUrl(teamId)` returns the static map entry, falling back to the OG share-card below only for a team absent from the map. To refresh after a rebrand: re-search "<City> <Nick>", grab the `img.logo` asset.
  - **Fallback only:** `https://sports.yahoo.com/assets/og/team/<league>/<teamId>/` — a real PNG for any valid team id, but a large ~1200×630 OG *share card*, not a clean badge. Used only if a team is missing from the static map.
  - **Dead ends (don't retry):** the small logos are served through a **cryptographically-signed resize proxy** (`/iu/api/res/1.2/<hash>/...`) — the hash is validated, so you cannot forge proxied URLs for arbitrary teams. Bulk-scraping `500x500`/`70x70` logos from standings/team-index pages returns the WRONG team (a rotating promo/featured-team widget is matched ahead of the page's own logo). The Search knowledge card is the one entity-correct source.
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
