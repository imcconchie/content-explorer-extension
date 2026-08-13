const contentEl = document.getElementById("content");
const refreshBtn = document.getElementById("refresh");

// Surface the manifest version in the header so a reload can be visually
// confirmed without flipping to chrome://extensions. Source of truth is
// manifest.json — this just mirrors it.
{
  const stamp = document.getElementById("version-stamp");
  if (stamp) stamp.textContent = "v" + chrome.runtime.getManifest().version;
}

// Scout answer-routing settings. Default: keep related-chip clicks and
// follow-up queries inline in the side panel (matches the initial "Ask
// Scout" answer, which is already inline via scoutDisplay: "scrape" below)
// — a related/follow-up interaction defaulting to a new-tab hop to
// scout.yahoo.com would break that inline experience the moment a user
// went one step deeper. Toggles in the header gear flip each back to the
// new-tab behavior if inline turns out to be less reliable in practice.
const SCOUT_SETTINGS_DEFAULTS = {
  showScoutSearchButton: true,
  answerRelatedInline: true,
  answerFollowUpInline: true,
  theme: "system", // 'light' | 'dark' | 'system'
  scoutDisplay: "scrape", // 'scrape' (native render) | 'frame' (Scout UI in iframe)
  showPaywallBadge: false, // Article-card Paywall/Limited/Free badge — opt-in, off by default
};
const scoutSettings = { ...SCOUT_SETTINGS_DEFAULTS };

// Theme: applied via data-theme="dark" on <html>. The boot script in
// sidepanel.html <head> sets this synchronously from localStorage before
// first paint to prevent FOUC; this module keeps it in sync after load
// and reacts to OS theme changes when the user has chosen 'system'.
const THEME_MQ = window.matchMedia("(prefers-color-scheme: dark)");
function resolveTheme(setting) {
  if (setting === "dark") return "dark";
  if (setting === "light") return "light";
  return THEME_MQ.matches ? "dark" : "light";
}
function applyTheme(setting) {
  if (resolveTheme(setting) === "dark") {
    document.documentElement.setAttribute("data-theme", "dark");
  } else {
    document.documentElement.removeAttribute("data-theme");
  }
}
THEME_MQ.addEventListener("change", () => {
  if (scoutSettings.theme === "system") applyTheme("system");
});

function loadScoutSettings() {
  try {
    chrome.storage.local.get(SCOUT_SETTINGS_DEFAULTS, (stored) => {
      Object.assign(scoutSettings, stored);
      applyScoutSettingsToUi();
    });
  } catch {}
}
function saveScoutSettings() {
  try { chrome.storage.local.set(scoutSettings); } catch {}
  // Mirror theme to localStorage so the FOUC boot script can read it
  // synchronously on next panel open.
  try { localStorage.setItem("yaf.theme", scoutSettings.theme); } catch {}
}
function applyScoutSettingsToUi() {
  const r = document.getElementById("toggle-related-inline");
  const f = document.getElementById("toggle-followup-inline");
  const s = document.getElementById("toggle-show-scout-button");
  if (r) r.checked = !!scoutSettings.answerRelatedInline;
  if (f) f.checked = !!scoutSettings.answerFollowUpInline;
  if (s) s.checked = !!scoutSettings.showScoutSearchButton;
  const pb = document.getElementById("toggle-show-paywall-badge");
  if (pb) pb.checked = !!scoutSettings.showPaywallBadge;
  const theme = scoutSettings.theme || "system";
  applyTheme(theme);
  const segmentedEl = document.getElementById("theme-segmented");
  const themeIndex = ["light", "dark", "system"].indexOf(theme);
  if (segmentedEl && themeIndex >= 0) {
    segmentedEl.setAttribute("data-active", String(themeIndex));
  }
  document.querySelectorAll("#theme-segmented .segmented-btn").forEach((b) => {
    b.setAttribute("aria-checked", b.dataset.themeValue === theme ? "true" : "false");
  });
  // Scout answer-display segmented control (scrape | frame)
  const display = scoutSettings.scoutDisplay || "scrape";
  const displaySeg = document.getElementById("scout-display-segmented");
  const displayIndex = ["scrape", "frame"].indexOf(display);
  if (displaySeg && displayIndex >= 0) displaySeg.setAttribute("data-active", String(displayIndex));
  document.querySelectorAll("#scout-display-segmented .segmented-btn").forEach((b) => {
    b.setAttribute("aria-checked", b.dataset.scoutDisplay === display ? "true" : "false");
  });
}
function initSettingsDropdown() {
  const btn = document.getElementById("settings-btn");
  const dropdown = document.getElementById("settings-dropdown");
  const relatedToggle = document.getElementById("toggle-related-inline");
  const followupToggle = document.getElementById("toggle-followup-inline");
  const showScoutToggle = document.getElementById("toggle-show-scout-button");
  const paywallBadgeToggle = document.getElementById("toggle-show-paywall-badge");
  if (!btn || !dropdown) return;
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = dropdown.hasAttribute("hidden");
    if (open) dropdown.removeAttribute("hidden");
    else dropdown.setAttribute("hidden", "");
    btn.setAttribute("aria-expanded", open ? "true" : "false");
  });
  document.addEventListener("click", (e) => {
    if (dropdown.hasAttribute("hidden")) return;
    if (dropdown.contains(e.target) || btn.contains(e.target)) return;
    dropdown.setAttribute("hidden", "");
    btn.setAttribute("aria-expanded", "false");
  });
  relatedToggle?.addEventListener("change", () => {
    scoutSettings.answerRelatedInline = !!relatedToggle.checked;
    saveScoutSettings();
  });
  followupToggle?.addEventListener("change", () => {
    scoutSettings.answerFollowUpInline = !!followupToggle.checked;
    saveScoutSettings();
    refreshFollowupBars();
  });
  showScoutToggle?.addEventListener("change", () => {
    scoutSettings.showScoutSearchButton = !!showScoutToggle.checked;
    saveScoutSettings();
    if (scoutSettings.showScoutSearchButton) {
      // Toggle flipped on — re-render the bar for the current article if there
      // is one. showScoutTopBar requires a title; currentCleanTitle and
      // currentUrl are kept in sync as articles are analysed.
      if (currentCleanTitle && currentUrl) {
        showScoutTopBar(currentCleanTitle, currentUrl);
      }
    } else {
      // Toggle flipped off — clear the slot in the active article card.
      hideScoutTopBar();
    }
  });
  paywallBadgeToggle?.addEventListener("change", () => {
    scoutSettings.showPaywallBadge = !!paywallBadgeToggle.checked;
    saveScoutSettings();
    // Force a fresh init() rather than patching the DOM in place — same
    // reset the manual refresh button does. The badge's checking→locked/
    // limited/free state and the Free badges it derives on Go Deeper/
    // Related section headers are cheapest to get right by just re-running
    // the normal analysis flow than by re-deriving them from scratch here.
    forgetScoutDomForUrl(currentUrl);
    forgetUiForUrl(currentUrl);
    currentUrl = null;
    init();
  });
  document.querySelectorAll("#theme-segmented .segmented-btn").forEach((b) => {
    b.addEventListener("click", () => {
      const v = b.dataset.themeValue;
      if (v !== "light" && v !== "dark" && v !== "system") return;
      scoutSettings.theme = v;
      saveScoutSettings();
      applyScoutSettingsToUi();
    });
  });
  document.querySelectorAll("#scout-display-segmented .segmented-btn").forEach((b) => {
    b.addEventListener("click", () => {
      const v = b.dataset.scoutDisplay;
      if (v !== "scrape" && v !== "frame") return;
      scoutSettings.scoutDisplay = v;
      saveScoutSettings();
      applyScoutSettingsToUi();
      // Re-apply display mode to any open embed live.
      const wrap = document.getElementById("scout-embed-frame-wrap");
      if (wrap) applyScoutEmbedMode(wrap);
    });
  });
}
function refreshFollowupBars() {
  document.querySelectorAll(".scout-embed-actions").forEach((actionsEl) => {
    const existingBar = actionsEl.querySelector(".scout-followup-bar, .scout-followup-form");
    if (!existingBar) return;
    const chatId = actionsEl.dataset.chatId;
    const query = actionsEl.dataset.query;
    if (!chatId) return;
    renderFollowupBar(actionsEl, chatId, query || "");
  });
}

// The sidebar header wraps to 2 lines on narrow widths, so its rendered height
// varies. Measure it and expose as --sidebar-header-height so sticky `top`
// values in CSS can match actual layout (fixes clipping behind the header).
function syncHeaderHeight() {
  const header = document.querySelector(".header");
  if (!header) return;
  document.documentElement.style.setProperty(
    "--sidebar-header-height",
    header.offsetHeight + "px"
  );
}
syncHeaderHeight();
window.addEventListener("load", syncHeaderHeight);
window.addEventListener("resize", syncHeaderHeight);
const _headerEl = document.querySelector(".header");
if (_headerEl && typeof ResizeObserver !== "undefined") {
  new ResizeObserver(syncHeaderHeight).observe(_headerEl);
}

// Article card rendered height drives where the Scout sticky pins below it.
// Re-measured when the card renders, when scout-active toggles (meta-row
// hide/show changes height), or on viewport resize (title wraps differently).
// Ceil'd bounding-rect height avoids subpixel gap under the pinned card.
let _cardObserver = null;
function measureCardHeight(card) {
  return Math.ceil(card.getBoundingClientRect().height);
}
function syncCardHeight() {
  const card = document.querySelector(".article-info");
  if (!card) {
    document.documentElement.style.setProperty("--article-card-height", "0px");
    return;
  }
  document.documentElement.style.setProperty(
    "--article-card-height",
    measureCardHeight(card) + "px"
  );
  if (!_cardObserver && typeof ResizeObserver !== "undefined") {
    _cardObserver = new ResizeObserver(() => {
      const c = document.querySelector(".article-info");
      if (c) {
        document.documentElement.style.setProperty(
          "--article-card-height",
          measureCardHeight(c) + "px"
        );
      }
    });
  }
  if (_cardObserver) {
    _cardObserver.disconnect();
    _cardObserver.observe(card);
  }
}

let currentTabId = null;
let currentUrl = null;
let currentCleanTitle = "";
let currentVideoContext = null; // { platform, creator, hashtags, topics } when on a YouTube/TikTok video, else null
let currentPostContext = null; // { platform, author, excerpt, commentCount } when on a Social/Post-mode page (Reddit/X/Instagram/etc.), else null
let lastTikTokFeedAwemeId = null; // Dedup guard for renderTikTokFeedVideo — see tiktokFeedVideoChanged handler
// Per-video synthetic permalink for whichever TikTok "For You" feed video is
// currently rendered. Deliberately kept SEPARATE from `currentUrl` — do not
// fold this into currentUrl. `currentUrl` must keep matching the real active
// tab's URL, because chrome.tabs.onActivated/onUpdated and the 3s poll below
// all compare the live tab.url against currentUrl to decide whether a real
// navigation happened. TikTok's feed never actually navigates (confirmed
// live: window.location/history.state stay on the generic feed root the
// entire time the user scrolls), so if currentUrl were reassigned to a
// per-video URL here, every one of those checks would see a permanent
// mismatch and re-fire init() every ~3s — undoing this render in a loop.
// This variable is the per-video key for the things that actually want one
// (Scout DOM stash/restore) instead.
let currentTikTokFeedVideoUrl = null;
let initId = 0; // Incremented on each init — stale callbacks check this to bail out
let sourceCommentCount = 0; // Comment count from the source page for comparison
let sourceCommentCountConfirmed = false; // Whether that count was actually read, not just defaulted to 0
let pageSource = ""; // Current page's source name for backfill match detection
let pageTitle = ""; // Normalized title for source-match comparison

// TTL for the "last visited article" cache (see init()'s cache write and
// showTrendingFallback's read) — long enough to persist across a work
// session, short enough that an article from days ago doesn't linger
// awkwardly on the new-tab view.
const LAST_VISITED_ARTICLE_TTL_MS = 6 * 60 * 60 * 1000;

// Retail/e-commerce sites whose pages (order history, cart, account, product
// listings) are never "articles" — full content-based search on these
// produces noise. Found via a real report: a Walmart order page titled "Jul
// 07, 2026 order" reduces (after stop-word filtering) to the near-meaningless
// query "jul 2026 order", which coincidentally scores well against unrelated
// evergreen content ("2026 NFL Draft order" — a heavily-syndicated phrase
// across Yahoo Sports partners). For these domains we skip full-page
// analysis and paywall detection entirely — property tiles still work
// (already reliably keyed off the site's own name in the page text, e.g.
// Walmart → WMT, independent of this) — and show a simple company-news
// search instead of Go Deeper/Related/Other. Edit this map to add/remove
// sites — grouped by region (US/UK/Canada) for readability only, the lookup
// is a flat hostname match regardless of grouping. Country-specific TLDs
// (amazon.co.uk vs amazon.com vs amazon.ca) are separate keys since they're
// separate hostnames.
const RETAIL_SITE_NAMES = {
  // US
  "walmart.com": "Walmart",
  "amazon.com": "Amazon",
  "target.com": "Target",
  "ebay.com": "eBay",
  "bestbuy.com": "Best Buy",
  "costco.com": "Costco",
  "homedepot.com": "Home Depot",
  "lowes.com": "Lowe's",
  "etsy.com": "Etsy",
  "wayfair.com": "Wayfair",
  "kroger.com": "Kroger",
  "macys.com": "Macy's",
  "chewy.com": "Chewy",
  // UK
  "amazon.co.uk": "Amazon",
  "ebay.co.uk": "eBay",
  "argos.co.uk": "Argos",
  "tesco.com": "Tesco",
  "sainsburys.co.uk": "Sainsbury's",
  "asda.com": "Asda",
  "johnlewis.com": "John Lewis",
  "currys.co.uk": "Currys",
  "very.co.uk": "Very",
  "next.co.uk": "Next",
  "marksandspencer.com": "Marks & Spencer",
  "boots.com": "Boots",
  "diy.com": "B&Q",
  "morrisons.com": "Morrisons",
  "waitrose.com": "Waitrose",
  "screwfix.com": "Screwfix",
  // Canada
  "amazon.ca": "Amazon",
  "ebay.ca": "eBay",
  "walmart.ca": "Walmart",
  "canadiantire.ca": "Canadian Tire",
  "costco.ca": "Costco",
  "bestbuy.ca": "Best Buy",
  "thebay.com": "Hudson's Bay",
  "homedepot.ca": "Home Depot",
  "lowes.ca": "Lowe's",
  "indigo.ca": "Indigo",
  "shoppersdrugmart.ca": "Shoppers Drug Mart",
};
function getRetailSiteInfo(url) {
  try {
    const hostname = new URL(url).hostname.replace(/^www\./, "");
    const name = RETAIL_SITE_NAMES[hostname];
    return name ? { name } : null;
  } catch {
    return null;
  }
}

// Stop words — mirrors background.js for consistent scoring
const STOP_WORDS = new Set([
  "a","an","the","and","or","but","in","on","at","to","for","of","with",
  "by","from","is","are","was","were","be","been","has","have","had",
  "that","this","it","its","says","said","will","would","could","can",
  "who","what","how","why","when","where","after","before","over","into",
  "about","than","their","they","he","she","his","her","new","more",
  "not","all","up","out","just","also","may","being","some","do","does",
]);

// Debounce wrapper — coalesces rapid init triggers into a single call
let initTimer = null;
function scheduleInit(delay = 0) {
  clearTimeout(initTimer);
  initTimer = setTimeout(() => init(), delay);
}

// Debounced enrichment — multiple search passes complete close together,
// so coalescing enrichment calls avoids redundant DOM scans.
let enrichTimer = null;
function scheduleEnrichment(delay = 150) {
  clearTimeout(enrichTimer);
  enrichTimer = setTimeout(() => {
    fetchYahooArticleData();
    fetchOgThumbnails();
  }, delay);
}

// Normalize URL for comparison — strips hash fragments and common tracking parameters
// to prevent re-init from analytics/consent URL manipulation.
function normalizeUrlForCompare(url) {
  try {
    const u = new URL(url);
    u.hash = "";
    // Remove common tracking/ephemeral params that don't change the page content
    for (const p of ["utm_source","utm_medium","utm_campaign","utm_content","utm_term",
      "fbclid","gclid","ref","source","via","_ga","mc_cid","mc_eid"]) {
      u.searchParams.delete(p);
    }
    return u.href;
  } catch {
    return url;
  }
}

// Build a favicon URL from a source name using Google's favicon service
function faviconUrl(source) {
  // Map common source names to their domains
  const domainMap = {
    "the independent": "independent.co.uk",
    "independent": "independent.co.uk",
    "theblast": "theblast.com",
    "the blast": "theblast.com",
    "usa today": "usatoday.com",
    "tmz": "tmz.com",
    "page six": "pagesix.com",
    "us weekly": "usweekly.com",
    "realtor.com": "realtor.com",
    "reuters": "reuters.com",
    "bloomberg": "bloomberg.com",
    "washington post": "washingtonpost.com",
    "new york times": "nytimes.com",
    "wall street journal": "wsj.com",
    "the hill": "thehill.com",
    "politico": "politico.com",
    "fortune": "fortune.com",
    "newsweek": "newsweek.com",
    "wired": "wired.com",
    "techcrunch": "techcrunch.com",
    "engadget": "engadget.com",
    "variety": "variety.com",
    "deadline": "deadline.com",
    "hollywood reporter": "hollywoodreporter.com",
    "rolling stone": "rollingstone.com",
    "nbc news": "nbcnews.com",
    "cbs news": "cbsnews.com",
    "abc news": "abcnews.go.com",
    "cnn": "cnn.com",
    "fox news": "foxnews.com",
    "the wrap": "thewrap.com",
    "huffpost": "huffpost.com",
    "business insider": "businessinsider.com",
    "the atlantic": "theatlantic.com",
    "ap news": "apnews.com",
    "associated press": "apnews.com",
    "people": "people.com",
    "vanity fair": "vanityfair.com",
    "ars technica": "arstechnica.com",
    "motley fool": "motleyfool.com",
    "yahoo": "yahoo.com",
    "yahoo news": "yahoo.com",
    "yahoo finance": "yahoo.com",
    "yahoo sports": "yahoo.com",
    "yahoo entertainment": "yahoo.com",
    "yahoo lifestyle": "yahoo.com",
    "yahoo tech": "yahoo.com",
    "yahoo video": "yahoo.com",
  };

  const key = source.toLowerCase().replace(/^the\s+/, "").trim();
  let domain = domainMap[key] || domainMap[source.toLowerCase().trim()];

  if (!domain) {
    // Try to guess: if source looks like a domain, use it directly
    if (source.includes(".")) {
      domain = source.toLowerCase().trim();
    } else {
      // Convert "Source Name" to "sourcename.com"
      domain = source.toLowerCase().replace(/[^a-z0-9]/g, "") + ".com";
    }
  }

  return `https://www.google.com/s2/favicons?domain=${domain}&sz=32`;
}

// Lightweight paywall re-check — runs in the target page context after a delay
// to catch lazy-loading paywalls (e.g., Piano/Tinypass, Vox Media) that inject
// overlays after the initial page render completes.
function recheckPaywall() {
  // --- Metered short-circuit ---
  // If the page is metered (meta tag OR visible "N of M free articles" counter)
  // and the article body is fully visible, return false so a lazy-loaded meter
  // banner doesn't flip the badge from Limited → Paywall.
  const rcIsContentVisible = () => {
    const body = document.querySelector('article, [role="article"], .article-body, .story-body, main');
    if (!body) return false;
    const ps = body.getElementsByTagName('p');
    let v = 0;
    for (let i = 0; i < ps.length && v <= 5; i++) {
      if (ps[i].offsetHeight > 0 && ps[i].textContent.length > 20) v++;
    }
    return v >= 4;
  };
  const rcMeta = (n) => {
    const el = document.querySelector(`meta[property="${n}"], meta[name="${n}"]`);
    return el ? (el.getAttribute("content") || "").trim() : "";
  };
  // Signal A: meta tag
  if (rcMeta("article:content_tier") === "metered" && rcIsContentVisible()) {
    return false;
  }
  // Signal B: visible "N of M free articles" counter text
  const rcMeterCandidates = document.querySelectorAll(
    '[class*="meter"], [class*="counter"], [class*="remaining"], ' +
    '[class*="paywall"], [class*="banner"], [class*="subscribe"], ' +
    '[class*="gate"], [class*="free-article"], [class*="article-count"], ' +
    '[data-testid*="meter"], [data-testid*="paywall"], ' +
    '[id*="meter"], [id*="paywall"], [role="status"]'
  );
  let rcMc = 0;
  for (const el of rcMeterCandidates) {
    if (++rcMc > 50) break;
    const text = el.textContent || "";
    if (text.length < 8 || text.length > 400) continue;
    if (/\b\d+\s+of\s+\d+\s+free\s+article/i.test(text) ||
        /\b\d+\s+free\s+article(s)?\s+(remaining|left)/i.test(text) ||
        /you\s+have\s+\d+\s+free/i.test(text)) {
      if (rcIsContentVisible()) return false;
    }
  }

  // JSON-LD structured data — most reliable publisher-declared signal
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const d = JSON.parse(script.textContent);
      // Explicitly free → trust it, don't override with CSS noise
      if (d.isAccessibleForFree === true || d.isAccessibleForFree === "true" || d.isAccessibleForFree === "True") {
        const parts = [].concat(d.hasPart || []);
        const anyPartLocked = parts.some(p => p.isAccessibleForFree === false || p.isAccessibleForFree === "False");
        if (!anyPartLocked) {
          // DOM override — check for visible paywall text before trusting "free" JSON-LD.
          // The Verge declares isAccessibleForFree: true but shows a scroll paywall.
          const oc2 = document.querySelectorAll('h2, h3, p');
          let rc = 0;
          for (const el of oc2) {
            if (++rc > 150) break;
            const text = el.textContent || "";
            if (text.length > 300 || text.length < 10) continue;
            if (el.offsetHeight <= 0) continue;
            if (/subscribe\s+to\s+(?:keep|continue)\s+reading/i.test(text) ||
                /continue\s+reading.*subscription/i.test(text)) {
              return true; // DOM overrides JSON-LD "free" declaration
            }
          }
          return false; // JSON-LD says free and DOM agrees
        }
      }
      // Paywalled schema — root isAccessibleForFree: false with hasPart.
      // Metered sites (WaPo) use this but still serve full content, so require
      // DOM corroboration: either truncated content (≤3 visible paras) or
      // hasPart cssSelector with explicit "paywall" naming + element in DOM.
      if (d.isAccessibleForFree === false || d.isAccessibleForFree === "False") {
        const parts = [].concat(d.hasPart || []);
        const hasLockedPart = parts.some(p => p.isAccessibleForFree === false || p.isAccessibleForFree === "False");
        if (hasLockedPart || parts.length === 0) {
          const body = document.querySelector('article, [role="article"], .article-body, .story-body, main');
          let vCount = 0;
          if (body) {
            const ps = body.getElementsByTagName('p');
            for (let i = 0; i < ps.length && vCount <= 3; i++) {
              if (ps[i].offsetHeight > 0 && ps[i].textContent.length > 20) vCount++;
            }
          }
          if (vCount <= 3) return true;
          // cssSelector keyword corroboration — overlay-style paywalls (Fortune).
          // When content isn't truncated but hasPart declares a locked section
          // whose cssSelector explicitly names a "paywall" element, trust the
          // combined JSON-LD + DOM signal. Metered sites (WaPo) use neutral
          // selectors like .meteredContent, not .paywall.
          const lockedParts = parts.filter(p =>
            p.isAccessibleForFree === false || p.isAccessibleForFree === "False");
          for (const part of lockedParts) {
            if (part.cssSelector && /paywall/i.test(part.cssSelector)) {
              if (document.querySelector(part.cssSelector)) return true;
            }
          }
        }
      }
      // Standalone hasPart check — trust directly when root flag is missing.
      if (d.isAccessibleForFree === undefined || d.isAccessibleForFree === null) {
        const parts = [].concat(d.hasPart || []);
        if (parts.some(p => p.isAccessibleForFree === false || p.isAccessibleForFree === "False")) {
          return true;
        }
      }
    } catch {}
  }
  const selectors = ['[class*="paywall"]','[id*="paywall"]','[data-paywall]',
    '[class*="paygated"]','.piano-offer','.tp-modal','.tp-backdrop',
    '#gateway-content','[class*="regwall"]','[class*="locked-content"]',
    '.leaky-paywall-message','.pw-overlay','.access-denied','.c-gate',
    '[data-testid*="paywall"]','.barrier-page',
    '.paywall-overlay','.paywall-modal','.paywall-gradient-overlay',
    '.subscription-proposition','.you-shall-not-pass',
    '.zephr-overlay','#zephr-overlay','.zephr-zone-footer'];
  for (const s of selectors) {
    const el = document.querySelector(s);
    if (!el || el.offsetHeight <= 50 || el.offsetWidth <= 50) continue;
    // Skip content wrappers (e.g., PMC "pmc-paywall") that contain the full article
    if ((s === '[class*="paywall"]' || s === '[id*="paywall"]') && el.textContent.length > 800) continue;
    return true;
  }
  // Piano-specific body class — indicates an active paywall modal
  if (document.body.classList.contains("tp-modal-open")) {
    return true;
  }
  // Zephr body overflow lock — paywall overlays often lock scrolling
  // (tp-modal-open already handled unconditionally above)
  if (document.body.style.overflow === "hidden") {
    const overlay = document.querySelector('.zephr-overlay, #zephr-overlay, .tp-modal');
    if (overlay && overlay.offsetHeight > 30) return true;
  }
  // Publisher database — safety net, but only when content looks truncated.
  // These sites publish occasional free articles; don't blindly override.
  const recheckHost = window.location.hostname.replace("www.", "");
  const KNOWN_PAYWALLED_RECHECK = new Set([
    "wsj.com","nytimes.com","ft.com","barrons.com",
    "bostonglobe.com","sfchronicle.com","theathletic.com","economist.com",
    "telegraph.co.uk","thetimes.co.uk",
  ]);
  if (KNOWN_PAYWALLED_RECHECK.has(recheckHost)) {
    const body = document.querySelector('article, [role="article"], .article-body, .story-body, main');
    let vCount = 0;
    if (body) {
      const ps = body.getElementsByTagName('p');
      for (let i = 0; i < ps.length && vCount <= 3; i++) {
        if (ps[i].offsetHeight > 0 && ps[i].textContent.length > 20) vCount++;
      }
    }
    if (vCount <= 3) return true;
  }
  // Text heuristic — catches inline and JS-injected paywalls
  // IMPORTANT: Do NOT use broad selectors like 'div, span' — on complex pages
  // they match thousands of elements, each requiring .textContent (full subtree walk)
  // and .offsetHeight (layout reflow), which can crash Chrome (EXC_BREAKPOINT).
  // Instead, target standard text elements + paywall-likely class patterns.
  const candidates = document.querySelectorAll(
    'h2, h3, p, [role="dialog"], [role="alertdialog"], ' +
    '[class*="paywall"], [class*="regwall"], [class*="piano"], ' +
    '[class*="locked-content"], [class*="meter-wall"], [class*="subscribe-wall"]'
  );
  let recheckCount = 0;
  for (const el of candidates) {
    if (++recheckCount > 200) break; // Safety cap
    const text = el.textContent || "";
    if (text.length > 500) continue;
    if (/subscribe\s+to\s+(?:keep|continue)\s+reading/i.test(text) && el.offsetHeight > 20) return true;
    if (/continue\s+reading.*subscription/i.test(text) && el.offsetHeight > 20) return true;
    if (/get\s+digital\s+access|unlock\s+(?:full\s+)?access|start\s+your\s+subscription/i.test(text) && el.offsetHeight > 30) return true;
  }
  return false;
}

// Paywall poll — injected into the page context when the article initially appears
// free. Checks for paywall overlays injected after page load (e.g., Zephr scroll-
// triggered paywalls on The Verge). Uses lightweight setInterval polling instead of
// MutationObserver to avoid high CPU on ad-heavy sites.
function watchForPaywall() {
  if (window.__yahooContentGuidePaywallWatcher) return;
  window.__yahooContentGuidePaywallWatcher = true;

  const PAYWALL_SELECTORS = [
    '.zephr-overlay', '#zephr-overlay', '.zephr-zone-footer',
    '.tp-modal', '.tp-backdrop', '.piano-offer',
    '[class*="paywall-overlay"]', '[class*="paywall-modal"]',
    '.poool-widget', '.leaky-paywall-message',
  ];
  const SEL_JOINED = PAYWALL_SELECTORS.join(', ');

  const tid = setInterval(() => {
    if (document.querySelector(SEL_JOINED)) {
      clearInterval(tid);
      window.__yahooContentGuidePaywallWatcher = false;
      chrome.runtime.sendMessage({ action: "paywallDetected" }).catch(() => {});
      return;
    }
    if (document.body.style.overflow === "hidden" &&
        document.querySelector('.zephr-overlay, #zephr-overlay, .tp-modal')) {
      clearInterval(tid);
      window.__yahooContentGuidePaywallWatcher = false;
      chrome.runtime.sendMessage({ action: "paywallDetected" }).catch(() => {});
    }
  }, 3000);

  setTimeout(() => { clearInterval(tid); window.__yahooContentGuidePaywallWatcher = false; }, 60000);
}

// Metadata extraction function — runs in the target page context via executeScript.
// Must be self-contained (no references to outer scope).
function extractPageMetadata() {
  function getMeta(name) {
    const el = document.querySelector(`meta[property="${name}"]`)
      || document.querySelector(`meta[name="${name}"]`);
    return el?.content?.trim() || "";
  }
  // Normalizes whatever date shape a platform gives us (Instagram's own
  // human-readable string, Reddit's ISO created-timestamp attribute) into a
  // consistent "Month D, YYYY" format for Scout's question. Falls back to
  // the raw string if it doesn't parse as a date at all, rather than
  // dropping it.
  function formatPostDate(raw) {
    if (!raw) return null;
    const d = new Date(raw);
    if (isNaN(d.getTime())) return raw;
    return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  }
  const h1Text = document.querySelector("h1")?.textContent?.trim();
  const hostname = window.location.hostname.replace("www.", "");

  const isSocialMedia = /^(x\.com|twitter\.com|threads\.net|bsky\.app)$/i.test(hostname);
  // Instagram is post-based but NOT in isSocialMedia's sharedUrl-seeking set —
  // Instagram famously doesn't allow clickable links in captions at all
  // ("link in bio" is the well-known workaround, confirmed live in this
  // exact post's own caption), so there's nothing for that logic to find.
  const isPostBased = /^(x\.com|twitter\.com|threads\.net|bsky\.app|linkedin\.com|medium\.com|mastodon\.social|reddit\.com|instagram\.com)$/i.test(hostname)
    || hostname.endsWith(".substack.com") || hostname === "substack.com";

  // Podcast platform detection — differentiate show listings from episodes
  const isPodcastPlatform = /^(open\.spotify\.com|podcasts\.apple\.com|overcast\.fm|pocketcasts\.com|castro\.fm|podbean\.com|podcast\.app)$/i.test(hostname);
  let isPodcastShow = false;
  let isPodcast = false;
  if (isPodcastPlatform) {
    const path = window.location.pathname;
    const search = window.location.search;
    // Episode pages — specific episode content
    const isEpisode = (hostname === "open.spotify.com" && path.startsWith("/episode/"))
      || (hostname === "podcasts.apple.com" && search.includes("i="))
      || (hostname === "overcast.fm" && /^\/\+[^/]+\/.+/.test(path))
      || (hostname === "pocketcasts.com" && /\/episodes\//.test(path))
      || (hostname === "podcast.app" && /-e\d+/.test(path))
      || (hostname === "podbean.com" && /\/e\//.test(path))
      || (hostname === "castro.fm" && /\/episode\//.test(path));
    // Show/listing pages — treat like feeds
    const isShow = !isEpisode && (
      (hostname === "open.spotify.com" && path.startsWith("/show/"))
      || (hostname === "podcasts.apple.com" && /\/podcast\//.test(path))
      || (hostname === "overcast.fm" && /^\/\+[^/]+\/?$/.test(path))
      || (hostname === "pocketcasts.com" && /\/podcasts\//.test(path))
      || (hostname === "podbean.com" && path.split("/").filter(Boolean).length <= 1)
      || (hostname === "podcast.app" && !/-e\d+/.test(path))
    );
    isPodcast = isEpisode;
    isPodcastShow = isShow;
  }

  // Video platform detection (YouTube/TikTok) — these pages have no generic
  // <article> body for the bodyExcerpt scan below, and on TikTok, no useful
  // og:title/og:description at all (confirmed live: both meta tags are
  // empty — all real data lives in TikTok's own Next.js hydration payload).
  // Captures creator, caption/hashtags, upload date, and engagement stats so
  // entity detection (Finance/Sports property tiles) and Scout get real
  // content instead of a bare page title.
  const isYouTube = /^(youtube\.com|m\.youtube\.com|youtu\.be)$/i.test(hostname);
  const isTikTok = hostname === "tiktok.com";
  const isVideoPost = isYouTube || isTikTok;
  let videoPlatform = null, videoCreator = "", videoUploadDate = null, videoHashtags = [], videoStats = null, videoCaption = "", videoDuration = null, videoTopics = [];

  if (isYouTube) {
    videoPlatform = "YouTube";
    // Match JSON-LD by @id against the current video ID — YouTube can have
    // MULTIPLE VideoObject blocks on the page at once (the current video
    // plus an autoplay/up-next candidate), confirmed live by watching a
    // video autoplay into the next one mid-scrape. Taking the first match
    // risked silently pulling the wrong video's metadata.
    let videoId = "";
    try {
      const u = new URL(window.location.href);
      videoId = u.searchParams.get("v") || (hostname === "youtu.be" ? u.pathname.slice(1) : "");
    } catch {}
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const d = JSON.parse(script.textContent);
        if (d["@type"] === "VideoObject" && (!videoId || (d["@id"] || "").includes(videoId))) {
          videoCaption = d.description || "";
          videoUploadDate = d.uploadDate || null;
          if (d.author) videoCreator = typeof d.author === "string" ? d.author : (d.author.name || "");
          // schema.org ISO 8601 duration (e.g. "PT19M56S") — confirmed live
          // on a real YouTube VideoObject block.
          if (d.duration) {
            const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(d.duration);
            if (m) videoDuration = (parseInt(m[1] || 0, 10) * 3600) + (parseInt(m[2] || 0, 10) * 60) + parseInt(m[3] || 0, 10);
          }
          const stats = {};
          for (const s of [].concat(d.interactionStatistic || [])) {
            const type = s.interactionType || "";
            if (/WatchAction/.test(type)) stats.views = parseInt(s.userInteractionCount, 10) || 0;
            if (/LikeAction/.test(type)) stats.likes = parseInt(s.userInteractionCount, 10) || 0;
          }
          if (Object.keys(stats).length) videoStats = stats;
          break;
        }
      } catch {}
    }
    if (!videoCreator) {
      videoCreator = document.querySelector('ytd-channel-name yt-formatted-string a, ytd-channel-name a, #owner #text a')?.textContent?.trim() || "";
    }
  } else if (isTikTok) {
    videoPlatform = "TikTok";
    // #__UNIVERSAL_DATA_FOR_REHYDRATION__ is TikTok's own React hydration
    // payload, confirmed live to hold everything meta tags and JSON-LD don't
    // (JSON-LD here is a thin ItemPage/BreadcrumbList with no video detail).
    // This is an internal, undocumented structure, not a published API —
    // it can change shape without notice, hence the DOM/URL fallbacks below.
    try {
      const el = document.getElementById("__UNIVERSAL_DATA_FOR_REHYDRATION__");
      const data = JSON.parse(el.textContent);
      const scope = data.__DEFAULT_SCOPE__ || {};
      const detailKey = Object.keys(scope).find((k) => k.includes("video-detail"));
      const item = scope[detailKey]?.itemInfo?.itemStruct;
      if (item) {
        videoCaption = item.desc || "";
        videoUploadDate = item.createTime ? new Date(parseInt(item.createTime, 10) * 1000).toISOString() : null;
        videoCreator = item.author?.nickname || item.author?.uniqueId || "";
        videoHashtags = (item.textExtra || []).filter((t) => t.hashtagName).map((t) => t.hashtagName);
        if (item.stats) {
          videoStats = {
            views: item.stats.playCount, likes: item.stats.diggCount,
            comments: item.stats.commentCount, shares: item.stats.shareCount,
          };
        }
        if (item.video?.duration) videoDuration = item.video.duration; // already plain seconds
        // TikTok's own related-search suggestions for this specific video —
        // confirmed live to be real, on-topic keywords (e.g. a video about
        // heat making animals aggressive surfaced "heat aggression",
        // "heat aggression science", "heat exhaustion") even when the
        // caption itself is short and hashtag-free. Better topic signal for
        // entity detection/Scout than the caption alone in that case.
        // NOTE: real comment text is NOT capturable here — confirmed live
        // that itemStruct.comments is always empty in this payload and no
        // comment-fetch network request fires until the user actually
        // clicks to open the comment panel (which needs its own, likely
        // session-gated, API call) — out of scope for passive extraction.
        if (Array.isArray(item.suggestedWords)) videoTopics = item.suggestedWords.filter(Boolean);
      }
    } catch {}
    // Fallbacks if the hydration payload is missing/reshaped: caption text
    // straight from the DOM, and creator parsed from the URL path itself
    // (/@username/video/id — a stable public contract, unlike CSS classes).
    if (!videoCaption) {
      videoCaption = document.querySelector('[data-e2e="browse-video-desc"], [data-e2e="video-desc"]')?.textContent?.trim() || "";
    }
    if (!videoCreator) {
      videoCreator = window.location.pathname.match(/^\/@([^/]+)/)?.[1] || "";
    }
    if (!videoHashtags.length) {
      videoHashtags = Array.from(document.querySelectorAll('a[href*="/tag/"]')).map((a) => a.textContent.replace(/^#/, ""));
    }
  }

  // Instagram post caption + real engagement stats — all from one already-
  // rendered meta tag, no extra fetch needed (unlike X/Twitter, which needs
  // a background.js round-trip). Confirmed live that og:description on a
  // real public post follows a consistent, parseable format straight from
  // Instagram's own server-side rendering: "267 likes, 7 comments -
  // itsnicethat on August 12, 2026: "<full caption>". " — likes/comments
  // count, author, date, and the complete caption text all in one place.
  // Real comment TEXT (not just the count) IS visibly rendered on the page,
  // but confirmed live it lives inside a Meta-internal `require()`-wrapped
  // BigPipe JSON blob (deeply nested, no stable field path, versioned/
  // changes often) rather than the DOM or a stable meta tag — same call as
  // TikTok/YouTube comments: too fragile to build against, not pursued.
  //
  // Placed here (alongside video-platform detection, before titleCandidates/
  // title/author are computed) rather than down near the Reddit/sharedUrl
  // block — a real bug shipped in v0.2.17 by declaring these with `let` down
  // there while `author` (computed here, unconditionally, well before that
  // point) already referenced instagramAuthor: a temporal-dead-zone
  // ReferenceError on every single page load, not just Instagram, since
  // `author`'s computation isn't gated behind any hostname check. Confirmed
  // live. Declaring these before anything that reads them is what actually
  // matters, not proximity to the Reddit block.
  let instagramCaption = "", instagramAuthor = "", instagramCommentCount = null, instagramDate = null;
  if (hostname === "instagram.com") {
    const ogDescRaw = document.querySelector('meta[property="og:description"]')?.content || "";
    // Date is now its own capturing group (was a discarded `.+?` — the regex
    // matched past it without keeping it) so Scout's question can include
    // "from <date>" instead of just author + caption.
    const m = /^[\d,]+\s+likes?,\s*([\d,]+)\s+comments?\s*-\s*(\S+)\s+on\s+(.+?):\s*"([\s\S]*)"\.?\s*$/.exec(ogDescRaw);
    if (m) {
      instagramCommentCount = parseInt(m[1].replace(/,/g, ""), 10) || 0;
      instagramAuthor = m[2];
      instagramDate = formatPostDate(m[3]);
      instagramCaption = m[4];
    } else if (ogDescRaw) {
      // Format changed or this is some other page shape — fall back to the
      // raw meta content rather than capturing nothing.
      instagramCaption = ogDescRaw;
    }
  }

  // Reddit post text/author/date — same "declare and populate before the
  // unconditional `author` line reads it" reasoning as the Instagram block
  // above. `redditPostText` itself has no such ordering constraint (nothing
  // upstream reads it), but author/date do, so all three are captured
  // together here rather than splitting Reddit's logic across two places.
  // `[slot="text-body"]` is confirmed live against a real post (r/whatisit)
  // to match current markup; `.usertext-body .md` remains as an
  // old.reddit.com fallback, not independently re-verified. author/
  // created-timestamp are documented, long-standing shreddit-post
  // attributes, not independently re-verified live for this specific use.
  let redditPostText = "", redditAuthor = "", redditDate = null;
  if (hostname === "reddit.com") {
    const el = document.querySelector('shreddit-post [slot="text-body"], [data-post-click-location="text-body"], .usertext-body .md');
    redditPostText = el?.textContent?.trim() || "";
    const postEl = document.querySelector("shreddit-post");
    redditAuthor = postEl?.getAttribute("author") || "";
    redditDate = formatPostDate(postEl?.getAttribute("created-timestamp"));
  }

  const titleCandidates = [
    h1Text, getMeta("og:title"), getMeta("twitter:title"), document.title,
  ].filter(Boolean);

  // og:description used for expanded search keywords only (not display title)
  const ogDesc = getMeta("og:description");

  let title = (h1Text && h1Text.length > 15)
    ? h1Text
    : titleCandidates.reduce((a, b) => (a.length >= b.length ? a : b), "") || document.title;
  if (isTikTok && videoCaption) {
    // TikTok has no <h1> and empty og:title/twitter:title (confirmed live) —
    // title would otherwise always resolve to the generic "TikTok - Make
    // Your Day" tab title. The caption's first line, with hashtags
    // stripped, is the closest thing TikTok has to a headline.
    const firstLine = videoCaption.split("\n")[0].replace(/\s*#\S+/g, "").trim();
    if (firstLine) title = firstLine.slice(0, 150);
  }
  if (instagramCaption) {
    // og:title/og:description both carry the caption prefixed with "<Name>
    // on Instagram:"/"<N> likes, <M> comments - ..." — too long and messy to
    // use as a display title directly (confirmed live). The caption's own
    // first line, same treatment as TikTok above, is the closest thing
    // Instagram has to a real headline.
    const firstLine = instagramCaption.split("\n")[0].trim();
    if (firstLine) title = firstLine.slice(0, 150);
  }
  // Detect original publisher on Yahoo-hosted syndicated articles.
  // og:site_name on finance.yahoo.com is "Yahoo Finance", not the real source.
  let source = "";
  const isYahooHost = /\.yahoo\.com$/i.test(hostname) || hostname === "yahoo.com";
  if (isYahooHost) {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const d = JSON.parse(script.textContent);
        const name = d.provider?.name || d.publisher?.name || "";
        if (name && !/yahoo/i.test(name)) { source = name; break; }
      } catch {}
    }
    if (!source) {
      const byline = document.querySelector('[class*="provider"]');
      if (byline) {
        const text = byline.textContent.trim();
        if (text && !/yahoo/i.test(text)) source = text;
      }
    }
  }
  if (!source) source = getMeta("og:site_name") || getMeta("publisher") || hostname;
  if (isVideoPost) source = videoPlatform; // overrides hostname fallback (e.g. "tiktok.com") with a clean platform name
  const author = getMeta("author") || getMeta("article:author")
    || document.querySelector('[rel="author"]')?.textContent?.trim()
    || (isVideoPost ? videoCreator : "") || instagramAuthor || redditAuthor || "";

  let sharedUrl = null;
  if (isSocialMedia) {
    const links = document.querySelectorAll('a[href*="t.co/"], a[href*="//"][role="link"]');
    for (const link of links) {
      const href = link.href || "";
      const text = link.textContent?.trim() || "";
      if (href.includes("x.com/") || href.includes("twitter.com/") || href.includes("t.co/")) {
        if (text.match(/^[\w.-]+\.\w{2,}/) && !text.includes("x.com") && !text.includes("twitter.com")) {
          sharedUrl = href;
          break;
        }
      }
      if (href && !href.includes("x.com") && !href.includes("twitter.com") && !href.includes("t.co")) {
        sharedUrl = href;
        break;
      }
    }
  }

  // Top/first comment — real signal for "what are people saying about this"
  // that a bare post/tweet alone doesn't carry. Reddit sorts top-level
  // comments by "Best" by default, so the first shreddit-comment in DOM
  // order is the top-sorted one. X/Twitter has no equivalent in its
  // no-auth syndication API (confirmed live: a direct query against
  // cdn.syndication.twimg.com/tweet-result only returns conversation_count,
  // no reply text at all) so this has to be a passive DOM read of the
  // tweet's own permalink page instead — replies render below the main
  // tweet there even logged out. Instagram/TikTok comment text were both
  // already investigated and ruled out (Instagram: buried in a
  // Meta-internal require()-wrapped BigPipe JSON blob with no stable
  // field path; TikTok: the hydration payload's comments field is always
  // empty and no comment-fetch request fires without a manual click) —
  // no code change here can fix either, so both stay empty.
  let topComment = "";
  if (hostname === "reddit.com") {
    const el = document.querySelector('shreddit-comment [slot="comment"], .commentarea .comment .usertext-body .md');
    topComment = el?.textContent?.trim() || "";
  } else if (hostname === "x.com" || hostname === "twitter.com") {
    // First article is the tweet itself; replies follow in display order.
    const articles = document.querySelectorAll('article[data-testid="tweet"], article');
    for (let i = 1; i < articles.length; i++) {
      const t = articles[i].querySelector('[data-testid="tweetText"]')?.textContent?.trim();
      if (t) { topComment = t; break; }
    }
  }

  let isPaywalled = false;
  let isMetered = false;

  // --- Step 0: Early metered check (runs before paywall detection) ---
  // Two signals route into isMetered — both require content visible to confirm
  // the user actually has access:
  //   A) `article:content_tier = "metered"` meta tag
  //   B) Visible "N of M free articles" counter text (Forbes, Time, etc.)
  // When set, the `if (isMetered) { ... } else { ... }` wrapper below skips the
  // entire paywall-detection block and the badge reads "Limited".
  function isContentVisible() {
    const body = document.querySelector('article, [role="article"], .article-body, .story-body, main');
    if (!body) return false;
    const ps = body.getElementsByTagName('p');
    let v = 0;
    for (let i = 0; i < ps.length && v <= 5; i++) {
      if (ps[i].offsetHeight > 0 && ps[i].textContent.length > 20) v++;
    }
    return v >= 4;
  }

  // Signal A: meta tag
  if (getMeta("article:content_tier") === "metered" && isContentVisible()) {
    isMetered = true;
  }

  // Signal B: visible "N of M free articles" counter text in likely meter banners.
  // Narrow selector set (50-element cap) avoids the Chrome-crash risk of scanning
  // p/span/div broadly (see comment around line 234-236 in recheckPaywall).
  if (!isMetered) {
    const meterCandidates = document.querySelectorAll(
      '[class*="meter"], [class*="counter"], [class*="remaining"], ' +
      '[class*="paywall"], [class*="banner"], [class*="subscribe"], ' +
      '[class*="gate"], [class*="free-article"], [class*="article-count"], ' +
      '[data-testid*="meter"], [data-testid*="paywall"], ' +
      '[id*="meter"], [id*="paywall"], [role="status"]'
    );
    let mc = 0;
    for (const el of meterCandidates) {
      if (++mc > 50) break;
      const text = el.textContent || "";
      if (text.length < 8 || text.length > 400) continue;
      if (/\b\d+\s+of\s+\d+\s+free\s+article/i.test(text) ||
          /\b\d+\s+free\s+article(s)?\s+(remaining|left)/i.test(text) ||
          /you\s+have\s+\d+\s+free/i.test(text)) {
        if (isContentVisible()) { isMetered = true; break; }
      }
    }
  }

  // --- Step 1: JSON-LD positive signal (isAccessibleForFree: true) ---
  // If structured data explicitly declares the content is free, trust it.
  // This runs FIRST to prevent false positives from CSS selectors that match
  // content wrappers (e.g., PMC/Variety uses class="pmc-paywall" on all articles,
  // including free ones). The delayed recheckPaywall() still runs at 3.5s as a
  // safety net for metered walls that appear after initial load.
  let isExplicitlyFree = false;
  let hasJsonLdSignal = false;
  let hasExplicitPaywallSchema = false;
  let paywallCssSelectors = [];
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const d = JSON.parse(script.textContent);
      if (d.isAccessibleForFree === true || d.isAccessibleForFree === "true" || d.isAccessibleForFree === "True") {
        const parts = [].concat(d.hasPart || []);
        const anyPartLocked = parts.some(p => p.isAccessibleForFree === false || p.isAccessibleForFree === "False");
        if (!anyPartLocked) {
          isExplicitlyFree = true;
        }
      } else if (d.isAccessibleForFree === false || d.isAccessibleForFree === "False") {
        hasJsonLdSignal = true;
        const parts = [].concat(d.hasPart || []);
        for (const part of parts) {
          if (part.isAccessibleForFree === false || part.isAccessibleForFree === "False") {
            hasExplicitPaywallSchema = true;
            if (part.cssSelector) paywallCssSelectors.push(part.cssSelector);
          }
        }
      }
      // Standalone hasPart — trust when root isAccessibleForFree is missing entirely.
      if (!isExplicitlyFree && !hasExplicitPaywallSchema) {
        const parts = [].concat(d.hasPart || []);
        for (const part of parts) {
          if (part.isAccessibleForFree === false || part.isAccessibleForFree === "False") {
            hasExplicitPaywallSchema = true;
            hasJsonLdSignal = true;
            isPaywalled = true;
            break;
          }
        }
      }
      if (isExplicitlyFree || hasJsonLdSignal) break;
    } catch {}
  }

  // If metered was confirmed at Step 0, skip remaining paywall detection — the
  // article is accessible and the "Limited" badge is already the correct state.
  if (isMetered) {
    // Jump past all paywall detection blocks
  } else {
  // --- Step 1b: DOM override — visible paywall text overrides "free" JSON-LD ---
  // Some publishers (The Verge) declare isAccessibleForFree: true but show a visible
  // scroll paywall. The DOM is ground truth. Only check narrow, unambiguous text
  // patterns to avoid false positives. Target h2/h3/p only.
  if (isExplicitlyFree) {
    const overrideCandidates = document.querySelectorAll('h2, h3, p');
    let oc = 0;
    for (const el of overrideCandidates) {
      if (++oc > 150) break;
      const text = el.textContent || "";
      if (text.length > 300 || text.length < 10) continue;
      if (el.offsetHeight <= 0) continue;
      if (/subscribe\s+to\s+(?:keep|continue)\s+reading/i.test(text) ||
          /continue\s+reading.*subscription/i.test(text)) {
        isExplicitlyFree = false;
        isPaywalled = true;
        break;
      }
    }
  }

  if (!isExplicitlyFree) {
    // --- Step 2: CSS selector detection — covers most paywall implementations ---
    // Note: .meteredContent removed — WaPo uses it as a layout wrapper on ALL articles
    // (class="meteredContent grid-center"), not as a paywall indicator.
    const pwSelectors = ['[class*="paywall"]','[id*="paywall"]','[data-paywall]',
      '[class*="paygated"]','.piano-offer','.tp-modal','.tp-backdrop',
      '#gateway-content','[class*="regwall"]','[class*="locked-content"]',
      '.leaky-paywall-message','.pw-overlay','.access-denied','.c-gate',
      '[data-testid*="paywall"]','.barrier-page',
      '.paywall-overlay','.paywall-modal','.paywall-gradient-overlay',
      '.subscription-proposition','.you-shall-not-pass',
      '.zephr-overlay','#zephr-overlay','.zephr-zone-footer'];
    for (const s of pwSelectors) {
      const el = document.querySelector(s);
      if (!el || el.offsetHeight <= 50 || el.offsetWidth <= 50) continue;
      if ((s === '[class*="paywall"]' || s === '[id*="paywall"]') && el.textContent.length > 800) continue;
      isPaywalled = true;
      break;
    }

    // --- Step 2b: Paywall provider infrastructure ---
    if (!isPaywalled) {
      const providerScripts = document.querySelectorAll(
        'script[src*="tinypass.com"], script[src*="piano.io"], ' +
        'script[src*="poool.fr"], script[src*="evolok.net"], ' +
        'script[src*="laterpay.net"], script[src*="pelcro.com"], ' +
        'script[src*="zephr.com"], script[src*="cdn.zephr"]'
      );
      if (providerScripts.length > 0) {
        const wall = document.querySelector(
          '.tp-modal, .tp-backdrop, .piano-offer, .poool-widget, ' +
          '[class*="paywall-overlay"], [class*="paywall-modal"], ' +
          '.zephr-overlay, #zephr-overlay, .zephr-zone-footer'
        );
        if (wall && wall.offsetHeight > 50) isPaywalled = true;
      }
    }

    // --- Step 3: Meta tag ---
    if (!isPaywalled) {
      const tier = getMeta("article:content_tier");
      if (tier === "locked") isPaywalled = true;
      else if (tier === "metered") isMetered = true;
    }
    if (!isPaywalled) {
      const access = getMeta("article:access");
      if (access === "locked" || access === "paid") isPaywalled = true;
    }

    // --- Step 4: JSON-LD negative signal — requires DOM corroboration ---
    // Many metered sites (WaPo) declare isAccessibleForFree: false with proper
    // hasPart schema but still serve the full article on first visit. Corroborate
    // via: (1) truncated content, or (2) hasPart cssSelector with explicit "paywall"
    // naming + element in DOM.
    if (!isPaywalled && hasExplicitPaywallSchema) {
      const articleBody = document.querySelector('article, [role="article"], .article-body, .story-body, main');
      let visibleCount = 0;
      if (articleBody) {
        const paras = articleBody.getElementsByTagName('p');
        for (let i = 0; i < paras.length && visibleCount <= 3; i++) {
          if (paras[i].offsetHeight > 0 && paras[i].textContent.length > 20) visibleCount++;
        }
      }
      if (visibleCount <= 3) {
        isPaywalled = true;
      } else {
        // cssSelector keyword corroboration — overlay-style paywalls (Fortune).
        for (const sel of paywallCssSelectors) {
          if (/paywall/i.test(sel) && document.querySelector(sel)) {
            isPaywalled = true;
            break;
          }
        }
      }
    }

    // --- Step 5: Text heuristic ---
    if (!isPaywalled) {
      const candidates = document.querySelectorAll(
        'h2, h3, p, [role="dialog"], [role="alertdialog"], ' +
        '[class*="paywall"], [class*="regwall"], [class*="piano"], ' +
        '[class*="locked-content"], [class*="meter-wall"], [class*="subscribe-wall"]'
      );
      let heuristicCount = 0;
      for (const el of candidates) {
        if (++heuristicCount > 200) break;
        const text = el.textContent || "";
        if (text.length > 500) continue;
        if (/subscribe\s+to\s+(?:keep|continue)\s+reading/i.test(text) && el.offsetHeight > 20) {
          isPaywalled = true; break;
        }
        if (/continue\s+reading.*with\s+a.*subscription/i.test(text) && el.offsetHeight > 20) {
          isPaywalled = true; break;
        }
        if (/continue\s+reading.*subscription/i.test(text) && el.offsetHeight > 20) {
          isPaywalled = true; break;
        }
        if (/get\s+digital\s+access|unlock\s+(?:full\s+)?access|start\s+your\s+subscription/i.test(text) && el.offsetHeight > 30) {
          isPaywalled = true; break;
        }
      }
    }

    // --- Step 6: Publisher database — only when content appears truncated ---
    // These sites are usually paywalled, but they do publish free articles.
    // Only flag as paywalled if the visible content is actually truncated (≤3 paragraphs),
    // matching the same corroboration logic used in Step 4 for JSON-LD negative signals.
    if (!isPaywalled) {
      const KNOWN_PAYWALLED = new Set([
        "wsj.com","nytimes.com","ft.com","barrons.com",
        "bostonglobe.com","sfchronicle.com","theathletic.com","economist.com",
        "telegraph.co.uk","thetimes.co.uk",
      ]);
      if (KNOWN_PAYWALLED.has(hostname)) {
        const articleBody = document.querySelector('article, [role="article"], .article-body, .story-body, main');
        let visibleCount = 0;
        if (articleBody) {
          const paras = articleBody.getElementsByTagName('p');
          for (let i = 0; i < paras.length && visibleCount <= 3; i++) {
            if (paras[i].offsetHeight > 0 && paras[i].textContent.length > 20) visibleCount++;
          }
        }
        if (visibleCount <= 3) isPaywalled = true;
      }
    }
  }
  } // end of "if !isMetered" paywall detection block

  // Best-effort comment count from the source page. commentCountFound tracks
  // whether any method actually matched something (vs. just defaulting to 0
  // because nothing was found) — a genuine "0 Comments" reading is just as
  // valid a baseline for the "more conversation on Yahoo" comparison as a
  // positive one, but only if we're sure it's real and not an absent count
  // silently read as zero. See sourceCommentCountConfirmed below.
  let commentCount = 0;
  let commentCountFound = false;
  // Instagram's og:description-derived count (see above) is a real,
  // structured server-rendered number — takes priority over the generic
  // best-effort scans below rather than risking one of them latching onto
  // some unrelated number elsewhere on the page.
  if (instagramCommentCount != null) {
    commentCount = instagramCommentCount;
    commentCountFound = true;
  }
  // Check JSON-LD commentCount / interactionStatistic
  if (!commentCountFound) {
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const d = JSON.parse(script.textContent);
      if (d.commentCount != null) { commentCount = parseInt(d.commentCount, 10) || 0; commentCountFound = true; break; }
      const stats = [].concat(d.interactionStatistic || []);
      for (const s of stats) {
        if (/comment/i.test(s.interactionType?.["@type"] || s.interactionType || "")) {
          commentCount = parseInt(s.userInteractionCount, 10) || 0;
          commentCountFound = true;
          break;
        }
      }
      if (commentCountFound) break;
    } catch {}
  }
  }
  // Fallback: look for visible comment count elements in the DOM
  if (!commentCountFound) {
    const selectors = ['[data-comment-count]', '.comment-count', '#comment-count',
      '[class*="comment"] [class*="count"]', 'a[href*="comments"] .count'];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) {
        const raw = el.dataset.commentCount || el.textContent || "";
        if (/\d/.test(raw)) {
          commentCount = parseInt(raw.replace(/[^0-9]/g, ""), 10) || 0;
          commentCountFound = true;
          break;
        }
      }
    }
  }
  // Last resort: look for "N comments" text patterns near comment sections
  // Also look for standalone numbers next to comment icons (e.g., WaPo "💬 2,048")
  if (!commentCountFound) {
    // Broad selector set: links, buttons, aria-labels, and elements with "comment" in class
    const els = document.querySelectorAll(
      'a[href*="comment"], [class*="comment"] a, .comments-link, ' +
      '[aria-label*="comment"], [aria-label*="Comment"], ' +
      'button[data-qa*="comment"], [class*="comment"] button, ' +
      '[class*="comment"][class*="count"], [class*="comment"][class*="number"]'
    );
    for (const el of els) {
      // Check aria-label first (e.g., aria-label="2,048 comments")
      const label = el.getAttribute("aria-label") || "";
      const labelMatch = label.match(/([\d,]+)\s*comments?/i);
      if (labelMatch) { commentCount = parseInt(labelMatch[1].replace(/,/g, ""), 10) || 0; commentCountFound = true; break; }
      const text = (el.textContent || "").trim();
      // Match "2,048 comments" or "2048 comments" (with optional comma separators)
      const m = text.match(/([\d,]+)\s*comments?/i);
      if (m) { commentCount = parseInt(m[1].replace(/,/g, ""), 10) || 0; commentCountFound = true; break; }
      // Match standalone number like "2,048" (comment icon links with just the count)
      const numOnly = text.replace(/[^\d,]/g, "").match(/^([\d,]+)$/);
      if (numOnly && parseInt(numOnly[1].replace(/,/g, ""), 10) > 0) {
        commentCount = parseInt(numOnly[1].replace(/,/g, ""), 10); commentCountFound = true; break;
      }
    }
  }

  // Podcast metadata extraction — show name + guest/host names from JSON-LD and description
  let podcastShowName = "";
  let podcastGuests = [];
  if (isPodcast) {
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const d = JSON.parse(script.textContent);
        if (d["@type"] === "PodcastEpisode" || d["@type"] === "Episode") {
          podcastShowName = d.partOfSeries?.name || "";
          // Extract people from JSON-LD (actor, contributor, creator)
          for (const role of ["actor", "contributor", "creator"]) {
            for (const p of [].concat(d[role] || [])) {
              if (p.name) podcastGuests.push(p.name);
            }
          }
          break;
        }
        if (d["@type"] === "PodcastSeries") {
          podcastShowName = d.name || "";
          break;
        }
      } catch {}
    }
    if (!podcastShowName) podcastShowName = getMeta("og:site_name") || "";

    // Extract guest/host names from episode description using common patterns
    // "with John Smith", "featuring Jane Doe", "ft. Bob Jones", "guest: Alice"
    const descText = ogDesc || getMeta("description") || "";
    if (descText) {
      const namePatterns = [
        /\b(?:with|featuring|feat\.?|ft\.?|guest:?|hosted by|host:?|joined by)\s+([A-Z][a-z]+ (?:[A-Z]\. )?[A-Z][a-z]+)/g,
      ];
      for (const pat of namePatterns) {
        let m;
        while ((m = pat.exec(descText)) !== null) {
          if (m[1] && !podcastGuests.includes(m[1])) podcastGuests.push(m[1]);
        }
      }
    }
  }

  // Body excerpt for property-tile entity detection (Finance/Sports). Reuses
  // the same article-body selector as the paywall isContentVisible() check
  // above — no new DOM traversal, just one more querySelector on an element
  // we're already locating. Capped so downstream regex work stays trivial
  // and the runtime.sendMessage payload stays small.
  //
  // Deliberately collects text from semantic prose elements (p/li/blockquote/
  // headings) rather than a flat articleBody.innerText read. Real editorial
  // copy is almost always in these tags; in-article ad units (AdThrive,
  // Taboola, native ad widgets, etc.) render their "Sponsored by <brand>" /
  // "Learn More" labels in div/span/button markup that this naturally
  // excludes. A found-a-real-ad case: an "SPONSORED BY ADOBE" native ad
  // block got read as body text and matched Adobe's ticker — "sponsor" is
  // deliberately in YE_FINANCE_CONTEXT_PHRASES for genuine sponsorship
  // reporting, so the ad's own boilerplate satisfied that gate. Filtering
  // at the source (which DOM nodes we read) is more robust than trying to
  // make the context-phrase list smart enough to tell real coverage of a
  // sponsorship apart from an ad unit that says the word "sponsored".
  const YE_AD_BLOCK_RE = /\b(sponsored\s*(content|by)|advertisement|promoted\s*content|paid\s*content|adchoices)\b/i;
  const YE_AD_CONTAINER_SELECTOR = '[aria-label*="advertisement" i], [aria-label*="sponsored" i], [class*="sponsor" i], [class*="advert" i], [class*="promoted" i], [id*="taboola" i], [id*="outbrain" i], [id*="div-gpt-ad"]';
  // Platform-specific captures (video caption / Reddit selftext / Instagram
  // caption) are checked BEFORE the generic article/main scan below, not
  // after — confirmed live that Instagram's own page has a `<main>` wrapper
  // that the generic scan happily matches, pulling a stray unrelated string
  // ("modem.works" — a suggested-account link, near enough) off the page
  // instead of leaving bodyExcerpt empty. The old `if (isVideoPost &&
  // !bodyExcerpt)`-style fallbacks only fired when the generic scan found
  // NOTHING, which silently loses to any such false-positive match. On a
  // page we've already identified as video/Reddit/Instagram, that specific
  // capture is always the authoritative content — the generic scan should
  // only run as a last resort for platforms with no dedicated extraction.
  let bodyExcerpt = "";
  if (isVideoPost && videoCaption) {
    bodyExcerpt = videoCaption.slice(0, 2500);
  } else if (redditPostText) {
    bodyExcerpt = redditPostText.slice(0, 2500);
  } else if (instagramCaption) {
    bodyExcerpt = instagramCaption.slice(0, 2500);
  } else {
    try {
      const articleBody = document.querySelector('article, [role="article"], .article-body, .story-body, main');
      if (articleBody) {
        const blocks = articleBody.querySelectorAll('p, li, blockquote, h2, h3, h4');
        const kept = [];
        let total = 0;
        for (const block of blocks) {
          const t = (block.innerText || "").trim();
          if (!t || YE_AD_BLOCK_RE.test(t)) continue;
          if (block.closest(YE_AD_CONTAINER_SELECTOR)) continue;
          kept.push(t);
          total += t.length;
          if (total >= 2500) break;
        }
        bodyExcerpt = kept.join(" ").slice(0, 2500);
      }
    } catch {}
  }

  const description = (isVideoPost && videoCaption) ? videoCaption : (redditPostText || instagramCaption || ogDesc || "");

  // X/Twitter's post date comes later, from enrichSocialPostMetadata's async
  // syndication-API fetch (background.js) — it can't be read passively here.
  const postDate = instagramDate || redditDate || null;

  return { title, titleCandidates, description, bodyExcerpt, url: window.location.href, source, author, isPaywalled, isMetered, sharedUrl, isSocialMedia, isPostBased, isPodcast, isPodcastShow, podcastShowName: podcastShowName || null, podcastGuests, commentCount, commentCountFound, isVideoPost, videoPlatform, videoCreator, videoUploadDate, videoHashtags, videoStats, videoDuration, videoTopics, postDate, topComment };
}

// Enriches a Social/Post-mode metadata object in place with real content a
// passive DOM read can't reliably get, via background.js's fetch helpers.
// Two independent enrichments, either or both may apply to the same post:
//
// 1. Real tweet text (X/Twitter only, so far) — confirmed live that a
//    tweet's own DOM classes are heavily obfuscated/dynamic and calling
//    Twitter's public syndication API from the tweet's own page gets
//    CORS-blocked, so this has to go through background.js instead (see
//    fetchTweetData there). Overwrites the thin passive title/description
//    with the real tweet text when available.
//
// 2. Shared-link prioritization — a post that's just sharing a link (see
//    sharedUrl in extractPageMetadata) is usually "about" that link more
//    than it's about itself, so the linked page's real title makes for a
//    much better search query / Scout question than generic tweet/post
//    text. Reuses fetchLinkPreviewMeta via the existing getLinkPreviewData
//    helper (same one already used for Scout's own link-preview cards) —
//    no new fetch code, just a new caller. The post's OWN text is kept as
//    supplementary description rather than discarded outright, since a
//    poster's own commentary can carry real signal too (e.g. "wild that
//    $NVDA did this" quoting a chart) — folds both into entity detection.
// Same normalization as extractPageMetadata's own formatPostDate (that one
// runs injected into the page and can't be shared across the boundary) —
// used here for X/Twitter's createdAt, which only arrives via this async
// syndication-API fetch, not the passive DOM read.
function formatPostDate(raw) {
  if (!raw) return null;
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw;
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
}

// Takes at least the first `minParagraphs` paragraphs (split on blank
// lines) rather than a flat character slice, which was landing mid-sentence
// on longer captions. Falls back to a flat slice when the text has no
// paragraph breaks at all (typical for shorter Reddit/X posts) — there's
// nothing more to include either way in that case.
function firstParagraphs(text, minParagraphs, maxLen) {
  if (!text) return "";
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  if (paragraphs.length <= 1) return text.slice(0, maxLen);
  return paragraphs.slice(0, minParagraphs).join("\n\n").slice(0, maxLen);
}

async function enrichSocialPostMetadata(metadata, pageUrl) {
  try {
    const host = new URL(pageUrl).hostname.replace("www.", "");
    if (host === "x.com" || host === "twitter.com") {
      const tweetIdMatch = pageUrl.match(/\/status\/(\d+)/);
      if (tweetIdMatch) {
        const tweet = await chrome.runtime.sendMessage({ action: "fetchTweetData", tweetId: tweetIdMatch[1] });
        if (tweet?.text) {
          metadata.description = tweet.text;
          metadata.bodyExcerpt = tweet.text.slice(0, 2500);
          metadata.title = tweet.text.split("\n")[0].slice(0, 150);
          if (!metadata.author && tweet.authorName) metadata.author = tweet.authorName;
          if (tweet.createdAt) metadata.postDate = formatPostDate(tweet.createdAt);
        }
      }
    }
    // Instagram: the passive DOM read in extractPageMetadata() trusts
    // document.querySelector('meta[property="og:description"]'), but Iain
    // caught this going stale when navigating between reels/posts within
    // Instagram's own app (clicked from one reel into another via "More
    // posts from..."; the URL bar updated correctly and our poll-based
    // re-init did fire, but the meta tag itself still described the PREVIOUS
    // post — Instagram's client-side router evidently doesn't rewrite <head>
    // meta tags on an in-app route change, only on a real top-level load).
    // Fixed the same way X's real tweet text is fetched: an independent
    // background.js request for the CURRENT tab's own URL, which always
    // gets Instagram's real server-rendered response for that exact URL,
    // regardless of what the client-rendered DOM currently shows. Reuses
    // fetchLinkPreviewMeta via the existing getLinkPreviewData helper — same
    // one already used for shared-link posts — rather than new fetch code.
    if (host === "instagram.com") {
      const preview = await getLinkPreviewData(pageUrl);
      if (preview?.description) {
        const m = /^[\d,]+\s+likes?,\s*([\d,]+)\s+comments?\s*-\s*(\S+)\s+on\s+(.+?):\s*"([\s\S]*)"\.?\s*$/.exec(preview.description);
        if (m) {
          const freshCaption = m[4];
          metadata.author = m[2] || metadata.author;
          metadata.postDate = formatPostDate(m[3]) || metadata.postDate;
          metadata.description = freshCaption;
          metadata.bodyExcerpt = freshCaption.slice(0, 2500);
          const firstLine = freshCaption.split("\n")[0].trim();
          if (firstLine) metadata.title = firstLine.slice(0, 150);
        }
      }
    }
  } catch {}

  if (metadata.sharedUrl) {
    try {
      const preview = await getLinkPreviewData(metadata.sharedUrl);
      if (preview?.title) {
        const ownText = metadata.description || "";
        metadata.title = preview.title;
        metadata.description = [preview.description, ownText].filter(Boolean).join(" — ");
        metadata.bodyExcerpt = metadata.description.slice(0, 2500);
      }
    } catch {}
  }
}

async function init() {
  // Each init gets a unique ID. If a newer init starts, stale callbacks bail out.
  const thisInit = ++initId;

  // A real init() pass means we're (re)analyzing the top-level document —
  // any in-progress TikTok feed-video tracking from a previous pass is now
  // stale (see currentTikTokFeedVideoUrl above), whether that's because the
  // user navigated away from TikTok entirely or because something forced a
  // fresh init() while still on the feed root (the isTikTokFeedRoot fallback
  // below handles that case's display; this just clears the guards so a
  // later renderTikTokFeedVideo() call doesn't dedupe against a video from
  // an unrelated earlier session).
  currentTikTokFeedVideoUrl = null;
  lastTikTokFeedAwemeId = null;

  // Same staleness problem as the TikTok guards above, for buildScoutQuestion's
  // video-specific phrasing: currentVideoContext was only ever cleared by the
  // main article-flow branch re-setting it, so any early-return branch (retail,
  // blocked, feed, Google Workspace) left a PREVIOUS page's video context
  // sitting there — surfaced concretely by giving retail pages their own Scout
  // entry point, which would otherwise have inherited "this YouTube video"
  // phrasing from whatever video the user was on before navigating to a
  // product page. Reset unconditionally here; the video-post branch re-sets
  // it later in this same function when applicable.
  currentVideoContext = null;
  currentPostContext = null;

  // Detach the current URL's scout DOM before wiping so it can be
  // reattached if the user returns to this URL (e.g. after clicking a
  // source link that opened a new tab).
  stashScoutDomForUrl(currentUrl);

  // Reset UI
  contentEl.innerHTML = `
    <div class="status loading" id="status">
      <div class="spinner"></div>
      <span>Analyzing page...</span>
    </div>
  `;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (thisInit !== initId) return; // Superseded by newer init

  const blockedUrl = !tab?.id
    || tab.url?.startsWith("chrome://")
    || tab.url?.startsWith("chrome-extension://")
    || tab.url?.includes("chromewebstore.google.com")
    || tab.url?.includes("chrome.google.com/webstore");
  if (blockedUrl) {
    // Track this tab/URL even though we're not analyzing it as an article —
    // otherwise currentUrl keeps pointing at whatever the last REAL article
    // was, and later switching back to THIS tab makes onActivated's
    // same-URL check think that stale article URL is still what's on
    // screen, silently no-op-ing instead of refreshing (the "tabs aren't
    // independent" bug: a blocked tab's content leaks into unrelated tabs).
    if (tab?.id) { currentTabId = tab.id; currentUrl = tab.url || ""; }
    showTrendingFallback(thisInit);
    return;
  }

  // Google Workspace apps (Docs/Sheets/Slides/Drive/Gmail/Calendar/Meet/etc.)
  // — the user is clearly working, not reading, so skip analysis entirely
  // and offer something more useful than "click an article to get started."
  let isGoogleWorkspace = false;
  try {
    const host = new URL(tab.url).hostname;
    isGoogleWorkspace = /^(docs|sheets|slides|drive|mail|calendar|meet|forms|sites|keep|chat)\.google\.com$/i.test(host);
  } catch {}
  if (isGoogleWorkspace) {
    currentTabId = tab.id;
    currentUrl = tab.url;
    showDistractionMessage();
    return;
  }

  // Retail/e-commerce site (see RETAIL_SITE_NAMES) — computed once here and
  // reused below. Exempted from the feed/homepage/search-page rejection
  // right below (a retail homepage should still get ticker + company news,
  // not "click on an article to get started") and from the title-quality
  // gate later (an order/cart page's title doesn't need to look article-like).
  const retailSite = getRetailSiteInfo(tab.url);

  // Detect feeds, search pages, and homepages — these aren't individual articles
  if (!retailSite) {
    try {
      const pageUrl = new URL(tab.url);
      const host = pageUrl.hostname.replace("www.", "");
      const path = pageUrl.pathname;

      // Search result pages
      const isSearchPage = (
        host === "scout.yahoo.com" ||
        host === "search.yahoo.com" || host === "news.search.yahoo.com" || host === "video.search.yahoo.com" ||
        (host === "google.com" && path.startsWith("/search")) ||
        (host === "bing.com" && path.startsWith("/search")) ||
        (host === "duckduckgo.com") ||
        (host === "search.brave.com")
      );

      // Any site's root path is a homepage/feed, not an individual article
      const isRootHomepage = (path === "/" || path === "");

      // Feed-specific paths on aggregator or social sites (e.g., /feed, /home)
      const feedHosts = ["yahoo.com", "reddit.com", "news.google.com", "msn.com",
        "facebook.com", "linkedin.com", "x.com", "twitter.com", "substack.com",
        "medium.com", "threads.net", "bsky.app"];
      // TikTok's "For You"/Following feeds (/foryou, /following) never carry a
      // per-video URL for a real init() to analyze — the in-view video is
      // tracked separately by injected/tiktok-feed-watcher.js's
      // tiktokFeedVideoChanged message (see renderTikTokFeedVideo). This is a
      // defensive fallback for the rare case init() runs anyway while on the
      // feed root (e.g. the manual refresh button, a settings toggle that
      // forces re-init) — without it, extractPageMetadata would fall back to
      // whatever generic/stale video happens to be first in the DOM, which is
      // the exact "stuck on the first video" bug this feature fixes.
      const isTikTokFeedRoot = host === "tiktok.com" && (path === "/foryou" || path === "/following");
      const isFeedPath = (feedHosts.includes(host) && (path === "/feed" || path === "/home")) || isTikTokFeedRoot;

      // Podcast show/listing pages — treat like feeds (episode pages continue to search)
      let isPodShowPage = false;
      if (/^(open\.spotify\.com|podcasts\.apple\.com|overcast\.fm|pocketcasts\.com|castro\.fm|podbean\.com|podcast\.app)$/i.test(host)) {
        const isEpisodeUrl = (host === "open.spotify.com" && path.startsWith("/episode/"))
          || (host === "podcasts.apple.com" && pageUrl.search.includes("i="))
          || (host === "overcast.fm" && /^\/\+[^/]+\/.+/.test(path))
          || (host === "pocketcasts.com" && /\/episodes\//.test(path))
          || (host === "podcast.app" && /-e\d+/.test(path))
          || (host === "podbean.com" && /\/e\//.test(path))
          || (host === "castro.fm" && /\/episode\//.test(path));
        isPodShowPage = !isEpisodeUrl && !isRootHomepage;
      }

      if (isSearchPage || isRootHomepage || isFeedPath || isPodShowPage) {
        // Same reasoning as the blockedUrl branch above — track this tab/URL
        // even though it's a feed/search/homepage, not an article, so a
        // later tab switch back to it doesn't get mistaken for "nothing
        // changed" against a stale currentUrl from the last real article.
        currentTabId = tab.id;
        currentUrl = tab.url;
        if (isPodShowPage) {
          showFeedMessage(false, true);
        } else {
          const postHosts = ["reddit.com", "linkedin.com", "x.com", "twitter.com", "facebook.com", "threads.net", "bsky.app", "substack.com", "medium.com"];
          showFeedMessage(postHosts.includes(host));
        }
        return;
      }
    } catch {}
  }

  currentTabId = tab.id;
  currentUrl = tab.url;

  // If the tab is still loading, wait for it to complete
  if (tab.status === "loading") {
    await new Promise((resolve) => {
      const onUpdated = (tabId, info) => {
        if (tabId === tab.id && info.status === "complete") {
          chrome.tabs.onUpdated.removeListener(onUpdated);
          resolve();
        }
      };
      chrome.tabs.onUpdated.addListener(onUpdated);
      setTimeout(() => { chrome.tabs.onUpdated.removeListener(onUpdated); resolve(); }, 5000);
    });
    if (thisInit !== initId) return;
  }

  // Extract metadata directly via executeScript — no dependency on content script
  // message listener being registered. This is much more reliable than sendMessage.
  let metadata;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: extractPageMetadata,
    });
    metadata = results?.[0]?.result;
  } catch {
    showStatus("no-results", "Could not read this page. Try refreshing.");
    return;
  }
  if (thisInit !== initId) return;

  // Social/Post mode enrichment — the passive DOM capture extractPageMetadata
  // just did is unreliable on these sites (a tweet's real text isn't
  // reliably in the DOM at all; a shared-link post is usually "about" the
  // link, not itself). Needs its own async round-trip through background.js
  // (real tweet text requires calling Twitter's syndication API, which is
  // CORS-blocked from the tweet's own page — confirmed live — so it can only
  // be fetched from the extension's background context, not inside
  // extractPageMetadata itself). Runs before the title-quality gate below so
  // an enriched title/description can still pass it.
  if (metadata && (metadata.isPostBased || metadata.isSocialMedia)) {
    await enrichSocialPostMetadata(metadata, tab.url);
    if (thisInit !== initId) return;
  }

  // Remove loading status
  document.getElementById("status")?.remove();

  // Retail/e-commerce site — skip the "this is an article" treatment (info
  // card, paywall check, title-quality gate, full content search) entirely.
  // Property tiles still run (independent detection, already reliable here)
  // alongside a simple company-news search. Checked before the title-length
  // gate below since an order/cart page's title doesn't need to look
  // article-like for this path.
  if (retailSite) {
    loadPropertyTiles(metadata?.title || "", metadata?.description || "", metadata?.bodyExcerpt || "");
    // Scout entry point scoped to the page's own title (the product on a
    // real product page) rather than the company-news search below —
    // retail pages previously had no Scout access at all. Own small card
    // since there's no .article-info here (skipped by this branch on
    // purpose) for showScoutTopBar to attach to by default.
    if (metadata?.title) {
      const scoutCard = document.createElement("div");
      scoutCard.className = "feed-message-card compact";
      scoutCard.innerHTML = `<p class="feed-message-sub">Have a question about this?</p>`;
      contentEl.appendChild(scoutCard);
      showScoutTopBar(metadata.title, tab.url, scoutCard);
    }
    showRetailCompanyNews(retailSite.name);
    return;
  }

  if (!metadata?.title || metadata.title.length < 5) {
    showStatus("no-results", "No article detected on this page.");
    return;
  }

  // Store source page comment count for later comparison
  sourceCommentCount = metadata.commentCount || 0;
  sourceCommentCountConfirmed = !!metadata.commentCountFound;

  // Cache this article for the new-tab/start-page view's "last visited
  // article" card (see showTrendingFallback) — a simple link back to
  // whatever real article the user was just reading, not tied to whether a
  // Finance/Sports entity happened to be detected in it.
  try {
    chrome.storage.local.set({
      lastVisitedArticle: { title: metadata.title, url: tab.url, source: metadata.source || "", timestamp: Date.now() },
    });
  } catch {}

  // Show article info card with inline paywall badge
  showArticleInfo(metadata);

  // Cache video context (if any) for buildScoutQuestion — mirrors the
  // currentCleanTitle module-state pattern so the later showScoutTopBar
  // call sites that only have a cached title still get richer context.
  currentVideoContext = metadata.isVideoPost
    ? { platform: metadata.videoPlatform, creator: metadata.videoCreator, hashtags: metadata.videoHashtags, topics: metadata.videoTopics }
    : null;

  // Same idea for Social/Post mode (Reddit/X/Instagram/etc.): buildScoutQuestion
  // previously only had the caption's first-line "title" + the page URL to work
  // with — real gap flagged directly by Iain testing a real Instagram post,
  // where Scout's own answer showed it had nothing but the URL to go on. author/
  // bodyExcerpt/commentCount are already captured by extractPageMetadata (and,
  // for X/Twitter, by enrichSocialPostMetadata's syndication-API fetch above) —
  // this just threads them through to the actual Scout query.
  currentPostContext = metadata.isPostBased
    ? {
        platform: metadata.source || "",
        author: metadata.author || "",
        date: metadata.postDate || null,
        excerpt: firstParagraphs(metadata.bodyExcerpt || metadata.description || "", 2, 1200),
        firstComment: metadata.topComment ? metadata.topComment.slice(0, 300) : "",
      }
    : null;

  // If this URL had a Scout overview when we last left it, reattach it
  // and skip the Yahoo-results / ScoutTopBar flow. Streaming writes (if
  // any were in flight) continued against the detached node while away.
  if (restoreScoutDomForUrl(tab.url)) {
    return;
  }

  // Delayed paywall re-check — catches lazy-loading paywalls (e.g., Piano/Tinypass)
  // that inject overlays seconds after the initial page render.
  if (!metadata.isPaywalled && tab.id) {
    setTimeout(async () => {
      if (thisInit !== initId) return;
      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: recheckPaywall,
        });
        const badge = document.querySelector(".paywall-badge.checking, .paywall-badge.limited");
        // Preserve Limited — initial detection confirmed metered + content visible.
        // A later .paywall-classed element on a metered site is typically the
        // subscription CTA, not a content gate, so don't upgrade Limited → Paywall.
        const isLimited = badge && badge.classList.contains("limited");
        if (results?.[0]?.result && !isLimited) {
          // Recheck confirmed paywall — upgrade checking → locked
          if (badge) {
            badge.className = "paywall-badge locked";
            badge.textContent = "Paywall";
          }
          syncSectionFreeBadges();
        } else if (badge && badge.classList.contains("checking")) {
          // Only checking → free; limited stays limited
          badge.className = "paywall-badge free";
        }
      } catch {
        const badge = document.querySelector(".paywall-badge.checking");
        if (badge) badge.className = "paywall-badge free";
      }
    }, 3500);

    // Inject poll watcher for scroll-triggered paywalls (e.g., Zephr on The Verge).
    chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: watchForPaywall,
    }).catch(() => {});
  } else if (!metadata.isPaywalled) {
    const badge = document.querySelector(".paywall-badge.checking");
    if (badge) badge.className = "paywall-badge free";
  }

  searchYahooForMetadata(metadata, thisInit, currentUrl);
}

// Search Yahoo for a given metadata object and render results/property tiles/
// Scout wiring — shared by init() (top-level document analysis) and
// renderTikTokFeedVideo() (in-view feed video, see the tiktokFeedVideoChanged
// handler below). Pulled out of init() so both paths stay in sync instead of
// maintaining two copies of the same search/render pipeline.
//
// pageUrl is passed explicitly rather than read off the module-level
// currentUrl — init() passes currentUrl (the real tab URL, correct there),
// but renderTikTokFeedVideo() must NOT touch currentUrl (see
// currentTikTokFeedVideoUrl above for why) and passes its own per-video
// synthetic URL here instead, so Scout's question/dedup logic below still
// gets a URL that actually identifies the video being shown.
function searchYahooForMetadata(metadata, thisInit, pageUrl) {
  // Search Yahoo
  appendLoading("Searching Yahoo News...");

  // For podcast episodes, add guest/host names to title candidates for broader search
  const searchCandidates = [...(metadata.titleCandidates || [])];
  if (metadata.isPodcast && metadata.podcastGuests?.length) {
    const guestQuery = metadata.podcastGuests.slice(0, 3).join(" ") + " " + (metadata.podcastShowName || "");
    searchCandidates.push(guestQuery.trim());
  }

  chrome.runtime.sendMessage(
    { action: "searchYahoo", title: metadata.title, titleCandidates: searchCandidates, source: metadata.source },
    (response) => {
      if (thisInit !== initId) return; // Superseded
      removeLoading();

      if (chrome.runtime.lastError || response?.error) {
        appendStatus("no-results", "Search failed. Try the search bar below.");
        showSearchBar(metadata.title);
        showScoutTopBar(metadata.title, pageUrl);
        return;
      }

      if (response.isKnownPartner) {
        updateArticlePartnerInfo(response.source);
      }

      if (response.results && response.results.length > 0) {
        showResults(response.results, response.currentSource, pageUrl, response.videoResults);
      } else {
        appendStatus("no-results", "No matches found on Yahoo News");
      }

      showSearchBar(response.cleanTitle, response.searchUrl);
      showScoutTopBar(response.cleanTitle, pageUrl);

      // Fetch comment counts + thumbnails asynchronously after cards render
      scheduleEnrichment();

      // Per-property tiles (Finance now) — keyed on detected article entities.
      loadPropertyTiles(metadata.title, metadata.description, metadata.bodyExcerpt);

      // Shared dedup Set for all subsequent search passes.
      // Includes the current page URL so progressive passes never show
      // "go deeper" links back to the article you're already reading.
      const existingUrls = new Set(
        (response.results || []).map((r) => r.url.split("?")[0].split(";")[0])
      );
      if (pageUrl) {
        try {
          const u = new URL(pageUrl);
          existingUrls.add((u.hostname + u.pathname).replace(/\/$/, ""));
          // Also add the simple split form for consistent matching
          existingUrls.add(pageUrl.split("?")[0].split(";")[0]);
        } catch {
          existingUrls.add(pageUrl.split("?")[0].split(";")[0]);
        }
      }

      // --- Yahoo-only search pass (site:yahoo.com) ---
      // Always run: finds syndicated Yahoo copies that organic ranking missed.
      // The shared existingUrls dedup Set prevents duplicate cards.
      if (response.cleanTitle) {
        startYahooOnlySearch(response.cleanTitle, existingUrls, thisInit, metadata.title);
      }

      // --- Pass 2: Expanded search using description keywords ---
      // Runs after initial results, adds to Related on Yahoo + Other Results progressively.
      // When Pass 1 found nothing, relax query requirements for broader coverage.
      const hasPass1Results = response.results && response.results.length > 0;
      if (metadata.description) {
        let descKeywords = buildExpandedQuery(metadata.description, metadata.title);
        if (!descKeywords && !hasPass1Results) {
          // Fallback: include title words too, lower threshold to 1 keyword
          const allWords = metadata.description.toLowerCase()
            .replace(/[^\w\s'-]/g, " ").split(/\s+/)
            .map((w) => w.replace(/'s$/, ""))
            .filter((w) => w.length > 3);
          const common = new Set(["this","that","their","they","have","been","will","would","could","from","with","also","more","about","said","says","were","into","just"]);
          const unique = [...new Set(allWords)].filter((w) => !common.has(w));
          const fallback = unique.sort((a, b) => b.length - a.length).slice(0, 6);
          descKeywords = fallback.length >= 1 ? fallback.join(" ") : null;
        }
        if (descKeywords) {
          startExpandedSearch(descKeywords, existingUrls, thisInit, metadata.title);
        }
      }
    }
  );
}

// Build an expanded search query from the description, excluding words already in the title
function buildExpandedQuery(description, title) {
  const titleWords = new Set(
    title.toLowerCase().replace(/[^\w\s]/g, " ").split(/\s+/)
      .map((w) => w.replace(/'s$/, ""))
      .filter((w) => w.length > 2)
  );
  const descWords = description.toLowerCase().replace(/[^\w\s'-]/g, " ").split(/\s+/)
    .map((w) => w.replace(/'s$/, ""))
    .filter((w) => w.length > 3 && !titleWords.has(w));
  // Remove very common words
  const common = new Set(["this","that","their","they","have","been","will","would","could","from","with","also","more","about","said","says","were","into","just"]);
  const unique = [...new Set(descWords)].filter((w) => !common.has(w));
  // Take the 6 longest/most distinctive words
  const keywords = unique.sort((a, b) => b.length - a.length).slice(0, 6);
  return keywords.length >= 2 ? keywords.join(" ") : null;
}

// Lightweight client-side relevance scoring — mirrors background.js scoreRelevance.
// Used to re-score Pass 2 results against the original title for Go Deeper promotion.
function scoreAgainstTitle(resultTitle, titleKeywords) {
  if (!resultTitle) return "none";
  const words = resultTitle.toLowerCase()
    .replace(/[^\w\s'-]/g, " ").split(/\s+/)
    .map((w) => w.replace(/'s$/, ""))
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
  if (words.length === 0) return "none";
  const matches = words.filter((w) => titleKeywords.has(w)).length;
  const ratio = matches / words.length;
  if (matches >= 3 && ratio >= 0.5) return "high";
  if (matches >= 2 && ratio >= 0.6) return "high";
  // Coverage of original keywords — helps when original title is concise
  if (matches >= 3) {
    const uniqueMatched = new Set(words.filter((w) => titleKeywords.has(w)));
    if (uniqueMatched.size >= 3 && uniqueMatched.size / titleKeywords.size >= 0.4) return "high";
  }
  if (matches >= 1 && words.some((w) => w.length > 4 && titleKeywords.has(w))) return "related";
  return "none";
}

function startExpandedSearch(query, existingUrls, forInit, originalTitle) {
  // Remove premature "No matches" — secondary search is still in progress
  contentEl.querySelector(".status.no-results")?.remove();

  // Show "finding more content" spinner
  const expandingEl = document.createElement("div");
  expandingEl.className = "status loading expanding-status";
  expandingEl.innerHTML = `<div class="spinner"></div><span>Finding more content...</span>`;
  contentEl.appendChild(expandingEl);

  // Build title keyword set for re-scoring Pass 2 results (with stop word filtering)
  const titleKeywords = new Set(
    (originalTitle || "").toLowerCase()
      .replace(/[^\w\s'-]/g, " ").split(/\s+/)
      .map((w) => w.replace(/'s$/, ""))
      .filter((w) => w.length > 2 && !STOP_WORDS.has(w))
  );

  chrome.runtime.sendMessage(
    { action: "expandedSearch", query },
    (response) => {
      expandingEl?.remove();
      if (forInit !== initId) return;
      if (chrome.runtime.lastError || !response?.results?.length) {
        // If all searches are done and nothing was found, show final "no matches"
        if (!contentEl.querySelector(".status.loading") && !contentEl.querySelector(".result-item")) {
          appendStatus("no-results", "No matches found on Yahoo News");
        }
        return;
      }

      // Filter to truly new results not already shown
      const newResults = response.results.filter((r) => {
        const clean = r.url.split("?")[0].split(";")[0];
        if (existingUrls.has(clean)) return false;
        // Also check hostname+pathname form (catches www vs non-www, current URL, etc.)
        try {
          const u = new URL(r.url);
          const hp = (u.hostname + u.pathname).replace(/\/$/, "");
          if (existingUrls.has(hp)) return false;
          existingUrls.add(hp);
        } catch {}
        existingUrls.add(clean);
        return true; // Keep ALL results, including viaYahoo
      });
      if (newResults.length === 0) return;

      // Clear "No matches" message if Pass 2 found results
      const noMatchEl = contentEl.querySelector(".status.no-results");
      if (noMatchEl) noMatchEl.remove();

      // Re-score Yahoo results against original title to promote high-relevance
      // ones to Go Deeper instead of always routing to Related.
      const promoteToGoDeeper = [];
      const routeToRelated = [];
      const newOther = [];

      for (const r of newResults) {
        if (!r.viaYahoo) {
          newOther.push(r);
        } else if (scoreAgainstTitle(r.title, titleKeywords) === "high") {
          promoteToGoDeeper.push(r);
        } else {
          routeToRelated.push(r);
        }
      }

      if (promoteToGoDeeper.length > 0) appendToGoDeeper(promoteToGoDeeper);
      if (routeToRelated.length > 0) appendToRelatedOnYahoo(routeToRelated);
      if (newOther.length > 0) appendToOtherResults(newOther);

      // Fetch thumbnails/comments for new results (debounced)
      scheduleEnrichment();
    }
  );
}

function startYahooOnlySearch(query, existingUrls, forInit, originalTitle) {
  // Remove premature "No matches" — secondary search is still in progress
  contentEl.querySelector(".status.no-results")?.remove();

  const searchingEl = document.createElement("div");
  searchingEl.className = "status loading yahoo-only-status";
  searchingEl.innerHTML = `<div class="spinner"></div><span>Searching Yahoo directly...</span>`;
  contentEl.appendChild(searchingEl);

  const titleKeywords = new Set(
    (originalTitle || "").toLowerCase()
      .replace(/[^\w\s'-]/g, " ").split(/\s+/)
      .map((w) => w.replace(/'s$/, ""))
      .filter((w) => w.length > 2 && !STOP_WORDS.has(w))
  );

  chrome.runtime.sendMessage(
    { action: "yahooOnlySearch", query },
    (response) => {
      searchingEl?.remove();
      if (forInit !== initId) return;
      if (chrome.runtime.lastError || !response?.results?.length) {
        // If all searches are done and nothing was found, show final "no matches"
        if (!contentEl.querySelector(".status.loading") && !contentEl.querySelector(".result-item")) {
          appendStatus("no-results", "No matches found on Yahoo News");
        }
        return;
      }

      const newResults = response.results.filter((r) => {
        const clean = r.url.split("?")[0].split(";")[0];
        if (existingUrls.has(clean)) return false;
        // Also check hostname+pathname form (catches www vs non-www, etc.)
        try {
          const u = new URL(r.url);
          const hp = (u.hostname + u.pathname).replace(/\/$/, "");
          if (existingUrls.has(hp)) return false;
          existingUrls.add(hp);
        } catch {}
        existingUrls.add(clean); // Mutates shared Set for downstream dedup
        return true;
      });
      if (newResults.length === 0) return;

      const noMatchEl = contentEl.querySelector(".status.no-results");
      if (noMatchEl) noMatchEl.remove();

      const promoteToGoDeeper = [];
      const routeToRelated = [];
      for (const r of newResults) {
        if (scoreAgainstTitle(r.title, titleKeywords) === "high") {
          promoteToGoDeeper.push(r);
        } else {
          routeToRelated.push(r);
        }
      }

      if (promoteToGoDeeper.length > 0) appendToGoDeeper(promoteToGoDeeper);
      if (routeToRelated.length > 0) appendToRelatedOnYahoo(routeToRelated);

      scheduleEnrichment(); // Debounced — consolidates with other search pass enrichments
    }
  );
}

function appendToGoDeeper(results) {
  // Find existing "Go deeper on Yahoo" section
  let section = null;
  for (const h3 of contentEl.querySelectorAll('.results h3')) {
    if (h3.textContent.includes('Go deeper on Yahoo') || h3.textContent.includes('Go Deeper on Yahoo')) {
      section = h3.parentElement;
      break;
    }
  }

  if (section) {
    for (const r of results) section.appendChild(buildResultCard(r, checkSourceMatch(r.source, r.title)));
  } else {
    // Create new "Go deeper on Yahoo" section, insert at top (before Related/Other)
    const newSection = document.createElement("div");
    newSection.className = "results";
    newSection.innerHTML = `<h3>Go Deeper on Yahoo</h3>`;
    for (const r of results) newSection.appendChild(buildResultCard(r, checkSourceMatch(r.source, r.title)));

    // Insert before Related on Yahoo, or before Other Results, or at end
    let insertPoint = null;
    for (const h3 of contentEl.querySelectorAll('.results h3, .accordion-header')) {
      const text = h3.textContent;
      if (text.includes('Related on Yahoo') || text.includes('Other results')) {
        insertPoint = h3.closest('.results') || h3.closest('.accordion') || h3.parentElement;
        break;
      }
    }
    if (insertPoint) {
      contentEl.insertBefore(newSection, insertPoint);
    } else {
      contentEl.appendChild(newSection);
    }
  }
  syncSectionFreeBadges();
}

function appendToRelatedOnYahoo(results) {
  // Try to find existing "Related on Yahoo" section
  let section = null;
  for (const h3 of contentEl.querySelectorAll('.results h3')) {
    if (h3.textContent.includes('Related on Yahoo')) {
      section = h3.parentElement;
      break;
    }
  }
  if (!section) {
    for (const summary of contentEl.querySelectorAll('.accordion-header')) {
      if (summary.textContent.includes('Related on Yahoo')) {
        section = summary.closest('.accordion');
        break;
      }
    }
  }

  if (section) {
    const body = section.querySelector('.accordion-body') || section;
    for (const r of results) body.appendChild(buildResultCard(r, false));
    const countEl = section.querySelector('.accordion-count');
    if (countEl) {
      countEl.textContent = parseInt(countEl.textContent, 10) + results.length;
    }
  } else {
    // Create new "Related on Yahoo" section, insert before Other Results
    const newSection = document.createElement("div");
    newSection.className = "results";
    newSection.innerHTML = `<h3>Related on Yahoo</h3>`;
    for (const r of results) newSection.appendChild(buildResultCard(r, false));

    let insertPoint = null;
    for (const h3 of contentEl.querySelectorAll('.results h3')) {
      if (h3.textContent.includes('Other results')) { insertPoint = h3.parentElement; break; }
    }
    if (insertPoint) {
      contentEl.insertBefore(newSection, insertPoint);
    } else {
      contentEl.appendChild(newSection);
    }
  }
  syncSectionFreeBadges();
}

function appendToOtherResults(results) {
  let articlesContainer = contentEl.querySelector('[data-tab-content="articles"]');
  let pillCount = contentEl.querySelector('.pill-tab[data-tab="articles"] .pill-count');

  if (articlesContainer) {
    for (const r of results) articlesContainer.appendChild(buildResultCard(r, false));
    if (pillCount) {
      pillCount.textContent = parseInt(pillCount.textContent, 10) + results.length;
    }
  } else {
    const section = document.createElement("div");
    section.className = "results";
    section.innerHTML = `<h3>Other results</h3>`;
    for (const r of results) section.appendChild(buildResultCard(r, false));
    contentEl.appendChild(section);
  }
}

// --- UI helpers ---

function showStatus(type, text) {
  const el = document.getElementById("status");
  if (el) {
    el.className = `status ${type}`;
    el.innerHTML = `<span>${text}</span>`;
  }
}

// Start-page fallback — on chrome://newtab and similar where no page can be
// analyzed, show a welcome card and the top-10 Yahoo trending articles.
function showTrendingFallback(thisInit) {
  contentEl.innerHTML = "";

  // Scout card — its own card, not sharing space with any other content.
  const scoutCard = document.createElement("div");
  scoutCard.className = "feed-message-card compact";
  scoutCard.innerHTML = `
    <p class="feed-message-text">We all have to start somewhere.</p>
    <p class="feed-message-sub">Ask Scout anything, or see what's trending below.</p>
  `;
  contentEl.appendChild(scoutCard);
  showScoutTopBar("", "", scoutCard);

  // Last-visited article — a simple link back to whatever real article the
  // user was just reading (see the cache write in init()), shown only here
  // on the start page. Deliberately NOT the full Finance/Sports property
  // tile that used to live here: jumping between several different articles
  // made a persistent rich tile feel disconnected from "what am I looking
  // at right now." No-ops silently if there's no recent-enough cached visit.
  try {
    chrome.storage.local.get(["lastVisitedArticle"], (result) => {
      if (thisInit !== initId) return;
      const cached = result?.lastVisitedArticle;
      if (!cached || Date.now() - cached.timestamp >= LAST_VISITED_ARTICLE_TTL_MS) return;
      try {
        const section = document.createElement("div");
        section.className = "results";
        section.innerHTML = `<h3>Continue Reading</h3>`;
        section.appendChild(buildResultCard({
          title: cached.title,
          url: cached.url,
          source: cached.source,
          viaYahoo: /(^|\.)yahoo\.com$/i.test(new URL(cached.url).hostname),
        }, false));
        // Anchor right after the Scout card rather than appendChild — this
        // callback resolves asynchronously, after the tab bar below has
        // already been synchronously appended, so a plain appendChild would
        // land it at the very bottom instead of up near Scout.
        scoutCard.insertAdjacentElement("afterend", section);
        scheduleEnrichment();
      } catch {}
    });
  } catch {}

  // News / Sports / Finance segmented control — collapses what used to be
  // three permanently-stacked cards (a lot of scroll for one screen) into
  // one paginated area. All three tabs' content is fetched together and
  // rendered up front; switching tabs is just a visibility toggle, no
  // re-fetch. News is the default tab.
  const tabBar = document.createElement("div");
  tabBar.className = "trending-tabs";
  const TAB_DEFS = [
    { key: "news", label: "News" },
    { key: "sports", label: "Sports" },
    { key: "finance", label: "Finance" },
  ];
  const tabButtons = {};
  for (const { key, label } of TAB_DEFS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "trending-tab" + (key === "news" ? " active" : "");
    btn.textContent = label;
    btn.addEventListener("click", () => selectTrendingTab(key));
    tabBar.appendChild(btn);
    tabButtons[key] = btn;
  }
  contentEl.appendChild(tabBar);

  const panels = {};
  for (const { key } of TAB_DEFS) {
    const panel = document.createElement("div");
    panel.className = "trending-panel";
    if (key !== "news") panel.hidden = true;
    contentEl.appendChild(panel);
    panels[key] = panel;
  }

  function selectTrendingTab(key) {
    for (const k of Object.keys(panels)) {
      panels[k].hidden = k !== key;
      tabButtons[k].classList.toggle("active", k === key);
    }
  }

  // News tab: the general Top 10 Trending list (Y100), unfiltered.
  const newsSection = document.createElement("div");
  newsSection.className = "results";
  const headerLink = `<a class="trending-link" href="https://www.yahoo.com/trending/?fr=konchYSG&fr2=konchYSGP" target="_blank" rel="noopener">See the full list</a>`;
  newsSection.innerHTML = `<h3>Top 10 Trending${headerLink}</h3>`;
  panels.news.appendChild(newsSection);

  // Sports tab: game highlights, then up to 5 articles from the Sports API's
  // own trending/editorial feed (fetchTrendingSportsNews) — a dedicated
  // search, not a filter over the News tab's Y100 feed.
  const gamesTiles = document.createElement("div");
  gamesTiles.className = "trending-games-tiles";
  panels.sports.appendChild(gamesTiles);
  const sportsArticles = document.createElement("div");
  sportsArticles.className = "results trending-tab-articles";
  panels.sports.appendChild(sportsArticles);

  // Finance tab: top 3 stocks as a compact list (deliberately no
  // range/market-cap/link — just symbol, price, trend, see
  // renderFinanceCompactRow), then up to 5 articles from the Finance API's
  // own per-symbol news search (fetchTrendingFinance) — a dedicated search,
  // not a filter over the News tab's Y100 feed.
  const stocksList = document.createElement("div");
  stocksList.className = "trending-stocks-list";
  panels.finance.appendChild(stocksList);
  const financeArticles = document.createElement("div");
  financeArticles.className = "results trending-tab-articles";
  panels.finance.appendChild(financeArticles);

  appendLoading("Loading trending...");

  chrome.runtime.sendMessage({ action: "fetchTrending" }, (response) => {
    if (thisInit !== initId) return;
    removeLoading();

    const results = response?.results || [];
    const stocks = response?.stocks || [];
    const games = response?.games || [];
    const sportsNews = response?.sportsNews || [];
    const financeNews = response?.financeNews || [];

    // --- News tab --- (real thumbnails come straight from the Y100 payload
    // — see parseYahooTrending — so no enrichment pass needed here)
    if (results.length === 0) {
      const empty = document.createElement("div");
      empty.className = "status empty";
      empty.innerHTML = `<span>Couldn't load trending right now.</span>`;
      newsSection.appendChild(empty);
    } else {
      for (const r of results.slice(0, 10)) newsSection.appendChild(buildResultCard(r, false));
    }

    // --- Sports tab ---
    for (const g of games) gamesTiles.appendChild(renderSportsTile(g));
    for (const r of sportsNews) sportsArticles.appendChild(buildResultCard(r, false));
    if (!games.length && !sportsNews.length) {
      const empty = document.createElement("div");
      empty.className = "status empty";
      empty.innerHTML = `<span>Nothing trending in Sports right now.</span>`;
      panels.sports.appendChild(empty);
    }

    // --- Finance tab ---
    for (const fin of stocks) stocksList.appendChild(renderFinanceCompactRow(fin));
    for (const r of financeNews) financeArticles.appendChild(buildResultCard(r, false));
    if (!stocks.length && !financeNews.length) {
      const empty = document.createElement("div");
      empty.className = "status empty";
      empty.innerHTML = `<span>Nothing trending in Finance right now.</span>`;
      panels.finance.appendChild(empty);
    }

    // Sports/Finance article cards (unlike the News tab's) have no baked-in
    // thumbnail, so trigger the same CaaS/NCP enrichment pass the normal
    // article flow uses to fill in real ones + comment counts.
    if (sportsNews.length || financeNews.length) scheduleEnrichment();
  });

  // Generic home-mode search bar — links to main search/scout pages without query
  showSearchBar("", null, { homeMode: true });
}

// Retail/e-commerce fallback (see RETAIL_SITE_NAMES / getRetailSiteInfo).
// Same two groupings as the normal article flow, minus the Go Deeper/
// Related split (there's no "current article" on an order/cart/account page
// to source-match against, so viaYahoo results are just one "<Company> on
// Yahoo" tier) — "Other results" (non-Yahoo articles + videos, pill tabs) is
// the exact same shared section used elsewhere. Explicitly clears
// pageSource/pageTitle so the NCP enrichment pass's source-match "promote to
// Go Deeper" logic (which compares against those) can't fire on stale data
// left over from a previous page.
function showRetailCompanyNews(companyName) {
  pageSource = "";
  pageTitle = "";
  appendLoading(`Searching Yahoo for ${companyName} news...`);
  chrome.runtime.sendMessage(
    { action: "searchYahoo", title: companyName, titleCandidates: [], source: companyName },
    (response) => {
      removeLoading();
      if (chrome.runtime.lastError || response?.error) {
        appendStatus("no-results", `No recent ${companyName} news found.`);
        return;
      }

      // viaYahoo-priority sort (no current-article source-match here, unlike
      // showResults()) then dedupe near-identical titles the same way.
      function sortScore(r) {
        if (r.viaYahoo && /^yahoo$/i.test((r.source || "").trim())) return 1;
        if (r.viaYahoo) return 2;
        return 3;
      }
      const sorted = [...(response.results || [])].sort((a, b) => sortScore(a) - sortScore(b));
      const deduped = dedupeResultsByTitle(sorted);

      const onYahoo = deduped.filter((r) => r.viaYahoo);
      const otherResults = deduped.filter((r) => !r.viaYahoo);
      const videos = filterStandaloneVideos(response.videoResults, deduped);

      if (!onYahoo.length && !otherResults.length && !videos.length) {
        appendStatus("no-results", `No recent ${companyName} news found.`);
        return;
      }

      if (onYahoo.length) {
        contentEl.appendChild(renderOnYahooSection(companyName, onYahoo));
      }
      const otherSection = renderOtherResultsSection(otherResults, videos, onYahoo.length === 0);
      if (otherSection) contentEl.appendChild(otherSection);

      scheduleEnrichment();
    }
  );
}

function showFeedMessage(isPostBased = false, isPodcastShow = false) {
  contentEl.innerHTML = "";
  const card = document.createElement("div");
  card.className = "feed-message-card";
  if (isPodcastShow) {
    card.innerHTML = `
      <p class="feed-message-text">It looks like you're on a podcast show page.</p>
      <p class="feed-message-sub">Click on an episode to get started.</p>
    `;
  } else {
    const item = isPostBased ? "a post" : "an article";
    card.innerHTML = `
      <p class="feed-message-text">It looks like you're on a feed or home page.</p>
      <p class="feed-message-sub">Click on ${item} to get started.</p>
    `;
  }
  contentEl.appendChild(card);
}

// Google Workspace pages (see isGoogleWorkspace in init()) — the user is
// working, not reading, so offer a quick break instead of the usual
// "click an article" message.
//
// This used to iframe Yahoo's own Puzzmo game-runner endpoint directly
// (https://d3ck8t5474n1b5.cloudfront.net/?yahooEmbedClient=1 — the same
// CloudFront-hosted "just the game, no site chrome" URL yahoo.com's own
// Mini Crossword page iframes). dnr_rules.json rule id 3 stripped its
// `frame-ancestors` CSP so Chrome would allow the frame at all — that part
// worked, but the iframe itself rendered as a permanently blank white box.
//
// Root cause (reverse-engineered from the runner's own JS, fetched from
// that CloudFront URL as assets/index-*.js): before rendering anything
// into #game-render-target, the runner requires a postMessage handshake
// with its parent (child fires READY -> parent replies READY_DATA with
// host/theme config -> child fires READY_GAME_LOADED; yahoo.com's own
// bundle implements exactly this). Both directions of that handshake are
// gated on the *parent's origin* matching
//   /^https:\/\/([a-z0-9-]+\.)*(yahoo|ouryahoo)\.com$/  or  http://localhost
// (checked via `location.ancestorOrigins[0]` / `document.referrer` against
// an allowlist baked into the runner's bundle). A side panel's parent
// origin is `chrome-extension://<id>`, which can never match that
// allowlist — this isn't an HTTP header DNR can strip, it's a native
// browser property reflecting the iframe's real ancestry, so no DNR rule
// or postMessage code on our side can satisfy it. Confirmed live: the
// exact same iframe URL loaded as a bare top-level page (no yahoo.com
// parent at all) also stays blank with zero follow-up network requests —
// the runner never gets past its own gate — while the same URL embedded
// on the real yahoo.com/games/play/mini-crossword/ page renders fine.
//
// So unlike Scout (SCOUT_MAINWORLD.md), this isn't fixable by widening a
// DNR rule — the block is an application-level origin check in code we
// don't control. Link out to the real page instead of iframing it.
function showDistractionMessage() {
  contentEl.innerHTML = "";
  const card = document.createElement("div");
  card.className = "feed-message-card distraction-card";
  card.innerHTML = `
    <p class="feed-message-text">Hey, looks like you're busy working on something.</p>
    <p class="feed-message-sub">Want a distraction? Why not play a word game?</p>
    <button class="distraction-game-open-btn" type="button">Play Yahoo Mini Crossword &#8599;</button>
  `;
  card.querySelector(".distraction-game-open-btn").addEventListener("click", async () => {
    const url = "https://www.yahoo.com/games/play/mini-crossword/?fr=konchYSG&fr2=konchYSGP";
    try {
      await chrome.tabs.create({ url });
    } catch (err) {
      console.error("[YE] chrome.tabs.create failed for Mini Crossword:", err);
      // Last-ditch fallback: try window.open (works in side panel context
      // via user-gesture inheritance from the click that triggered this).
      window.open(url, "_blank");
    }
  });
  contentEl.appendChild(card);
}

function showArticleInfo(metadata) {
  const div = document.createElement("div");
  div.className = "article-info";

  const label = metadata.isPodcast ? "Current episode"
    : metadata.isVideoPost ? "Current video"
    : metadata.isPostBased ? "Current post"
    : "Current article";

  // If already detected as paywalled, show immediately. Otherwise start in
  // "checking" state (opacity: 0) — the 3.5s recheckPaywall reveals the badge.
  // Detection itself (isPaywalled/isMetered, the recheck below, the Free
  // badges on Go Deeper/Related section headers) runs unconditionally either
  // way — this setting only controls whether the badge renders at all.
  //
  // Video posts (YouTube/TikTok) never get this badge, regardless of the
  // setting — "Free"/"Limited"/"Paywall" is a subscription-content concept
  // that doesn't map onto a video platform page. Confirmed live against real
  // YouTube/TikTok video pages that the paywall-detection CSS selectors
  // (e.g. [class*="subscribe"], [class*="gate"]) don't false-positive there
  // either (isPaywalled/isMetered both resolved false), so only the badge
  // render needs suppressing — detection itself is left alone.
  const paywallBadge = (!scoutSettings.showPaywallBadge || metadata.isVideoPost) ? "" : metadata.isPaywalled
    ? `<span class="paywall-badge locked">Paywall</span>`
    : metadata.isMetered
    ? `<span class="paywall-badge limited">Limited</span>`
    : `<span class="paywall-badge checking">Free</span>`;

  // For podcasts, show the show name as the source if available
  const displaySource = metadata.isPodcast && metadata.podcastShowName
    ? metadata.podcastShowName : metadata.source;

  const favicon = `<img class="source-favicon" src="${faviconUrl(displaySource)}" alt="" width="12" height="12" data-favicon>`;

  // Preview of what actually gets sent to Scout for Social/Post-mode pages \u2014
  // Iain asked for this directly after a round of Instagram testing where the
  // only way to tell what content had really been captured was to open
  // Scout's full answer and read its own restated question back. Sourced
  // from the same fields buildScoutQuestion()'s currentPostContext branch
  // uses (bodyExcerpt/description, topComment), so what's shown here is
  // exactly what Scout gets, not a separate approximation. Comment/like
  // counts are deliberately NOT shown here \u2014 dropped from the Scout query
  // itself since they're less relevant and go stale immediately.
  const rawPostExcerpt = firstParagraphs(metadata.bodyExcerpt || metadata.description || "", 2, 1200);
  const postContextPreview = (metadata.isPostBased && (rawPostExcerpt || metadata.topComment))
    ? `
      <div class="post-context-preview" title="What gets sent to Scout">
        ${rawPostExcerpt ? `<span class="post-context-excerpt">${escapeHtml(rawPostExcerpt.slice(0, 200))}${rawPostExcerpt.length > 200 ? "\u2026" : ""}</span>` : ""}
        ${metadata.topComment ? `<span class="post-context-comment">\u201c${escapeHtml(metadata.topComment.slice(0, 140))}${metadata.topComment.length > 140 ? "\u2026" : ""}\u201d</span>` : ""}
      </div>
    `
    : "";

  div.innerHTML = `
    <div class="card-header">
      <span class="label">${label}</span>
      ${paywallBadge}
    </div>
    <div class="title">${escapeHtml(metadata.title)}</div>
    <div class="meta-row">
      ${favicon}
      <span>${escapeHtml(displaySource)}${metadata.author ? " \u00B7 " + escapeHtml(metadata.author) : ""}</span>
    </div>
    ${postContextPreview}
  `;
  contentEl.appendChild(div);
  syncCardHeight();
}

// Keeps "Free" badges on every current Go Deeper/Related section header in
// sync with the article's actual paywall state. There are three separate
// places a Go Deeper/Related section can be created or added to — the
// initial showResults() render, appendToGoDeeper's own section-creation
// branch, and the NCP-backfill source-match promotion in
// fetchYahooArticleData — each running at an unpredictable, independent
// time (search results, DOM enrichment, and network backfill all resolve on
// their own schedules). Rather than duplicate a "should this badge show"
// check in all three (and in the delayed paywall recheck/scroll-detection
// handlers that need to retroactively fix up whatever exists so far),
// everything calls this one idempotent function instead — safe to call any
// number of times, in any order, and it always converges on the current
// truth (adds a missing badge, removes one that's no longer warranted).
function syncSectionFreeBadges() {
  const shouldShow = scoutSettings.showPaywallBadge &&
    !!document.querySelector(".paywall-badge.locked, .paywall-badge.limited");
  for (const h3 of contentEl.querySelectorAll(".results h3, .accordion-header")) {
    const text = h3.textContent;
    if (!(text.includes("Go deeper") || text.includes("Go Deeper") || text.includes("Related on Yahoo"))) continue;
    const existing = h3.querySelector(".section-free-badge");
    if (shouldShow && !existing) {
      const badge = document.createElement("span");
      badge.className = "section-free-badge";
      badge.textContent = "Free";
      h3.appendChild(badge);
    } else if (!shouldShow && existing) {
      existing.remove();
    }
  }
}

function updateArticlePartnerInfo(source) {
  const card = document.querySelector(".article-info");
  if (!card) return;
  const div = document.createElement("div");
  div.className = "partner-line";
  div.innerHTML = `
    <hr class="partner-separator">
    <span class="partner-text">${escapeHtml(source)} is a known Yahoo syndication partner</span>
  `;
  card.appendChild(div);
}

// Both appendStatus() and appendLoading() race against the bottom search
// pill (see its "stays last child" logic) — the pill's own render can land
// before or after these, depending on which async callback resolves last.
// Insert ahead of the pill's slot when it's already there so status text
// never ends up stuck below "Search Yahoo for more".
function appendToContent(el) {
  const slot = document.getElementById("bottom-search-pill-slot");
  if (slot) contentEl.insertBefore(el, slot);
  else contentEl.appendChild(el);
}

function appendStatus(type, text) {
  const div = document.createElement("div");
  div.className = `status ${type}`;
  div.innerHTML = `<span>${text}</span>`;
  appendToContent(div);
}

function appendLoading(text) {
  const div = document.createElement("div");
  div.className = "status loading";
  div.id = "search-loading";
  div.innerHTML = `<div class="spinner"></div><span>${text}</span>`;
  appendToContent(div);
}

function removeLoading() {
  document.getElementById("search-loading")?.remove();
}

// Normalize title for comparison — strips Yahoo suffixes and non-alphanumeric chars.
// Module-level so both showResults() and NCP backfill can use it.
function normalizeTitle(t) {
  return t.toLowerCase()
    .replace(/\s*[-–—|]\s*(yahoo|yahoo news|yahoo finance|via yahoo).*$/i, "")
    .replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
}

// Title similarity check — returns true if two normalized titles refer to the same story.
// Tolerates editorial headline tweaks (reworded, shortened, different phrasing)
// while rejecting genuinely different stories from the same publisher.
function titlesSimilar(normA, normB) {
  if (!normA || !normB) return false;
  // Containment — one title is a subset of the other (common with truncation)
  if (normA.includes(normB) || normB.includes(normA)) return true;
  const wordsA = normA.split(" ").filter(w => w.length > 2);
  const wordsB = new Set(normB.split(" ").filter(w => w.length > 2));
  if (wordsA.length === 0) return false;
  const matches = wordsA.filter(w => wordsB.has(w)).length;
  // 60% overlap with ≥3 shared words — handles tweaks like:
  // "Houston judge orders critic to appear" vs "Judge orders vocal critic to appear in court"
  // Rejects different stories: "Judge faces ethics complaint" (different keywords)
  return matches >= 3 && matches / Math.min(wordsA.length, wordsB.size) >= 0.6;
}

// Module-level source-match check — used by showResults(), appendToGoDeeper(),
// and NCP backfill. Requires BOTH publisher name match AND title similarity.
// Zero network calls — pure string comparison on data already in memory.
function checkSourceMatch(resultSource, resultTitle) {
  if (!pageSource || !resultSource) return false;
  if (currentUrl && /\.yahoo\.com/i.test(currentUrl)) return false;
  const a = pageSource.toLowerCase().replace(/^the\s+/, "");
  const b = resultSource.toLowerCase().replace(/^the\s+/, "");
  let pubMatch = (a === b);
  if (!pubMatch) {
    const shorter = a.length <= b.length ? a : b;
    const longer = a.length > b.length ? a : b;
    pubMatch = longer.includes(shorter) && shorter.length >= longer.length * 0.6;
  }
  if (!pubMatch) return false;
  return titlesSimilar(pageTitle, normalizeTitle(resultTitle || ""));
}

// --- Property tiles (Phase 1) ---
// A tier of live Yahoo property data (Finance now; Sports later) shown
// above Go Deeper when the article contains a detectable, verified entity.
// Sits between the article card and the results; hidden (:empty) otherwise.
function ensurePropertyTilesContainer() {
  let c = document.getElementById("property-tiles");
  if (c) return c;
  c = document.createElement("div");
  c.id = "property-tiles";
  // Anchor after the article-info card so tiles sit right below the page's
  // own "what am I looking at" context instead of always jumping to the top.
  const card = document.querySelector(".article-info");
  if (card && card.parentNode) card.insertAdjacentElement("afterend", c);
  else contentEl.insertBefore(c, contentEl.firstChild);
  return c;
}

function loadPropertyTiles(title, description, bodyExcerpt) {
  const existing = document.getElementById("property-tiles");
  if (existing) existing.remove(); // fresh per analysis
  if (!title || typeof renderFinanceTile !== "function") return;
  chrome.runtime.sendMessage(
    { action: "fetchPropertyTiles", title, description, bodyExcerpt },
    (payload) => {
      if (chrome.runtime.lastError || !payload) return;
      const fins = Array.isArray(payload.finance) ? payload.finance : [];
      const sports = Array.isArray(payload.sports) ? payload.sports : [];
      const trending = Array.isArray(payload.sportsTrending) ? payload.sportsTrending : [];
      const trendingGames = Array.isArray(payload.sportsTrendingGames) ? payload.sportsTrendingGames : [];
      const standings = payload.sportsStandings || null;
      const league = payload.sportsLeague || "";
      const hasLeagueContent = !!(standings || trendingGames.length);
      if (!fins.length && !sports.length && !trending.length && !hasLeagueContent) return; // no tiles → no container

      const c = ensurePropertyTilesContainer();
      c.innerHTML = "";
      for (const fin of fins) c.appendChild(renderFinanceTile(fin));
      let lastSportsTile = null;
      if (typeof renderSportsTile === "function") {
        for (const g of sports) { lastSportsTile = renderSportsTile(g); c.appendChild(lastSportsTile); }
      }
      // League/Games tab widget: standings + live/trending games for the
      // detected league. Nested inside the team tile when one exists (a
      // team's own game and the wider league context are both useful
      // together); otherwise it becomes the card itself (league-only
      // article, no specific team resolved).
      if (hasLeagueContent && typeof renderSportsLeagueGamesContent === "function") {
        const content = renderSportsLeagueGamesContent(league, standings, trendingGames);
        if (lastSportsTile) {
          content.classList.add("pt-league-games-nested");
          lastSportsTile.appendChild(content);
        } else {
          const wrap = document.createElement("div");
          wrap.className = "pt-tile pt-sports pt-league-games-standalone";
          wrap.appendChild(content);
          c.appendChild(wrap);
          lastSportsTile = wrap;
        }
      }
      // "Trending in Sports" (headlines only now — live games live in the
      // widget above) is folded INTO the sports card as a collapsible,
      // full-width accordion. If there's a host tile, nest it inside so it
      // reads as part of the same card; otherwise give it its own minimal
      // sports card wrapper.
      if (trending.length && typeof renderSportsTrendingAccordion === "function") {
        const acc = renderSportsTrendingAccordion(trending);
        if (lastSportsTile) {
          lastSportsTile.appendChild(acc);
        } else {
          const wrap = document.createElement("div");
          wrap.className = "pt-tile pt-sports pt-trending-standalone";
          wrap.appendChild(acc);
          c.appendChild(wrap);
        }
        // The accordion's items are real result-cards (see ytBuildTrendingItems)
        // with no baked-in thumbnail/source — trigger the same NCP enrichment
        // pass Go Deeper/Related/Other results use to fill them in.
        scheduleEnrichment();
      }
    }
  );
}

// Drop near-duplicate titles from an already-sorted results array (sort
// order determines which "version" of a duplicate survives — put preferred
// versions first). Shared by showResults() (source-match aware sort) and
// showRetailCompanyNews() (simpler viaYahoo-priority sort — there's no
// "current article" on a retail order/cart page to source-match against).
function dedupeResultsByTitle(results) {
  const seenTitles = [];
  return results.filter((r) => {
    const norm = normalizeTitle(r.title || "");
    if (!norm) return true; // keep untitled results
    for (const seen of seenTitles) {
      if (norm === seen) return false;
      // Also catch near-duplicates like "Title" vs "Title | Source"
      if (norm.startsWith(seen) || seen.startsWith(norm)) return false;
      if (norm.length > 20 && seen.length > 20) {
        const shorter = norm.length < seen.length ? norm : seen;
        const longer = norm.length < seen.length ? seen : norm;
        const prefixLen = Math.floor(shorter.length * 0.8);
        if (longer.startsWith(shorter.slice(0, prefixLen))) return false;
      }
    }
    seenTitles.push(norm);
    return true;
  });
}

// Videos not already covered by an article result (dedup by title) and not
// Yahoo-hosted (those belong in the "on Yahoo" / Go Deeper tiers instead).
// Shared by showResults() and showRetailCompanyNews().
function filterStandaloneVideos(videoResults, articleResults) {
  function isYahooVideoUrl(url) {
    try { return new URL(url).hostname.endsWith("yahoo.com"); }
    catch { return false; }
  }
  const allArticleTitles = articleResults.map((r) => normalizeTitle(r.title || ""));
  return (videoResults || []).filter((v) => {
    if (isYahooVideoUrl(v.url)) return false;
    const vTitle = normalizeTitle(v.title || "");
    if (!vTitle || vTitle.length < 15) return true;
    return !allArticleTitles.some((at) => at.length > 15 && (at.includes(vTitle) || vTitle.includes(at)));
  });
}

// "Other results" — non-Yahoo articles + videos in one accordion with
// Articles/Videos pill tabs. Shared by showResults() and
// showRetailCompanyNews() so both surfaces behave identically. Returns null
// (nothing to append) when there's neither.
function renderOtherResultsSection(otherResults, videos, autoExpand) {
  const hasArticles = otherResults.length > 0;
  const hasVideos = videos.length > 0;
  if (!hasArticles && !hasVideos) return null;

  const section = document.createElement("div");
  section.className = "results";
  section.innerHTML = `<h3>Other results</h3>`;

  const accordion = document.createElement("details");
  accordion.className = "accordion";
  if (autoExpand) accordion.open = true;

  const summary = document.createElement("summary");
  summary.className = "accordion-header";

  // Build pill tabs — no pre-selected state, separator between label and count
  const pillsHtml = [];
  if (hasArticles) {
    pillsHtml.push(`<button class="pill-tab" data-tab="articles">Articles <span class="pill-sep">|</span> <span class="pill-count">${otherResults.length}</span></button>`);
  }
  if (hasVideos) {
    pillsHtml.push(`<button class="pill-tab" data-tab="videos">Videos <span class="pill-sep">|</span> <span class="pill-count">${videos.length}</span></button>`);
  }

  summary.innerHTML = `
    <div class="pill-tabs">
      ${pillsHtml.join("")}
    </div>
    <span class="accordion-right">
      <svg class="accordion-chevron" viewBox="0 0 16 16"><polyline points="6 4 10 8 6 12"/></svg>
    </span>
  `;

  accordion.appendChild(summary);

  const body = document.createElement("div");
  body.className = "accordion-body";

  // Articles container (hidden until pill selected)
  if (hasArticles) {
    const articlesDiv = document.createElement("div");
    articlesDiv.className = "tab-content";
    articlesDiv.setAttribute("data-tab-content", "articles");
    articlesDiv.style.display = "none";
    for (const result of otherResults) {
      articlesDiv.appendChild(buildResultCard(result, false));
    }
    body.appendChild(articlesDiv);
  }

  // Videos container (hidden until pill selected)
  if (hasVideos) {
    const videosDiv = document.createElement("div");
    videosDiv.className = "tab-content";
    videosDiv.setAttribute("data-tab-content", "videos");
    videosDiv.style.display = "none";
    for (const video of videos) {
      videosDiv.appendChild(buildVideoCard(video));
    }
    body.appendChild(videosDiv);
  }

  accordion.appendChild(body);

  // Track last selected tab for chevron toggle
  let lastSelectedTab = hasArticles ? "articles" : "videos";

  // Pill click: select tab + expand
  summary.addEventListener("click", (e) => {
    const pill = e.target.closest(".pill-tab");
    if (!pill) return; // Let the default <details> toggle handle chevron clicks
    e.preventDefault();
    e.stopPropagation();

    const tab = pill.getAttribute("data-tab");
    lastSelectedTab = tab;

    summary.querySelectorAll(".pill-tab").forEach((p) => p.classList.remove("active"));
    pill.classList.add("active");

    body.querySelectorAll(".tab-content").forEach((c) => {
      c.style.display = c.getAttribute("data-tab-content") === tab ? "" : "none";
    });

    if (!accordion.open) accordion.open = true;
  });

  // Chevron toggle: when opening, show the last selected tab (default: articles)
  accordion.addEventListener("toggle", () => {
    if (accordion.open) {
      const activePill = summary.querySelector(".pill-tab.active");
      if (!activePill) {
        const defaultPill = summary.querySelector(`[data-tab="${lastSelectedTab}"]`);
        if (defaultPill) defaultPill.classList.add("active");
      }
      body.querySelectorAll(".tab-content").forEach((c) => {
        c.style.display = c.getAttribute("data-tab-content") === lastSelectedTab ? "" : "none";
      });
    }
  });

  section.appendChild(accordion);
  return section;
}

// Simple "<Company> on Yahoo" grouping — same visual/behavioral pattern as
// Go Deeper/Related on Yahoo elsewhere (plain list if ≤5, collapsed
// accordion with count if more), just a single tier since there's no
// "current article" here to split Go Deeper vs Related against.
function renderOnYahooSection(companyName, onYahoo) {
  const label = `${escapeHtml(companyName)} on Yahoo`;
  if (onYahoo.length <= 5) {
    const section = document.createElement("div");
    section.className = "results";
    section.innerHTML = `<h3>${label}</h3>`;
    for (const r of onYahoo) section.appendChild(buildResultCard(r, false));
    return section;
  }
  const accordion = document.createElement("details");
  accordion.className = "accordion";
  const summary = document.createElement("summary");
  summary.className = "accordion-header";
  summary.innerHTML = `
    ${label}
    <span class="accordion-right">
      <span class="accordion-count">${onYahoo.length}</span>
      <svg class="accordion-chevron" viewBox="0 0 16 16"><polyline points="6 4 10 8 6 12"/></svg>
    </span>
  `;
  accordion.appendChild(summary);
  const body = document.createElement("div");
  body.className = "accordion-body";
  for (const r of onYahoo) body.appendChild(buildResultCard(r, false));
  accordion.appendChild(body);
  return accordion;
}

function showResults(results, currentSource, pageUrl, videoResults) {
  pageSource = currentSource || ""; // Store for NCP backfill match detection
  pageTitle = normalizeTitle(document.querySelector(".article-info .title")?.textContent || "");

  // Source-match: requires same publisher AND same article (title similarity).
  // checkSourceMatch() handles the Yahoo-on-Yahoo exclusion internally.
  function isSourceMatch(result) {
    return checkSourceMatch(result.source, result.title);
  }

  // Filter out the current page URL — no point showing "go deeper" on the
  // article you're already reading. Use hostname+pathname for robust comparison
  // (handles www vs non-www, trailing slashes, query param differences).
  //
  // The www-stripping this comment describes was never actually implemented —
  // found live on a real Instagram post, where the exact post being viewed
  // (at https://www.instagram.com/...) still showed up in "Other Results"
  // because Yahoo's search index had it under the bare instagram.com/... form
  // (no www), so the two hostnames compared unequal and the exclusion missed.
  function cleanUrl(url) {
    try {
      const u = new URL(url);
      return (u.hostname.replace(/^www\./, "") + u.pathname).toLowerCase().replace(/\/$/, "");
    } catch { return url.split("?")[0].split(";")[0].replace(/\/$/, ""); }
  }
  const currentClean = pageUrl ? cleanUrl(pageUrl) : "";
  // Also match by title similarity to catch same article from different URL paths
  const filtered = results.filter((r) => {
    // Filter by URL match (hostname + pathname)
    if (currentClean && cleanUrl(r.url) === currentClean) return false;
    // Filter by near-identical title — but ONLY for non-Yahoo results.
    // Yahoo results with matching titles are exactly what "Go Deeper" surfaces.
    if (!r.viaYahoo && pageTitle && pageTitle.length > 20) {
      const rTitle = normalizeTitle(r.title || "");
      if (rTitle && (pageTitle.includes(rTitle) || rTitle.includes(pageTitle))) return false;
    }
    return true;
  });

  // Deduplicate: if two results have very similar titles, keep only the first
  // (which will be the source-match or via-Yahoo version after sorting)
  function sortScore(r) {
    if (isSourceMatch(r)) return 0;
    // Yahoo-native articles (source IS Yahoo) rank above syndicated "via Yahoo" results
    if (r.viaYahoo && /^yahoo$/i.test((r.source || "").trim())) return 1;
    if (r.viaYahoo) return 2;
    return 3;
  }
  const sorted = [...filtered].sort((a, b) => sortScore(a) - sortScore(b));
  const deduped = dedupeResultsByTitle(sorted);

  // Three-tier grouping:
  // 1. "Go Deeper on Yahoo" — same/matching article that's actually on Yahoo
  //    (must be viaYahoo AND either high relevance or source match)
  // 2. "Related on Yahoo" — related coverage available on Yahoo (viaYahoo but
  //    not a direct match). Shown expanded if ≤5, collapsed if >5.
  // 3. "Other Results" — non-Yahoo results (external source links)

  const goDeeper = deduped.filter(
    (r) => r.viaYahoo && (r.relevance === "high" || isSourceMatch(r))
  );
  const relatedOnYahoo = deduped.filter(
    (r) => r.viaYahoo && r.relevance !== "high" && !isSourceMatch(r)
  );
  const otherResults = deduped.filter((r) => !r.viaYahoo);

  // Auto-expand "Other Results" when few Yahoo results to show value
  const yahooResultCount = goDeeper.length + relatedOnYahoo.length;
  const autoExpandOther = yahooResultCount <= 2;

  // --- Go Deeper on Yahoo ---
  if (goDeeper.length > 0) {
    const section = document.createElement("div");
    section.className = "results";
    section.innerHTML = `<h3>Go Deeper on Yahoo</h3>`;

    for (const result of goDeeper.slice(0, 5)) {
      section.appendChild(buildResultCard(result, isSourceMatch(result)));
    }

    contentEl.appendChild(section);
  }

  // --- Related on Yahoo ---
  // Auto-expand when there are no "Go Deeper" results
  const autoExpandRelated = goDeeper.length === 0;

  if (relatedOnYahoo.length > 0) {
    if (relatedOnYahoo.length <= 5 || autoExpandRelated) {
      // Show expanded (no accordion)
      const section = document.createElement("div");
      section.className = "results";
      section.innerHTML = `<h3>Related on Yahoo</h3>`;

      for (const result of relatedOnYahoo) {
        section.appendChild(buildResultCard(result, false));
      }

      contentEl.appendChild(section);
    } else {
      // Collapse in accordion
      const accordion = document.createElement("details");
      accordion.className = "accordion";

      const summary = document.createElement("summary");
      summary.className = "accordion-header";
      summary.innerHTML = `
        Related on Yahoo
        <span class="accordion-right">
          <span class="accordion-count">${relatedOnYahoo.length}</span>
          <svg class="accordion-chevron" viewBox="0 0 16 16"><polyline points="6 4 10 8 6 12"/></svg>
        </span>
      `;
      accordion.appendChild(summary);

      const body = document.createElement("div");
      body.className = "accordion-body";

      for (const result of relatedOnYahoo) {
        body.appendChild(buildResultCard(result, false));
      }

      accordion.appendChild(body);
      contentEl.appendChild(accordion);
    }
  }

  // --- Other Results (non-Yahoo) with Articles/Videos pill tabs ---
  const videos = filterStandaloneVideos(videoResults, deduped);
  const otherSection = renderOtherResultsSection(otherResults, videos, autoExpandOther);
  if (otherSection) contentEl.appendChild(otherSection);

  syncSectionFreeBadges();
}

function buildVideoCard(video) {
  const a = document.createElement("a");
  a.className = "result-item video-item";
  a.href = video.url;
  a.target = "_blank";
  a.rel = "noopener";

  const displayTitle = video.title || urlToTitle(video.url);

  const favicon = video.source
    ? `<img class="source-favicon" src="${faviconUrl(video.source)}" alt="" width="12" height="12" data-favicon>`
    : "";

  const sourceBadge = video.source
    ? `<span class="result-source">${favicon}${escapeHtml(video.source)}</span>`
    : "";

  const durationBadge = video.duration
    ? `<span class="video-duration">${escapeHtml(video.duration)}</span>`
    : "";

  // Thumbnail with play button overlay — build img via DOM for safety
  const thumbDiv = document.createElement("div");
  thumbDiv.className = "video-thumb";
  if (video.thumbnail) {
    const img = document.createElement("img");
    img.src = video.thumbnail;
    img.alt = "";
    img.className = "video-thumb-img";
    thumbDiv.appendChild(img);
  }
  thumbDiv.insertAdjacentHTML("beforeend", `
    <div class="video-play-btn">
      <svg viewBox="0 0 24 24" fill="white" xmlns="http://www.w3.org/2000/svg">
        <path d="M8 5v14l11-7z"/>
      </svg>
    </div>
    ${durationBadge}
  `);

  a.appendChild(thumbDiv);
  const bodyDiv = document.createElement("div");
  bodyDiv.className = "result-body";
  bodyDiv.innerHTML = `
    <div class="result-meta">${sourceBadge}</div>
    <div class="result-title">${escapeHtml(displayTitle)}</div>
  `;
  a.appendChild(bodyDiv);

  return a;
}

function buildResultCard(result, isMatch) {
  // isMatch = true only when same source AND on Yahoo
  const a = document.createElement("a");
  a.className = "result-item" + (isMatch && result.viaYahoo ? " source-match" : "");
  // Set tracking params on Yahoo result links for attribution (replace existing fr/fr2 if present)
  let resultUrl = result.url;
  if (result.viaYahoo) {
    try {
      const u = new URL(result.url);
      u.searchParams.set("fr", "konchYSG");
      u.searchParams.set("fr2", "konchYSGP");
      resultUrl = u.toString();
    } catch {
      resultUrl = result.url + (result.url.includes("?") ? "&" : "?") + "fr=konchYSG&fr2=konchYSGP";
    }
  }
  a.href = resultUrl;
  a.target = "_blank";
  a.rel = "noopener";

  const rawTitle = result.title || urlToTitle(result.url);
  // Strip trailing " - Yahoo", " | Source Name", etc. from display titles
  const displayTitle = rawTitle.replace(/\s+[-–—|]\s+[A-Z][\w\s.''\u2019]{0,35}$/, "").trim();

  // Fallback source: extract from URL hostname if source name is empty.
  // Skip yahoo.com — the NCP API will backfill the real provider (e.g., "Forbes").
  let sourceName = result.source;
  if (!sourceName && result.url) {
    try {
      const h = new URL(result.url).hostname.replace("www.", "");
      if (!h.endsWith("yahoo.com")) sourceName = h;
    } catch {}
  }
  // For Yahoo-hosted articles, generic "Yahoo" / "Yahoo News" / "Yahoo Finance" is
  // not the real publisher — it's just the hosting platform. Clear it so the NCP API
  // can backfill the original provider (e.g., "Houston Chronicle", "Forbes").
  // Exception: when result.thumbnail is provided, the caller (e.g., trending scraper)
  // already supplied trusted metadata and we skip NCP enrichment — keep the label.
  if (result.viaYahoo && sourceName && !result.thumbnail &&
      /^yahoo(\s+(news|finance|sports|entertainment|life))?$/i.test(sourceName)) {
    sourceName = "";
  }

  let sourceBadgeContent = "";
  const favicon = sourceName
    ? `<img class="source-favicon" src="${faviconUrl(sourceName)}" alt="" width="12" height="12" data-favicon>`
    : "";

  if (sourceName) {
    if (isMatch && result.viaYahoo) {
      sourceBadgeContent = `<span class="result-source match">${favicon}${escapeHtml(sourceName)} \u2014 Matched article on Yahoo</span>`;
    } else if (result.viaYahoo) {
      sourceBadgeContent = `<span class="result-source via-yahoo">${favicon}${escapeHtml(sourceName)} \u00B7 via Yahoo</span>`;
    } else {
      sourceBadgeContent = `<span class="result-source">${favicon}${escapeHtml(sourceName)}</span>`;
    }
  }

  // Build thumbnail placeholder via DOM (URL in data attribute must be safe)
  const thumbEl = document.createElement("div");
  thumbEl.className = "result-thumb";
  if (result.thumbnail) {
    // Trusted direct thumbnail (e.g., trending scraper) — render inline, skip enrichment.
    thumbEl.classList.add("has-thumb");
    const img = document.createElement("img");
    img.className = "result-thumb-img";
    img.src = result.thumbnail;
    img.alt = "";
    img.loading = "lazy";
    thumbEl.appendChild(img);
  } else if (result.viaYahoo) {
    thumbEl.setAttribute("data-thumb-url", result.url);
  } else {
    thumbEl.setAttribute("data-og-url", result.url);
  }

  // Build comment count placeholder via DOM.
  // Skipped when result.thumbnail is provided — the caller supplied trusted metadata
  // and we don't want to hit NCP for comment counts (avoids spinner-then-hide flash).
  let commentEl = null;
  if (result.viaYahoo && !result.thumbnail) {
    commentEl = document.createElement("div");
    commentEl.className = "result-comments loading";
    commentEl.setAttribute("data-comment-url", result.url);
    commentEl.innerHTML = `<svg class="comment-icon" aria-hidden="true" width="12" height="12" viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg"><path fill="currentColor" d="M7 2.6a4.4 4.4 0 0 0 0 8.8h2a4.4 4.4 0 1 0 0-8.8zM1 7a6 6 0 0 1 6-6h2a6 6 0 0 1 0 12H7.688c-.877.657-1.989 1.483-2.688 2v-2.341A6 6 0 0 1 1 7"></path></svg> <span class="comment-text">...</span>`;
  }

  // Build result body
  const bodyDiv = document.createElement("div");
  bodyDiv.className = "result-body";
  bodyDiv.innerHTML = `
    <div class="result-meta">${sourceBadgeContent}</div>
    <div class="result-title">${escapeHtml(displayTitle)}</div>
  `;
  if (commentEl) bodyDiv.appendChild(commentEl);

  a.appendChild(thumbEl);
  a.appendChild(bodyDiv);

  return a;
}

function fetchYahooArticleData() {
  const commentEls = document.querySelectorAll("[data-comment-url]");
  const thumbEls = document.querySelectorAll("[data-thumb-url]");

  // Build a map of URL → elements to update
  const urlMap = new Map();
  for (const el of commentEls) {
    if (el.hasAttribute("data-enriched")) continue;
    const url = el.getAttribute("data-comment-url");
    if (!urlMap.has(url)) urlMap.set(url, {});
    urlMap.get(url).commentEl = el;
    // Track parent card for source backfill
    urlMap.get(url).cardEl = el.closest(".result-item");
  }
  for (const el of thumbEls) {
    if (el.hasAttribute("data-enriched")) continue;
    const url = el.getAttribute("data-thumb-url");
    if (!urlMap.has(url)) urlMap.set(url, {});
    urlMap.get(url).thumbEl = el;
    if (!urlMap.get(url).cardEl) urlMap.get(url).cardEl = el.closest(".result-item");
  }

  // Limit to first 10 Yahoo results to bound network impact
  // (data-enriched skip ensures each call only sees fresh elements)
  let count = 0;
  for (const [url, els] of urlMap) {
    if (count++ >= 10) break;
    // Mark elements as processed before async call to prevent re-processing
    if (els.commentEl) els.commentEl.setAttribute("data-enriched", "1");
    if (els.thumbEl) els.thumbEl.setAttribute("data-enriched", "1");
    chrome.runtime.sendMessage({ action: "getArticleData", url }, (response) => {
      if (chrome.runtime.lastError) response = {};

      // If CaaS says comments are disabled, remove the comment element immediately
      // (avoids loading-spinner-then-removal flash)
      if (response?.commentsAllowed === false && els.commentEl) {
        els.commentEl.remove();
        els.commentEl = null;
      }

      // Update comment count — hide if zero or not available
      if (els.commentEl) {
        els.commentEl.classList.remove("loading");
        const textSpan = els.commentEl.querySelector(".comment-text");
        if (response?.count > 0) {
          if (textSpan) textSpan.textContent = response.count.toLocaleString();
          els.commentEl.classList.add("has-comments");
          // Show hint if this Yahoo article has more comments than the source page.
          // Compare whenever the source count was actually confirmed (a genuine
          // "0 Comments" reading is a valid baseline too) — sourceCommentCountFound
          // distinguishes that from silently defaulting to 0 because no comment
          // count was found at all, which would falsely flag every such card.
          if (sourceCommentCountConfirmed && response.count > sourceCommentCount && !els.commentEl.querySelector(".more-opinions")) {
            const hint = document.createElement("span");
            hint.className = "more-opinions";
            hint.textContent = "See more of the conversation on Yahoo";
            els.commentEl.appendChild(hint);
          }
        } else {
          // Zero comments or failed to load — hide the element entirely
          els.commentEl.remove();
        }
      }

      // Backfill missing source badge with provider from NCP API
      if (response?.provider && els.cardEl) {
        const metaEl = els.cardEl.querySelector(".result-meta");
        const providerLower = response.provider.toLowerCase().replace(/^the\s+/, "");
        const sourceLower = pageSource.toLowerCase().replace(/^the\s+/, "");

        // Source-match promotion: only when viewing the ORIGINAL article (not on Yahoo).
        // NCP backfill may reveal a match in Related that should be promoted to Go Deeper.
        const isOnYahoo = currentUrl && /\.yahoo\.com/i.test(currentUrl);

        // URL-based confirmation — providerContentUrl/canonicalUrl matching currentUrl
        // is definitive proof this is the same article regardless of title
        let urlConfirmed = false;
        if (currentUrl && !isOnYahoo) {
          const curClean = currentUrl.split("?")[0].replace(/\/$/, "").toLowerCase();
          if (response.providerContentUrl) {
            const pClean = response.providerContentUrl.split("?")[0].replace(/\/$/, "").toLowerCase();
            if (pClean === curClean) urlConfirmed = true;
          }
          if (!urlConfirmed && response.canonicalUrl) {
            const cClean = response.canonicalUrl.split("?")[0].replace(/\/$/, "").toLowerCase();
            if (cClean === curClean) urlConfirmed = true;
          }
        }

        // Publisher name match (fuzzy)
        const shorter = providerLower.length <= sourceLower.length ? providerLower : sourceLower;
        const longer = providerLower.length > sourceLower.length ? providerLower : sourceLower;
        const providerMatchesSource = sourceLower && providerLower && (
          sourceLower === providerLower ||
          (longer.includes(shorter) && shorter.length >= longer.length * 0.6)
        );

        // Title similarity using NCP's full title (more reliable than search snippet)
        const ncpTitle = normalizeTitle(response.title || "");
        const titleMatch = titlesSimilar(pageTitle, ncpTitle);

        const isMatch = els.cardEl.classList.contains("source-match") ||
          urlConfirmed ||
          (!isOnYahoo && providerMatchesSource && titleMatch);

        // Promote card to source-match if conditions met
        if (isMatch && !els.cardEl.classList.contains("source-match")) {
          els.cardEl.classList.add("source-match");
          // Physically move to top of Go Deeper section so matched card appears first.
          // If the card was in Related, move it to Go Deeper (creating the section if needed).
          let goDeeperSection = null;
          for (const h3 of contentEl.querySelectorAll('.results h3')) {
            if (/go deeper/i.test(h3.textContent)) { goDeeperSection = h3.parentElement; break; }
          }
          if (!goDeeperSection) {
            // Create Go Deeper section and insert before Related/Other
            goDeeperSection = document.createElement("div");
            goDeeperSection.className = "results";
            goDeeperSection.innerHTML = `<h3>Go Deeper on Yahoo</h3>`;
            const firstSection = contentEl.querySelector('.results, .accordion');
            if (firstSection) contentEl.insertBefore(goDeeperSection, firstSection);
            else contentEl.appendChild(goDeeperSection);
          }
          const h3 = goDeeperSection.querySelector('h3');
          goDeeperSection.insertBefore(els.cardEl, h3 ? h3.nextElementSibling : goDeeperSection.firstChild);
          syncSectionFreeBadges();
        }

        // Overwrite source badge when: empty, generic "Yahoo" placeholder, or promoting to match
        const metaText = metaEl?.textContent?.trim() || "";
        const isGenericYahoo = /^yahoo(\s+(news|finance|sports|entertainment|life))?\s*[·\u00B7]/i.test(metaText);
        if (metaEl && (!metaText || isGenericYahoo || (isMatch && !metaText.includes("Matched")))) {
          const fav = `<img class="source-favicon" src="${faviconUrl(response.provider)}" alt="" width="12" height="12" data-favicon>`;
          if (isMatch) {
            metaEl.innerHTML = `<span class="result-source match">${fav}${escapeHtml(response.provider)} \u2014 Matched article on Yahoo</span>`;
          } else {
            metaEl.innerHTML = `<span class="result-source via-yahoo">${fav}${escapeHtml(response.provider)} \u00B7 via Yahoo</span>`;
          }
        }
      }

      // Update thumbnail
      if (els.thumbEl && response?.thumbnail) {
        const img = document.createElement("img");
        img.src = response.thumbnail;
        img.alt = "";
        img.className = "result-thumb-img";
        els.thumbEl.textContent = "";
        els.thumbEl.appendChild(img);
        els.thumbEl.classList.add("has-thumb");
      } else if (els.thumbEl) {
        // Remove empty placeholder to avoid layout gap
        els.thumbEl.remove();
      }

      // Backfill truncated titles with full title from NCP API
      if (response?.title && els.cardEl) {
        const titleEl = els.cardEl.querySelector(".result-title");
        if (titleEl) {
          const current = titleEl.textContent;
          // Replace if current title is truncated (ends with "...") or shorter
          if (current.endsWith("...") || current.endsWith("\u2026") || response.title.length > current.length) {
            titleEl.textContent = response.title;
          }
        }
      }

      // Premium tier badge from CaaS content tags
      if (response?.premiumTier && els.cardEl) {
        const metaEl = els.cardEl.querySelector(".result-meta");
        if (metaEl && !metaEl.querySelector(".premium-badge")) {
          const tierClass = response.premiumTier === "premium" ? "premium" : "free-premium";
          const tierLabel = response.premiumTier === "premium" ? "Premium" : "Free Premium";
          const badge = document.createElement("span");
          badge.className = `premium-badge ${tierClass}`;
          badge.textContent = tierLabel;
          metaEl.appendChild(badge);
        }
      }

      // CaaS canonical URL dedup — remove duplicate cards pointing to the same article
      if (response?.canonicalUrl && els.cardEl) {
        const canonical = response.canonicalUrl.split("?")[0].replace(/\/$/, "");
        const existing = contentEl.querySelector(`[data-canonical="${CSS.escape(canonical)}"]`);
        if (existing && existing !== els.cardEl) {
          els.cardEl.remove();
        } else {
          els.cardEl.setAttribute("data-canonical", canonical);
        }
      }
      if (response?.providerContentUrl && els.cardEl && els.cardEl.isConnected) {
        const provUrl = response.providerContentUrl.split("?")[0].replace(/\/$/, "");
        const existing = contentEl.querySelector(`[data-provider-url="${CSS.escape(provUrl)}"]`);
        if (existing && existing !== els.cardEl) {
          els.cardEl.remove();
        } else {
          els.cardEl.setAttribute("data-provider-url", provUrl);
        }
      }
    });
  }
}

function fetchOgThumbnails() {
  const els = document.querySelectorAll("[data-og-url]");
  // Limit to first 6 to keep it lightweight
  let count = 0;
  for (const el of els) {
    if (el.hasAttribute("data-enriched")) continue;
    if (count++ >= 6) break;
    el.setAttribute("data-enriched", "1");
    const url = el.getAttribute("data-og-url");
    chrome.runtime.sendMessage({ action: "getOgImage", url }, (response) => {
      if (chrome.runtime.lastError) response = {};
      if (response?.thumbnail) {
        const img = document.createElement("img");
        img.src = response.thumbnail;
        img.alt = "";
        img.className = "result-thumb-img";
        el.textContent = "";
        el.appendChild(img);
        el.classList.add("has-thumb");
      } else {
        el.remove();
      }
    });
  }
}

// ================ SCOUT EMBED ================
// Inline Yahoo Scout queries. Uses chrome.declarativeNetRequest to rewrite
// the Origin header (chrome-extension:// → https://scout.yahoo.com) so
// Scout's Next.js server actions accept the request. Same-origin cookies
// (A1/A3/A1S on .yahoo.com) flow automatically.

const SCOUT = {
  fallbackUrl(query) {
    return `https://scout.yahoo.com/chat?q=${encodeURIComponent(query)}&fr=konchYSG&fr2=konchYSGP`;
  },
};

// Inline streaming currently short-circuits to a new-tab Scout because
// Yahoo's Envoy edge rejects the /api/v1/chat POST from any context
// lacking user activation — including MAIN-world fetches injected via
// chrome.scripting.executeScript into scout.yahoo.com's own realm.
// See SCOUT_FAILURE.md and SCOUT_MAINWORLD.md for the investigation.
// Flip back to true when the Scout / sidekick team enables an extension
// path or when we find a way to synthesize a trusted user gesture.
const SCOUT_INLINE_ENABLED = false;

// Experimental inline path: embed the REAL Scout chat page in an iframe
// inside the side panel (DNR strips X-Frame-Options / CSP frame-ancestors
// so it can be framed). When the user interacts with Scout's own UI inside
// the frame, the /api/v1/chat request rides a genuine user gesture in
// scout.yahoo.com's context — the one thing MAIN-world injection could not
// fake. injected/scout-harvest.js runs inside the frame to (a) report
// logged-out state and (b) stream the rendered answer back out for a future
// restyle. Main risk: third-party-cookie partitioning may load Scout
// logged-out. See SCOUT_MAINWORLD.md.
const SCOUT_EMBED_ENABLED = true;

let currentScoutAbort = null;

// Navigation history for Scout inline runs. Each entry is one rendered
// state ({query, displayQuery, kind}). A fresh overview resets the stack;
// related/followup runs push onto it. The back arrow in the pinned header
// pops the current entry and re-runs the previous one.
const scoutNavStack = [];
function navigateScoutBack() {
  if (scoutNavStack.length < 2) return;
  scoutNavStack.pop();
  const prev = scoutNavStack.pop();
  if (!prev) return;
  runScoutInline(prev.query, prev.displayQuery, prev.kind, { viaBack: true });
}

// Preserve Scout overview across tab switches. init() wipes contentEl on
// every chrome.tabs.onActivated — including when the user clicks a source
// link (new tab becomes active) and then returns. Before the wipe, the
// current URL's scout DOM is detached and stashed here; on return to the
// same URL, we reattach. Keyed by normalizeUrlForCompare(url) so tracking
// params / hashes don't fragment the cache.
const SCOUT_CACHE_MAX = 10;
const scoutDomCache = new Map();

function stashScoutDomForUrl(url) {
  if (!url) return;
  const overview = document.querySelector(".article-info-overview");
  const slot = document.getElementById("scout-embed-slot");
  if (!overview && !slot) return;
  const key = normalizeUrlForCompare(url);
  if (scoutDomCache.has(key)) scoutDomCache.delete(key);
  scoutDomCache.set(key, { overview, slot });
  overview?.remove();
  slot?.remove();
  while (scoutDomCache.size > SCOUT_CACHE_MAX) {
    const [oldestKey] = scoutDomCache.keys();
    scoutDomCache.delete(oldestKey);
  }
}

function restoreScoutDomForUrl(url) {
  if (!url) return false;
  const key = normalizeUrlForCompare(url);
  const entry = scoutDomCache.get(key);
  if (!entry) return false;
  const articleCard = document.querySelector(".article-info");
  if (!articleCard) return false;
  articleCard.classList.add("scout-active");
  const wrap = ensureScoutStickyWrap(articleCard);
  if (entry.overview) articleCard.appendChild(entry.overview);
  if (entry.slot) wrap.appendChild(entry.slot);
  scoutDomCache.delete(key);
  return true;
}

function forgetScoutDomForUrl(url) {
  if (!url) return;
  scoutDomCache.delete(normalizeUrlForCompare(url));
}

// Full UI snapshot cache. On tab-switch-away, contentEl's children are
// detached (not serialized) and stored under the tab's URL. Returning to
// that URL reattaches the exact same nodes — event listeners, in-flight
// scout streams, Yahoo result cards and all. Avoids the "Analyzing page..."
// flash and avoids re-running search/enrichment for tabs we've already seen.
const UI_CACHE_MAX = 10;
const uiSnapshotCache = new Map();

function stashUiForUrl(url) {
  if (!url) return;
  const nodes = Array.from(contentEl.children);
  if (!nodes.length) return;
  nodes.forEach((n) => n.remove());
  const key = normalizeUrlForCompare(url);
  if (uiSnapshotCache.has(key)) uiSnapshotCache.delete(key);
  uiSnapshotCache.set(key, nodes);
  while (uiSnapshotCache.size > UI_CACHE_MAX) {
    const [oldest] = uiSnapshotCache.keys();
    uiSnapshotCache.delete(oldest);
  }
}

function restoreUiForUrl(url) {
  if (!url) return false;
  const key = normalizeUrlForCompare(url);
  const nodes = uiSnapshotCache.get(key);
  if (!nodes) return false;
  uiSnapshotCache.delete(key);
  nodes.forEach((n) => contentEl.appendChild(n));
  return true;
}

function forgetUiForUrl(url) {
  if (!url) return;
  uiSnapshotCache.delete(normalizeUrlForCompare(url));
}

function ensureScoutStickyWrap(articleCard) {
  let wrap = articleCard.closest(".scout-sticky-wrap");
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.className = "scout-sticky-wrap";
    articleCard.parentNode.insertBefore(wrap, articleCard);
    wrap.appendChild(articleCard);
  }
  scheduleScoutUnstuckUpdate();
  return wrap;
}

// The sticky card has flat bottom while pinned (mates with scout-embed
// below). Once the wrap has scrolled far enough that the card un-sticks
// and tracks the wrap's bottom, there's nothing below it to mate with —
// so round all four corners for that state. Detected by measuring
// wrap.bottom against the sticky threshold + current card height.
let scoutUnstuckRafId = null;
function updateScoutUnstuckState() {
  scoutUnstuckRafId = null;
  const card = document.querySelector(".article-info.scout-active");
  if (!card) return;
  const wrap = card.closest(".scout-sticky-wrap");
  if (!wrap) return;
  const headerH = parseInt(
    getComputedStyle(document.documentElement).getPropertyValue("--sidebar-header-height"),
    10
  ) || 47;
  const threshold = headerH + 12;
  const wrapBottom = wrap.getBoundingClientRect().bottom;
  const cardH = card.offsetHeight;
  card.classList.toggle("scout-unstuck", wrapBottom < threshold + cardH);
}
function scheduleScoutUnstuckUpdate() {
  if (scoutUnstuckRafId != null) return;
  scoutUnstuckRafId = requestAnimationFrame(updateScoutUnstuckState);
}

// RFC 9562 UUIDv7: 48-bit ms timestamp | 4-bit version (7) | 12-bit rand_a |
// 2-bit variant (10) | 62-bit rand_b. Scout's chat_id is a UUIDv7 with a "-a"
// suffix, and msg_id is a plain UUIDv7. crypto.randomUUID() only emits v4, so
// we hand-roll v7 to match the format Scout's own front-end sends.
function buildScoutUuidv7() {
  const ts = BigInt(Date.now());
  const rand = crypto.getRandomValues(new Uint8Array(10));
  const bytes = new Uint8Array(16);
  bytes[0] = Number((ts >> 40n) & 0xffn);
  bytes[1] = Number((ts >> 32n) & 0xffn);
  bytes[2] = Number((ts >> 24n) & 0xffn);
  bytes[3] = Number((ts >> 16n) & 0xffn);
  bytes[4] = Number((ts >> 8n) & 0xffn);
  bytes[5] = Number(ts & 0xffn);
  for (let i = 0; i < 10; i++) bytes[6 + i] = rand[i];
  bytes[6] = (bytes[6] & 0x0f) | 0x70; // version 7 in high nibble of byte 6
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant in high 2 bits of byte 8
  const h = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// Mint Scout chat/message IDs locally. Was a server round-trip until Scout v2
// (May 2026) retired the `submitNewQuery` Next.js server action — see
// SCOUT_FAILURE.md for the retired multipart/RSC flow. IDs are now
// client-minted and the server accepts them on first use of /api/v1/chat.
function mintScoutIds() {
  return {
    chatId: buildScoutUuidv7() + "-a",
    msgId: buildScoutUuidv7(),
  };
}

// Streams a Scout answer via the background service worker's MAIN-world
// bridge (see SCOUT_MAINWORLD.md). The fetch to /api/v1/chat is issued
// from a hidden scout.yahoo.com tab's own realm because Envoy edge
// rejects direct extension fetches. Raw SSE chunks arrive over
// chrome.runtime.Port; parsing is done here so the frame protocol
// stays local to this file.
function scoutStreamChat(chatId, msgId, query, handlers, signal) {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: "scout-stream" });
    let buffer = "";
    let settled = false;
    const settle = (fn) => { if (settled) return; settled = true; try { port.disconnect(); } catch {} fn(); };

    const onAbort = () => settle(() => reject(new DOMException("aborted", "AbortError")));
    if (signal) {
      if (signal.aborted) { onAbort(); return; }
      signal.addEventListener("abort", onAbort, { once: true });
    }

    port.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "chunk" && typeof msg.text === "string") {
        buffer += msg.text;
        let idx;
        while ((idx = buffer.indexOf("\n\n")) !== -1) {
          const frame = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          const dataLine = frame.split("\n").find((l) => l.startsWith("data: "));
          if (!dataLine) continue;
          const payload = dataLine.slice(6);
          if (payload === "[DONE]") {
            handlers.done && handlers.done();
            settle(resolve);
            return;
          }
          try {
            const evt = JSON.parse(payload);
            handlers.event && handlers.event(evt);
          } catch { /* skip malformed */ }
        }
      } else if (msg.type === "done") {
        handlers.done && handlers.done();
        settle(resolve);
      } else if (msg.type === "error") {
        const label = msg.status ? `/api/v1/chat HTTP ${msg.status}` : (msg.message || "scout bridge error");
        settle(() => reject(new Error(label)));
      }
    });

    port.onDisconnect.addListener(() => {
      // Only surface a disconnect as an error if we haven't already settled
      // (streams that end cleanly will have already called resolve).
      settle(() => reject(new Error("scout bridge disconnected")));
    });

    port.postMessage({ type: "start", chatId, msgId, query });
  });
}

// Minimal markdown renderer for Scout's output format:
// - **bold** → <strong>
// - [text](url) → <a>
// - lines starting with "- " → <li> wrapped in <ul>
// - double newline → paragraph break
function renderScoutAnswerInline(s) {
  let html = s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  html = html.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, href) => {
    const safeHref = href.replace(/"/g, "&quot;");
    return `<a href="${safeHref}" target="_blank" rel="noopener">${txt}</a>`;
  });
  return html;
}

function renderScoutAnswerHTML(text) {
  const rawLines = text.split("\n");
  const out = [];
  let i = 0;
  let inUl = false;
  let inOl = false;
  let paraBuf = [];

  const flushPara = () => {
    if (paraBuf.length) {
      out.push(`<p>${renderScoutAnswerInline(paraBuf.join(" "))}</p>`);
      paraBuf = [];
    }
  };
  const closeLists = () => {
    if (inUl) { out.push("</ul>"); inUl = false; }
    if (inOl) { out.push("</ol>"); inOl = false; }
  };

  while (i < rawLines.length) {
    const line = rawLines[i];
    const trimmed = line.trim();

    if (
      i + 1 < rawLines.length &&
      /^\|.*\|\s*$/.test(line) &&
      /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/.test(rawLines[i + 1].trim())
    ) {
      flushPara();
      closeLists();
      const splitRow = (row) =>
        row.replace(/^\|/, "").replace(/\|\s*$/, "").split("|").map((c) => c.trim());
      const headers = splitRow(line);
      i += 2;
      const rows = [];
      while (i < rawLines.length && /^\|.*\|\s*$/.test(rawLines[i])) {
        rows.push(splitRow(rawLines[i]));
        i++;
      }
      const thead = headers
        .map((h) => `<th>${renderScoutAnswerInline(h)}</th>`)
        .join("");
      const tbody = rows
        .map(
          (r) =>
            `<tr>${r
              .map((c) => `<td>${renderScoutAnswerInline(c)}</td>`)
              .join("")}</tr>`
        )
        .join("");
      out.push(
        `<table class="scout-embed-table"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>`
      );
      continue;
    }

    const hMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      flushPara();
      closeLists();
      const level = Math.min(hMatch[1].length + 2, 6);
      out.push(`<h${level}>${renderScoutAnswerInline(hMatch[2])}</h${level}>`);
      i++;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      flushPara();
      if (inOl) { out.push("</ol>"); inOl = false; }
      if (!inUl) { out.push("<ul>"); inUl = true; }
      out.push(`<li>${renderScoutAnswerInline(trimmed.replace(/^[-*]\s+/, ""))}</li>`);
      i++;
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      flushPara();
      if (inUl) { out.push("</ul>"); inUl = false; }
      if (!inOl) { out.push("<ol>"); inOl = true; }
      out.push(`<li>${renderScoutAnswerInline(trimmed.replace(/^\d+\.\s+/, ""))}</li>`);
      i++;
      continue;
    }

    if (trimmed === "") {
      flushPara();
      closeLists();
      i++;
      continue;
    }

    if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
      flushPara();
      closeLists();
      out.push("<hr>");
      i++;
      continue;
    }

    closeLists();
    paraBuf.push(trimmed);
    i++;
  }

  flushPara();
  closeLists();
  return out.join("\n");
}

const SCOUT_STAR_SVG = `<svg viewBox="0 0 80 80" xmlns="http://www.w3.org/2000/svg" fill="none"><path class="scout-star-outer" fill-rule="evenodd" clip-rule="evenodd" d="M36.0062 12.8041C42.5458 5.68434 48.1023 -1.3607 52.9725 0.225859C57.8422 1.81278 58.1666 10.7708 59.2519 20.3725C59.9229 26.3634 62.7485 31.9251 67.1963 36.0058H67.1914C74.3148 42.5451 81.3602 48.1021 79.7745 52.9721C78.1876 57.842 69.2282 58.1701 59.6262 59.2515C53.6353 59.9225 48.0738 62.7481 43.9929 67.1959C37.4534 74.3156 31.8968 81.3607 27.0266 79.7741C22.1568 78.1874 21.8325 69.2292 20.7473 59.6275C20.0763 53.6365 17.2507 48.075 12.8029 43.9942C5.68355 37.4589 -1.35672 31.8978 0.224615 27.0279C1.80722 22.1577 10.7707 21.8338 20.3729 20.7485C26.3638 20.0776 31.9294 17.2518 36.0062 12.8041ZM35.2201 46.6977C32.4851 46.6978 30.2868 48.991 30.2868 51.6668C30.2871 54.3422 32.3242 56.4665 35.0589 56.4666C37.7933 56.4663 39.9949 54.216 39.9955 51.4975C39.9955 48.7783 37.9584 46.6977 35.2233 46.6977H35.2201ZM40.7377 25.9146L32.943 44.8666H41.6524L49.4471 25.9146H40.7377Z"/><path class="scout-star-cutout" d="M35.2233 46.6977C37.9584 46.6977 39.9955 48.7783 39.9955 51.4975C39.9949 54.216 37.7933 56.4663 35.0589 56.4666C32.3242 56.4665 30.2871 54.3422 30.2868 51.6668C30.2868 48.991 32.4851 46.6978 35.2201 46.6977H35.2233Z"/><path class="scout-star-cutout" d="M41.6524 44.8666H32.943L40.7377 25.9146H49.4471L41.6524 44.8666Z"/></svg>`;

// --- Scout link hover preview (Phase B of iteration 3) ---
// Citation events from Scout's SSE stream carry no metadata (only URL + tracking
// fields), so previews are populated entirely by background.js OG fetching.
// Cache is bounded; events delegate from .scout-embed-answer so they survive
// the innerHTML rewrites that fire on every text-delta.
const SCOUT_PREVIEW_CACHE_MAX = 50;
const scoutPreviewCache = new Map();
const SCOUT_PREVIEW_SHOW_DELAY = 200;
const SCOUT_PREVIEW_HIDE_DELAY = 120;
let scoutHoverShowTimer = null;
let scoutHoverHideTimer = null;
let scoutActivePreviewAnchor = null;
let scoutPreviewCardEl = null;

function scoutPreviewCacheSet(url, data) {
  if (scoutPreviewCache.size >= SCOUT_PREVIEW_CACHE_MAX) {
    const firstKey = scoutPreviewCache.keys().next().value;
    scoutPreviewCache.delete(firstKey);
  }
  scoutPreviewCache.set(url, data);
}

function ensureScoutLinkPreviewHost(panel) {
  if (scoutPreviewCardEl && panel.contains(scoutPreviewCardEl)) {
    return scoutPreviewCardEl;
  }
  scoutPreviewCardEl = document.createElement("div");
  scoutPreviewCardEl.className = "scout-link-preview";
  scoutPreviewCardEl.setAttribute("role", "tooltip");
  scoutPreviewCardEl.hidden = true;
  scoutPreviewCardEl.addEventListener("mouseenter", () => {
    if (scoutHoverHideTimer) { clearTimeout(scoutHoverHideTimer); scoutHoverHideTimer = null; }
  });
  scoutPreviewCardEl.addEventListener("mouseleave", () => hideLinkPreview());
  panel.appendChild(scoutPreviewCardEl);
  return scoutPreviewCardEl;
}

function fallbackPreviewFromUrl(url) {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.replace(/^www\./, "");
    const segments = parsed.pathname.split("/").filter(Boolean);
    return {
      title: null,
      description: null,
      favicon: `https://www.google.com/s2/favicons?domain=${hostname}&sz=64`,
      hostname,
      breadcrumb: segments.length ? hostname + " \u203A " + segments.slice(0, 3).join(" \u203A ") : hostname,
      url,
    };
  } catch {
    return { title: null, description: null, favicon: null, hostname: url, breadcrumb: url, url };
  }
}

async function getLinkPreviewData(url) {
  if (scoutPreviewCache.has(url)) return scoutPreviewCache.get(url);
  try {
    const data = await chrome.runtime.sendMessage({ action: "fetchLinkPreview", url });
    if (data) {
      scoutPreviewCacheSet(url, data);
      return data;
    }
  } catch {}
  const fallback = fallbackPreviewFromUrl(url);
  scoutPreviewCacheSet(url, fallback);
  return fallback;
}

function renderPreviewCard(card, data) {
  const title = data.title ? data.title.replace(/[<>]/g, "") : data.hostname;
  const desc = data.description ? data.description.replace(/[<>]/g, "") : "";
  const breadcrumb = data.breadcrumb || data.hostname || "";
  const faviconImg = data.favicon
    ? `<img src="${data.favicon}" alt="" loading="lazy" onerror="this.style.display='none'">`
    : "";
  card.innerHTML = `
    <div class="scout-link-preview-source">${faviconImg}<span>${data.hostname || ""}</span></div>
    <div class="scout-link-preview-title">${title}</div>
    ${desc ? `<div class="scout-link-preview-desc">${desc}</div>` : ""}
    <div class="scout-link-preview-breadcrumb">${breadcrumb}</div>
  `;
}

function positionPreviewCard(card, anchor, panel) {
  const anchorRect = anchor.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  // Keep the card at its CSS-capped max (340px) on wide sidepanels — no
  // point in a 700px hover card on a wide panel. Only shrink below 340px
  // when the panel is narrower than the card + side margin would allow.
  const fitsAtMax = panelRect.width - 16 >= 340;
  if (fitsAtMax) {
    card.style.maxWidth = "";
  } else {
    card.style.maxWidth = Math.max(180, panelRect.width - 16) + "px";
  }
  card.hidden = false;
  card.style.left = "0px";
  card.style.top = "0px";
  const cardRect = card.getBoundingClientRect();

  // Default: anchor below the link, left-aligned to the link
  let top = anchorRect.bottom - panelRect.top + 6;
  let left = anchorRect.left - panelRect.left;

  // Flip above if it would overflow the bottom of the viewport
  if (anchorRect.bottom + cardRect.height + 12 > window.innerHeight) {
    top = anchorRect.top - panelRect.top - cardRect.height - 6;
  }
  // Right-align if it would overflow the right edge
  if (left + cardRect.width > panelRect.width - 8) {
    left = Math.max(8, panelRect.width - cardRect.width - 8);
  }
  if (left < 8) left = 8;

  card.style.left = left + "px";
  card.style.top = top + "px";
}

async function showLinkPreview(anchor, panel) {
  const url = anchor.href;
  if (!url) return;
  const card = ensureScoutLinkPreviewHost(panel);
  scoutActivePreviewAnchor = anchor;
  const data = await getLinkPreviewData(url);
  // Bail if hover moved on while we were fetching
  if (scoutActivePreviewAnchor !== anchor) return;
  renderPreviewCard(card, data);
  positionPreviewCard(card, anchor, panel);
}

function hideLinkPreview(immediate = false) {
  if (scoutHoverShowTimer) { clearTimeout(scoutHoverShowTimer); scoutHoverShowTimer = null; }
  const doHide = () => {
    if (scoutPreviewCardEl) scoutPreviewCardEl.hidden = true;
    scoutActivePreviewAnchor = null;
    scoutHoverHideTimer = null;
  };
  if (immediate) { doHide(); return; }
  if (scoutHoverHideTimer) clearTimeout(scoutHoverHideTimer);
  scoutHoverHideTimer = setTimeout(doHide, SCOUT_PREVIEW_HIDE_DELAY);
}

function attachScoutLinkHoverHandlers(answerEl, panel) {
  const handleEnter = (e) => {
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a || !answerEl.contains(a)) return;
    if (scoutHoverHideTimer) { clearTimeout(scoutHoverHideTimer); scoutHoverHideTimer = null; }
    if (scoutHoverShowTimer) clearTimeout(scoutHoverShowTimer);
    scoutHoverShowTimer = setTimeout(() => {
      scoutHoverShowTimer = null;
      showLinkPreview(a, panel);
    }, SCOUT_PREVIEW_SHOW_DELAY);
  };
  const handleLeave = (e) => {
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a || !answerEl.contains(a)) return;
    if (scoutHoverShowTimer) { clearTimeout(scoutHoverShowTimer); scoutHoverShowTimer = null; }
    hideLinkPreview();
  };
  const handleKey = (e) => { if (e.key === "Escape") hideLinkPreview(true); };
  answerEl.addEventListener("mouseover", handleEnter);
  answerEl.addEventListener("mouseout", handleLeave);
  answerEl.addEventListener("focusin", handleEnter);
  answerEl.addEventListener("focusout", handleLeave);
  document.addEventListener("keydown", handleKey);
}

// Renders the follow-up UI at the bottom of a scout-embed. Toggles between
// an inline text input that starts a fresh inline Scout run (default) and
// a link out to scout.yahoo.com, based on scoutSettings.answerFollowUpInline.
function renderFollowupBar(actionsEl, chatId, query) {
  if (!actionsEl || !chatId) return;
  actionsEl.dataset.chatId = chatId;
  actionsEl.dataset.query = query || "";
  actionsEl.style.display = "block";
  actionsEl.innerHTML = "";
  if (scoutSettings.answerFollowUpInline) {
    const form = document.createElement("form");
    form.className = "scout-followup-form";
    form.innerHTML = `
      <input type="text" placeholder="Ask a follow up" aria-label="Ask a follow up">
      <button type="submit" aria-label="Send">
        <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 4l-8 8h5v8h6v-8h5z"/></svg>
      </button>
    `;
    const input = form.querySelector("input");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const q = (input.value || "").trim();
      if (!q) return;
      runScoutInline(q, q, "followup");
    });
    actionsEl.appendChild(form);
  } else {
    const continueUrl = `https://scout.yahoo.com/chat/${encodeURIComponent(chatId)}?fr=sct`;
    const bar = document.createElement("a");
    bar.className = "scout-followup-bar";
    bar.href = continueUrl;
    bar.target = "_blank";
    bar.rel = "noopener";
    bar.innerHTML = `
      <span class="scout-followup-bar-arrow"></span>
      <span>Ask a follow up</span>
      <span class="scout-followup-bar-submit">
        <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 4l-8 8h5v8h6v-8h5z"/></svg>
      </span>
    `;
    actionsEl.appendChild(bar);
  }
}

// Allow-list sanitizer for HTML harvested out of the Scout frame (scrape
// mode). The harvester already strips scripts/attrs, but we re-clean here
// so nothing untrusted from a cross-origin page enters our DOM: only these
// tags survive, only <a href> keeps an attribute, and href must be http(s).
const SCOUT_SCRAPE_ALLOWED = new Set(["A", "P", "BR", "HR", "STRONG", "B", "EM", "I", "UL", "OL", "LI", "CODE", "PRE", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "SPAN", "DIV", "TABLE", "THEAD", "TBODY", "TR", "TH", "TD"]);
function sanitizeScoutHtml(html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const walk = (el) => {
    for (const child of Array.from(el.childNodes)) {
      if (child.nodeType === 1) {
        if (!SCOUT_SCRAPE_ALLOWED.has(child.tagName)) {
          // Unwrap disallowed element: keep its children, drop the wrapper.
          while (child.firstChild) el.insertBefore(child.firstChild, child);
          child.remove();
          continue;
        }
        for (const attr of Array.from(child.attributes)) {
          if (child.tagName === "A" && attr.name === "href") {
            if (!/^https?:\/\//i.test(child.getAttribute("href") || "")) child.removeAttribute("href");
          } else {
            child.removeAttribute(attr.name);
          }
        }
        if (child.tagName === "A" && child.getAttribute("href")) {
          child.setAttribute("target", "_blank");
          child.setAttribute("rel", "noopener");
        }
        walk(child);
      }
    }
  };
  walk(tpl.content);
  return tpl.innerHTML;
}

// Apply the current display mode (scrape | frame) to an open embed wrap.
// scrape → native rendered answer visible, iframe covered but still on-
// screen and rendering (so Scout runs + the harvester works). frame →
// iframe visible, native answer hidden.
function applyScoutEmbedMode(wrap) {
  const mode = scoutSettings.scoutDisplay === "frame" ? "frame" : "scrape";
  wrap.classList.toggle("mode-frame", mode === "frame");
  wrap.classList.toggle("mode-scrape", mode === "scrape");
}

// Graceful fallback when scrape produced no answer (Scout changed its DOM,
// needs sign-in, or is just slow): reveal Scout's own frame so the user
// still sees something, and surface an "open in new tab" nudge.
function revealScoutFrameFallback(wrap, note) {
  if (wrap.classList.contains("has-answer")) return; // answer arrived; nothing to do
  wrap.classList.add("scrape-fallback");
  const waiting = wrap.querySelector(".scout-embed-scraped-waiting");
  if (waiting && note) waiting.textContent = note;
  const statusEl = wrap.querySelector(".scout-embed-frame-status");
  if (statusEl) statusEl.textContent = "Showing Scout's view";
}

// Embed the real Scout chat page. The user's own gesture inside Scout's UI
// (or the auto-run query on load) carries a genuine user activation, which
// is what lets the /api/v1/chat fetch succeed. injected/scout-harvest.js
// runs inside the frame and streams the answer back out; in scrape mode we
// render that natively, in frame mode we show Scout's own UI directly.
function runScoutEmbed(query, displayQuery) {
  const chatUrl = `https://scout.yahoo.com/chat?q=${encodeURIComponent(query)}&fr=konchYSG&fr2=konchYSGP`;
  console.log("[YE] Scout embed — loading iframe:", chatUrl);

  document.getElementById("scout-embed-frame-wrap")?.remove();

  const articleCard = document.querySelector(".article-info");
  const wrap = document.createElement("div");
  wrap.id = "scout-embed-frame-wrap";
  wrap.className = "scout-embed-frame-wrap";
  wrap.innerHTML = `
    <div class="scout-embed-frame-header">
      ${SCOUT_STAR_SVG}
      <span class="scout-embed-frame-title">${escapeHtml(displayQuery || "Scout")}</span>
      <span class="scout-embed-frame-status" aria-live="polite">Loading…</span>
      <div class="scout-embed-frame-actions">
        <button class="scout-embed-frame-open" title="Open in new tab" aria-label="Open in new tab">&#8599;</button>
        <button class="scout-embed-frame-close" title="Close" aria-label="Close">&times;</button>
      </div>
    </div>
    <div class="scout-embed-scraped" aria-live="polite">
      <div class="scout-embed-scraped-waiting">Asking Scout…</div>
      <div class="scout-embed-scraped-body scout-embed-answer"></div>
      <div class="scout-embed-related scout-embed-scraped-followups" style="display:none;"></div>
    </div>
    <iframe class="scout-embed-frame"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-storage-access-by-user-activation"
            referrerpolicy="origin"
            title="Yahoo Scout"></iframe>
  `;

  if (articleCard && articleCard.parentNode) {
    articleCard.insertAdjacentElement("afterend", wrap);
  } else {
    contentEl.insertBefore(wrap, contentEl.firstChild);
  }

  applyScoutEmbedMode(wrap);

  // Link hover-preview cards on scraped source links (delegated, so it
  // survives the innerHTML swaps as the answer streams in). The wrap is
  // position:relative in scrape mode, so it anchors the absolute card.
  const scrapedBody = wrap.querySelector(".scout-embed-scraped-body");
  if (scrapedBody) attachScoutLinkHoverHandlers(scrapedBody, wrap);

  const frame = wrap.querySelector(".scout-embed-frame");
  const statusEl = wrap.querySelector(".scout-embed-frame-status");
  frame.src = chatUrl;

  let loaded = false;
  frame.addEventListener("load", () => { loaded = true; statusEl.textContent = ""; });
  // If the frame never fires load (blocked, X-Frame-Options survived), warn.
  setTimeout(() => {
    if (!loaded) statusEl.textContent = "Frame blocked — try Open in new tab";
  }, 8000);

  // Scrape safety net: if no answer has been harvested within 9s (Scout
  // changed its DOM, needs sign-in, or is slow), reveal Scout's own frame
  // so the user always sees something rather than an endless "Asking Scout…".
  setTimeout(() => {
    if (scoutSettings.scoutDisplay !== "frame" && !wrap.classList.contains("has-answer")) {
      revealScoutFrameFallback(wrap, "Couldn't render inline — showing Scout's own view.");
    }
  }, 9000);

  wrap.querySelector(".scout-embed-frame-close").addEventListener("click", () => {
    hideLinkPreview(true);
    wrap.remove();
    // Restore the "Ask Scout" prompt bar — without this, closing the embed
    // left no way to re-open it for the current article.
    if (currentCleanTitle || currentUrl) {
      showScoutTopBar(currentCleanTitle || "", currentUrl);
    }
  });
  wrap.querySelector(".scout-embed-frame-open").addEventListener("click", () => {
    chrome.tabs.create({ url: chatUrl });
  });
}

async function runScoutInline(query, displayQuery, kind = "overview", opts = {}) {
  if (!SCOUT_INLINE_ENABLED) {
    if (SCOUT_EMBED_ENABLED) {
      runScoutEmbed(query, displayQuery);
      return;
    }
    const url = SCOUT.fallbackUrl(query);
    console.log("[YE] Scout inline disabled — opening fallback tab:", url);
    try {
      await chrome.tabs.create({ url });
    } catch (err) {
      console.error("[YE] chrome.tabs.create failed for Scout fallback:", err);
      // Last-ditch fallback: try window.open (works in side panel context
      // via user-gesture inheritance from the click that triggered this).
      window.open(url, "_blank");
    }
    return;
  }
  const { viaBack = false } = opts;
  hideScoutTopBar();
  const articleCard = document.querySelector(".article-info");
  if (!articleCard) return;
  articleCard.classList.add("scout-active");
  const wrap = ensureScoutStickyWrap(articleCard);

  if (kind === "overview" && !viaBack) scoutNavStack.length = 0;
  scoutNavStack.push({ query, displayQuery: displayQuery || "", kind });
  const previous = scoutNavStack.length >= 2 ? scoutNavStack[scoutNavStack.length - 2] : null;

  // Overview header lives INSIDE .article-info so the whole thing is a
  // single sticky element. No dual-sticky, no gap, no bleed-through.
  let overviewHost = articleCard.querySelector(".article-info-overview");
  if (!overviewHost) {
    overviewHost = document.createElement("div");
    overviewHost.className = "article-info-overview";
    articleCard.appendChild(overviewHost);
  }
  overviewHost.classList.remove("done");
  let titleInner;
  if (previous) {
    const backTarget = previous.kind === "overview"
      ? "overview"
      : (previous.displayQuery || "previous");
    titleInner = `
      <button type="button" class="scout-nav-back-zone" aria-label="Back to ${escapeHtml(backTarget)}">
        <svg class="scout-nav-arrow" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
        <span class="scout-nav-text">
          <span class="scout-nav-current" title="${escapeHtml(displayQuery || "")}">${escapeHtml(displayQuery || "Overview")}</span>
          <span class="scout-nav-back-label">Back to ${escapeHtml(backTarget)}</span>
        </span>
      </button>`;
  } else {
    titleInner = `
      ${SCOUT_STAR_SVG}
      <span class="scout-nav-label">Overview</span>`;
  }
  overviewHost.innerHTML = `
    <div class="scout-embed-header">
      <div class="scout-embed-title">
        ${titleInner}
        <span class="scout-embed-spinner" aria-hidden="true"></span>
      </div>
      <button class="scout-embed-close" title="Close" aria-label="Close">&times;</button>
    </div>
  `;
  const backZone = overviewHost.querySelector(".scout-nav-back-zone");
  if (backZone) backZone.addEventListener("click", navigateScoutBack);

  // Scout answer/readmore/related live in a SIBLING slot inside the sticky
  // wrap so they scroll naturally while the card + Overview stay pinned.
  // Placing the slot inside the wrap (not as a sibling of the card) is
  // what makes the card un-stick when Scout content ends.
  let slot = document.getElementById("scout-embed-slot");
  if (!slot) {
    slot = document.createElement("div");
    slot.id = "scout-embed-slot";
  }
  if (slot.parentNode !== wrap) {
    wrap.appendChild(slot);
  }

  if (currentScoutAbort) currentScoutAbort.abort();
  currentScoutAbort = new AbortController();
  const signal = currentScoutAbort.signal;

  slot.innerHTML = "";
  const panel = document.createElement("div");
  panel.className = "scout-embed";
  const questionMarkup = (kind !== "overview" && displayQuery)
    ? `<div class="scout-embed-question">${escapeHtml(displayQuery)}</div>`
    : "";
  panel.innerHTML = `
    <div class="scout-embed-main">
      ${questionMarkup}
      <div class="scout-embed-answer"></div>
      <div class="scout-embed-readmore" style="display:none;"></div>
      <div class="scout-embed-related" style="display:none;"></div>
    </div>
    <div class="scout-embed-actions" style="display:none;"></div>
  `;
  slot.appendChild(panel);
  overviewHost.querySelector(".scout-embed-close").addEventListener("click", () => {
    if (currentScoutAbort) { currentScoutAbort.abort(); currentScoutAbort = null; }
    hideLinkPreview(true);
    scoutPreviewCardEl = null;
    scoutNavStack.length = 0;
    slot.innerHTML = "";
    overviewHost.remove();
    const liveCard = document.querySelector(".article-info");
    if (liveCard) liveCard.classList.remove("scout-active");
    forgetScoutDomForUrl(currentUrl);
    if (currentCleanTitle || currentUrl) {
      showScoutTopBar(currentCleanTitle || "", currentUrl);
    }
  });


  const answerEl = panel.querySelector(".scout-embed-answer");
  const readmoreEl = panel.querySelector(".scout-embed-readmore");
  const relatedEl = panel.querySelector(".scout-embed-related");
  const actionsEl = panel.querySelector(".scout-embed-actions");

  scoutPreviewCardEl = null;
  attachScoutLinkHoverHandlers(answerEl, panel.querySelector(".scout-embed-main"));

  let answerBuffer = "";
  let chatId = null;

  function renderContinueButton() {
    if (!chatId) return;
    if (actionsEl.querySelector(".scout-followup-bar, .scout-followup-form")) return;
    renderFollowupBar(actionsEl, chatId, query);
  }

  function showErrorCard(msg) {
    panel.classList.add("done");
    overviewHost.classList.add("done");
    answerEl.innerHTML = "";
    readmoreEl.style.display = "none";
    relatedEl.style.display = "none";
    actionsEl.style.display = "flex";
    const err = document.createElement("div");
    err.className = "scout-embed-error";
    err.innerHTML = `<strong>Couldn't load inline.</strong> ${escapeHtml(msg)}<div style="margin-top:6px;"><button>Open in Scout &rarr;</button></div>`;
    answerEl.appendChild(err);
    actionsEl.innerHTML = "";
    err.querySelector("button").addEventListener("click", () => {
      chrome.tabs.create({ url: SCOUT.fallbackUrl(query) });
    });
  }

  try {
    const { chatId: cid, msgId } = mintScoutIds();
    chatId = cid;

    await scoutStreamChat(chatId, msgId, query, {
      event(evt) {
        switch (evt.type) {
          case "text-delta":
            answerBuffer += evt.delta || "";
            answerEl.innerHTML = renderScoutAnswerHTML(answerBuffer);
            break;
          case "data-readMore":
            if (evt.data && evt.data.url) {
              readmoreEl.style.display = "block";
              const label = evt.data.urlDisplayName || evt.data.title || evt.data.url;
              readmoreEl.innerHTML = `More context: <a href="${escapeHtml(evt.data.url)}" target="_blank" rel="noopener">${escapeHtml(label)}</a>`;
            }
            break;
          case "data-related-queries":
            if (Array.isArray(evt.data) && evt.data.length) {
              relatedEl.style.display = "flex";
              relatedEl.innerHTML = "";
              evt.data.forEach((q) => {
                const chip = document.createElement("button");
                chip.className = "scout-embed-related-chip";
                chip.textContent = q;
                chip.addEventListener("click", () => {
                  if (scoutSettings.answerRelatedInline) {
                    runScoutInline(q, q, "related");
                  } else {
                    chrome.tabs.create({ url: SCOUT.fallbackUrl(q) });
                  }
                });
                relatedEl.appendChild(chip);
              });
            }
            break;
          case "finish":
            panel.classList.add("done");
            overviewHost.classList.add("done");
            renderContinueButton();
            break;
        }
      },
      done() { panel.classList.add("done"); overviewHost.classList.add("done"); renderContinueButton(); },
    }, signal);
  } catch (err) {
    if (err.name === "AbortError") return;
    console.error("[ScoutEmbed] error:", err);
    showErrorCard(err.message || "Unknown error");
  }
}
function hideScoutTopBar() {
  const slot = document.getElementById("scout-top-bar-slot");
  if (slot) slot.innerHTML = "";
}

function showScoutTopBar(title, pageUrl, container) {
  const articleCard = container || document.querySelector(".article-info");
  if (!articleCard) return;

  // Always update the cached title so a later toggle-on can re-render even if
  // the bar wasn't shown this pass.
  currentCleanTitle = title || "";

  // Honour the user's setting — when turned off, ensure the slot is empty so
  // the article card has no Scout button and no leftover whitespace.
  if (!scoutSettings.showScoutSearchButton) {
    const existing = articleCard.querySelector("#scout-top-bar-slot");
    if (existing) existing.innerHTML = "";
    return;
  }

  let slot = articleCard.querySelector("#scout-top-bar-slot");
  if (!slot) {
    slot = document.createElement("div");
    slot.id = "scout-top-bar-slot";
    articleCard.appendChild(slot);
  }

  const scoutQuery = buildScoutQuestion(title, pageUrl);
  let scoutDisplay = title
    ? title.replace(/\s*[-|]\s*[^-|]+$/, "").trim()
    : "the latest news";
  if (scoutDisplay.length > 120) scoutDisplay = scoutDisplay.slice(0, 117) + "...";

  slot.innerHTML = "";
  const bar = document.createElement("div");
  bar.className = "scout-top-bar";
  bar.setAttribute("role", "button");
  bar.setAttribute("tabindex", "0");
  bar.setAttribute("aria-label", "Ask Scout for more information");
  bar.innerHTML = `
    <button class="scout-top-bar-star" type="button" aria-label="Type your own question">${SCOUT_STAR_SVG}</button>
    <span class="scout-top-bar-cta">Ask Scout for more information</span>
    <input class="scout-top-bar-input" type="text" placeholder="Ask Scout anything" aria-label="Ask Scout" />
    <button class="scout-top-bar-clear" type="button" title="Clear" aria-label="Clear">&times;</button>
    <button class="scout-top-bar-submit" type="button" title="Ask Scout" aria-label="Ask Scout">
      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M7.795-.03.881 6.95 2.3 8.358l4.494-4.536v12.122h2V3.822l4.493 4.536 1.421-1.407z"/></svg>
    </button>
  `;
  const starBtn = bar.querySelector(".scout-top-bar-star");
  const input = bar.querySelector(".scout-top-bar-input");
  const clearBtn = bar.querySelector(".scout-top-bar-clear");
  const submitBtn = bar.querySelector(".scout-top-bar-submit");

  input.dataset.defaultQuery = scoutQuery;
  input.dataset.defaultDisplay = scoutDisplay;

  const enterEditMode = () => {
    if (bar.classList.contains("editing")) return;
    bar.classList.add("editing");
    input.value = "";
    input.focus();
  };

  const exitEditMode = () => {
    bar.classList.remove("editing");
    input.value = "";
    input.blur();
  };

  const submitDefault = () => {
    hideScoutTopBar();
    runScoutInline(input.dataset.defaultQuery, input.dataset.defaultDisplay);
  };

  const submitTyped = () => {
    const typed = input.value.trim();
    if (!typed) return;
    hideScoutTopBar();
    runScoutInline(typed, typed);
  };

  // Click on the bar (anywhere not on the star/input/buttons) → submit default query
  bar.addEventListener("click", (e) => {
    if (bar.classList.contains("editing")) return;
    if (e.target.closest(".scout-top-bar-star, .scout-top-bar-input, .scout-top-bar-submit, .scout-top-bar-clear")) return;
    submitDefault();
  });
  bar.addEventListener("keydown", (e) => {
    if (bar.classList.contains("editing")) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      submitDefault();
    }
  });

  // Star click → enter edit mode
  starBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (bar.classList.contains("editing")) {
      exitEditMode();
    } else {
      enterEditMode();
    }
  });

  input.addEventListener("click", (e) => e.stopPropagation());
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submitTyped();
    } else if (e.key === "Escape") {
      e.preventDefault();
      exitEditMode();
    }
  });

  clearBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (input.value) {
      input.value = "";
      input.focus();
    } else {
      exitEditMode();
    }
  });

  submitBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    submitTyped();
  });

  slot.appendChild(bar);
}

// ================ END SCOUT EMBED ================

function showSearchBar(title, url, opts = {}) {
  const homeMode = !!opts.homeMode;

  let searchHref;
  if (homeMode) {
    searchHref = "https://search.yahoo.com/?fr=konchYSG&fr2=konchYSGP";
  } else {
    const baseSearch = url || `https://search.yahoo.com/search?p=${encodeURIComponent(title || "")}`;
    try {
      const su = new URL(baseSearch);
      su.searchParams.set("fr", "konchYSG");
      su.searchParams.set("fr2", "konchYSGP");
      searchHref = su.toString();
    } catch {
      searchHref = baseSearch + (baseSearch.includes("?") ? "&" : "?") + "fr=konchYSG&fr2=konchYSGP";
    }
  }

  let slot = document.getElementById("bottom-search-pill-slot");
  if (!slot) {
    const content = document.getElementById("content");
    if (!content) return;
    slot = document.createElement("div");
    slot.id = "bottom-search-pill-slot";
    content.appendChild(slot);
  } else if (slot.parentNode) {
    // Ensure it stays as the last child of #content even if content was re-rendered
    slot.parentNode.appendChild(slot);
  }
  slot.innerHTML = "";

  const pill = document.createElement("a");
  pill.className = "bottom-search-pill";
  pill.href = searchHref;
  pill.target = "_blank";
  pill.rel = "noopener";
  pill.innerHTML = `
    <span class="bottom-search-pill-text">Search Yahoo for more</span>
    <span class="bottom-search-pill-arrow" aria-hidden="true">
      <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z"/></svg>
    </span>
  `;
  slot.appendChild(pill);
}

// Build a contextual question for Scout from article title + page URL
function buildScoutQuestion(title, pageUrl) {
  if (!title && !pageUrl) return "What's happening in the news?";
  // Strip trailing source attribution like " - CNN" or " | Reuters"
  const clean = title
    ? title.replace(/\s*[-|]\s*[^-|]+$/, "").trim()
    : "";

  // Richer framing for YouTube/TikTok — a bare title gives Scout much less
  // to work with than on an article (no body text to fall back on), so
  // creator + hashtags (real signal, not just the page title) get folded in.
  if (currentVideoContext && clean) {
    const { platform, creator, hashtags, topics } = currentVideoContext;
    const who = creator ? ` from ${creator}` : "";
    const tags = hashtags?.length ? ` (${hashtags.slice(0, 5).map((h) => "#" + h).join(" ")})` : "";
    // Topics (TikTok's own related-search suggestions for this video) only
    // supplement when there are no hashtags — real case: a video with a
    // near-empty caption and zero hashtags still had genuinely on-topic
    // suggested words ("heat aggression", "heat exhaustion") that hashtags
    // would have provided if present. Redundant noise when hashtags already
    // cover it, so it's an either/or, not both.
    const topicsPart = (!hashtags?.length && topics?.length) ? ` — about: ${topics.slice(0, 4).join(", ")}` : "";
    const urlPart = pageUrl ? `: ${pageUrl}` : "";
    return `Tell me more about this ${platform} video${who}: "${clean}"${tags}${topicsPart}${urlPart}`;
  }

  // Richer framing for Social/Post mode (Reddit/X/Instagram/etc.) — same idea
  // as the video branch above. Without this, a post's real caption/body text
  // (already captured by extractPageMetadata) never reached Scout at all —
  // only the caption's truncated first-line "title" and the page URL, which
  // for a long caption can read as barely more than the URL alone.
  if (currentPostContext && (currentPostContext.excerpt || clean)) {
    // Comment/like counts were dropped from this template on purpose — Iain
    // flagged they're less relevant to Scout and go stale immediately (a
    // count from the moment of capture, not from whenever Scout's answer is
    // actually read). A real top comment (see topComment/firstComment below)
    // is a better signal than a bare count, where it's capturable at all.
    const { platform, author, date, excerpt, firstComment } = currentPostContext;
    const platformPart = platform ? ` ${platform}` : "";
    const datePart = date ? ` from ${date}` : "";
    const who = author ? ` by ${author}` : "";
    const content = excerpt || clean;
    const commentClause = firstComment ? ` with people commenting things like "${firstComment}" in response.` : ".";
    const urlPart = pageUrl ? ` ${pageUrl}` : "";
    return `Tell me more about this${platformPart} post${datePart}${who}. They say "${content}"${commentClause}${urlPart}`;
  }

  if (clean && pageUrl) return `Tell me more about ${clean}: ${pageUrl}`;
  if (clean) return `Tell me more about ${clean}`;
  if (pageUrl) return `Tell me more about ${pageUrl}`;
  return "What's happening in the news?";
}

function urlToTitle(url) {
  try {
    const slug = new URL(url).pathname.split("/").pop() || "";
    const cleaned = slug.replace(/-\d+\.html$/, "").replace(/-/g, " ");
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1) || url;
  } catch {
    return url;
  }
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// --- Hide broken favicon images (CSP-safe, no inline handlers) ---
document.addEventListener("error", (e) => {
  if (e.target.tagName === "IMG" && e.target.hasAttribute("data-favicon")) {
    e.target.style.display = "none";
  }
}, true);

// --- Scroll-triggered paywall detection ---
// The MutationObserver watcher (injected into the page) sends this message
// when it detects a paywall overlay being added to the DOM after page load.
chrome.runtime.onMessage.addListener((msg) => {
  // --- Scout iframe-embed harvest (recon + logged-out detection) ---
  // These come from injected/scout-harvest.js running inside the embedded
  // Scout iframe. For now we log them so a live test run tells us whether
  // cookies survive and what the real answer-DOM selectors are. Streamed
  // answer text is captured but not yet re-rendered into our own UI.
  if (msg.type === "scout-harvest-recon") {
    console.log("[YE][harvest] RECON:", {
      url: msg.url,
      broken: msg.broken,
      matchedSelector: msg.matchedSelector,
      candidates: msg.candidates,
      bodyLen: msg.bodyLen,
    });
    // Note: we deliberately do NOT surface a status from recon.broken —
    // it's racy (fires before Scout hydrates). Real breakage is handled by
    // the login-redirect check + the no-answer timeout in runScoutEmbed.
    return;
  }
  if (msg.type === "scout-harvest-broken") {
    console.warn("[YE][harvest] Scout redirected to login:", msg.url);
    const wrap = document.getElementById("scout-embed-frame-wrap");
    if (wrap) revealScoutFrameFallback(wrap, "Scout needs you to sign in — open it in a tab.");
    return;
  }
  if (msg.type === "scout-harvest-answer") {
    console.log(`[YE][harvest] answer via ${msg.selector} (${msg.text.length} chars):`, msg.text.slice(0, 120));
    const wrap = document.getElementById("scout-embed-frame-wrap");
    if (!wrap) return;
    wrap.classList.add("has-answer");
    const waiting = wrap.querySelector(".scout-embed-scraped-waiting");
    const body = wrap.querySelector(".scout-embed-scraped-body");
    if (waiting) waiting.style.display = "none";
    if (body) {
      // Prefer the cleaned HTML (keeps links/lists/tables); fall back to text.
      if (msg.html) {
        body.innerHTML = sanitizeScoutHtml(msg.html);
        // Match the original renderer: tables get the styled class.
        body.querySelectorAll("table").forEach((t) => t.classList.add("scout-embed-table"));
      } else {
        body.textContent = msg.text || "";
      }
    }
    // Suggested follow-up questions → clickable chips; clicking launches a
    // fresh Scout embed with that question (reuses the related-chip styling).
    const related = wrap.querySelector(".scout-embed-scraped-followups");
    if (related) {
      const fps = Array.isArray(msg.followups) ? msg.followups : [];
      if (fps.length) {
        related.innerHTML = "";
        const label = document.createElement("div");
        label.className = "scout-embed-followups-label";
        label.textContent = "Ask a follow-up";
        related.appendChild(label);
        for (const q of fps) {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "scout-embed-related-chip";
          chip.textContent = q;
          chip.addEventListener("click", () => runScoutEmbed(q, q));
          related.appendChild(chip);
        }
        related.style.display = "flex";
      } else {
        related.style.display = "none";
      }
    }
    return;
  }

  if (msg.action === "paywallDetected") {
    // Flip badge → "Paywall" (could be in "free" or "checking" state)
    const badge = document.querySelector(".paywall-badge.free, .paywall-badge.checking, .paywall-badge.limited");
    if (badge) {
      badge.className = "paywall-badge locked";
      badge.textContent = "Paywall";
    }
    syncSectionFreeBadges();
  }

  // TikTok "For You" feed: the in-view video changed via scroll. Confirmed
  // live that TikTok never updates window.location/history.state on this
  // feed (unlike single-video permalink pages, which do), so the normal
  // URL-comparison re-init triggers (onUpdated/onActivated/the 3s poll
  // above) never fire here — this message is the only signal we get.
  // Carries the new video's own DOM-extracted data directly (see
  // injected/tiktok-feed-watcher.js) rather than a URL, since re-running
  // extractPageMetadata against the top document would just re-read the
  // same page shell TikTok never navigates away from.
  if (msg.action === "tiktokFeedVideoChanged") {
    if (msg.tabId !== currentTabId) {
      console.log("[YE][tiktok-feed] side panel ignoring message for a different tab", { msgTabId: msg.tabId, currentTabId });
      return;
    }
    console.log("[YE][tiktok-feed] side panel rendering", msg.video?.awemeId);
    renderTikTokFeedVideo(msg.video);
    return;
  }
});

// Render a TikTok "For You" feed video the user scrolled to, using data
// extracted directly from its own DOM container (see
// injected/tiktok-feed-watcher.js) instead of extractPageMetadata — the feed
// page itself never navigates (confirmed live: window.location.href and
// history.state are unchanged across scrolling through many videos), so
// there's no fresh top-document read to re-run; extractPageMetadata's own
// hydration-payload lookup also comes up empty on this page (confirmed live:
// __UNIVERSAL_DATA_FOR_REHYDRATION__'s __DEFAULT_SCOPE__ has no
// "video-detail" key here, unlike single-video permalink pages). The
// metadata object below mirrors extractPageMetadata's TikTok-branch shape
// closely enough to reuse showArticleInfo/searchYahooForMetadata/
// buildScoutQuestion unchanged.
function renderTikTokFeedVideo(video) {
  if (!video) return;
  // Dedup — the content script already debounces, but a stray duplicate
  // message for the video already on screen should still be a no-op here.
  if (video.awemeId && video.awemeId === lastTikTokFeedAwemeId) return;
  lastTikTokFeedAwemeId = video.awemeId || lastTikTokFeedAwemeId;

  const thisInit = ++initId;

  // Detach the outgoing video's Scout DOM (if any) under ITS OWN synthetic
  // URL — deliberately currentTikTokFeedVideoUrl here, NOT the shared
  // currentUrl. See the currentTikTokFeedVideoUrl declaration above for why:
  // currentUrl must keep matching the real tab.url so the 3s poll and
  // onActivated/onUpdated don't see a permanent mismatch and re-trigger
  // init() in a loop.
  stashScoutDomForUrl(currentTikTokFeedVideoUrl);

  const creator = video.creator || "";
  const caption = video.caption || "";
  // A real, navigable permalink when we have both pieces (the common case —
  // the item's own author link is essentially always present); otherwise a
  // synthetic-but-unique key so URL-keyed caches (Scout DOM stash, last-
  // visited-article) don't collide across different videos. Note: currentUrl
  // is intentionally NOT touched here (see currentTikTokFeedVideoUrl above).
  const permalinkUrl = (creator && video.awemeId)
    ? `https://www.tiktok.com/@${creator}/video/${video.awemeId}`
    : `https://www.tiktok.com/foryou#${video.awemeId || Date.now()}`;
  currentTikTokFeedVideoUrl = permalinkUrl;

  // Title derivation mirrors extractPageMetadata's TikTok branch: caption's
  // first line, hashtags stripped — the feed has no <h1> or usable
  // og:title either (confirmed live, same as permalink pages).
  let title = caption.split("\n")[0].replace(/\s*#\S+/g, "").trim().slice(0, 150);
  if (!title) title = creator ? `Video by @${creator}` : "TikTok video";

  const metadata = {
    title,
    titleCandidates: [title],
    description: caption,
    bodyExcerpt: caption.slice(0, 2500),
    url: permalinkUrl,
    source: "TikTok",
    author: creator,
    isPaywalled: false,
    isMetered: false,
    sharedUrl: null,
    isSocialMedia: false,
    isPostBased: false,
    isPodcast: false,
    isPodcastShow: false,
    podcastShowName: null,
    podcastGuests: [],
    commentCount: parseAbbreviatedCount(video.stats?.comments),
    commentCountFound: !!video.stats?.comments,
    isVideoPost: true,
    videoPlatform: "TikTok",
    videoCreator: creator,
    videoUploadDate: null,
    videoHashtags: Array.isArray(video.hashtags) ? video.hashtags : [],
    videoStats: video.stats ? {
      likes: parseAbbreviatedCount(video.stats.likes),
      comments: parseAbbreviatedCount(video.stats.comments),
      favorites: parseAbbreviatedCount(video.stats.favorites),
      shares: parseAbbreviatedCount(video.stats.shares),
    } : null,
    // Not available from a feed item's own container DOM (unlike the
    // permalink-page hydration payload) — left null/empty rather than
    // guessed at.
    videoDuration: null,
    videoTopics: [],
  };

  // Reset UI exactly like init() does for a real navigation.
  contentEl.innerHTML = `
    <div class="status loading" id="status">
      <div class="spinner"></div>
      <span>Analyzing page...</span>
    </div>
  `;

  sourceCommentCount = metadata.commentCount || 0;
  sourceCommentCountConfirmed = !!metadata.commentCountFound;

  // Cache for the new-tab "last visited article" card — same as init()'s.
  try {
    chrome.storage.local.set({
      lastVisitedArticle: { title: metadata.title, url: permalinkUrl, source: "TikTok", timestamp: Date.now() },
    });
  } catch {}

  document.getElementById("status")?.remove();
  showArticleInfo(metadata);

  // Cache video context for buildScoutQuestion — mirrors init()'s own
  // currentVideoContext assignment right after showArticleInfo.
  currentVideoContext = { platform: "TikTok", creator, hashtags: metadata.videoHashtags, topics: metadata.videoTopics };

  // TikTok feed videos are never paywalled — flip the "checking" badge
  // straight to Free instead of leaving it in its initial invisible
  // "checking" state, since we never run a recheckPaywall executeScript pass
  // for these (there's no top-document paywall concept to check here).
  const badge = document.querySelector(".paywall-badge.checking");
  if (badge) badge.className = "paywall-badge free";

  // If this exact video had a Scout overview from earlier in this session
  // (user scrolled past it, then back), reattach and skip the search pass.
  if (restoreScoutDomForUrl(permalinkUrl)) return;

  searchYahooForMetadata(metadata, thisInit, permalinkUrl);
}

// Parses TikTok's abbreviated stat strings ("25.6M", "249.7K", "6082") into
// an approximate integer — same rough shape extractPageMetadata's YouTube/
// TikTok branches already put in metadata.videoStats/commentCount (those
// come from raw JSON fields, these are display strings, hence the parse).
function parseAbbreviatedCount(text) {
  if (!text) return 0;
  const m = String(text).trim().match(/^([\d.]+)\s*([KMB])?$/i);
  if (!m) return parseInt(String(text).replace(/[^0-9]/g, ""), 10) || 0;
  const num = parseFloat(m[1]);
  const mult = { K: 1e3, M: 1e6, B: 1e9 }[m[2]?.toUpperCase()] || 1;
  return Math.round(num * mult);
}

// --- Refresh behavior ---
// Results are static unless: (1) user clicks Refresh, (2) page URL changes,
// or (3) user switches to a different tab. No auto-refresh on minor page
// updates (resource loads, SPA state changes, etc.)

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  let newUrl = "";
  try {
    const tab = await chrome.tabs.get(tabId);
    newUrl = tab?.url || "";
  } catch {}
  // Same URL as what's already rendered (e.g. duplicate tab) — no-op.
  if (newUrl && normalizeUrlForCompare(newUrl) === normalizeUrlForCompare(currentUrl || "")) {
    currentTabId = tabId;
    return;
  }
  // Detach the current UI under its URL so a future return restores it.
  stashUiForUrl(currentUrl);
  // If we have a snapshot for the newly-activated tab's URL, reattach it
  // and skip init entirely. onUpdated still handles real navigations.
  if (newUrl && restoreUiForUrl(newUrl)) {
    currentTabId = tabId;
    currentUrl = newUrl;
    return;
  }
  scheduleInit(0);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  // Only re-init if the URL actually changed (navigation), not on every status update.
  // Normalize to ignore tracking param / hash changes that don't change page content.
  if (tabId === currentTabId && changeInfo.url &&
      normalizeUrlForCompare(changeInfo.url) !== normalizeUrlForCompare(currentUrl || "")) {
    // Detach the live Scout overview/slot under the OLD URL before reassigning
    // currentUrl. Otherwise init()'s own stashScoutDomForUrl(currentUrl) at the
    // top would mis-key the OLD article's Scout DOM under the NEW URL, and the
    // subsequent restoreScoutDomForUrl would early-return and skip the Yahoo
    // search entirely — leaving the panel with no results sections.
    stashScoutDomForUrl(currentUrl);
    currentUrl = changeInfo.url;
    // Delay for SPA navigations (YouTube, MSN) — DOM needs time to update
    scheduleInit(1500);
  }
});

// SPA URL change detection — poll active tab URL directly every 3 seconds.
// Fallback for SPAs (MSN, etc.) when content script messages are unreliable.
// 3s is sufficient since chrome.tabs.onUpdated already catches most navigations.
const pollIntervalId = setInterval(async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.url && !tab.url.startsWith("chrome://") &&
        normalizeUrlForCompare(tab.url) !== normalizeUrlForCompare(currentUrl || "")) {
      // Same reasoning as in chrome.tabs.onUpdated above: detach under the OLD
      // URL before reassigning currentUrl, so init() doesn't mis-key Scout DOM.
      stashScoutDomForUrl(currentUrl);
      currentUrl = tab.url;
      // Delay for SPA navigations (YouTube, MSN) — DOM needs time to update
      scheduleInit(1500);
    }
  } catch {}
}, 3000);

refreshBtn.addEventListener("click", () => {
  forgetScoutDomForUrl(currentUrl);
  forgetUiForUrl(currentUrl);
  currentUrl = null; // Force fresh results
  init();
});

window.addEventListener("scroll", scheduleScoutUnstuckUpdate, { passive: true });

initSettingsDropdown();
loadScoutSettings();

scheduleInit(0);
