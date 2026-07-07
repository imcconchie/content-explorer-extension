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

// "Trending in Sports" — a general cross-sport feed (see ydSportsTrending),
// shown whenever the article is sports-relevant (team or league detected),
// independent of whether a team score-card tile also rendered. Two display
// modes, user-selectable in settings:
//   'list' — small icon + title, compact rows
//   'card' — a real thumbnail from each linked article, larger + more
//            visual weight. Reuses fetchOgImage (background.js "getOgImage"
//            action) — the SAME capped/cached/deduplicated head-only fetch
//            that already powers thumbnails on Go Deeper/Related result
//            cards elsewhere in the extension, not a new heavy pattern.
//            Falls back to the feed's own small icon if no og:image is
//            found (never leaves a blank slot).
// Builds just the list of trending items in the given display mode
// ('list' small feed icons, 'card' real article thumbnails via fetchOgImage).
function ytBuildTrendingItems(items, mode) {
  const isCard = mode === "card";
  const list = ytEl("div", "pt-trending-items pt-trending-" + (isCard ? "card" : "list"));
  for (const item of items.slice(0, 5)) {
    const a = document.createElement("a");
    a.className = "pt-trending-item";
    a.href = item.url; a.target = "_blank"; a.rel = "noopener";
    let img = null;
    if (item.icon) {
      img = document.createElement("img");
      img.className = "pt-trending-icon";
      img.src = item.icon; img.alt = ""; img.loading = "lazy";
      img.addEventListener("error", () => { img.style.display = "none"; });
      a.appendChild(img);
    }
    a.appendChild(ytEl("span", "pt-trending-title", item.title));
    list.appendChild(a);

    if (isCard && item.url && typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({ action: "getOgImage", url: item.url }, (response) => {
        if (chrome.runtime.lastError || !response || !response.thumbnail) return;
        if (!img) {
          img = document.createElement("img");
          img.className = "pt-trending-icon"; img.alt = ""; img.loading = "lazy";
          a.insertBefore(img, a.firstChild);
        }
        img.src = response.thumbnail;
        img.classList.add("pt-trending-thumb");
      });
    }
  }
  return list;
}

// "Trending in Sports" as a collapsible accordion (native <details>),
// matching the "Related / Other results" expand pattern. Folded INTO a
// sports card (see loadPropertyTiles) so trending lives inside the same
// card rather than as a separate tile. Stashes items+mode so the settings
// List/Cards toggle can live re-render the body.
function renderSportsTrendingAccordion(items, mode) {
  const acc = document.createElement("details");
  acc.className = "accordion pt-trending-accordion";
  acc.__yeItems = items;
  acc.__yeMode = mode;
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
  body.appendChild(ytBuildTrendingItems(items, mode));
  acc.appendChild(body);
  return acc;
}
