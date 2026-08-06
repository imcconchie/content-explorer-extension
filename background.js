// Property-tile data + entity detection (Phase 1). Classic worker scripts
// attaching globals: ydFinanceQuote / ydFinanceNewsSearch (yahoo-direct.js),
// extractFinanceCandidates (entity-extractor.js).
importScripts("lib/sports-teams.js", "lib/entity-extractor.js", "lib/yahoo-direct.js");

// Known Yahoo News aggregation partners — articles from these sources
// are commonly syndicated and available for free on Yahoo News.
// Hostname Set for exact matching (no false positives from substring overlap).
const PARTNER_HOSTNAMES = new Set([
  "reuters.com", "apnews.com", "bloomberg.com", "businessinsider.com",
  "insider.com", "theatlantic.com", "washingtonpost.com", "wsj.com",
  "nytimes.com", "barrons.com", "marketwatch.com", "usatoday.com",
  "latimes.com", "chicagotribune.com", "sfchronicle.com", "bostonglobe.com",
  "thehill.com", "politico.com", "thedailybeast.com", "fortune.com",
  "time.com", "newsweek.com", "vanityfair.com", "wired.com",
  "arstechnica.com", "techcrunch.com", "engadget.com", "mashable.com",
  "thestreet.com", "investopedia.com", "motleyfool.com", "benzinga.com",
  "deadline.com", "variety.com", "hollywoodreporter.com", "rollingstone.com",
  "people.com", "eonline.com", "huffpost.com", "tmz.com",
]);

// Display name → hostname map for when source is a name, not a domain.
const PARTNER_NAME_TO_HOST = new Map([
  ["reuters", "reuters.com"], ["ap news", "apnews.com"],
  ["associated press", "apnews.com"], ["bloomberg", "bloomberg.com"],
  ["business insider", "businessinsider.com"], ["the atlantic", "theatlantic.com"],
  ["washington post", "washingtonpost.com"], ["wall street journal", "wsj.com"],
  ["new york times", "nytimes.com"], ["barron's", "barrons.com"],
  ["usa today", "usatoday.com"], ["los angeles times", "latimes.com"],
  ["boston globe", "bostonglobe.com"], ["the hill", "thehill.com"],
  ["politico", "politico.com"], ["daily beast", "thedailybeast.com"],
  ["fortune", "fortune.com"], ["time", "time.com"],
  ["newsweek", "newsweek.com"], ["vanity fair", "vanityfair.com"],
  ["wired", "wired.com"], ["ars technica", "arstechnica.com"],
  ["techcrunch", "techcrunch.com"], ["engadget", "engadget.com"],
  ["motley fool", "motleyfool.com"], ["huffington post", "huffpost.com"],
  ["tmz", "tmz.com"],
]);

function isKnownPartner(source) {
  const s = source.toLowerCase().replace(/^www\./, "").trim();
  // Direct hostname match
  if (PARTNER_HOSTNAMES.has(s)) return true;
  // Display name match
  if (PARTNER_NAME_TO_HOST.has(s)) return true;
  // Extract hostname if source looks like a URL or domain
  if (s.includes(".")) {
    try {
      const host = s.includes("://") ? new URL(s).hostname.replace(/^www\./, "") : s;
      if (PARTNER_HOSTNAMES.has(host)) return true;
    } catch {}
  }
  return false;
}

// --- Stop words shared across query building and relevance scoring ---
const STOP_WORDS = new Set([
  "a","an","the","and","or","but","in","on","at","to","for","of","with",
  "by","from","is","are","was","were","be","been","has","have","had",
  "that","this","it","its","says","said","will","would","could","can",
  "who","what","how","why","when","where","after","before","over","into",
  "about","than","their","they","he","she","his","her","new","more",
  "not","all","up","out","just","also","may","being","some","do","does",
]);

// Extract meaningful keywords from text (lowercase, no stop words, length > 2)
function extractKeywords(text) {
  return text
    .toLowerCase()
    .replace(/[^\w\s'-]/g, " ")
    .replace(/['''""`]/g, "")          // strip all quote variants (curly, straight, backtick)
    .split(/\s+/)
    .map((w) => w.replace(/'s$/, ""))  // normalize possessives: "hachette's" → "hachette"
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

// Normalize a title: strip trailing " - Source", curly quotes → straight, etc.
function cleanForSearch(title) {
  return title
    .replace(/\s+[-–—|]\s+[A-Z][\w\s.''\u2019]{0,35}$/, "")
    .replace(/[\u2018\u2019\u0060\u00B4]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2014\u2013]/g, "-")
    .trim();
}

// Build a short, focused search query from a headline.
// Yahoo search works best with ~5-8 distinctive words, unquoted.
function buildSearchQuery(title) {
  const cleaned = cleanForSearch(title);
  const words = extractKeywords(cleaned);
  // Take the first 6 meaningful words
  return words.slice(0, 6).join(" ");
}

// Build a broader keyword set from ALL title candidates (h1, og:title, etc.)
// This produces a richer query that works across different headline framings
// of the same story (e.g., TMZ vs Men's Journal on same topic).
function buildCombinedKeywords(titleCandidates) {
  const allWords = new Set();
  for (const t of titleCandidates) {
    for (const w of extractKeywords(cleanForSearch(t))) {
      allWords.add(w);
    }
  }
  // Prioritize longer/more distinctive words, take up to 8
  return [...allWords]
    .sort((a, b) => b.length - a.length)
    .slice(0, 8)
    .join(" ");
}

// --- Bounded cache with automatic cleanup ---
const MAX_CACHE_ENTRIES = 30;
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const searchCache = new Map();
const resultsCache = new Map();

function cacheSet(cache, key, value) {
  // Prune expired entries when cache gets large
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const now = Date.now();
    for (const [k, v] of cache) {
      if (now - v.time >= CACHE_TTL) cache.delete(k);
    }
    // If still over limit, remove oldest entries
    while (cache.size >= MAX_CACHE_ENTRIES) {
      const firstKey = cache.keys().next().value;
      cache.delete(firstKey);
    }
  }
  cache.set(key, { ...value, time: Date.now() });
}

function cacheGet(cache, key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.time >= CACHE_TTL) {
    cache.delete(key);
    return null;
  }
  return entry;
}

// --- Fetch with timeout and abort support ---
let currentSearchAbort = null;

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const signals = [controller.signal];
  if (options.signal) signals.push(options.signal);
  const combinedSignal = signals.length > 1
    ? AbortSignal.any(signals)
    : controller.signal;
  try {
    const response = await fetch(url, {
      ...options,
      signal: combinedSignal,
    });
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`HTTP ${response.status}: ${body.slice(0, 300)}`);
    }
    return response;
  } finally {
    clearTimeout(timer);
  }
}

// --- In-flight request deduplication ---
// Prevents duplicate network requests when multiple init() calls fire before
// the first completes (e.g., rapid tab switches).
const inflight = new Map();

function deduplicatedFetch(key, fetchFn) {
  if (inflight.has(key)) return inflight.get(key);
  const promise = fetchFn().finally(() => inflight.delete(key));
  inflight.set(key, promise);
  return promise;
}

// --- Fetch functions ---

async function fetchWebSearch(query, signal) {
  const cacheKey = "web:" + query.toLowerCase().trim();
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached.html;

  return deduplicatedFetch(cacheKey, async () => {
    const url = `https://search.yahoo.com/search?p=${encodeURIComponent(query)}`;
    const response = await fetchWithTimeout(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      // Public SRP, no auth needed — see fetchYahooTrending for why this
      // matters (a large yahoo.com cookie jar can trip the edge's header
      // size limit and return a 400).
      credentials: "omit",
      signal,
    });
    const html = await response.text();
    cacheSet(searchCache, cacheKey, { html });
    return html;
  });
}

async function fetchNewsSearch(query, signal) {
  const cacheKey = "news:" + query.toLowerCase().trim();
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached.html;

  return deduplicatedFetch(cacheKey, async () => {
    const url = `https://news.search.yahoo.com/search?p=${encodeURIComponent(query)}`;
    const response = await fetchWithTimeout(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      // Public SRP, no auth needed — see fetchYahooTrending for why this
      // matters (a large yahoo.com cookie jar can trip the edge's header
      // size limit and return a 400).
      credentials: "omit",
      signal,
    });
    const html = await response.text();
    cacheSet(searchCache, cacheKey, { html });
    return html;
  });
}

async function fetchVideoSearch(query, signal) {
  const cacheKey = "video:" + query.toLowerCase().trim();
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached.html;

  return deduplicatedFetch(cacheKey, async () => {
    const url = `https://video.search.yahoo.com/search/video?p=${encodeURIComponent(query)}`;
    const response = await fetchWithTimeout(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      // video.search.yahoo.com serves a different SRP (no <li class="vr vres">
      // grid) when Yahoo session cookies are attached. Force an anonymous
      // request so the parser sees the standard markup.
      credentials: "omit",
      signal,
    });
    const html = await response.text();
    cacheSet(searchCache, cacheKey, { html });
    return html;
  });
}

// --- Article enrichment via CaaS Data API + NCP (comment count) ---
// CaaS provides: thumbnail, provider, title (primary source)
// NCP provides: commentCount (only source for exact counts)
// Both run in parallel; NCP serves as full fallback if CaaS fails.

async function fetchCaasData(uuid) {
  const cacheKey = "caas:" + uuid;
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached.data;

  return deduplicatedFetch(cacheKey, async () => {
    const url = `https://www.yahoo.com/caas/content/article/dataApi?uuid=${uuid}&appid=news_web&lang=en-US&region=US&site=news`;
    const response = await fetchWithTimeout(url);
    const json = await response.json();

    const cm = json?.items?.[0]?.data?.contentMeta;
    const seo = cm?.seoMeta;
    const attrProvider = cm?.attribution?.provider;
    const primaryImage = cm?.contentImages?.primaryImage;
    const coverImage = cm?.contentCover?.cover?.size;

    const provider = attrProvider?.name || null;
    const title = seo?.title || seo?.socialHeadline || null;
    const thumbnail = primaryImage?.resized?.url
      || primaryImage?.original?.url
      || coverImage?.resized?.url
      || seo?.ogTags?.["og:image"]
      || null;
    // CaaS may include comment count in engagement data — extract as NCP fallback
    const commentCount = cm?.engagement?.commentCount
      ?? cm?.commentCount
      ?? json?.items?.[0]?.data?.commentCount
      ?? null;

    // Premium tier detection from CaaS content tags
    const contentTags = cm?.contentTags?.normalizedTags?.yfinance;
    const premiumTier = contentTags?.premium?.[0] ? "premium"
      : contentTags?.["premium-free"]?.[0] ? "free-premium"
      : null;
    const isHosted = cm?.isHosted ?? null;
    const commentsAllowed = cm?.commentsAllowed ?? null;
    const canonicalUrl = seo?.canonicalUrl || null;
    const providerContentUrl = seo?.providerContentUrl || null;

    const data = { thumbnail, provider, title, commentCount, premiumTier, isHosted, commentsAllowed, canonicalUrl, providerContentUrl };
    cacheSet(searchCache, cacheKey, { data });
    return data;
  });
}

async function fetchNcpCommentCount(uuid) {
  const cacheKey = "ncp:" + uuid;
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached.data;

  return deduplicatedFetch(cacheKey, async () => {
    const url = `https://ncp-gw-dailymail.media.yahoo.com/api/v1/gql/content_view?namespace=dailymail&id=deeplink&version=v2&uuid=${uuid}&imageTags=110x110`;
    const response = await fetchWithTimeout(url);
    const json = await response.json();

    const content = json?.data?.contents?.[0]?.content;
    const data = { count: content?.commentCount ?? null };
    cacheSet(searchCache, cacheKey, { data });
    return data;
  });
}

// Full NCP fallback — used when CaaS fails, preserves original enrichment behavior
async function fetchNcpFallback(uuid) {
  const cacheKey = "ncp-full:" + uuid;
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached.data;

  return deduplicatedFetch(cacheKey, async () => {
    const url = `https://ncp-gw-dailymail.media.yahoo.com/api/v1/gql/content_view?namespace=dailymail&id=deeplink&version=v2&uuid=${uuid}&imageTags=110x110`;
    const response = await fetchWithTimeout(url);
    const json = await response.json();

    const content = json?.data?.contents?.[0]?.content;
    const resolutions = content?.thumbnail?.resolutions;
    const thumb110 = resolutions?.find((r) => r.tag === "110x110" || (r.width === 110 && r.height === 110));
    const provider = content?.provider?.displayName || content?.provider?.name || null;
    const title = content?.title || null;
    const data = {
      count: content?.commentCount ?? null,
      thumbnail: thumb110?.url || resolutions?.[0]?.url || content?.thumbnail?.originalUrl || null,
      provider,
      title,
    };
    cacheSet(searchCache, cacheKey, { data });
    return data;
  });
}

// Parallel orchestrator — CaaS for thumbnail/provider/title, NCP for comment count
async function fetchEnrichedArticleData(uuid) {
  const [caasResult, ncpResult] = await Promise.allSettled([
    fetchCaasData(uuid),
    fetchNcpCommentCount(uuid),
  ]);

  const caas = caasResult.status === "fulfilled" ? caasResult.value : null;
  const ncp = ncpResult.status === "fulfilled" ? ncpResult.value : null;

  // Happy path: CaaS provides thumbnail/provider/title, NCP provides comment count.
  // Use || (not ??) so that a stale NCP count of 0 falls through to CaaS/HTML fallback.
  if (caas) {
    return {
      count: ncp?.count || caas.commentCount || null,
      thumbnail: caas.thumbnail,
      provider: caas.provider,
      title: caas.title,
      premiumTier: caas.premiumTier,
      isHosted: caas.isHosted,
      commentsAllowed: caas.commentsAllowed,
      canonicalUrl: caas.canonicalUrl,
      providerContentUrl: caas.providerContentUrl,
    };
  }

  // CaaS failed — full NCP fallback (identical to pre-migration behavior)
  return fetchNcpFallback(uuid);
}

// --- Main search orchestrator ---
// First query: web + news in parallel (2 fetches). News provides viaYahoo signals.
// Second query (if needed): web only (1 fetch). Stops when 5+ results.
// Typical: 2 fetches. Max: 3 fetches.

async function searchYahoo(title, titleCandidates, signal) {
  const cleanTitle = cleanForSearch(title);

  // Check results cache — consistent results within TTL window
  const resultsCacheKey = cleanTitle.toLowerCase().trim();
  const cached = cacheGet(resultsCache, resultsCacheKey);
  if (cached) return cached.data;

  let allResults = [];
  let videoResults = [];
  let searchUrl = "";

  // Build queries from title candidates
  const queries = [];

  // Query 1: Primary title keywords (most reliable)
  queries.push(buildSearchQuery(cleanTitle));

  // Query 2: Combined keywords from ALL title candidates (broader coverage)
  // This helps when TMZ and Men's Journal frame the same story differently
  if (titleCandidates && titleCandidates.length > 0) {
    const combined = buildCombinedKeywords(titleCandidates);
    if (combined && combined !== queries[0]) {
      queries.push(combined);
    }
  }

  // De-duplicate queries
  const uniqueQueries = [...new Set(queries)];

  const seenUrls = new Set();

  for (let i = 0; i < uniqueQueries.length; i++) {
    const q = uniqueQueries[i];
    try {
      // First query: fetch BOTH web + news in parallel (news has viaYahoo signals)
      // Subsequent queries: web only (news rarely adds new results for alt queries)
      let webResults = [];
      let newsResults = [];

      if (i === 0) {
        const [webResult, newsResult, videoResult] = await Promise.allSettled([
          fetchWebSearch(q, signal),
          fetchNewsSearch(q, signal),
          fetchVideoSearch(q, signal),
        ]);
        if (webResult.status === "fulfilled") {
          webResults = parseWebSearchResults(webResult.value, cleanTitle);
        }
        if (newsResult.status === "fulfilled") {
          newsResults = parseNewsResults(newsResult.value, cleanTitle);
        }
        if (videoResult.status === "fulfilled") {
          videoResults = parseVideoResults(videoResult.value, cleanTitle);
        }
      } else {
        const webHtml = await fetchWebSearch(q, signal);
        webResults = parseWebSearchResults(webHtml, cleanTitle);
      }

      if (!searchUrl) {
        searchUrl = `https://search.yahoo.com/search?p=${encodeURIComponent(q)}&fr=konchYSG&fr2=konchYSGP`;
      }

      // Index news results for viaYahoo cross-reference
      const newsIndex = new Map();
      for (const r of newsResults) {
        newsIndex.set(r.url.split("?")[0].split(";")[0], r);
      }

      // Merge: news results first (for viaYahoo priority), then web results
      for (const r of [...newsResults, ...webResults]) {
        const cleanUrl = r.url.split(";")[0].split("?")[0];

        if (seenUrls.has(cleanUrl)) {
          // Upgrade existing result's viaYahoo if new version has it
          if (r.viaYahoo) {
            const existing = allResults.find(
              (e) => e.url.split(";")[0].split("?")[0] === cleanUrl
            );
            if (existing && !existing.viaYahoo) {
              existing.viaYahoo = true;
              if (r.source) existing.source = r.source;
            }
          }
          continue;
        }
        seenUrls.add(cleanUrl);

        // Cross-reference: apply news viaYahoo signal to web results
        const newsVersion = newsIndex.get(cleanUrl);
        if (newsVersion && !r.viaYahoo) {
          r.viaYahoo = newsVersion.viaYahoo;
          if (newsVersion.source && !r.source) r.source = newsVersion.source;
        }

        allResults.push(r);
      }

      // Stop if we have enough results
      if (allResults.length >= 5) break;
    } catch {
      // continue to next query
    }
  }

  const result = { results: allResults, videoResults, searchUrl, cleanTitle };
  cacheSet(resultsCache, resultsCacheKey, { data: result });
  return result;
}

// --- HTML entity decoding ---
// Runs in a service worker (no DOM), so we can't use DOMParser.
const HTML_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  middot: "\u00B7", bull: "\u2022", hellip: "\u2026",
  mdash: "\u2014", ndash: "\u2013", dash: "\u2010",
  lsquo: "\u2018", rsquo: "\u2019", ldquo: "\u201C", rdquo: "\u201D",
  laquo: "\u00AB", raquo: "\u00BB",
  copy: "\u00A9", reg: "\u00AE", trade: "\u2122", deg: "\u00B0",
  times: "\u00D7", divide: "\u00F7", plusmn: "\u00B1",
  micro: "\u00B5", para: "\u00B6", sect: "\u00A7",
  iexcl: "\u00A1", iquest: "\u00BF", cent: "\u00A2",
  pound: "\u00A3", yen: "\u00A5", euro: "\u20AC",
  frac12: "\u00BD", frac14: "\u00BC", frac34: "\u00BE",
};

function decodeHtmlEntities(str) {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&([a-zA-Z]+);/g, (full, name) => HTML_ENTITIES[name] || HTML_ENTITIES[name.toLowerCase()] || full);
}

// Fix UTF-8 mojibake — common curly quotes/dashes encoded as UTF-8 bytes but decoded as Latin-1
function fixMojibake(str) {
  return str
    .replace(/\u00e2\u0080\u0098/g, "\u2018")   // ' left single quote
    .replace(/\u00e2\u0080\u0099/g, "\u2019")   // ' right single quote
    .replace(/\u00e2\u0080\u009c/g, "\u201C")   // " left double quote
    .replace(/\u00e2\u0080\u009d/g, "\u201D")   // " right double quote
    .replace(/\u00e2\u0080\u0093/g, "\u2013")   // – en dash
    .replace(/\u00e2\u0080\u0094/g, "\u2014")   // — em dash
    .replace(/\u00e2\u0080\u00a6/g, "\u2026")   // … ellipsis
    .replace(/\u00c2\u00a0/g, " ")               // non-breaking space
    .replace(/â€™/g, "\u2019")                   // raw mojibake right quote
    .replace(/â€˜/g, "\u2018")                   // raw mojibake left quote
    .replace(/â€œ/g, "\u201C")                   // raw mojibake left double quote
    .replace(/â€[^a-zA-Z]/g, "\u201D")          // raw mojibake right double quote (â€ followed by non-alpha)
    .replace(/â€"/g, "\u2014")                   // raw mojibake em dash
    .replace(/â€"/g, "\u2013");                  // raw mojibake en dash
}

// --- URL utilities ---

function decodeYahooRedirectUrl(href) {
  const ruMatch = href.match(/\/RU=(.*?)\/RK=/);
  if (ruMatch) {
    try { return decodeURIComponent(ruMatch[1]); } catch { return href; }
  }
  return href;
}

function isYahooUrl(url) {
  try { return new URL(url).hostname.endsWith("yahoo.com"); }
  catch { return false; }
}

function isArticleUrl(url) {
  if (!url) return false;
  const skip = ["/search", "/preferences", "login", "signup", "/trending", "/tagged"];
  return !skip.some((s) => url.includes(s));
}

// Extract article UUID + thumbnail from a Yahoo article page.
// Try URL first (some Yahoo URLs embed UUIDs), then fetch the page.
async function extractArticleInfo(url) {
  const uuidPattern = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

  // Check cache
  const cacheKey = "articleinfo:" + url.split("?")[0];
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached.info;

  // Fast path: UUID in URL (still need to fetch for thumbnail)
  const urlMatch = url.match(uuidPattern);

  return deduplicatedFetch(cacheKey, async () => {
    try {
      const response = await fetchWithTimeout(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
          "Accept": "text/html",
        },
      });
      const html = await response.text();
      const uuidMatch = html.match(/yahoo:\/\/article\/view\?uuid=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
        || html.match(/uuid[\\":\s]+([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
        || html.match(/data-uuid="([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i)
        || html.match(/contentId[\\":\s]+[\\"]*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i)
        || html.match(/caas[_-]?content[_-]?id[\\":\s]+[\\"]*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      const ogImage = html.match(/<meta[^>]*property="og:image"[^>]*content="([^"]+)"/i)
        || html.match(/<meta[^>]*content="([^"]+)"[^>]*property="og:image"/i);

      // Extract comment count from HTML as fallback for when NCP/CaaS are unavailable.
      // Try multiple patterns — Yahoo pages embed counts in JSON, data attributes, and text.
      let htmlCommentCount = null;
      const ccMatch = html.match(/"commentCount"\s*:\s*(\d+)/)
        || html.match(/"comment_count"\s*:\s*(\d+)/)
        || html.match(/"commentsCount"\s*:\s*(\d+)/)
        || html.match(/data-comment-count="(\d+)"/)
        || html.match(/aria-label="(\d+)\s+comments?"/i)
        || html.match(/>(\d+)\s+comments?\s*</i)
        || html.match(/>(\d+)\s+comments?\s*\(/i);
      if (ccMatch) htmlCommentCount = parseInt(ccMatch[1], 10) || null;

      const info = {
        uuid: uuidMatch ? uuidMatch[1] : (urlMatch ? urlMatch[1] : null),
        thumbnail: ogImage ? ogImage[1] : null,
        commentCount: htmlCommentCount,
      };
      cacheSet(searchCache, cacheKey, { info });
      return info;
    } catch {
      return { uuid: urlMatch ? urlMatch[1] : null, thumbnail: null, commentCount: null };
    }
  });
}

// --- Source extraction from news search HTML ---

function parseSourceString(raw) {
  if (!raw) return { name: "", viaYahoo: false };
  let decoded = decodeHtmlEntities(raw);
  const viaYahoo = /via\s+Yahoo/i.test(decoded);
  let name = decoded
    .replace(/\s*[·•\u00B7\-–—]\s*via\s+Yahoo\s*(News)?\s*/i, "")
    .replace(/\s+via\s+Yahoo\s*(News)?\s*/i, "")
    .trim();
  return { name, viaYahoo };
}

function extractSource(html, position) {
  const start = Math.max(0, position - 400);
  const end = Math.min(html.length, position + 600);
  const context = html.substring(start, end);

  const sourceSpan = context.match(/<span[^>]*class="[^"]*s-source[^"]*"[^>]*>([\s\S]*?)<\/span>/i);
  if (sourceSpan) {
    return parseSourceString(sourceSpan[1].replace(/<[^>]*>/g, "").trim());
  }

  const viaPattern = context.match(/>([A-Z][\w\s.'']+?)\s*(?:[·•\u00B7]|&middot;)\s*via Yahoo/i);
  if (viaPattern) {
    return { name: decodeHtmlEntities(viaPattern[1].trim()), viaYahoo: true };
  }

  const plainSource = context.match(/>([A-Z][\w\s.'']{2,25}?)<\/span>\s*(?:<\/div>|<\/p>)/i);
  if (plainSource) {
    return { name: decodeHtmlEntities(plainSource[1].trim()), viaYahoo: false };
  }

  return { name: "", viaYahoo: false };
}

// --- Relevance scoring ---

function scoreRelevance(title, url, originalWords) {
  let text = title;
  if (!text && url) {
    try {
      const slug = new URL(url).pathname.split("/").pop() || "";
      text = slug.replace(/-/g, " ").replace(/\d+\.html$/, "");
    } catch { return "none"; }
  }
  if (!text) return "none";

  const words = extractKeywords(text);
  if (words.length === 0) return "none";

  const matches = words.filter((w) => originalWords.has(w)).length;
  const ratio = matches / words.length;

  // High: same article from different source
  // Requires >50% keyword overlap to avoid celebrity/entity name inflation
  // (e.g., "Jimmy" + "Trump" + "Melania" matching across unrelated stories)
  if (matches >= 3 && ratio >= 0.5) return "high";
  if (matches >= 2 && ratio >= 0.6) return "high";
  // Coverage check: if the result covers ≥40% of the ORIGINAL keywords,
  // it's likely the same story even if the result has extra context words
  // (city names, descriptions) that dilute the per-result ratio.
  // This helps when the original title is concise (e.g., Reddit posts).
  if (matches >= 3) {
    const uniqueMatched = new Set(words.filter((w) => originalWords.has(w)));
    if (uniqueMatched.size >= 3 && uniqueMatched.size / originalWords.size >= 0.4) return "high";
  }

  // Related: shares at least 1 distinctive word (>4 chars)
  if (matches >= 1) {
    // Guard against thin original queries — real case: a Reddit post titled
    // "saw this on my ceiling ?!?!?" reduces to just {"saw", "ceiling"}
    // after stop-word stripping (2 keywords total). A single incidental
    // match on "ceiling" alone then passed this tier against completely
    // unrelated results (ceiling fan care tips, sports "ceiling" metaphors,
    // mold removal) — one common word matching one common word isn't real
    // signal the way it is against a normal 4-6-keyword article title. Only
    // kicks in when there's barely anything to match against; a rich title
    // still only needs matches>=1 as before.
    if (originalWords.size <= 2 && matches < originalWords.size) return "none";
    const sharedLongWords = words.filter(
      (w) => w.length > 4 && originalWords.has(w)
    ).length;
    if (sharedLongWords >= 1) return "related";
  }

  return "none";
}

// --- Parser: news.search.yahoo.com ---

function parseNewsResults(html, originalTitle) {
  const results = [];
  const seen = new Set();
  const originalWords = new Set(extractKeywords(originalTitle));

  function addResult(url, title, matchPos, fromHeading) {
    const decoded = decodeYahooRedirectUrl(url);
    const clean = decoded.split(";")[0].split("?")[0];
    if (seen.has(clean) || !isArticleUrl(decoded)) return;
    seen.add(clean);

    const cleanTitle = title ? fixMojibake(decodeHtmlEntities(title.replace(/<[^>]*>/g, "").trim())) : "";
    const relevance = scoreRelevance(cleanTitle, decoded, originalWords);

    if (fromHeading) {
      if (relevance === "none") return;
    } else {
      if (relevance !== "high") return;
    }

    const sourceInfo = extractSource(html, matchPos || 0);
    results.push({
      url: decoded,
      title: cleanTitle,
      source: sourceInfo.name,
      viaYahoo: sourceInfo.viaYahoo,
      relevance,
    });
  }

  // Strategy 1: Heading links (actual search results)
  const headingPattern = /<h[34][^>]*>[\s\S]*?<a[^>]*href="([^"]*?)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h[34]>/gi;
  let match;
  while ((match = headingPattern.exec(html)) !== null) {
    if (isArticleUrl(match[1]) && match[2]) {
      addResult(match[1], match[2], match.index, true);
    }
  }

  // Strategy 2: Yahoo content path URLs
  const yahooLinkPattern = /href="(https?:\/\/(?:news|finance|www)\.yahoo\.com\/(?:entertainment|news|finance|sports|lifestyle|tech|politics)[^"]*?)"/gi;
  while ((match = yahooLinkPattern.exec(html)) !== null) {
    if (isArticleUrl(match[1])) addResult(match[1], "", match.index, false);
  }

  // Strategy 3: Article slug URLs (-NNNNNN.html)
  const slugPattern = /href="(https?:\/\/[^"]*?yahoo\.com\/[^"]*?-\d{6,}\.html[^"]*)"/gi;
  while ((match = slugPattern.exec(html)) !== null) {
    if (isArticleUrl(match[1])) addResult(match[1], "", match.index, false);
  }

  return results.slice(0, 15);
}

// --- Parser: search.yahoo.com (web search algo blocks) ---

function parseWebSearchResults(html, originalTitle) {
  const results = [];
  const seen = new Set();
  const originalWords = new Set(extractKeywords(originalTitle));

  const algoPattern = /class="dd[^"]*\balgo algo-sr\b[^"]*"([\s\S]*?)(?=class="dd |<\/ol>|$)/g;
  let blockMatch;

  while ((blockMatch = algoPattern.exec(html)) !== null) {
    const block = blockMatch[1];

    const linkMatch = block.match(/href="(https?:\/\/r\.search\.yahoo\.com\/[^"]*)"/);
    if (!linkMatch) continue;

    const realUrl = decodeYahooRedirectUrl(linkMatch[1]);
    const cleanUrl = realUrl.split("?")[0].split(";")[0];
    if (seen.has(cleanUrl) || !isArticleUrl(realUrl)) continue;
    seen.add(cleanUrl);

    // Source name from fc-141414 span
    let source = "";
    const sourceMatch = block.match(/<span[^>]*class="[^"]*fc-141414[^"]*"[^>]*>([^<]+)<\/span>/);
    if (sourceMatch) source = decodeHtmlEntities(sourceMatch[1].trim());

    // Title from fz-20 span inside h3
    let title = "";
    const titleMatch = block.match(/<span[^>]*class="[^"]*fz-20[^"]*"[^>]*>([\s\S]*?)<\/span>/);
    if (titleMatch) {
      title = fixMojibake(decodeHtmlEntities(titleMatch[1].replace(/<[^>]*>/g, "").trim()));
    } else {
      const h3Match = block.match(/<h3[^>]*class="[^"]*title[^"]*"[^>]*>([\s\S]*?)<\/h3>/);
      if (h3Match) title = fixMojibake(decodeHtmlEntities(h3Match[1].replace(/<[^>]*>/g, "").trim()));
    }

    const viaYahoo = isYahooUrl(realUrl);
    const relevance = scoreRelevance(title, realUrl, originalWords);
    if (relevance === "none") continue;

    results.push({ url: realUrl, title, source, viaYahoo, relevance });
  }

  // Second pass: "Top Stories" and card-style results at the top of search.yahoo.com.
  // These use a different HTML layout (not algo-sr blocks) but still link through
  // r.search.yahoo.com redirects. Scan all redirect links not already captured.
  const cardLinkPattern = /<a[^>]*href="(https?:\/\/r\.search\.yahoo\.com\/[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
  let cardMatch;
  while ((cardMatch = cardLinkPattern.exec(html)) !== null) {
    const realUrl = decodeYahooRedirectUrl(cardMatch[1]);
    const cleanUrl = realUrl.split("?")[0].split(";")[0];
    if (seen.has(cleanUrl) || !isArticleUrl(realUrl)) continue;
    seen.add(cleanUrl);

    // Extract title: prefer heading text inside the link over raw link text
    // (raw text may include description snippets, timestamps, source labels)
    const innerHeading = cardMatch[2].match(/<h[2-5][^>]*>([\s\S]*?)<\/h[2-5]>/i);
    let linkText;
    if (innerHeading) {
      linkText = innerHeading[1].replace(/<[^>]*>/g, "").trim();
    } else {
      // Fallback: strip HTML, then remove trailing metadata like source names,
      // "via Yahoo", timestamps ("57 mins ago", "3 hours ago", "2 days ago")
      linkText = cardMatch[2].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      // Remove trailing timestamps: "57 mins ago", "3 hours ago", "2 days ago", etc.
      linkText = linkText.replace(/\s+\d+\s+(?:min|mins|minute|minutes|hour|hours|hr|hrs|day|days|week|weeks|month|months)\s+ago\s*$/i, "");
      // Remove trailing source labels: "Source via Yahoo", "Source Name"
      linkText = linkText.replace(/\s+(?:via\s+Yahoo(?:\s+News)?)\s*$/i, "");
      // Remove leading source name if it matches a known pattern (e.g. "TheBlast via Yahoo Title Here")
      linkText = linkText.replace(/^[A-Z][\w.]+\s+via\s+Yahoo\s+/i, "");
      if (linkText.length > 120) linkText = linkText.slice(0, 120).replace(/\s\S*$/, "...");
    }
    if (!linkText || linkText.length < 10) continue;

    // Extract source from surrounding context (nearby text like "Globe via Yahoo")
    const contextStart = Math.max(0, cardMatch.index - 400);
    const contextEnd = Math.min(html.length, cardMatch.index + cardMatch[0].length + 400);
    const context = html.substring(contextStart, contextEnd);
    let source = "";
    // Look for source label patterns: "Source Name" near "via Yahoo", or standalone source spans
    const srcVia = context.match(/>\s*([A-Z][\w\s.'\u2019]{1,25}?)\s+via\s+Yahoo/i);
    if (srcVia) {
      source = decodeHtmlEntities(srcVia[1].trim());
    } else {
      const srcSpan = context.match(/<span[^>]*class="[^"]*fc-141414[^"]*"[^>]*>([^<]+)<\/span>/);
      if (srcSpan) source = decodeHtmlEntities(srcSpan[1].trim());
    }

    const viaYahoo = isYahooUrl(realUrl);
    const title = fixMojibake(decodeHtmlEntities(linkText));
    const relevance = scoreRelevance(title, realUrl, originalWords);
    if (relevance === "none") continue;

    results.push({ url: realUrl, title, source, viaYahoo, relevance });
  }

  return results.slice(0, 20);
}

// --- Parser: video.search.yahoo.com ---
//
// Yahoo serves two distinct video SRP layouts depending on query/segment:
//   1. Legacy: <li class="vr vres"> blocks with data-rurl / <h3> / <span class="v-time"> / <cite class="url">
//   2. New (Tailwind/UDS): <a class="...video-tile..."> tiles with data-referenceurl / <p class="tile-title"> / <p class="time"> / <p class="tile-domain">
// Both are tried; results are merged and deduped by URL.

function parseVideoResults(html, originalTitle) {
  const results = [];
  const seen = new Set();
  const originalWords = new Set(extractKeywords(originalTitle));

  function pushIfRelevant(videoUrl, title, source, thumbnail, duration) {
    if (!videoUrl) return;
    const cleanUrl = videoUrl.split("?")[0];
    if (seen.has(cleanUrl)) return;
    seen.add(cleanUrl);
    const relevance = scoreRelevance(title, videoUrl, originalWords);
    if (relevance === "none") return;
    results.push({
      url: videoUrl,
      title,
      source,
      thumbnail,
      duration,
      relevance,
      isVideo: true,
      viaYahoo: isYahooUrl(videoUrl),
    });
  }

  // --- Layout 1: legacy <li class="vr vres"> ---
  const legacyPattern = /<li[^>]*class="[^"]*vr\s+vres[^"]*"[^>]*>([\s\S]*?)<\/li>/gi;
  let match;
  while ((match = legacyPattern.exec(html)) !== null) {
    const block = match[1];
    const rurlMatch = block.match(/data-rurl="([^"]+)"/);
    if (!rurlMatch) continue;
    const videoUrl = decodeHtmlEntities(rurlMatch[1]);

    let title = "";
    const titleMatch = block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    if (titleMatch) {
      title = fixMojibake(decodeHtmlEntities(titleMatch[1].replace(/<[^>]*>/g, "").trim()));
    }

    let thumbnail = null;
    const thumbMatch = block.match(/data-src="(https?:\/\/[^"]+)"/i)
      || block.match(/<noscript>\s*<img[^>]*src="(https?:\/\/[^"]+)"/i);
    if (thumbMatch) thumbnail = decodeHtmlEntities(thumbMatch[1]);

    let duration = "";
    const durMatch = block.match(/<span[^>]*class="[^"]*v-time[^"]*"[^>]*>([^<]+)<\/span>/i);
    if (durMatch) duration = durMatch[1].trim();

    let source = "";
    const srcMatch = block.match(/<cite[^>]*class="[^"]*url[^"]*"[^>]*>([^<]+)<\/cite>/i);
    if (srcMatch) source = decodeHtmlEntities(srcMatch[1].trim());

    pushIfRelevant(videoUrl, title, source, thumbnail, duration);
  }

  // --- Layout 2: new <a class="...video-tile..."> tiles ---
  // Each tile is one <a> with data-referenceurl pointing at the destination.
  // Title lives in <p class="...tile-title...">, source in <p class="...tile-domain...">,
  // duration in <p class="...time...">, thumbnail in <img class="...tile-image...">.
  const tilePattern = /<a[^>]*class="[^"]*video-tile[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
  while ((match = tilePattern.exec(html)) !== null) {
    const tileTag = match[0].slice(0, match[0].indexOf(">") + 1);
    const block = match[1];

    const refMatch = tileTag.match(/data-referenceurl="([^"]+)"/i);
    if (!refMatch) continue;
    const videoUrl = decodeHtmlEntities(refMatch[1]);

    let title = "";
    const titleMatch = block.match(/<p[^>]*class="[^"]*tile-title[^"]*"[^>]*>([\s\S]*?)<\/p>/i);
    if (titleMatch) {
      title = fixMojibake(decodeHtmlEntities(titleMatch[1].replace(/<[^>]*>/g, "").trim()));
    }

    let thumbnail = null;
    const thumbMatch = block.match(/<img[^>]*class="[^"]*tile-image[^"]*"[^>]*src="(https?:\/\/[^"]+)"/i)
      || block.match(/<img[^>]*src="(https?:\/\/[^"]+)"[^>]*class="[^"]*tile-image[^"]*"/i);
    if (thumbMatch) thumbnail = decodeHtmlEntities(thumbMatch[1]);

    let duration = "";
    const durMatch = block.match(/<p[^>]*class="[^"]*\btime\b[^"]*"[^>]*>([^<]*)<\/p>/i);
    if (durMatch) duration = durMatch[1].trim();

    let source = "";
    const srcMatch = block.match(/<p[^>]*class="[^"]*tile-domain[^"]*"[^>]*>([^<]+)<\/p>/i);
    if (srcMatch) source = decodeHtmlEntities(srcMatch[1].trim());

    pushIfRelevant(videoUrl, title, source, thumbnail, duration);
  }

  return results.slice(0, 8);
}

// --- Lightweight og:image fetch for non-Yahoo results ---

async function fetchOgImage(url) {
  const cacheKey = "og:" + url.split("?")[0];
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached.thumbnail;

  return deduplicatedFetch(cacheKey, async () => {
    // X/Twitter: use syndication API to get tweet media thumbnail
    try {
      const hostname = new URL(url).hostname.replace("www.", "");
      if (hostname === "x.com" || hostname === "twitter.com") {
        const tweetIdMatch = url.match(/\/status\/(\d+)/);
        if (tweetIdMatch) {
          try {
            const resp = await fetchWithTimeout(`https://cdn.syndication.twimg.com/tweet-result?id=${tweetIdMatch[1]}&token=x`, {}, 5000);
            if (resp) {
              const data = await resp.json();
              const thumbnail = data?.mediaDetails?.[0]?.media_url_https || null;
              cacheSet(searchCache, cacheKey, { thumbnail });
              return thumbnail;
            }
          } catch {}
        }
        cacheSet(searchCache, cacheKey, { thumbnail: null });
        return null;
      }

      // YouTube: construct thumbnail URL directly from video ID — zero network cost
      if (hostname === "youtube.com" || hostname === "m.youtube.com" || hostname === "youtu.be") {
        let videoId = null;
        if (hostname === "youtu.be") {
          videoId = new URL(url).pathname.slice(1).split("/")[0];
        } else {
          videoId = new URL(url).searchParams.get("v");
        }
        if (videoId) {
          const thumbnail = `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
          cacheSet(searchCache, cacheKey, { thumbnail });
          return thumbnail;
        }
        cacheSet(searchCache, cacheKey, { thumbnail: null });
        return null;
      }
    } catch {}

    try {
      const response = await fetchWithTimeout(url, {
        headers: { "Accept": "text/html" },
      }, 8000);
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let html = "";
      while (html.length < 50000) {
        const { done, value } = await reader.read();
        if (done) break;
        html += decoder.decode(value, { stream: true });
        if (html.includes("</head>")) break;
      }
      reader.cancel();

      const ogMatch = html.match(/<meta[^>]*property="og:image"[^>]*content="([^"]+)"/i)
        || html.match(/<meta[^>]*content="([^"]+)"[^>]*property="og:image"/i);
      const thumbnail = ogMatch ? ogMatch[1] : null;
      cacheSet(searchCache, cacheKey, { thumbnail });
      return thumbnail;
    } catch {
      cacheSet(searchCache, cacheKey, { thumbnail: null });
      return null;
    }
  });
}

// --- Link preview metadata (og:title + og:description + favicon) for Scout hover cards ---

async function fetchLinkPreviewMeta(url) {
  const cacheKey = "linkpreview:" + url.split("?")[0];
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached.data;

  return deduplicatedFetch(cacheKey, async () => {
    let parsed;
    try { parsed = new URL(url); } catch {
      return null;
    }
    const hostname = parsed.hostname.replace(/^www\./, "");
    const segments = parsed.pathname.split("/").filter(Boolean);
    const breadcrumb = segments.length
      ? hostname + " \u203A " + segments.slice(0, 3).join(" \u203A ")
      : hostname;
    const favicon = `https://www.google.com/s2/favicons?domain=${hostname}&sz=64`;

    let title = null;
    let description = null;

    try {
      const response = await fetchWithTimeout(url, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
          "Accept": "text/html",
        },
      }, 6000);
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let html = "";
      while (html.length < 50000) {
        const { done, value } = await reader.read();
        if (done) break;
        html += decoder.decode(value, { stream: true });
        if (html.includes("</head>")) break;
      }
      reader.cancel();

      const ogTitle = html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)
        || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["']/i)
        || html.match(/<meta[^>]*name=["']twitter:title["'][^>]*content=["']([^"']+)["']/i)
        || html.match(/<title[^>]*>([^<]+)<\/title>/i);
      if (ogTitle) title = fixMojibake(decodeHtmlEntities(ogTitle[1].trim()));

      const ogDesc = html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i)
        || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:description["']/i)
        || html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i)
        || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i);
      if (ogDesc) description = fixMojibake(decodeHtmlEntities(ogDesc[1].trim()));
    } catch {
      // Network/parse failure — fall through to hostname-only card
    }

    const data = { title, description, favicon, hostname, breadcrumb, url };
    cacheSet(searchCache, cacheKey, { data });
    return data;
  });
}

// Real tweet text/author/stats via Twitter's public syndication API — the
// same no-auth endpoint fetchOgImage above already uses for tweet media
// thumbnails, extended here to also read the tweet's own text. This is the
// ONLY reliable source for a tweet's real content: X's DOM classes are
// heavily obfuscated/dynamic, and calling this endpoint from the tweet's own
// page context gets CORS-blocked (confirmed live) — it only works from here,
// the extension's own background context.
async function fetchTweetData(tweetId) {
  const cacheKey = "tweet:" + tweetId;
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached.tweet;

  return deduplicatedFetch(cacheKey, async () => {
    try {
      const resp = await fetchWithTimeout(`https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&token=x`, {}, 5000);
      if (!resp) { cacheSet(searchCache, cacheKey, { tweet: null }); return null; }
      const data = await resp.json();
      if (!data?.text) { cacheSet(searchCache, cacheKey, { tweet: null }); return null; }
      const tweet = {
        text: data.text,
        authorName: data.user?.name || "",
        authorHandle: data.user?.screen_name || "",
        favoriteCount: data.favorite_count || 0,
        createdAt: data.created_at || null,
      };
      cacheSet(searchCache, cacheKey, { tweet });
      return tweet;
    } catch {
      cacheSet(searchCache, cacheKey, { tweet: null });
      return null;
    }
  });
}

// --- Yahoo Trending ---
// Scrapes https://www.yahoo.com/trending/ for the top trending articles to show
// on start pages / new tab where no article can be analyzed.
async function fetchYahooTrending() {
  const cacheKey = "trending:yahoo";
  const cached = cacheGet(searchCache, cacheKey);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.data; // 5-min TTL

  return deduplicatedFetch(cacheKey, async () => {
    const response = await fetchWithTimeout("https://www.yahoo.com/trending/", {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        "Accept": "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
      },
      // Public page, no auth needed — an active/heavy yahoo.com user's
      // accumulated cookie jar can push this request's headers past the
      // edge's size limit ("400 Request Header Or Cookie Too Large").
      // Anonymous request sidesteps that entirely.
      credentials: "omit",
    }, 10000);
    const html = await response.text();
    const items = parseYahooTrending(html);
    const data = items.slice(0, 10);
    cacheSet(searchCache, cacheKey, { data, at: Date.now() });
    return data;
  });
}

// Yahoo's trending page is a Next.js App Router app: the visible DOM markup
// (storyline containers, cpos/elm:hdln anchors) is being A/B tested between
// two incompatible layouts — a classic direct-link headline, and a newer
// "story cluster" button that has no article href in the static HTML at all
// (its sources load client-side on click). Scraping the rendered DOM is
// fragile against both that A/B swap and Yahoo's interleaved "Ask Scout
// about X" chat prompts (which reuse the exact same headline markup).
//
// Instead, parse the React Server Component payload the page embeds to
// hydrate itself (`self.__next_f.push([id, "<chunk>"])` calls in a trailing
// <script>) — this carries the real structured topic data (headline, url,
// categoryGroup, rank, thumbnail) identically regardless of which DOM
// variant renders, since both variants hydrate from the same payload.
function _ytFindMatchingParenSafe(s, openIdx) {
  let depth = 0;
  let inString = false;
  let quoteChar = null;
  for (let i = openIdx; i < s.length; i++) {
    const c = s[i];
    if (inString) {
      if (c === "\\") { i++; continue; }
      if (c === quoteChar) inString = false;
      continue;
    }
    if (c === '"' || c === "'") { inString = true; quoteChar = c; continue; }
    if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function _ytExtractNextFPushArgs(html) {
  const marker = "self.__next_f.push(";
  const results = [];
  let idx = 0;
  while ((idx = html.indexOf(marker, idx)) !== -1) {
    const openParen = idx + marker.length - 1;
    const closeParen = _ytFindMatchingParenSafe(html, openParen);
    if (closeParen === -1) break;
    const argText = html.slice(openParen + 1, closeParen);
    try { results.push(JSON.parse(argText)); } catch (e) { /* not this chunk's shape, skip */ }
    idx = closeParen;
  }
  return results;
}

// Recursively finds "topic" objects (categoryGroup + articles[]) anywhere in
// a parsed RSC chunk's React-element tree and flattens their real "story"
// articles into a plain list, deduped by URL.
function _ytWalkTrendingTopics(node, out, seen) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) _ytWalkTrendingTopics(item, out, seen);
    return;
  }
  if (Array.isArray(node.articles) && typeof node.categoryGroup === "string") {
    for (const art of node.articles) {
      if (art && art.type === "story" && typeof art.url === "string" && !seen.has(art.url)) {
        seen.add(art.url);
        out.push({
          url: art.url,
          title: art.headline || node.topicLabel || "",
          thumbnail: art.thumbnail?.originalUrl || art.thumbnail?.resolutions?.[0]?.url || null,
          category: node.categoryGroup,
          rank: typeof node.rank === "number" ? node.rank : null,
          source: "Yahoo " + node.categoryGroup,
          viaYahoo: true,
        });
      }
    }
  }
  for (const key of Object.keys(node)) _ytWalkTrendingTopics(node[key], out, seen);
}

function parseYahooTrending(html) {
  const pushArgs = _ytExtractNextFPushArgs(html);
  const out = [];
  const seen = new Set();
  for (const arg of pushArgs) {
    if (!Array.isArray(arg) || typeof arg[1] !== "string") continue;
    const chunkStr = arg[1];
    // Each RSC chunk is "<hex id>:<json>" — strip the id prefix.
    const colonIdx = chunkStr.indexOf(":");
    if (colonIdx === -1 || !/^[0-9a-f]+$/i.test(chunkStr.slice(0, colonIdx))) continue;
    let parsed;
    try { parsed = JSON.parse(chunkStr.slice(colonIdx + 1)); } catch { continue; }
    _ytWalkTrendingTopics(parsed, out, seen);
  }
  out.sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));

  // Title-decode + validate, same bar as before.
  const cleaned = [];
  for (const it of out) {
    const title = decodeHtmlEntities(it.title).trim();
    if (!title || title.length < 5 || title.length > 240) continue;
    cleaned.push({ ...it, title });
  }
  return cleaned;
}

// --- Trending stocks + finance news (Finance tab) ---
// Yahoo Finance's own "trending tickers" list — a public, anonymous, no-crumb
// endpoint (unlike the quote/search APIs) that just returns symbols; we run
// those through the existing ydFinanceQuote for full shaped quote data so
// the Finance tab can reuse renderFinanceCompactRow as-is. The Finance tab's
// article list is a REAL Finance API search (ydFinanceNewsSearch, the same
// one the per-article Finance tile uses for its headlines) run per trending
// symbol, not a filter over the Y100 general-trending feed — Yahoo doesn't
// expose a no-query "trending finance headlines" feed the way Sports does
// (see fetchTrendingSportsNews), so per-symbol search is the closest real
// equivalent.
async function fetchTrendingFinance() {
  const cacheKey = "trending:finance";
  const cached = cacheGet(searchCache, cacheKey);
  if (cached) return cached.data;

  return deduplicatedFetch(cacheKey, async () => {
    let symbols = [];
    try {
      const r = await fetchWithTimeout("https://query1.finance.yahoo.com/v1/finance/trending/US", {
        credentials: "omit",
      }, 10000);
      const json = await r.json();
      symbols = (json?.finance?.result?.[0]?.quotes || []).map((q) => q.symbol).filter(Boolean);
    } catch (e) {
      console.error("fetchTrendingFinance: trending symbols fetch failed", e);
      return { stocks: [], news: [] };
    }
    if (!symbols.length) return { stocks: [], news: [] };

    const quotes = await ydFinanceQuote(symbols.slice(0, 6));
    const stocks = symbols
      .map((sym) => quotes[sym])
      .filter((q) => q && q.price != null)
      .slice(0, 3);

    const newsLists = await Promise.all(
      stocks.map((q) => ydFinanceNewsSearch(q.name || q.symbol, 3).catch(() => []))
    );
    const seen = new Set();
    const news = [];
    for (const list of newsLists) {
      for (const n of list) {
        if (!n.url || seen.has(n.url)) continue;
        seen.add(n.url);
        news.push({ title: n.title, url: n.url, source: n.publisher || "", viaYahoo: /\byahoo\.com\b/i.test(n.url) });
        if (news.length >= 5) break;
      }
      if (news.length >= 5) break;
    }

    const data = { stocks, news };
    cacheSet(searchCache, cacheKey, { data });
    return data;
  });
}

// --- Trending sports news (Sports tab) ---
// Yahoo's real cross-sport editorial trending feed (same one the per-article
// Sports tile's "Trending in Sports" accordion uses) — a genuine Sports API,
// not a filter over the Y100 general-trending feed.
async function fetchTrendingSportsNews() {
  const items = await ydSportsTrending();
  return items.slice(0, 5).map((it) => ({ title: it.title, url: it.url, viaYahoo: true }));
}

// --- Trending sports games (new-tab card) ---
// No current-article league to key off of here, so check a fixed priority
// list of major leagues and use whichever has live games right now, falling
// back to the first with any games at all (a league's offseason yields
// none, which is fine — the card just omits itself, see loadTrendingCards).
const NEW_TAB_TRENDING_LEAGUES = ["mlb", "nba", "nhl", "nfl"];

async function fetchTrendingSportsGames() {
  const perLeague = await Promise.all(
    NEW_TAB_TRENDING_LEAGUES.map((league) =>
      ydSportsTrendingGames(league)
        .then((games) => ({ league, games }))
        .catch(() => ({ league, games: [] }))
    )
  );
  const withLive = perLeague.find((l) => l.games.some((g) => g.status === "live"));
  const chosen = withLive || perLeague.find((l) => l.games.length);
  if (!chosen) return [];
  return chosen.games.slice(0, 3).map((g) => ({ ...g, league: chosen.league.toUpperCase() }));
}

// --- Side Panel setup ---
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

// Listen for messages from the side panel
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "getArticleData") {
    extractArticleInfo(request.url)
      .then((info) => {
        if (!info?.uuid) return {
          count: info?.commentCount || null,
          thumbnail: info?.thumbnail || null,
        };
        // Use || (not ??) so stale 0 from NCP/CaaS falls through to HTML-scraped count
        return fetchEnrichedArticleData(info.uuid).then((data) => ({
          count: data.count || info?.commentCount || null,
          thumbnail: data.thumbnail || info.thumbnail,
          provider: data.provider,
          title: data.title,
          premiumTier: data.premiumTier || null,
          isHosted: data.isHosted ?? null,
          commentsAllowed: data.commentsAllowed ?? null,
          canonicalUrl: data.canonicalUrl || null,
          providerContentUrl: data.providerContentUrl || null,
        }));
      })
      .then((result) => sendResponse(result))
      .catch(() => sendResponse({ count: null, thumbnail: null }));
    return true;
  }

  // Per-property tiles (Phase 1): detect entities in the article text,
  // fetch direct Yahoo property data, return a shaped payload. No LLM.
  // Finance now; sports lands in a later commit.
  if (request.action === "fetchPropertyTiles") {
    (async () => {
      // Primary text (title + description) — company matches count
      // unconditionally, as before. Secondary text (body excerpt) — company
      // matches only count near a finance-context phrase; see
      // extractFinanceCandidates / WATCH_AND_SHOP.md.
      const primaryText = [request.title, request.description].filter(Boolean).join(". ");
      const secondaryText = request.bodyExcerpt || "";
      // Sports detection stays title+description only for now (unlike
      // Finance) — team nicknames don't have Amazon-style incidental-mention
      // noise in body text the way brand names do, but scope this narrowly
      // until there's a real case to extend it. See WATCH_AND_SHOP.md.
      const text = primaryText;
      const payload = {};

      // --- Finance ---
      try {
        const candidates = extractFinanceCandidates(primaryText, secondaryText);
        if (candidates.length) {
          const quotes = await ydFinanceQuote(candidates);
          // Only keep tickers that resolved to a real price (verification
          // step — kills false positives from the company dictionary).
          const finance = [];
          for (const sym of candidates) {
            const q = quotes[sym];
            if (q && q.price != null) finance.push(q);
          }
          // Enrich the single top match with a few headlines.
          if (finance.length) {
            const top = finance[0];
            top.news = await ydFinanceNewsSearch(top.name || top.symbol, 3);
            payload.finance = finance.slice(0, 2);
          }
        }
      } catch (e) {
        // Non-fatal: a failed property just means no tile.
      }

      // --- Sports ---
      let sportsRelevant = false;
      let teamIds = [];
      try {
        teamIds = extractSportsCandidates(text);
        if (teamIds.length) {
          sportsRelevant = true;
          const games = await ydSportsGames(teamIds);
          if (games.length) payload.sports = games.slice(0, 2);
        }
      } catch (e) {
        // Non-fatal.
      }

      // --- League-wide context: standings + trending games + headlines ---
      // Shows whenever the article is sports-relevant (team OR league
      // detected), independent of whether a team score-card tile also
      // rendered above — a specific team's own game and "what's the
      // division/league up to right now" are genuinely different
      // questions, so both can appear together. Standings + games are
      // scoped to the primary detected league (the first detected team's
      // league, else the first detected league keyword); headlines stay
      // cross-sport since that's the only shape Yahoo's editorial trending
      // feed offers. See PROPERTY_APIS.md.
      let leagues = [];
      try {
        leagues = extractSportsLeagues(text);
        if (leagues.length) sportsRelevant = true;
        if (sportsRelevant) {
          const primaryLeague = teamIds.length ? (teamIds[0].split(".")[0] || "") : (leagues[0] || "").toLowerCase();
          const [trending, trendingGames, standings] = await Promise.all([
            ydSportsTrending(),
            primaryLeague ? ydSportsTrendingGames(primaryLeague) : Promise.resolve([]),
            primaryLeague ? ydSportsStandings(primaryLeague) : Promise.resolve(null),
          ]);
          if (trending.length) payload.sportsTrending = trending.slice(0, 5);
          if (trendingGames.length) payload.sportsTrendingGames = trendingGames;
          if (standings) payload.sportsStandings = standings;
          if (primaryLeague) payload.sportsLeague = primaryLeague.toUpperCase();
        }
      } catch (e) {
        // Non-fatal.
      }

      sendResponse(payload);
    })();
    return true;
  }

  // Relay SPA URL changes from content script to side panel
  if (request.action === "urlChanged" && sender.tab) {
    // Forward to all extension pages (side panel will pick this up)
    chrome.runtime.sendMessage({ action: "urlChanged", url: request.url }).catch(() => {});
    return false;
  }

  // Relay scroll-triggered paywall detection from injected watcher to side panel
  if (request.action === "paywallDetected" && sender.tab) {
    chrome.runtime.sendMessage({ action: "paywallDetected" }).catch(() => {});
    return false;
  }

  // Relay TikTok "For You" feed scroll detection (in-view video changed) to
  // the side panel. See injected/tiktok-feed-watcher.js — TikTok's feed
  // never updates window.location/history.state on scroll (confirmed live),
  // so this carries the new video's own DOM-extracted data directly instead
  // of a URL. tabId lets sidepanel.js ignore updates from a TikTok tab that
  // isn't the one it's currently showing.
  if (request.action === "tiktokFeedVideoChanged" && sender.tab) {
    console.log("[YE][tiktok-feed] background relaying", { tabId: sender.tab.id, awemeId: request.video?.awemeId });
    chrome.runtime.sendMessage({
      action: "tiktokFeedVideoChanged",
      tabId: sender.tab.id,
      video: request.video,
    }).catch((err) => console.log("[YE][tiktok-feed] background relay failed", err));
    return false;
  }

  if (request.action === "getOgImage") {
    fetchOgImage(request.url)
      .then((thumbnail) => sendResponse({ thumbnail }))
      .catch(() => sendResponse({ thumbnail: null }));
    return true;
  }

  if (request.action === "fetchLinkPreview") {
    fetchLinkPreviewMeta(request.url)
      .then((data) => sendResponse(data))
      .catch(() => sendResponse(null));
    return true;
  }

  if (request.action === "fetchTweetData") {
    fetchTweetData(request.tweetId)
      .then((tweet) => sendResponse(tweet))
      .catch(() => sendResponse(null));
    return true;
  }

  if (request.action === "searchYahoo") {
    const { title, titleCandidates, source } = request;
    const partnerMatch = isKnownPartner(source);

    // Abort any in-flight search from a previous tab/navigation
    currentSearchAbort?.abort();
    currentSearchAbort = new AbortController();
    const signal = currentSearchAbort.signal;

    searchYahoo(title, titleCandidates, signal)
      .then((data) => {
        sendResponse({
          ...data,
          isKnownPartner: partnerMatch,
          source,
          currentSource: source,
        });
      })
      .catch((err) => {
        sendResponse({ error: err.message, isKnownPartner: partnerMatch });
      });

    return true;
  }

  // Expanded search — second pass using description keywords for broader results.
  // Score relevance against the expanded query (not the original title), so results
  // about entities in the description (e.g., "David Shelley", "Hachette") aren't filtered out.
  if (request.action === "expandedSearch") {
    const { query } = request;

    fetchWebSearch(query, currentSearchAbort?.signal)
      .then((html) => {
        const results = parseWebSearchResults(html, query);
        sendResponse({ results });
      })
      .catch(() => sendResponse({ results: [] }));

    return true;
  }

  // New-tab/start-page dashboard — News tab uses the general Y100 trending
  // feed; Sports and Finance tabs each run their OWN dedicated API search
  // (ydSportsTrending / ydFinanceNewsSearch) rather than filtering the Y100
  // feed by category, so their article lists come from the same vertical
  // APIs the rest of the app already trusts. All fetched in parallel — each
  // source fails independently (Promise.allSettled) so e.g. a Finance
  // hiccup doesn't blank out the News tab too.
  if (request.action === "fetchTrending") {
    Promise.allSettled([
      fetchYahooTrending(),
      fetchTrendingFinance(),
      fetchTrendingSportsGames(),
      fetchTrendingSportsNews(),
    ]).then(([news, finance, games, sportsNews]) => {
      if (news.status === "rejected") console.error("fetchYahooTrending failed", news.reason);
      if (finance.status === "rejected") console.error("fetchTrendingFinance failed", finance.reason);
      if (games.status === "rejected") console.error("fetchTrendingSportsGames failed", games.reason);
      if (sportsNews.status === "rejected") console.error("fetchTrendingSportsNews failed", sportsNews.reason);
      const financeVal = finance.status === "fulfilled" ? finance.value : { stocks: [], news: [] };
      sendResponse({
        results: news.status === "fulfilled" ? news.value : [],
        stocks: financeVal.stocks,
        financeNews: financeVal.news,
        games: games.status === "fulfilled" ? games.value : [],
        sportsNews: sportsNews.status === "fulfilled" ? sportsNews.value : [],
      });
    });
    return true;
  }

  // Yahoo-only search — targeted site:yahoo.com query to find Yahoo-hosted
  // copies that organic ranking missed.
  if (request.action === "yahooOnlySearch") {
    const { query } = request;
    const siteQuery = `site:yahoo.com ${query}`;

    fetchWebSearch(siteQuery, currentSearchAbort?.signal)
      .then((html) => {
        // Score against the original title keywords, not the site: prefix
        const results = parseWebSearchResults(html, query);
        // Force viaYahoo — site:yahoo.com guarantees Yahoo-hosted
        for (const r of results) {
          r.viaYahoo = true;
        }
        sendResponse({ results });
      })
      .catch(() => sendResponse({ results: [] }));

    return true;
  }
});

// --- Scout MAIN-world bridge ---
// Streams Scout inline responses via a hidden scout.yahoo.com tab so the
// /api/v1/chat POST originates from Scout's own JS realm — the Envoy
// edge rejects direct extension fetches. See SCOUT_MAINWORLD.md.

const SCOUT_BRIDGE_READY_TIMEOUT_MS = 15000;
const SCOUT_TAB_LOAD_TIMEOUT_MS = 15000;
const SCOUT_TAB_IDLE_TTL_MS = 5 * 60 * 1000;

// requestId -> port that owns this in-flight streaming request
const scoutActiveRequests = new Map();
// tabId -> true once scout-bridge.js has reported the MAIN-world script is live
const scoutBridgeReady = new Map();
// tabId -> true if WE created the tab (so we know we may close it later)
const scoutTabCreatedByUs = new Map();
// tabId -> resolvers waiting for readiness (drained on ready or timeout)
const scoutReadyWaiters = new Map();
let scoutIdleTimer = null;

function scheduleScoutIdleClose() {
  if (scoutIdleTimer) clearTimeout(scoutIdleTimer);
  scoutIdleTimer = setTimeout(() => {
    for (const [tabId, createdByUs] of scoutTabCreatedByUs) {
      if (createdByUs) chrome.tabs.remove(tabId).catch(() => {});
    }
  }, SCOUT_TAB_IDLE_TTL_MS);
}

// Wait for a tab's status to become "complete". Content scripts declared
// in manifest.json only fire on fresh navigations, so we must at least
// wait for load before programmatically injecting into a newly-created tab.
function waitForTabLoad(tabId) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn) => { if (settled) return; settled = true; chrome.tabs.onUpdated.removeListener(listener); clearTimeout(timer); fn(); };
    const listener = (updatedTabId, changeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") done(resolve);
    };
    chrome.tabs.onUpdated.addListener(listener);
    const timer = setTimeout(() => done(() => reject(new Error(`scout tab ${tabId} did not finish loading within ${SCOUT_TAB_LOAD_TIMEOUT_MS}ms`))), SCOUT_TAB_LOAD_TIMEOUT_MS);
    // Race the event listener against a status check for tabs that were
    // already "complete" before we started listening.
    chrome.tabs.get(tabId).then((tab) => { if (tab.status === "complete") done(resolve); }).catch(() => {});
  });
}

// Programmatically inject scout-bridge.js (ISOLATED) and
// scout-mainworld.js (MAIN) into a Scout tab. Both scripts guard
// re-entry with window.__yhoocg{Bridge,Mainworld} so double-injection
// is a no-op. Needed because the static content_scripts entry only
// fires on fresh navigations — pre-existing tabs and reloads-during-
// -extension-reload never trigger it.
async function injectScoutScripts(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["injected/scout-bridge.js"],
    });
  } catch (err) {
    throw new Error(`scout-bridge.js inject failed on tab ${tabId}: ${err?.message || err}`);
  }
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      files: ["injected/scout-mainworld.js"],
    });
  } catch (err) {
    throw new Error(`scout-mainworld.js inject failed on tab ${tabId}: ${err?.message || err}`);
  }
}

async function ensureScoutTab() {
  // Reuse any existing scout.yahoo.com tab, whether we created it or not.
  const existing = (await chrome.tabs.query({ url: "https://scout.yahoo.com/*" }))[0];
  if (existing) {
    if (existing.status !== "complete") await waitForTabLoad(existing.id);
    await injectScoutScripts(existing.id);
    return existing.id;
  }
  const tab = await chrome.tabs.create({
    url: "https://scout.yahoo.com/",
    active: false,
    pinned: true,
  });
  scoutTabCreatedByUs.set(tab.id, true);
  await waitForTabLoad(tab.id);
  await injectScoutScripts(tab.id);
  return tab.id;
}

function awaitBridgeReady(tabId) {
  if (scoutBridgeReady.get(tabId)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const waiters = scoutReadyWaiters.get(tabId) || [];
    const timer = setTimeout(() => {
      const list = scoutReadyWaiters.get(tabId);
      if (list) scoutReadyWaiters.set(tabId, list.filter((w) => w.resolve !== resolve));
      reject(new Error(`scout-bridge did not signal ready on tab ${tabId} within ${SCOUT_BRIDGE_READY_TIMEOUT_MS}ms (mainworld inject may have failed; check the Scout tab's DevTools console for guard-hit or exceptions)`));
    }, SCOUT_BRIDGE_READY_TIMEOUT_MS);
    waiters.push({ resolve: () => { clearTimeout(timer); resolve(); }, reject });
    scoutReadyWaiters.set(tabId, waiters);
  });
}

function markBridgeReady(tabId) {
  scoutBridgeReady.set(tabId, true);
  const waiters = scoutReadyWaiters.get(tabId);
  if (waiters) {
    scoutReadyWaiters.delete(tabId);
    for (const w of waiters) w.resolve();
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  scoutBridgeReady.delete(tabId);
  scoutTabCreatedByUs.delete(tabId);
  const waiters = scoutReadyWaiters.get(tabId);
  if (waiters) {
    scoutReadyWaiters.delete(tabId);
    for (const w of waiters) w.reject(new Error("scout tab closed"));
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.url && !changeInfo.url.startsWith("https://scout.yahoo.com/")) {
    scoutBridgeReady.delete(tabId);
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "scout-stream") return;

  port.onMessage.addListener(async (msg) => {
    if (!msg || msg.type !== "start") return;
    const { chatId, msgId, query } = msg;
    if (!chatId || !msgId || typeof query !== "string") {
      port.postMessage({ type: "error", message: "invalid start payload" });
      return;
    }
    let tabId;
    try {
      tabId = await ensureScoutTab();
      await awaitBridgeReady(tabId);
    } catch (err) {
      port.postMessage({ type: "error", message: String(err) });
      return;
    }
    const requestId = crypto.randomUUID();
    scoutActiveRequests.set(requestId, port);
    scheduleScoutIdleClose();
    chrome.tabs.sendMessage(tabId, {
      type: "scout-bridge-request",
      requestId,
      chatId,
      msgId,
      query,
    }).catch((err) => {
      scoutActiveRequests.delete(requestId);
      port.postMessage({ type: "error", message: String(err) });
    });
  });

  port.onDisconnect.addListener(() => {
    for (const [rid, p] of scoutActiveRequests) {
      if (p === port) scoutActiveRequests.delete(rid);
    }
  });
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "scout-inject-mainworld" && sender.tab) {
    chrome.scripting.executeScript({
      target: { tabId: sender.tab.id },
      world: "MAIN",
      files: ["injected/scout-mainworld.js"],
    }).catch((err) => {
      console.error("scout-mainworld inject failed", err);
    });
    return;
  }

  if (msg.type === "scout-bridge-ready" && sender.tab) {
    markBridgeReady(sender.tab.id);
    return;
  }

  if (msg.type === "scout-bridge-chunk" || msg.type === "scout-bridge-done" || msg.type === "scout-bridge-error") {
    const port = scoutActiveRequests.get(msg.requestId);
    if (!port) return;
    if (msg.type === "scout-bridge-chunk") {
      port.postMessage({ type: "chunk", text: msg.text });
    } else if (msg.type === "scout-bridge-done") {
      port.postMessage({ type: "done" });
      scoutActiveRequests.delete(msg.requestId);
    } else {
      port.postMessage({ type: "error", status: msg.status, message: msg.message });
      scoutActiveRequests.delete(msg.requestId);
    }
    scheduleScoutIdleClose();
  }
});

