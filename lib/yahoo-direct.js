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

// Real, teamId-parameterized team logo — works for ANY team across all 4
// leagues with zero ambiguity risk, since it's keyed directly by team id
// rather than scraped/guessed from page content. Verified live across
// NFL/NBA/MLB/NHL (200, real PNG). Heavier than a small icon (1200x630,
// several hundred KB — it's Yahoo's own team share-card asset, not a
// purpose-built badge); no smaller equivalent could be found reliably after
// trying several scraping approaches (see PROPERTY_APIS.md) — those
// approaches also risked returning the WRONG team's logo (a promo widget
// elsewhere on the page), which is a worse failure mode than a large-but-
// correct image. Mitigated with loading="lazy" in the tile renderer.
function ydTeamLogoUrl(teamId) {
  if (!teamId) return null;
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
