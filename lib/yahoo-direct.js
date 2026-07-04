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
