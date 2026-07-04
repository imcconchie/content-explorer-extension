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

// Detect finance tickers in text. Returns unique candidate symbols (cap 4).
// Sources: $CASHTAGS + curated company-name matches.
function extractFinanceCandidates(text) {
  if (!text) return [];
  const found = [];

  // 1. Cashtags: $AAPL, $BRK.B — explicit, high-confidence.
  const cashtags = text.match(/\$([A-Za-z]{1,5})(?:[.\-][A-Za-z])?\b/g) || [];
  for (const c of cashtags) {
    const sym = c.slice(1).toUpperCase().replace(".", "-");
    found.push(sym);
  }

  // 2. Curated company names (whole-word / phrase, case-insensitive).
  const lower = text.toLowerCase();
  for (const [name, ticker] of Object.entries(YE_COMPANY_TICKERS)) {
    if (!ticker) continue;
    // word-boundary-ish match; escape regex specials in the name
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^a-z0-9])${esc}([^a-z0-9]|$)`, "i");
    if (re.test(lower)) found.push(ticker);
  }

  // Dedup, preserve order, cap to keep the tile focused.
  return Array.from(new Set(found)).slice(0, 4);
}
