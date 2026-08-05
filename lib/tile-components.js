// Property-tile renderers for the side panel (and, later, the Phase 3 New
// Tab dashboard). Loaded via <script> before sidepanel.js. Built with DOM
// APIs (createElement + textContent), never innerHTML, so untrusted API
// strings can never inject markup.

function ytFmtPrice(n, currency) {
  if (n == null || isNaN(n)) return "—";
  const sym = currency === "USD" ? "$" : "";
  return sym + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function ytFmtMarketCap(n) {
  if (n == null || isNaN(n)) return null;
  const abs = Math.abs(n);
  if (abs >= 1e12) return "$" + (n / 1e12).toFixed(2) + "T";
  if (abs >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (abs >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  return "$" + Number(n).toLocaleString();
}

function ytEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}

// Small league-badge icons for Sports tile headers. Each verified live as a
// real, small (3-6KB) PNG — NOT a systematic/derivable pattern (every
// league uses a different, unrelated CDN asset lineage; several guessable
// paths per league were tried, only these resolved). NHL genuinely has no
// equivalent small icon we could find — left null; falls back to the
// text-only league label. See PROPERTY_APIS.md.
const YE_LEAGUE_LOGOS = {
  NFL: "https://s.yimg.com/cv/apiv2/ybar/icons/logo_nfl@3x.png",
  NBA: "https://s.yimg.com/cv/apiv2/sports/icons/image-nba-png_1679078955570.png",
  MLB: "https://s.yimg.com/cv/apiv2/default/20230830/70x70/MLB.png",
  NHL: null,
};

// Returns a small league-badge <img>, or null if no icon exists for this
// league (caller should still render the text label either way).
function ytLeagueIcon(league) {
  const url = YE_LEAGUE_LOGOS[(league || "").toUpperCase()];
  if (!url) return null;
  const img = document.createElement("img");
  img.className = "pt-league-icon";
  img.src = url; img.alt = ""; img.loading = "lazy";
  img.addEventListener("error", () => { img.style.display = "none"; });
  return img;
}

// Build a Finance tile element from a shaped quote object (see
// ydFinanceQuote). `fin.news` is an optional array of {title, publisher, url}.
function renderFinanceTile(fin) {
  const tile = ytEl("div", "pt-tile pt-finance");

  // Header: symbol + name (left), price + change (right)
  const header = ytEl("div", "pt-tile-header");
  const left = ytEl("div", "pt-tile-headline");
  const symRow = ytEl("div", "pt-tile-symbol");
  symRow.appendChild(ytEl("span", "pt-tile-ticker", fin.symbol));
  if (fin.exchange) symRow.appendChild(ytEl("span", "pt-tile-exch", fin.exchange));
  left.appendChild(symRow);
  left.appendChild(ytEl("div", "pt-tile-name", fin.name));
  header.appendChild(left);

  const right = ytEl("div", "pt-tile-price-block");
  right.appendChild(ytEl("div", "pt-tile-price", ytFmtPrice(fin.price, fin.currency)));
  if (fin.changePct != null && !isNaN(fin.changePct)) {
    const up = fin.changePct >= 0;
    const chg = ytEl("div", "pt-tile-change " + (up ? "pt-up" : "pt-down"));
    const chgAbs = fin.change != null ? ytFmtPrice(Math.abs(fin.change), fin.currency) : "";
    chg.textContent = `${up ? "▲" : "▼"} ${chgAbs} (${up ? "+" : ""}${fin.changePct.toFixed(2)}%)`;
    right.appendChild(chg);
  }
  header.appendChild(right);
  tile.appendChild(header);

  // Stats row: 52-week range + market cap
  const stats = ytEl("div", "pt-tile-stats");
  if (fin.yearLow != null && fin.yearHigh != null) {
    const s = ytEl("div", "pt-tile-stat");
    s.appendChild(ytEl("span", "pt-tile-stat-label", "52W range"));
    s.appendChild(ytEl("span", "pt-tile-stat-val", `${ytFmtPrice(fin.yearLow, fin.currency)} – ${ytFmtPrice(fin.yearHigh, fin.currency)}`));
    stats.appendChild(s);
  }
  const mcap = ytFmtMarketCap(fin.marketCap);
  if (mcap) {
    const s = ytEl("div", "pt-tile-stat");
    s.appendChild(ytEl("span", "pt-tile-stat-label", "Market cap"));
    s.appendChild(ytEl("span", "pt-tile-stat-val", mcap));
    stats.appendChild(s);
  }
  if (stats.childElementCount) tile.appendChild(stats);

  // Optional news headlines
  if (Array.isArray(fin.news) && fin.news.length) {
    const news = ytEl("div", "pt-tile-news");
    for (const n of fin.news.slice(0, 3)) {
      const a = ytEl("a", "pt-tile-news-item", n.title);
      a.href = n.url;
      a.target = "_blank";
      a.rel = "noopener";
      if (n.publisher) a.title = n.publisher;
      news.appendChild(a);
    }
    tile.appendChild(news);
  }

  // Footer link
  const foot = ytEl("a", "pt-tile-link", "View on Yahoo Finance");
  foot.href = fin.quoteUrl;
  foot.target = "_blank";
  foot.rel = "noopener";
  tile.appendChild(foot);

  return tile;
}

// Single-line version of renderFinanceTile for dense lists (e.g. the
// new-tab dashboard's Finance tab) — just ticker/name, price, and trend, no
// range/market-cap/news/link. Not a link itself, matching the plain-list
// (non-clickable) treatment requested for this view.
function renderFinanceCompactRow(fin) {
  const row = ytEl("div", "pt-finance-row");

  const left = ytEl("div", "pt-finance-row-left");
  left.appendChild(ytEl("span", "pt-finance-row-ticker", fin.symbol));
  left.appendChild(ytEl("span", "pt-finance-row-name", fin.name));
  row.appendChild(left);

  row.appendChild(ytEl("span", "pt-finance-row-price", ytFmtPrice(fin.price, fin.currency)));

  if (fin.changePct != null && !isNaN(fin.changePct)) {
    const up = fin.changePct >= 0;
    const chg = ytEl("span", "pt-finance-row-change " + (up ? "pt-up" : "pt-down"));
    chg.textContent = `${up ? "▲" : "▼"} ${up ? "+" : ""}${fin.changePct.toFixed(2)}%`;
    row.appendChild(chg);
  }

  return row;
}

function ytFmtGameTime(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso.replace(" +0000", "Z").replace(" ", "T"));
    if (isNaN(d)) return "";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + ", " +
      d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  } catch (e) { return ""; }
}

// Offseason fallback: no live/scheduled/recent game exists for the
// detected team, but Yahoo's pills response still returned top-scored
// ARTICLE/VIDEO content for it (see _ydPickContentPills). Lighter-weight
// than the score card — just a team name + headline links.
function renderSportsContentTile(entry) {
  const tile = ytEl("div", "pt-tile pt-sports pt-sports-content");

  // Single header row, in order: [league logo][team logo][team name] ...
  // [Latest] pinned far right. The league logo carries screen-readable alt
  // text ("NBA") in place of the old visible text tag; when a league has no
  // icon (NHL), keep the visible text tag so the league is still conveyed.
  const head = ytEl("div", "pt-tile-header pt-sports-content-head");
  const leagueIcon = ytLeagueIcon(entry.league);
  if (leagueIcon) {
    leagueIcon.alt = entry.league; // screen-readable e.g. "NBA"
    head.appendChild(leagueIcon);
  } else {
    head.appendChild(ytEl("span", "pt-tile-exch", entry.league));
  }
  if (entry.logo) {
    const img = document.createElement("img");
    img.className = "pt-sports-logo";
    img.src = entry.logo; img.alt = ""; img.loading = "lazy";
    img.addEventListener("error", () => { img.style.display = "none"; });
    head.appendChild(img);
  }
  head.appendChild(ytEl("span", "pt-sports-content-team", entry.teamName));
  head.appendChild(ytEl("span", "pt-sports-status pt-sports-content-latest", "Latest"));
  tile.appendChild(head);

  const list = ytEl("div", "pt-sports-content-items");
  for (const item of entry.items) {
    const a = document.createElement("a");
    a.className = "pt-sports-content-item";
    a.href = item.url; a.target = "_blank"; a.rel = "noopener";
    a.textContent = item.title;
    list.appendChild(a);
  }
  tile.appendChild(list);
  return tile;
}

// Build a Sports tile from a shaped game/content object (see ydSportsGames).
function renderSportsTile(game) {
  if (game.type === "content") return renderSportsContentTile(game);
  const tile = ytEl("div", "pt-tile pt-sports");
  const status = (game.status || "").toUpperCase();
  const scored = status === "FINAL" || (status && status !== "SCHEDULED");

  const head = ytEl("div", "pt-tile-header");
  const leagueIcon = ytLeagueIcon(game.league);
  if (leagueIcon) head.appendChild(leagueIcon);
  head.appendChild(ytEl("span", "pt-tile-exch", game.league));
  const st = ytEl("span", "pt-sports-status " + (scored && status !== "FINAL" ? "pt-live" : ""));
  st.textContent = scored ? (game.statusDetail || (status === "FINAL" ? "Final" : status)) : (ytFmtGameTime(game.startTime) || "Upcoming");
  head.appendChild(st);
  tile.appendChild(head);

  const teamRow = (team) => {
    const row = ytEl("div", "pt-sports-team" + (team.isFocus ? " pt-focus" : ""));
    if (team.logo) {
      const img = document.createElement("img");
      img.className = "pt-sports-logo";
      img.src = team.logo; img.alt = ""; img.loading = "lazy";
      img.addEventListener("error", () => { img.style.display = "none"; });
      row.appendChild(img);
    }
    const nm = ytEl("div", "pt-sports-team-name");
    nm.appendChild(ytEl("span", "pt-sports-team-city", team.name || team.abbr || ""));
    if (team.wins != null && team.losses != null) {
      nm.appendChild(ytEl("span", "pt-sports-record", `${team.wins}-${team.losses}`));
    }
    row.appendChild(nm);
    if (scored && team.score != null) row.appendChild(ytEl("div", "pt-sports-score", String(team.score)));
    return row;
  };
  const teams = ytEl("div", "pt-sports-teams");
  teams.appendChild(teamRow(game.away));
  teams.appendChild(teamRow(game.home));
  tile.appendChild(teams);

  if (game.teaser) tile.appendChild(ytEl("div", "pt-sports-teaser", game.teaser));

  if (game.gameUrl) {
    const foot = ytEl("a", "pt-tile-link", "View on Yahoo Sports");
    foot.href = game.gameUrl; foot.target = "_blank"; foot.rel = "noopener";
    tile.appendChild(foot);
  }
  return tile;
}

// "Trending in Sports" headline feed (see ydSportsTrending) — cross-sport
// only (that's the shape Yahoo's editorial feed offers); live per-league
// games have their own home now (the League panel's Games tab above).
// Compact single-line rows, not the full thumbnail + source-badge card Go
// Deeper/Related/Other use — this is meant to be skimmed as a quick list,
// and every row repeating a "via Yahoo" badge under a "Trending in Sports"
// header (all-Yahoo by construction) was redundant chrome. Still opts into
// the comment-count NCP enrichment pass (scheduleEnrichment(), keyed off
// data-comment-url) since that's a cheap, useful signal — just skips the
// thumbnail fetch, the heaviest part of the full card.
function ytBuildTrendingItems(items) {
  const list = ytEl("div", "pt-trending-items");
  for (const item of items.slice(0, 5)) {
    const a = document.createElement("a");
    a.className = "pt-trending-headline";
    let href = item.url;
    try {
      const u = new URL(item.url);
      u.searchParams.set("fr", "konchYSG");
      u.searchParams.set("fr2", "konchYSGP");
      href = u.toString();
    } catch {
      href = item.url + (item.url.includes("?") ? "&" : "?") + "fr=konchYSG&fr2=konchYSGP";
    }
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    a.appendChild(ytEl("span", "pt-trending-headline-title", item.title));
    const comment = document.createElement("span");
    comment.className = "pt-trending-headline-comments loading";
    comment.setAttribute("data-comment-url", item.url);
    comment.innerHTML = `<svg class="comment-icon" aria-hidden="true" width="11" height="11" viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M7 2.6a4.4 4.4 0 0 0 0 8.8h2a4.4 4.4 0 1 0 0-8.8zM1 7a6 6 0 0 1 6-6h2a6 6 0 0 1 0 12H7.688c-.877.657-1.989 1.483-2.688 2v-2.341A6 6 0 0 1 1 7"></path></svg> <span class="comment-text">...</span>`;
    a.appendChild(comment);
    list.appendChild(a);
  }
  return list;
}

// "Trending in Sports" as a collapsible accordion (native <details>),
// matching the "Related / Other results" expand pattern. Folded INTO a
// sports card (see loadPropertyTiles) so trending lives inside the same
// card rather than as a separate tile — now goes full-width (breaks out of
// the tile's own side padding) per feedback that it should read as a
// distinct footer section, not an indented sub-block.
function renderSportsTrendingAccordion(items) {
  const acc = document.createElement("details");
  acc.className = "accordion pt-trending-accordion";
  const summary = document.createElement("summary");
  summary.className = "accordion-header";
  summary.innerHTML = `
    Trending in Sports
    <span class="accordion-right">
      <span class="accordion-count">${Math.min(items.length, 5)}</span>
      <svg class="accordion-chevron" viewBox="0 0 16 16"><polyline points="6 4 10 8 6 12"/></svg>
    </span>`;
  acc.appendChild(summary);
  const body = ytEl("div", "accordion-body pt-trending-body");
  body.appendChild(ytBuildTrendingItems(items));
  acc.appendChild(body);
  return acc;
}

// A single live/notable game row (see ydSportsTrendingGames) — reuses the
// same team-row markup as the main score-card tile (renderSportsTile) so it
// reads as a mini scoreboard, not a different visual language.
function ytBuildLeagueGameItem(game) {
  const a = document.createElement("a");
  a.className = "pt-trending-game";
  a.href = game.gameUrl || "#";
  a.target = "_blank"; a.rel = "noopener";

  if (game.statusDetail) {
    const st = ytEl("div", "pt-trending-game-status" + (game.status === "live" ? " pt-live" : ""), game.statusDetail);
    a.appendChild(st);
  }

  const teamRow = (team) => {
    const row = ytEl("div", "pt-sports-team");
    if (team.logo) {
      const img = document.createElement("img");
      img.className = "pt-sports-logo";
      img.src = team.logo; img.alt = ""; img.loading = "lazy";
      img.addEventListener("error", () => { img.style.display = "none"; });
      row.appendChild(img);
    }
    row.appendChild(ytEl("div", "pt-sports-team-name", team.name || team.abbr || ""));
    if (team.score != null) row.appendChild(ytEl("div", "pt-sports-score", String(team.score)));
    return row;
  };
  a.appendChild(teamRow(game.away));
  a.appendChild(teamRow(game.home));
  return a;
}

// Yahoo's `start_time` is a full RFC-ish date string ("Tue, 07 Jul 2026
// 18:15:00 +0000") — natively Date-parseable, unlike the space-separated
// format ytFmtGameTime handles elsewhere. Used only to group the Games tab
// by day; per-game time-of-day still comes from Yahoo's own statusDetail
// string, which is already localized ("7:10 PM ET").
function ytFmtGameDateHeading(startTime) {
  if (!startTime) return "";
  try {
    const d = new Date(startTime);
    if (isNaN(d)) return "";
    const today = new Date();
    if (d.toDateString() === today.toDateString()) return "Today";
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    if (d.toDateString() === tomorrow.toDateString()) return "Tomorrow";
    return d.toLocaleDateString(undefined, { month: "long", day: "numeric" });
  } catch (e) { return ""; }
}

// Games tab content: live/trending games for the detected league, grouped
// under a day heading so "when is this being played" is never ambiguous
// (previously only a bare time was shown, with no date). Empty state
// distinguishes a genuinely offseason league (no standings data at all —
// see ydSportsStandings) from an in-season league that simply has nothing
// live/scheduled right at this moment.
function ytBuildGamesPanel(games, hasStandings) {
  const panel = ytEl("div", "pt-league-panel");
  if (!games || !games.length) {
    panel.appendChild(ytEl("div", "pt-league-panel-empty", hasStandings ? "No games in play right now" : "Offseason"));
    return panel;
  }
  let lastHeading = null;
  for (const g of games) {
    const heading = ytFmtGameDateHeading(g.startTime);
    if (heading && heading !== lastHeading) {
      panel.appendChild(ytEl("div", "pt-league-panel-date", heading));
      lastHeading = heading;
    }
    panel.appendChild(ytBuildLeagueGameItem(g));
  }
  return panel;
}

// League tab content: division leaders (see ydSportsStandings). Same row
// shape as before, just relocated from its own standalone tile into a tab
// panel inside the combined League/Games widget.
function ytBuildLeaguePanel(standings) {
  const panel = ytEl("div", "pt-league-panel");
  if (!standings || !standings.leaders || !standings.leaders.length) {
    panel.appendChild(ytEl("div", "pt-league-panel-empty", "No standings available yet"));
    return panel;
  }
  const list = ytEl("div", "pt-standings-list");
  for (const t of standings.leaders) {
    const row = ytEl("div", "pt-standings-row");
    if (t.logo) {
      const img = document.createElement("img");
      img.className = "pt-standings-logo";
      img.src = t.logo; img.alt = ""; img.loading = "lazy";
      img.addEventListener("error", () => { img.style.display = "none"; });
      row.appendChild(img);
    }
    const nm = ytEl("div", "pt-standings-name");
    nm.appendChild(ytEl("span", "pt-standings-team", t.name || t.abbr || ""));
    if (t.group) nm.appendChild(ytEl("span", "pt-standings-group", t.group));
    row.appendChild(nm);
    if (t.wins != null && t.losses != null) {
      row.appendChild(ytEl("div", "pt-standings-record", `${t.wins}-${t.losses}`));
    }
    list.appendChild(row);
  }
  panel.appendChild(list);
  if (standings.standingsUrl) {
    const foot = ytEl("a", "pt-tile-link", "View full standings on Yahoo Sports");
    foot.href = standings.standingsUrl;
    foot.target = "_blank"; foot.rel = "noopener";
    panel.appendChild(foot);
  }
  return panel;
}

// Combined League/Games widget: a compact tab switcher over division
// standings vs. live/trending games for the article's detected league.
// Replaces the old standalone "Division leaders" tile and the games half of
// the old combined Trending accordion — those were two separate framings
// of "what's happening in this league" that read better as one tabbed
// surface. Returns bare content (no .pt-tile wrapper); the caller either
// nests it inside an existing team tile or wraps it in its own tile when no
// team was detected (see loadPropertyTiles).
function renderSportsLeagueGamesContent(league, standings, games) {
  const wrap = ytEl("div", "pt-league-games");
  const hasStandings = !!(standings && standings.leaders && standings.leaders.length);

  const head = ytEl("div", "pt-league-games-head");
  const leagueIcon = ytLeagueIcon(league);
  if (leagueIcon) {
    leagueIcon.alt = league;
    head.appendChild(leagueIcon);
  } else {
    head.appendChild(ytEl("span", "pt-tile-exch", league));
  }

  const tabs = ytEl("div", "pt-league-tabs");
  tabs.setAttribute("role", "tablist");
  const leagueBtn = document.createElement("button");
  leagueBtn.type = "button"; leagueBtn.className = "pt-league-tab-btn"; leagueBtn.textContent = "League";
  leagueBtn.setAttribute("role", "tab");
  const gamesBtn = document.createElement("button");
  gamesBtn.type = "button"; gamesBtn.className = "pt-league-tab-btn"; gamesBtn.textContent = "Games";
  gamesBtn.setAttribute("role", "tab");
  tabs.appendChild(leagueBtn);
  tabs.appendChild(gamesBtn);
  head.appendChild(tabs);
  wrap.appendChild(head);

  const leaguePanel = ytBuildLeaguePanel(standings);
  const gamesPanel = ytBuildGamesPanel(games, hasStandings);
  wrap.appendChild(leaguePanel);
  wrap.appendChild(gamesPanel);

  function setActive(tab) {
    const isLeague = tab === "league";
    leagueBtn.setAttribute("aria-selected", String(isLeague));
    gamesBtn.setAttribute("aria-selected", String(!isLeague));
    leaguePanel.hidden = !isLeague;
    gamesPanel.hidden = isLeague;
  }
  leagueBtn.addEventListener("click", () => setActive("league"));
  gamesBtn.addEventListener("click", () => setActive("games"));
  // Standings shown first when available, per feedback; otherwise open
  // straight to Games rather than defaulting to an empty League tab.
  setActive(hasStandings ? "league" : "games");

  return wrap;
}
