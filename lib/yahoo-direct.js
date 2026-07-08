// Direct Yahoo property-data fetchers for the per-property tiles. Loaded
// into the service worker via importScripts (classic worker script, no
// modules), so everything is attached to the global scope for background.js
// to call. Endpoints + shapes verified live — see PROPERTY_APIS.md.
//
// CORS: the service worker has host_permissions <all_urls>, so these
// cross-origin calls bypass CORS. Finance needs .yahoo.com cookies (present
// once the user has visited any Yahoo property) + a crumb; Sports (added in
// a later commit) needs neither.

const YD_FINANCE_BASE = "https://query2.finance.yahoo.com";

// Cached (crumb, expiry). The SW may be torn down and reset this — that's
// fine, we just re-bootstrap. Crumb is anti-scraping, not auth.
let _ydCrumb = { value: "", expiresAt: 0 };

async function ydGetCrumb() {
  const now = Date.now();
  if (_ydCrumb.value && now < _ydCrumb.expiresAt) return _ydCrumb.value;
  try {
    const r = await fetch(`${YD_FINANCE_BASE}/v1/test/getcrumb`, { credentials: "include" });
    const crumb = r.ok ? (await r.text()).trim() : "";
    // Cache ~50 min (matches Lens); empty crumb still cached briefly to
    // avoid hammering if Yahoo is unreachable.
    _ydCrumb = { value: crumb, expiresAt: now + (crumb ? 50 * 60 * 1000 : 60 * 1000) };
    return crumb;
  } catch (e) {
    return "";
  }
}

// Quote for one or more symbols → { SYMBOL: {shaped fields} }.
async function ydFinanceQuote(symbols) {
  if (!symbols || !symbols.length) return {};
  const crumb = await ydGetCrumb();
  const params = new URLSearchParams({ symbols: symbols.join(","), crumb });
  let results = [];
  try {
    const r = await fetch(`${YD_FINANCE_BASE}/v7/finance/quote?${params}`, { credentials: "include" });
    if (!r.ok) return {};
    results = (await r.json())?.quoteResponse?.result || [];
  } catch (e) {
    return {};
  }
  const out = {};
  for (const q of results) {
    if (!q.symbol) continue;
    out[q.symbol] = {
      symbol: q.symbol,
      name: q.shortName || q.longName || q.symbol,
      price: q.regularMarketPrice ?? null,
      change: q.regularMarketChange ?? null,
      changePct: q.regularMarketChangePercent ?? null,
      dayHigh: q.regularMarketDayHigh ?? null,
      dayLow: q.regularMarketDayLow ?? null,
      yearHigh: q.fiftyTwoWeekHigh ?? null,
      yearLow: q.fiftyTwoWeekLow ?? null,
      marketCap: q.marketCap ?? null,
      exchange: q.fullExchangeName || q.exchange || "",
      currency: q.currency || "USD",
      marketState: q.marketState || "",
      quoteUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(q.symbol)}/`,
    };
  }
  return out;
}

// --- Sports (mrest v8 pills) ---
// Returns the most relevant game for each requested team id: score, status,
// records, logos, teaser headline. CORS-open (Access-Control-Allow-Origin *),
// no auth. Picks the "best" pill per team: a live/final game if present,
// else the next scheduled one. See PROPERTY_APIS.md.
const YD_SPORTS_PILLS = "https://mrest.sports.yahoo.com/api/v8/common/pills";

function _ydPickPill(pills, teamId) {
  const forTeam = pills.filter((p) => p.Game && (p.Game.AwayTeamID === teamId || p.Game.HomeTeamID === teamId));
  if (!forTeam.length) return null;
  const rank = (p) => {
    const s = (p.Game.GameStatus || "").toUpperCase();
    if (s && s !== "SCHEDULED" && s !== "FINAL") return 0; // in-progress
    if (s === "FINAL") return 1;
    return 2; // scheduled/upcoming
  };
  forTeam.sort((a, b) => rank(a) - rank(b));
  return forTeam[0];
}

// Fallback for teams with no live/scheduled/recent GAME pill (typically the
// offseason). The SAME pills response also returns ARTICLE/VIDEO content
// pills tagged with SourceEntityId === teamId — verified live for the
// Lakers in July (NBA offseason): 6 real headline/video pills with team
// colors and a Score field, when zero Game pills existed. Previously
// discarded entirely; now surfaced as a "Latest on <Team>" tile instead of
// showing nothing for a correctly-detected team.
function _ydPickContentPills(pills, teamId, limit) {
  const forTeam = pills.filter((p) => p.SourceEntityId === teamId && (p.Type === "ARTICLE" || p.Type === "VIDEO"));
  forTeam.sort((a, b) => (b.Score || 0) - (a.Score || 0));
  return forTeam
    .slice(0, limit)
    .map((p) => ({ title: p.Title || "", url: p.Weblink || "", contentType: p.Type }))
    .filter((p) => p.title && p.url);
}

function _ydTitleCase(s) {
  return (s || "").replace(/\w\S*/g, (t) => t.charAt(0).toUpperCase() + t.slice(1));
}

// Team logo for a given team id. Prefers the static, per-team, verified
// small (500px) logo map (YE_TEAM_LOGOS in sports-teams.js — harvested from
// the Yahoo Search knowledge card, correct even for same-city teams).
// Falls back to the teamId-parameterized OG share-card asset (large
// 1200x630, but guaranteed to exist for any valid id) if a team is somehow
// absent from the static map — e.g. a brand-new expansion team we haven't
// re-harvested yet. See PROPERTY_APIS.md.
function ydTeamLogoUrl(teamId) {
  if (!teamId) return null;
  if (typeof YE_TEAM_LOGOS !== "undefined" && YE_TEAM_LOGOS[teamId]) return YE_TEAM_LOGOS[teamId];
  const league = teamId.split(".")[0];
  return `https://sports.yahoo.com/assets/og/team/${league}/${teamId}/`;
}

// teamIds: array of Yahoo team ids. Returns [{ ...shaped game }] aligned to
// input order (skipping teams with no game).
async function ydSportsGames(teamIds) {
  if (!teamIds || !teamIds.length) return [];
  const params = new URLSearchParams({
    teamIds: teamIds.join(","),
    addTeamLogos: "true",
    lang: "en-US", region: "US", tz: "UTC", ysp_source: "next-app-sports",
  });
  let pills = [];
  try {
    const r = await fetch(`${YD_SPORTS_PILLS}?${params}`, { credentials: "omit" });
    if (!r.ok) return [];
    pills = (await r.json())?.Pills || [];
  } catch (e) {
    return [];
  }
  const out = [];
  const seenGames = new Set();
  for (const teamId of teamIds) {
    const pill = _ydPickPill(pills, teamId);
    if (pill) {
      const g = pill.Game;
      // Two detected teams that played each other resolve to the SAME game —
      // dedupe by game id so we render it once, not twice.
      if (g.GameId && seenGames.has(g.GameId)) continue;
      if (g.GameId) seenGames.add(g.GameId);
      const isAway = g.AwayTeamID === teamId;
      out.push({
        type: "game",
        teamId,
        gameId: g.GameId || "",
        league: (teamId.split(".")[0] || "").toUpperCase(),
        status: g.GameStatus || "",
        statusDetail: g.GameStatePeriodTimeDisplayString || g.Inning || "",
        startTime: g.StartTime || "",
        venue: g.Venue || "",
        tv: g.TvStations || "",
        teaser: g.GameTeaser || "",
        gameUrl: g.GameUrl || "",
        away: {
          name: g.AwayTeamFullName || g.AwayTeam, abbr: g.AwayTeamAbbrev,
          score: g.AwayScore, wins: g.AwayWins, losses: g.AwayLosses,
          logo: g.AwayTeamLogoLightUrl || g.AwayTeamLogoDarkUrl || ydTeamLogoUrl(g.AwayTeamID),
          isFocus: isAway,
        },
        home: {
          name: g.HomeTeamFullName || g.HomeTeam, abbr: g.HomeTeamAbbrev,
          score: g.HomeScore, wins: g.HomeWins, losses: g.HomeLosses,
          logo: g.HomeTeamLogoLightUrl || g.HomeTeamLogoDarkUrl || ydTeamLogoUrl(g.HomeTeamID),
          isFocus: !isAway,
        },
      });
      continue;
    }

    // No game pill — likely offseason. Fall back to the team's top-scored
    // ARTICLE/VIDEO content pills from the same response.
    const items = _ydPickContentPills(pills, teamId, 3);
    if (items.length) {
      const meta = (typeof YE_SPORTS_TEAMS !== "undefined") ? YE_SPORTS_TEAMS[teamId] : null;
      out.push({
        type: "content",
        teamId,
        league: (teamId.split(".")[0] || "").toUpperCase(),
        teamName: meta ? `${_ydTitleCase(meta.city)} ${meta.nick}` : teamId,
        logo: ydTeamLogoUrl(teamId),
        items,
      });
    }
  }
  return out;
}

// --- Sports standings (league-only fallback) ---
// Fills the gap for an article that's clearly about a league but names no
// specific team (e.g. a free-agency roundup) — a division-leaders snapshot
// instead of nothing. Sourced from Homepage 3.1.4's editorial API
// (`api-secure.sports.yahoo.com`, found reading its `components/back/sports`
// source), not Lens's — no auth, no crumb, no origin gating, verified live
// with a plain curl. Distinct from `ydSportsGames`'s `pills` fallback: pills
// goes empty per-TEAM once there's no live/recent game (the offseason gap
// already fixed); this endpoint stays populated for the whole LEAGUE
// whenever its season is actually underway, verified live for MLB (mid
// season, real 42-49 style records) — but note it still returns every team
// with `group_position: false` during a league's own pre-season (verified
// live for NBA in July), which we treat as "no data" rather than showing an
// all-zero board. See PROPERTY_APIS.md.
const YD_SPORTS_STANDINGS_URL =
  "https://api-secure.sports.yahoo.com/v1/editorial/league/{SPORTS_TYPE};enable_structure=1;out=seasons;season=standings/teams;season=;division=;top_division_only=;conf_id=;out=images:only_type=image.type.team_logo_sportacular_white_bg,standings/stat_categories;alias=full_standings;season=;season_period=/stat_types/stats?lang=en-US&region=US&tz=America%2FLos_Angeles&ysp_grand_slam=1&ysp_redesign=1&format=json&ssl=true&ysp_new_tab=1";

let _ydStandingsCache = {}; // lowercase league -> { data, expiresAt }

// league: "nfl" | "nba" | "mlb" | "nhl" (lowercase). Returns
// { league: "NBA", leaders: [{teamId, name, abbr, group, wins, losses, logo}], standingsUrl }
// or null if the league is unrecognized, the fetch failed, or the season
// hasn't started (no team currently holds group_position "1").
async function ydSportsStandings(league) {
  const key = (league || "").toLowerCase();
  if (!key) return null;
  const now = Date.now();
  const cached = _ydStandingsCache[key];
  if (cached && now < cached.expiresAt) return cached.data;

  let teams = [];
  try {
    const url = YD_SPORTS_STANDINGS_URL.replace(/{SPORTS_TYPE}/g, key);
    const r = await fetch(url, { credentials: "omit" });
    if (!r.ok) return null;
    teams = (await r.json())?.league?.teams?.["0"] || [];
  } catch (e) {
    return null;
  }

  // One row per division: whichever team currently sits at group_position
  // "1" in that group. Pre-season, every team reports group_position as the
  // boolean `false` (no games played) — that naturally yields zero leaders,
  // which we cache as "no data" so a stale board never renders.
  const leaders = [];
  for (const wrap of teams) {
    const t = wrap && wrap.team;
    const ts = t && t.team_standing;
    if (!t || !ts || ts.group_position !== "1") continue;
    leaders.push({
      teamId: t.team_id,
      name: t.full_name || t.display_name || t.abbr,
      abbr: t.abbr,
      group: ts.group_name || "",
      wins: ts.team_record?.wins ?? null,
      losses: ts.team_record?.losses ?? null,
      logo: ydTeamLogoUrl(t.team_id) || t.images?.[0]?.image?.url || null,
    });
  }

  const data = leaders.length
    ? { league: key.toUpperCase(), leaders, standingsUrl: `https://sports.yahoo.com/${key}/standings/` }
    : null;
  // Cache misses (no data yet) briefly too, so an offseason league doesn't
  // get re-fetched on every article view.
  _ydStandingsCache[key] = { data, expiresAt: now + 15 * 60 * 1000 };
  return data;
}

// --- Sports trending (cross-sport, not team/league-scoped) ---
// A general "what's happening in sports right now" feed — CORS-open
// (Access-Control-Allow-Origin: *), no auth, genuinely distinct from
// Go Deeper (which searches based on THIS article's own topic). Verified
// live: the endpoint is one fixed sitewide feed with no per-league
// parameter — every article that qualifies sees the same trending set.
const YD_SPORTS_TRENDING_URL = "https://s.yimg.com/ba/sports:trending-items_sports_US_en-US";
let _ydTrendingCache = { items: null, expiresAt: 0 };

async function ydSportsTrending() {
  const now = Date.now();
  if (_ydTrendingCache.items && now < _ydTrendingCache.expiresAt) return _ydTrendingCache.items;
  try {
    const r = await fetch(YD_SPORTS_TRENDING_URL);
    if (!r.ok) return _ydTrendingCache.items || [];
    const data = await r.json();
    const items = (data?.data?.cdsData?.Items || [])
      .map((it) => ({
        title: it.linkTitle || "",
        url: it.linkUrl || "",
        icon: it.LinkImageLight?.url || it.LinkImageDark?.url || "",
      }))
      .filter((it) => it.title && it.url);
    // Feed itself is max-age=60 with a day of stale-while-revalidate; we
    // hold a bit longer client-side since this is supplementary content,
    // not something that needs to be second-by-second fresh.
    _ydTrendingCache = { items, expiresAt: now + 5 * 60 * 1000 };
    return items;
  } catch (e) {
    return _ydTrendingCache.items || [];
  }
}

// --- Sports trending GAMES (per-league live/notable scores) ---
// A genuinely different data type from ydSportsTrending's editorial
// headline feed above: also found reading Homepage 3.1.4's
// `components/back/sports` source, these two endpoints surface which
// games are live/notable RIGHT NOW for a specific league, resolved into
// real scores — filterable per-league (unlike the fixed cross-sport
// headline feed). No auth, no origin gating, verified live for MLB. Used
// by the Trending accordion's "games" content mode; the caller falls back
// to headlines when a league has no live/trending game at request time
// (e.g. between games, an off-day, or a fully offseason league). See
// PROPERTY_APIS.md.
const YD_SPORTS_TRENDING_GAME_IDS_URL =
  "https://api-secure.sports.yahoo.com/v1/editorial/s/trending_game_ids?trending_config=new_tab&ysp_new_tab=1";
const YD_SPORTS_SCOREBOARD_URL =
  "https://api-secure.sports.yahoo.com/v1/editorial/s/scoreboard?lang=en-US&region=US&tz=America%2FLos_Angeles&ysp_redesign=1&leagues={SPORTS_TYPE}&date=current&v=2&ysp_enable_last_update=1&ssl=true&ysp_new_tab=1";

let _ydTrendingGamesCache = {}; // lowercase league -> { data, expiresAt }

// status_type comes back as "status.type.in_progress" / "status.type.final"
// / "status.type.pregame" — bucket on the suffix rather than hardcoding a
// per-sport display string (verified live: MLB reports status_description
// "Live", not Homepage's hardcoded "In progress" constant — the enum
// suffix is the stable part).
function _ydGameStatusBucket(statusType) {
  const s = (statusType || "").toLowerCase();
  if (s.endsWith("in_progress")) return "live";
  if (s.endsWith("final")) return "final";
  return "pregame";
}

// league: "nfl" | "nba" | "mlb" | "nhl" (lowercase). Returns up to 5 shaped
// games, live first: { gameId, status, statusDetail, startTime, gameUrl, away: {...}, home: {...} }
// where each team is { teamId, name, abbr, record, logo, score }.
async function ydSportsTrendingGames(league) {
  const key = (league || "").toLowerCase();
  if (!key) return [];
  const now = Date.now();
  const cached = _ydTrendingGamesCache[key];
  if (cached && now < cached.expiresAt) return cached.data;

  let gameIds = [];
  try {
    const r = await fetch(YD_SPORTS_TRENDING_GAME_IDS_URL, { credentials: "omit" });
    if (r.ok) {
      const t = (await r.json())?.service?.trending_game_ids || {};
      const prefix = key + ".g.";
      gameIds = [...(t.live || []), ...(t.other || [])].filter((id) => id.startsWith(prefix));
    }
  } catch (e) {
    // fall through with empty gameIds
  }
  if (!gameIds.length) {
    _ydTrendingGamesCache[key] = { data: [], expiresAt: now + 5 * 60 * 1000 };
    return [];
  }

  let sb = null;
  try {
    const url = YD_SPORTS_SCOREBOARD_URL.replace(/{SPORTS_TYPE}/g, key);
    const r = await fetch(url, { credentials: "omit" });
    if (r.ok) sb = (await r.json())?.service?.scoreboard || null;
  } catch (e) {
    sb = null;
  }
  if (!sb || !sb.games) {
    _ydTrendingGamesCache[key] = { data: [], expiresAt: now + 60 * 1000 };
    return [];
  }

  const teamInfo = (teamId) => {
    const t = sb.teams?.[teamId] || {};
    return {
      teamId,
      name: t.full_name || t.display_name || t.abbr || "",
      abbr: t.abbr || "",
      record: sb.teamrecord?.[teamId] || "",
      logo: ydTeamLogoUrl(teamId) || sb.teamsportacularLogo?.[teamId] || null,
    };
  };

  const games = [];
  for (const gid of gameIds) {
    const g = sb.games[gid];
    if (!g) continue;
    games.push({
      gameId: gid,
      status: _ydGameStatusBucket(g.status_type),
      statusDetail: g.status_display_name || "",
      startTime: g.start_time || "",
      gameUrl: g.navigation_links?.match_page?.url
        ? "https://sports.yahoo.com" + decodeURIComponent(g.navigation_links.match_page.url)
        : "",
      away: { ...teamInfo(g.away_team_id), score: g.total_away_points ?? null },
      home: { ...teamInfo(g.home_team_id), score: g.total_home_points ?? null },
    });
  }
  // Live first, then final, then pregame.
  const rank = { live: 0, final: 1, pregame: 2 };
  games.sort((a, b) => (rank[a.status] ?? 3) - (rank[b.status] ?? 3));
  const data = games.slice(0, 5);
  // Refresh sooner while something's actually live.
  const ttl = data.some((g) => g.status === "live") ? 60 * 1000 : 5 * 60 * 1000;
  _ydTrendingGamesCache[key] = { data, expiresAt: now + ttl };
  return data;
}

// News search (works for any query, returns real articles). Used to add a
// couple of headlines to the Finance tile, keyed on the company name.
async function ydFinanceNewsSearch(query, count = 3) {
  if (!query) return [];
  const crumb = await ydGetCrumb();
  const params = new URLSearchParams({ q: query, newsCount: String(count), quotesCount: "0", crumb });
  try {
    const r = await fetch(`${YD_FINANCE_BASE}/v1/finance/search?${params}`, { credentials: "include" });
    if (!r.ok) return [];
    const news = (await r.json())?.news || [];
    return news.slice(0, count).map((n) => ({
      title: n.title || "",
      publisher: n.publisher || "",
      url: n.link || "",
    })).filter((n) => n.title && n.url);
  } catch (e) {
    return [];
  }
}
