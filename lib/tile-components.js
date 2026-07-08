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

// League-only fallback: no team detected (or a detected team had no
// game/content), but the article is clearly league-relevant. Shows the
// current division leaders — genuinely different from the score/content
// tiles above (a snapshot of the whole league, not one team or game). See
// ydSportsStandings / PROPERTY_APIS.md.
function renderSportsStandingsTile(standings) {
  const tile = ytEl("div", "pt-tile pt-sports pt-standings");

  const head = ytEl("div", "pt-tile-header pt-sports-content-head");
  const leagueIcon = ytLeagueIcon(standings.league);
  if (leagueIcon) {
    leagueIcon.alt = standings.league;
    head.appendChild(leagueIcon);
  } else {
    head.appendChild(ytEl("span", "pt-tile-exch", standings.league));
  }
  head.appendChild(ytEl("span", "pt-sports-content-team", "Division leaders"));
  tile.appendChild(head);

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
  tile.appendChild(list);

  if (standings.standingsUrl) {
    const foot = ytEl("a", "pt-tile-link", "View full standings on Yahoo Sports");
    foot.href = standings.standingsUrl;
    foot.target = "_blank"; foot.rel = "noopener";
    tile.appendChild(foot);
  }

  return tile;
}

// "Trending in Sports" headline feed (see ydSportsTrending) — small icon +
// title, compact rows. Cross-sport only (that's the shape Yahoo's editorial
// feed offers); the accordion below combines this with per-league live
// games where available. Builds just the item list.
function ytBuildTrendingItems(items) {
  const list = ytEl("div", "pt-trending-items pt-trending-list");
  for (const item of items.slice(0, 5)) {
    const a = document.createElement("a");
    a.className = "pt-trending-item";
    a.href = item.url; a.target = "_blank"; a.rel = "noopener";
    if (item.icon) {
      const img = document.createElement("img");
      img.className = "pt-trending-icon";
      img.src = item.icon; img.alt = ""; img.loading = "lazy";
      img.addEventListener("error", () => { img.style.display = "none"; });
      a.appendChild(img);
    }
    a.appendChild(ytEl("span", "pt-trending-title", item.title));
    list.appendChild(a);
  }
  return list;
}

// A single live/notable game row (see ydSportsTrendingGames) — reuses the
// same team-row markup as the main score-card tile (renderSportsTile) so it
// reads as a mini scoreboard, not a different visual language.
function ytBuildTrendingGameItem(game) {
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

function ytBuildTrendingGames(games) {
  const list = ytEl("div", "pt-trending-games");
  for (const g of games) list.appendChild(ytBuildTrendingGameItem(g));
  return list;
}

// Combined trending body: live games (per-league) plus, depending on
// content mode, the cross-sport headline feed. 'games+headlines' always
// shows both; 'games-only' shows headlines only as a fallback when the
// league has no live/trending game right now.
function ytBuildTrendingBody(headlineItems, games, contentMode) {
  const wrap = document.createElement("div");
  const showGames = Array.isArray(games) && games.length > 0;
  const showHeadlines = contentMode !== "games-only" || !showGames;
  if (showGames) wrap.appendChild(ytBuildTrendingGames(games));
  if (showHeadlines && Array.isArray(headlineItems) && headlineItems.length) {
    const headlines = ytBuildTrendingItems(headlineItems);
    if (showGames) headlines.classList.add("pt-trending-items-secondary");
    wrap.appendChild(headlines);
  }
  return wrap;
}

// "Trending in Sports" as a collapsible accordion (native <details>),
// matching the "Related / Other results" expand pattern. Folded INTO a
// sports card (see loadPropertyTiles) so trending lives inside the same
// card rather than as a separate tile. Stashes headlines+games+mode so the
// settings content-mode toggle can live re-render the body.
function renderSportsTrendingAccordion(headlineItems, games, contentMode) {
  const acc = document.createElement("details");
  acc.className = "accordion pt-trending-accordion";
  acc.__yeHeadlines = headlineItems;
  acc.__yeGames = games;
  acc.__yeMode = contentMode;

  const showGames = Array.isArray(games) && games.length > 0;
  const showHeadlines = contentMode !== "games-only" || !showGames;
  const count = (showGames ? games.length : 0) + (showHeadlines ? Math.min((headlineItems || []).length, 5) : 0);

  const summary = document.createElement("summary");
  summary.className = "accordion-header";
  summary.innerHTML = `
    Trending in Sports
    <span class="accordion-right">
      <span class="accordion-count">${count}</span>
      <svg class="accordion-chevron" viewBox="0 0 16 16"><polyline points="6 4 10 8 6 12"/></svg>
    </span>`;
  acc.appendChild(summary);
  const body = ytEl("div", "accordion-body pt-trending-body");
  body.appendChild(ytBuildTrendingBody(headlineItems, games, contentMode));
  acc.appendChild(body);
  return acc;
}
