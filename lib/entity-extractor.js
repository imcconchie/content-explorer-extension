// Client-side entity detection for the property tiles. No LLM — cheap,
// conservative heuristics over the article title + description. Loaded into
// the service worker via importScripts. Finance (tickers) now; team/league
// detection lands with the Sports tile.
//
// Philosophy: prefer false negatives over false positives. A missed tile is
// invisible; a wrong tile (e.g. a Finance card on a politics article) is
// jarring. Candidates are always verified downstream (a ticker only becomes
// a tile if the quote call returns a real price).

// Curated company → ticker map for well-known names likely to appear in
// general news. Keys are lowercase; matched as whole words/phrases. Kept
// deliberately tight — household names + mega-caps — to limit false hits.
const YE_COMPANY_TICKERS = {
  "apple": "AAPL",
  "microsoft": "MSFT",
  "google": "GOOGL", "alphabet": "GOOGL",
  "amazon": "AMZN",
  "meta": "META", "facebook": "META",
  "tesla": "TSLA",
  "nvidia": "NVDA",
  "netflix": "NFLX",
  "disney": "DIS",
  "walmart": "WMT",
  "target": "TGT",
  "nike": "NKE",
  "starbucks": "SBUX",
  "mcdonald's": "MCD", "mcdonalds": "MCD",
  "coca-cola": "KO", "coca cola": "KO",
  "pepsi": "PEP", "pepsico": "PEP",
  "boeing": "BA",
  "ford": "F",
  "general motors": "GM",
  "intel": "INTC",
  "amd": "AMD",
  "ibm": "IBM",
  "oracle": "ORCL",
  "salesforce": "CRM",
  "adobe": "ADBE",
  "paypal": "PYPL",
  "uber": "UBER",
  "lyft": "LYFT",
  "airbnb": "ABNB",
  "spotify": "SPOT",
  "jpmorgan": "JPM", "jp morgan": "JPM",
  "goldman sachs": "GS",
  "bank of america": "BAC",
  "wells fargo": "WFC",
  "visa": "V",
  "mastercard": "MA",
  "exxon": "XOM", "exxonmobil": "XOM",
  "chevron": "CVX",
  "pfizer": "PFE",
  "moderna": "MRNA",
  "johnson & johnson": "JNJ",
  "berkshire hathaway": "BRK-B",
  "verizon": "VZ",
  "at&t": "T",
  "comcast": "CMCSA",
  "yahoo": null, // explicitly ignore self-mentions (no public ticker)
};

// Phrases that indicate a company mention is finance/context-relevant rather
// than incidental (shipping, brand name-drops, "available on Amazon" as a
// throwaway detail). Only required for BODY-TEXT matches — see
// extractFinanceCandidates. This is a heuristic stand-in for Lens's LLM
// "role" classification (primary_subject/competitor/.../mentioned) — same
// idea, no per-request LLM cost. See WATCH_AND_SHOP.md.
const YE_FINANCE_CONTEXT_PHRASES = [
  "stock", "shares of", "share price", "stream on", "streaming on",
  "streaming service", "available on", "trading at", "market cap",
  "earnings", "ipo", "nasdaq", "nyse", "subscription", "deal with",
  "deal between", "deal signed", "sponsor", "sponsorship", "ceo",
  "acquired by", "acquisition", "merger", "quarterly", "revenue",
  "invest", "ticker", "shareholders", "investors",
];

// Find every curated-company-name match in `text` with its character index,
// so callers can check for nearby context phrases. Case-insensitive,
// whole-word/phrase boundaries.
function ye_findCompanyMatches(text) {
  const lower = text.toLowerCase();
  const hits = [];
  for (const [name, ticker] of Object.entries(YE_COMPANY_TICKERS)) {
    if (!ticker) continue;
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^a-z0-9])(${esc})([^a-z0-9]|$)`, "gi");
    let m;
    while ((m = re.exec(lower)) !== null) {
      hits.push({ ticker, index: m.index + m[1].length, length: m[2].length });
    }
  }
  return hits;
}

// True if any context phrase appears within `windowChars` on either side of
// the match at [index, index+length) in `text`.
function ye_hasNearbyContext(text, index, length, phrases, windowChars) {
  const lower = text.toLowerCase();
  const start = Math.max(0, index - windowChars);
  const end = Math.min(lower.length, index + length + windowChars);
  const window = lower.slice(start, end);
  return phrases.some((p) => window.includes(p));
}

// Detect finance tickers. `primaryText` (title + description) is trusted —
// a company match counts unconditionally, as before. `secondaryText` (an
// article body excerpt) is scanned too, but a company-name match there only
// counts if a finance/context phrase appears nearby — this is what lets us
// see "Amazon" in "...a deal signed between Amazon and the NFL..." without
// also firing on every incidental "available on Amazon" or "shipped via
// Amazon" aside. Cashtags ($AAPL) are always explicit and count anywhere.
// Returns unique candidate symbols (cap 4).
function extractFinanceCandidates(primaryText, secondaryText) {
  const found = [];

  const combined = [primaryText, secondaryText].filter(Boolean).join(" ");
  const cashtags = combined.match(/\$([A-Za-z]{1,5})(?:[.\-][A-Za-z])?\b/g) || [];
  for (const c of cashtags) found.push(c.slice(1).toUpperCase().replace(".", "-"));

  if (primaryText) {
    for (const hit of ye_findCompanyMatches(primaryText)) found.push(hit.ticker);
  }
  if (secondaryText) {
    for (const hit of ye_findCompanyMatches(secondaryText)) {
      if (ye_hasNearbyContext(secondaryText, hit.index, hit.length, YE_FINANCE_CONTEXT_PHRASES, 80)) {
        found.push(hit.ticker);
      }
    }
  }

  // Dedup, preserve order, cap to keep the tile focused.
  return Array.from(new Set(found)).slice(0, 4);
}

// Nicknames that are common English words or shared across teams. These
// only count as a sports hit when the team's city ALSO appears in the text,
// which both suppresses false positives ("the heat wave") and disambiguates
// shared names ("Giants", "Rangers"). Everything else (distinctive proper
// nouns like Lakers/Packers/Yankees) matches on the nickname alone.
const YE_NICK_NEEDS_CITY = new Set([
  "bills", "bears", "lions", "saints", "chiefs", "heat", "magic", "jazz",
  "wild", "thunder", "lightning", "blues", "stars", "reds", "nationals",
  "wizards", "suns", "devils", "senators", "royals", "athletics", "angels",
  "guardians", "twins", "rays", "ducks", "nuggets", "spurs", "commanders",
  "titans", "capitals", "avalanche", "flames", "sharks", "kraken", "wild",
]);

// League-level detection (no team needed) — for articles that discuss a
// league/players/free agency without naming a specific team. Used to gate
// the "Trending in Sports" tile (a general cross-sport feed, not team- or
// league-scoped data) so it only shows on articles we can tell are actually
// sports-relevant. See WATCH_AND_SHOP.md discussion / ROADMAP league-article
// gap.
const YE_LEAGUE_PATTERNS = {
  NFL: /\bnfl\b|national football league/i,
  NBA: /\bnba\b|national basketball association/i,
  MLB: /\bmlb\b|major league baseball/i,
  NHL: /\bnhl\b|national hockey league/i,
};
function extractSportsLeagues(text) {
  if (!text) return [];
  const hits = [];
  for (const [code, re] of Object.entries(YE_LEAGUE_PATTERNS)) {
    if (re.test(text)) hits.push(code);
  }
  return hits;
}

// Detect sports teams in text → up to 2 Yahoo team ids. Requires the
// sports-teams.js globals (YE_SPORTS_TEAMS, YE_NICK_INDEX).
function extractSportsCandidates(text) {
  if (!text || typeof YE_NICK_INDEX === "undefined") return [];
  const lower = " " + text.toLowerCase().replace(/\s+/g, " ") + " ";
  const wordish = (term) => {
    const esc = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`[^a-z0-9]${esc}[^a-z0-9]`).test(lower);
  };
  const hits = [];
  for (const [nick, ids] of Object.entries(YE_NICK_INDEX)) {
    if (!wordish(nick)) continue;
    const needsCity = ids.length > 1 || YE_NICK_NEEDS_CITY.has(nick)
      || ids.some((id) => YE_SPORTS_TEAMS[id].ambiguous);
    for (const id of ids) {
      const t = YE_SPORTS_TEAMS[id];
      if (needsCity) { if (wordish(t.city)) hits.push(id); }
      else hits.push(id);
    }
  }
  return Array.from(new Set(hits)).slice(0, 2);
}
