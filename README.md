# Yahoo Everywhere — Technical Overview

*Chrome Extension (Manifest V3) | Internal Document — see `manifest.json` for the current version number, and `ROADMAP.md` for what's in progress right now*

---

## Status

Forked from `yahoo-content-guide` (the original per-article companion, still described in most of this doc) and built out into a broader product: per-property tiles (Finance/Sports data directly on Yahoo pages), an enriched new-tab/start-page dashboard, and opt-in paywall labeling, alongside the original Go Deeper/Related/Other article-companion flow. Full phase-by-phase history, known issues, and what's next live in `ROADMAP.md` — this doc covers architecture and how the pieces fit together, not day-to-day status.

## What It Does

Yahoo Everywhere is a Chrome extension with three layers, all in the same side panel:

- **On any news article**, opening the side panel surfaces related coverage, alternative perspectives, video, and a Yahoo Scout AI deep-dive — all drawn from Yahoo's content and publisher network. When the article is behind a paywall on sites like Business Insider, Fortune, or The Wall Street Journal, the extension surfaces free (with ads) versions of the same story through Yahoo's publisher partnerships, so you can keep reading without losing the thread. Paywall status can optionally be shown as a badge (see Settings below), but the free-alternative results themselves show regardless of that setting.
- **When the article mentions a company or sports team/league** (detected from the title/description/body text — this isn't restricted to Yahoo Finance/Sports pages, any article that names a public company or a pro sports team qualifies), a property tile also appears: ticker price and news for a stock, or a score card/standings/live-game data for a team or league, read directly from Yahoo's own APIs, no search involved. See "Property Tiles" below.
- **On a new tab, or anywhere there's no article to analyze** (a search page, a social feed, a browser-internal page), the side panel falls back to a start-page dashboard: a Scout entry point, a link back to whatever you were last reading, and News/Sports/Finance tabs of what's currently trending. See "New Tab / Start-Page Experience" below.

### User Flow

1. Visit any news article
2. Click the extension icon to open the side panel
3. The extension reads the page, detects if it's paywalled, and searches Yahoo
4. Results appear in three tiers:
   - **Go Deeper on Yahoo** — the same article or closely matched coverage, free to read. Marked with a "Free" badge when the original is paywalled and paywall labels are enabled (Settings → Article).
   - **Related on Yahoo** — related coverage from Yahoo's network that adds context or alternative perspectives.
   - **Other Results** — external sources surfaced by Yahoo search, split into Articles and Videos with pill tab toggles.

Each Yahoo result shows a thumbnail, source label, comment count (when available), and links directly to the free article on Yahoo. The side panel stays open as you browse, automatically updating when you switch tabs or navigate to a new page — including SPA sites like YouTube and MSN.

### User-Facing Components

The side panel is composed of these visible elements, listed top to bottom:

| Component | Where | What it does |
|---|---|---|
| **Header** | Top of panel | Yahoo logo, tagline ("Unlock more of the story..."), gear icon (settings), refresh icon |
| **Settings dropdown** | Behind the gear | Theme segmented control (Light / Dark / System); an "Article" group with the paywall-label toggle (off by default — see below); a "Scout" group with three toggles (see Scout section below) |
| **Current Article card** | Below header | Article label, paywall badge ("Free" / "Limited" / "Paywall") — hidden by default, opt-in via Settings → Article → "Show paywall labels" — headline, source + author with favicon |
| **Ask Scout pill** | Inside the Article card | "Ask Scout for more information" — click to run the default contextual query; click the purple star to type a custom question. Can be hidden via settings. |
| **Scout overview** | Replaces the pill when Scout is active | Pinned header with question/back-bubble + close ×; streaming answer panel below; related-query chips and follow-up bar at the end of the response |
| **Results sections** | Below the Article card | Go Deeper on Yahoo, Related on Yahoo, Other Results (Articles / Videos tabs) — see User Flow above |
| **"Search Yahoo for more" pill** | Bottom of panel | Link out to a full Yahoo search results page for the article's keywords |

### Yahoo Scout Integration

Scout is surfaced inside the Article card so the AI deep-dive lives alongside the article context, not in a separate tab. Clicking the **"Ask Scout for more information"** pill runs a default contextual query (`Tell me more about {title}: {url}`); clicking the purple star instead reveals an input for a custom question. The answer streams inline beneath the pinned Article card; related-query chips and a follow-up bar appear once streaming completes.

The same answer surface is also accessible as a one-off handoff to `scout.yahoo.com` — the **Scout settings** (gear → dropdown) toggle whether related-chip clicks and follow-up submissions stay inline or open a new tab on Scout's hosted UI. The "Show Scout search button" toggle hides the pill entirely for users who want only the Yahoo results layer.

---

## Property Tiles

Alongside the Go Deeper/Related/Other results, the extension detects companies and sports teams/leagues named in the article's title, description, and body text, and renders a tile with live data pulled directly from Yahoo's own APIs — no LLM, no search, just direct API calls. This runs for **any** article that names a public company or a pro sports team (NFL/NBA/MLB/NHL), not just Yahoo Finance/Sports pages. Full endpoint reference, auth requirements, and response shapes: `PROPERTY_APIS.md`.

- **Finance tile** — ticker, price, change, 52-week range, market cap, and up to 3 recent headlines for the detected company, plus a link to its Yahoo Finance quote page. Backed by `query2.finance.yahoo.com`'s quote/search endpoints (needs a `.yahoo.com`-cookie-derived crumb, present once the user's visited any Yahoo property).
- **Sports tile** — for a detected team: a score card (teams, score, game status, venue, TV) when there's a live/recent/upcoming game, or an offseason fallback showing the team's latest headlines when there isn't. For a detected league (no specific team named): division standings, plus a League/Games tab UI showing live or trending games league-wide and a "Trending in Sports" section of real editorial headlines with article thumbnails. Backed by `mrest.sports.yahoo.com`'s `pills` and related editorial endpoints — no auth required.
- **Retail/e-commerce pages** (order history, cart, account pages on ~40 US/UK/Canada retail sites) get the Finance tile plus a company-news search instead of the normal article treatment, since a generic page title like "Jul 07, 2026 order" produces junk search results otherwise. See `RETAIL_SITE_NAMES` in `sidepanel.js`.

---

## New Tab / Start-Page Experience

When the side panel can't analyze the active tab as an individual article — a browser-internal page (`chrome://`, `chrome-extension://`, the Chrome Web Store), or a feed/search/homepage (site root paths, `search.yahoo.com`, Google/Bing/DuckDuckGo search results, Reddit/X/LinkedIn/etc. home feeds) — it falls back to a start-page dashboard (`showTrendingFallback()` in `sidepanel.js`) instead of "no article detected." This is **not** a `chrome_url_overrides.newtab` page override; the side panel remains the extension's only surface, it just renders different content when there's nothing to analyze.

Top to bottom:

| Component | What it does |
|---|---|
| **Scout card** | "We all have to start somewhere" intro copy + a prominent "Ask Scout for more information" pill — same Scout entry point as the per-article flow, but with no title/URL context, so it falls back to a generic prompt. |
| **Continue Reading card** | A single link back to whichever real article the user was last on (any article — not conditioned on a Finance/Sports entity being detected in it). Cached to `chrome.storage.local` (`lastVisitedArticle`, 6-hour TTL) whenever `init()` successfully analyzes a real article; read back only here. Renders as one plain result card (source + title + thumbnail via the normal CaaS/NCP enrichment pass), not a rich property tile — an earlier version showed the last-detected Finance/Sports entity as a full tile, but that felt disconnected from "what am I looking at right now" once the user had moved between several unrelated articles. |
| **News / Sports / Finance tabs** | A segmented control (News selected by default) collapsing three content lists into one paginated area instead of stacking them — see below for what each tab shows. |
| **"Search Yahoo for more" pill** | Same generic search entry point as the per-article flow, in "home mode" (no query prefilled). |

### The three tabs

- **News** — the general Top 10 Trending list, sourced from Yahoo's own trending page (`yahoo.com/trending/`, internally "the Y100"). Unfiltered — a natural mix of whatever categories are trending.
- **Sports** — live/notable game score cards (via the same per-league trending-games API the per-article Sports tile uses), followed by up to 5 articles from Yahoo Sports' own editorial trending-headlines feed. Both are genuine Sports-vertical API calls, not a category filter over the News tab's feed.
- **Finance** — the top 3 currently-trending stock tickers as a compact one-line list (symbol, name, price, trend — deliberately no 52-week range/market-cap/news-link, unlike the richer per-article Finance tile), followed by up to 5 articles from a Finance-vertical news search keyed on those same trending symbols. See the Fragility section below for why this isn't general market news.

All three tabs' data loads together in one round trip when the dashboard first renders; switching tabs is a pure visibility toggle, not a re-fetch. Each list degrades independently and silently — e.g., if every major league is offseason, the Sports tab just shows its articles without game cards, rather than an error.

---

## Example Walkthrough: Business Insider Iran Ceasefire Article

Starting from a [Business Insider article on the Iran ceasefire deal](https://www.businessinsider.com/what-smart-people-saying-about-donald-trump-ceasefire-deal-iran-2026-4):

1. **Page reading** — The extension extracts the headline from the `<h1>` tag, cross-references it with `og:title`, `twitter:title`, and `document.title` to build the most complete search query. It also detects Business Insider's paywall via schema.org `isAccessibleForFree` and CSS indicators.

2. **Triple-source search** — Three Yahoo searches run in parallel:
   - `search.yahoo.com` returns 7–10 algorithmic results
   - `news.search.yahoo.com` returns 1–3 news-specific results with "via Yahoo" syndication signals
   - `video.search.yahoo.com` returns up to 10 video results with thumbnails, durations, and source labels

3. **Result enrichment** — For each Yahoo result, the extension fetches the article page to extract its UUID, then queries Yahoo's NCP API for comment counts and thumbnail images. Non-Yahoo results are enriched with og:image thumbnails via lightweight HEAD-style fetching.

4. **Relevance scoring** — Each result is scored against the original headline using keyword overlap (minimum 3 distinctive words at 50%+ ratio, or 40%+ coverage of original keywords). The Business Insider article surfaces matching Yahoo coverage in "Go Deeper" and related diplomatic/geopolitical coverage in "Related on Yahoo." A second-pass expanded search using description keywords progressively adds more results.

### Test URLs

The following URLs were used throughout development and testing:

| URL | Site | Scenario | Outcome |
|---|---|---|---|
| [businessinsider.com/what-smart-people-saying-about-donald-trump-ceasefire-deal-iran-2026-4](https://www.businessinsider.com/what-smart-people-saying-about-donald-trump-ceasefire-deal-iran-2026-4) | **Business Insider** | Iran ceasefire article (primary example) | Paywall detected, Yahoo matches found with comments and thumbnails |
| [fortune.com/2026/04/08/hachette-ceo-david-shelley-publishing-google-copyright-lawsuit-ai-llm/](https://fortune.com/2026/04/08/hachette-ceo-david-shelley-publishing-google-copyright-lawsuit-ai-llm/) | **Fortune** | AI copyright / Hachette CEO article | Paywall detected, Yahoo syndication found |
| [tmz.com/2026/04/08/michael-j-fox-is-not-dead/](https://www.tmz.com/2026/04/08/michael-j-fox-is-not-dead/) | **TMZ** | Michael J. Fox article | No paywall, Yahoo coverage found with comment counts |
| [me.mashable.com/science/69492/artemis-ii-see-stunning-photos-of-earth-and-moon-captured-in-one-frame](https://me.mashable.com/science/69492/artemis-ii-see-stunning-photos-of-earth-and-moon-captured-in-one-frame) | **Mashable ME** | Artemis II moon/earth photos | Science/space coverage, tests syndication matching across regional outlets |
| [reddit.com/r/whoathatsinteresting/...](https://www.reddit.com/r/whoathatsinteresting/comments/1sfp2xs/a_woman_posted_a_video_of_the_moment_she_was/) | **Reddit** | Viral video post with X.com links | Social media detection, og:image thumbnails for external results, X.com tweet thumbnails via syndication API |
| [variety.com/.../netflix-drops-millie-bobby-brown-perfect-1236713360/](https://variety.com/2026/film/news/netflix-drops-millie-bobby-brown-perfect-1236713360/) | **Variety** | Free article with curly quotes in title | Paywall stays "Free", Go Deeper match found despite curly quotes |
| [houstonchronicle.com/.../judge-nathan-milliron-viral-video-it-guy-22160706.php](https://www.houstonchronicle.com/politics/houston/article/judge-nathan-milliron-viral-video-it-guy-22160706.php) | **Houston Chronicle** | Lazy-loading Piano paywall | Badge flips to "Paywall" after ~3.5s, "Free" badges on Yahoo sections |
| [reddit.com/.../the_viral_video_of_the_angry_judge_could_the/](https://www.reddit.com/r/legaladviceofftopic/comments/1sega4y/the_viral_video_of_the_angry_judge_could_the/) | **Reddit** | Concise post title, judge viral video | Tests coverage-based scoring: 3 Yahoo results promoted to Go Deeper via 40% original keyword coverage |
| [yahoo.com/.../jimmy-kimmel-airs-photo-melania-131639092.html](https://www.yahoo.com/entertainment/celebrity/articles/jimmy-kimmel-airs-photo-melania-131639092.html) | **Yahoo** | On-Yahoo syndicated article, celebrity name inflation | Tests source-match disabled on Yahoo, wrong-Jimmy demotion via tightened thresholds |
| [forbes.com/.../in-photos-artemis-ii-launches-orion-m...](https://www.forbes.com/sites/jamiecartereurope/2026/04/02/in-photos-artemis-ii-launches-orion-moonship-on-iconic-mission/) | **Forbes** | Artemis II photos, Forbes paywall | Source-match promotion via NCP backfill, title backfill |
| Any MSN article | **MSN** | SPA navigation between articles | Tests SPA URL change detection and metadata refresh |
| Any YouTube video | **YouTube** | SPA navigation between videos | Tests SPA detection and YouTube thumbnail construction |

---

## Technical Architecture

### 1. Metadata Extraction

The extension uses `chrome.scripting.executeScript` with an inline function to read page metadata directly from each tab. This extracts:

- **Multiple title candidates** — h1 (preferred for SPA resilience), og:title, twitter:title, document.title
- **Canonical URL and source/author** — for deduplication and display
- **Paywall status** — multi-layered detection:
  - CSS selectors (`.paywall`, `.piano-offer`, `.tp-modal`, `.content-gate`, `.locked-content`, etc.) with minimum 50x50px size threshold to avoid false positives from tracking pixels
  - Meta tag `article:content_tier = "locked"`
  - JSON-LD `isAccessibleForFree` — two-tier: definitive when `hasPart` schema explicitly declares gated content (e.g., Fortune), otherwise requires DOM corroboration
  - Text heuristic for inline paywalls: detects "subscribe to keep/continue reading", "get digital access", "unlock access" patterns
  - **Delayed re-check** (3.5s) catches lazy-loading paywalls (Piano/Tinypass) that inject overlays after initial render; updates the badge from "Free" to "Paywall" and adds "Free" badges to Go Deeper/Related section headers
- **Post-based site detection** — Reddit, X/Twitter, LinkedIn, Threads, Bluesky, Substack, Medium, Mastodon detected as post-based; label shows "Current post" instead of "Current article"
- **Comment count extraction** — best-effort from source page via JSON-LD `commentCount`, `interactionStatistic`, DOM selectors, and "N comments" text patterns
- **Social media detection** — X/Twitter, Threads, and Bluesky pages use `og:description` as the title candidate and detect shared URLs within posts
- **Shared URL extraction** — on social media platforms, scans for external links in the post body to find the source article being discussed

### 2. Search Pipeline

Keywords are extracted from all title candidates, merged and deduplicated, then the top 8 most distinctive words (excluding ~60 common stop words) form the search query. Quote characters (curly, straight, backtick) are stripped and possessives normalized (`'s` removed) for robust matching.

**Two-pass staggered search:**

- **Pass 1 (title keywords)** — fast, precise. Three Yahoo search endpoints are queried in parallel, results shown immediately:
  - **Web search** (`search.yahoo.com`) — parses algorithmic result blocks and Top Stories cards
  - **News search** (`news.search.yahoo.com`) — parses heading links, Yahoo content URLs, and article slug URLs
  - **Video search** (`video.search.yahoo.com`) — Yahoo serves two distinct video SRP layouts and the parser handles both: the legacy `<li class="vr vres">` markup and the newer Tailwind/UDS tiles. Results from both layouts are deduplicated by URL. The fetch is sent with `credentials: "omit"` because session cookies can make Yahoo serve a layout variant the parser doesn't understand (background.js, see 74d73cb).
  - **Yahoo redirect URL decoding** — extracts the real destination from `r.search.yahoo.com/...RU=encoded_url/RK=...` redirect wrappers

- **Pass 2 (description keywords)** — runs after Pass 1, progressively adds results with a "Finding more content..." spinner. Extracts the 6 longest distinctive words from `og:description` that aren't already in the title. Results are re-scored against the original title: high-scoring Yahoo results are promoted to Go Deeper, others route to Related on Yahoo or Other Results. When Pass 1 returns empty, the threshold relaxes to 1 keyword for broader coverage.

**Feed/homepage detection:** Root path (`/`) of any domain is treated as a homepage — shows a feed message card instead of analyzing. Additional feed paths (`/feed`, `/home`) detected on aggregator sites.

### 3. Yahoo Article Data (NCP API)

For each Yahoo result, the extension:

1. **Fetches the Yahoo article HTML** to extract the article UUID
   - Primary pattern: `yahoo://article/view?uuid=UUID` (entertainment vertical)
   - Fallback patterns: `uuid[\\":\s]+UUID`, `data-uuid="UUID"`, `contentId[\\":\s]+UUID`, `caas_content_id[\\":\s]+UUID`
2. **Queries the NCP GraphQL API** with that UUID to retrieve:
   - Comment count (`data.contents[0].content.commentCount`)
   - Thumbnail image (`content.thumbnail.resolutions`, preferring the 110x110 tag)
   - **Provider name** (`content.provider.displayName`) — backfills missing source labels (e.g., "Forbes" for yahoo.com-hosted syndicated articles)
   - **Full title** (`content.title`) — replaces truncated search result titles with complete headlines

**NCP backfill logic:** When the provider name matches the current page source AND the card is in Go Deeper, the card is retroactively promoted to source-match status (purple border, "Matched article on Yahoo" badge). This only applies when viewing the original article — not when already on Yahoo.

**NCP endpoint:** `ncp-gw-dailymail.media.yahoo.com/api/v1/gql/content_view`

**Known limitation:** Newer Yahoo `/news/articles/` URLs use slug-based paths without UUIDs. These pages also don't embed UUIDs in their HTML, so NCP enrichment (comments, provider, title) is unavailable for these URLs.

### 4. Thumbnail Enrichment for Non-Yahoo Results

Non-Yahoo results in "Other Results" are enriched with thumbnails using platform-specific strategies:

| Platform | Method | Notes |
|---|---|---|
| **YouTube** | `img.youtube.com/vi/{VIDEO_ID}/hqdefault.jpg` | Zero network cost — URL constructed from video ID |
| **X/Twitter** | `cdn.syndication.twimg.com/tweet-result?id={TWEET_ID}&token=x` | Returns `mediaDetails[0].media_url_https` — no auth or special headers needed |
| **All other sites** | Streaming og:image fetch (first ~50KB of HTML) | Lightweight HEAD-style read, stops at `</head>`, cached per URL |

All thumbnails are cached in the bounded LRU cache (30 entries, 5-minute TTL).

### 5. Relevance Scoring and Result Grouping

The extension uses keyword-overlap scoring to determine how closely a Yahoo search result matches the article the user is currently reading. This scoring drives which tier a result appears in and whether it's presented as "the same story on Yahoo" or "related coverage."

#### How keywords are extracted

Both the original article title and each search result title go through the same pipeline:

1. Lowercase the text
2. Strip punctuation (keeping apostrophes and hyphens)
3. Strip all quote variants (curly `\u2018\u2019\u201C\u201D`, straight `'"`, backtick)
4. Split into words
5. Normalize possessives: strip trailing `'s` (e.g., "Hachette's" becomes "hachette")
6. Remove ~60 common stop words ("the", "and", "from", "by", "is", "new", "said", etc.)
7. Remove words with fewer than 3 characters

This produces a set of **distinctive keywords** — the meaningful words that differentiate one headline from another.

#### Scoring logic

For each search result, three values are calculated:

- **Matches** — how many of the result's keywords appear in the original article's keyword set (exact string match, no stemming or synonyms)
- **Ratio** — matches divided by total keywords in the result title
- **Coverage** — unique matched keywords divided by total keywords in the original title

These are evaluated against thresholds tuned to avoid celebrity/entity name inflation (e.g., "Jimmy" + "Trump" + "Melania" appearing across unrelated stories):

| Score | Condition | Meaning |
|---|---|---|
| **High** | 3+ matches AND 50%+ ratio | The same story or very closely matched coverage |
| **High** | 2+ matches AND 60%+ ratio | Short headlines where 2 keyword overlap is significant |
| **High** | 3+ unique matches AND 40%+ coverage of original keywords | Same story, even if the result has extra context words (city names, descriptions) that dilute the per-result ratio. Helps when the original title is concise (e.g., Reddit posts). |
| **Related** | 1+ match where the shared word is longer than 4 characters | Same topic but different angle or story |
| **None** | No meaningful keyword overlap | Unrelated or only shares generic short words |

> **Why no stemming?** Words like "released" and "releases", or "photos" and "images", are treated as different keywords. This is intentional — it keeps the scoring conservative and avoids false positives. The trade-off is that some genuine matches may score as "related" rather than "high", but this is preferable to promoting unrelated articles into the "Go Deeper" tier.

> **Source-match vs. relevance:** When viewing an original article (not on Yahoo), Go Deeper cards whose NCP provider matches the page source get promoted to source-match status (purple border, "Matched article on Yahoo" badge). This is disabled when viewing from Yahoo to avoid meaningless self-matching.

#### Worked example: Reddit Artemis II post

**Original** (Reddit): *"NASA released photos captured by the Artemis 2 astronauts from the far side of the Moon"*

Keywords: `nasa`, `released`, `photos`, `captured`, `artemis`, `astronauts`, `far`, `side`, `moon`, `spaceflight`

| Yahoo result | Shared keywords | Matches | Ratio | Score |
|---|---|---|---|---|
| *"NASA releases stunning new images captured by the Artemis II moon mission..."* | nasa, captured, artemis, moon | 4/10 | 40% | **High** (4 unique matches cover 40% of original keywords) |
| *"See the first close-up photos of the moon from NASA's Artemis II mission"* | photos, moon, artemis | 3/8 | 37.5% | **Related** (misses 50% ratio, only 30% coverage) |
| *"Artemis II moon images: Separating fact from science fiction"* | artemis, moon | 2/8 | 25% | **Related** (shares "artemis", a 7-char word) |

#### Three-tier display

Results are grouped into tiers based on their relevance score AND whether the result is hosted on Yahoo:

| Tier | Requirement | Display |
|---|---|---|
| **Go Deeper on Yahoo** | `viaYahoo` AND `relevance = high` | Always shown, "Free" badge when source article is paywalled |
| **Related on Yahoo** | `viaYahoo` AND `relevance != high` | Expanded if <=5 results, collapsed accordion if >5 |
| **Other Results** | Not on Yahoo (any relevance) | Collapsed accordion with Articles/Videos pill tab toggle |

A result must be **both** hosted on Yahoo and score "high" relevance to qualify for "Go Deeper." Same-publisher results (e.g., Forbes article -> Forbes on Yahoo) are not automatically promoted — they must pass the same keyword threshold as any other result.

### 6. Yahoo Scout Integration

Scout is surfaced inline in the side panel. The initial "Ask Scout about [article]" bar sits at the top of the content area; answers stream directly beneath the Current Article card. See `SCOUT_EMBED.md` for the full two-step flow (server action → SSE stream) and the Origin-rewrite workaround that makes inline streaming work from a `chrome-extension://` origin.

**Discovery:** Network inspection of `scout.yahoo.com` surfaced both the URL-based query API (`https://scout.yahoo.com/chat?q={query}&fr={source}&fr2={secondary}`) used for external handoff and the Next.js server-action + SSE flow used for inline streaming.

**Sticky card shield (v0.15.2 – v0.15.5):** When a Scout answer is streaming, the Current Article card pins at the top of the scroll container while the answer body scrolls underneath it. The pinned card is rendered inside `.scout-sticky-wrap`, which uses a `::before` pseudo-element shield (height 24px = 12px header gap + 12px corner radius) to cover the bleed-through visible in the header gap and corner-triangle zone above the card. v0.15.5 gated the shield with `:has(.article-info.scout-active)` so it only renders while Scout is active — otherwise the shield would clip the card after Scout closes.

**Scout settings dropdown (v0.16.0, extended v0.18.0):** A gear icon sits next to the refresh icon in the header. The dropdown is split into a Theme segmented control and a "Scout" group with three toggles:

- **Show Scout search button** (v0.18.0) — hide the "Ask Scout for more information" pill on the Article card. Defaults ON. When OFF, the pill is removed via `hideScoutTopBar()` without re-rendering anything else; flipping back ON re-renders via `showScoutTopBar(currentCleanTitle, currentUrl)` without an init.
- **Answer related inline** — related-query chips handled inline vs. external.
- **Answer follow up inline** — follow-up bar submissions handled inline vs. external.

The two inline toggles both default OFF, so by default related-chip clicks and follow-up submissions route to scout.yahoo.com externally. When ON, they stream inline. Preferences persist via `chrome.storage.local`. The defaults-off posture is deliberate — see "Risks and Considerations" below.

**Back-bubble navigation (v0.17.1):** When a user asks a related question or a follow-up inline, the "Overview" pill above the Scout answer is replaced in-place by a **back-bubble**. Its left side shows a straight back arrow (instead of the purple Scout star), and its label shows the current question. On hover, a hover-swap label reveals "Back to overview" (or "Back to [previous question]" two levels deep). Clicking pops one entry off the stack. Implemented via a `scoutNavStack` array and a `navigateScoutBack()` function in `sidepanel.js`.

**Scout DOM lifecycle (v0.17.2):** Two caches govern how Scout state survives navigation and tab-switches; they have distinct contracts and must not be confused.

- `uiSnapshotCache` (cap 10) — keyed by normalized URL. Stashes the full `contentEl` children on `chrome.tabs.onActivated` (tab switch away) so a return to the same window-tab restores the entire UI, including any streaming Scout answer.
- `scoutDomCache` (cap 10) — keyed by normalized URL. Holds only the detached `.article-info-overview` + `#scout-embed-slot` pair. Used when the **same tab** navigates to a different URL while Scout is open: the URL-change handlers (`chrome.tabs.onUpdated` + the 3-second polling fallback) call `stashScoutDomForUrl(currentUrl)` under the **old** URL before reassigning `currentUrl`, so a back-navigation can `restoreScoutDomForUrl(tab.url)` in `init()` and re-pin the overview onto the new article-info card. The stash-before-reassign order is load-bearing: stashing after the URL flips mis-keys the cache and the subsequent restore would silently skip the Yahoo-search flow on the new article.

The close button on the Scout overview calls `forgetScoutDomForUrl(currentUrl)` so an explicit close is not preserved.

**Scout query format:** `Tell me more about {clean title}: {page URL}` — gives Scout both the topic keywords and the specific source URL for context. The display text shows only the clean title.

**UI density trim (v0.17.3):** The top "Ask Scout" bar and the bottom follow-up bar/form were each trimmed 4px in height (star 28 → 24, top-bar submit 32 → 28, clear 22 → 20, input padding 8 → 6, follow-up bar/form buttons 28 → 24, arrow icon 14 → 12).

### 7. SPA Navigation Detection and Tab-Switch UI Preservation

Single-page applications (YouTube, MSN) use the History API for navigation without full page reloads. The extension detects SPA URL changes through two complementary mechanisms:

1. **`chrome.tabs.onUpdated` listener** — Chrome fires this when pushState/replaceState changes the URL
2. **Active tab URL polling** — The side panel queries `chrome.tabs.query()` every 3 seconds as a fallback. Both paths stash the live Scout DOM under the **old** URL (via `stashScoutDomForUrl(currentUrl)`) before reassigning `currentUrl` — see Section 6 for why the order is load-bearing.

Both paths include a **1.5-second delay** before re-initializing, giving SPA frameworks time to update the DOM with the new page's content before metadata extraction runs.

The content script also includes a URL polling watcher (1-second interval) with robust error handling — if the extension is reloaded/updated while the content script is still running on a page, a try/catch guard detects the invalidated context and cleanly stops the polling interval.

**Tab-switch UI preservation (v0.17.2):** The Chrome MV3 side panel is window-scoped, not tab-scoped — switching tabs would previously reset the side panel UI even when the user returned to the same article. The side panel now stashes the full `contentEl` DOM (preserving event listeners and in-flight Scout streams) in a `uiSnapshotCache` Map keyed by normalized URL, capped at 10 entries (LRU-style eviction). Behavior:

- **Same-URL tab switch** — short-circuits; nothing re-runs.
- **Switch back to a known URL** — the stashed DOM snapshot is restored, including any streaming Scout answer.
- **New URL** — triggers the normal `scheduleInit(0)` path.

The 10-entry cap means long browsing sessions will silently evict older snapshots. See "Risks and Considerations" below.

### 8. Theming and Dark Mode (v0.18.x – v0.19.0)

The panel ships light and dark themes plus a "system" mode that tracks the OS preference live. Three files cooperate:

- **`theme-boot.js`** — synchronous `<head>` script that reads `localStorage.yaf.theme` and sets `data-theme="dark"` on `<html>` before first paint. Without this the panel would flash light during the cold-open of a dark-mode session (FOUC).
- **`sidepanel.html`** — every previously hard-coded color is replaced with a `var(--color-*)` token defined on `:root` (light) with a `[data-theme="dark"]` override block. The v0.19.0 dark palette is pulled from the Yahoo News design tokens (`yahoo-news/news-app-design-tokens`) so the panel matches the broader Yahoo visual language. Light mode is unchanged.
- **`sidepanel.js`** — `scoutSettings.theme` (`light` | `dark` | `system`) is bound to a segmented control in the settings dropdown. A `matchMedia("(prefers-color-scheme: dark)")` listener re-applies the theme on OS changes while `system` is selected. The theme is mirrored to `localStorage` (in addition to `chrome.storage.local`) so the boot script can read it synchronously on next open.

**Notable shared tokens:** `--color-segmented-active-bg` distinguishes the active segmented tile from the dropdown surface in dark mode (without it, the indicator was invisible). `--shadow-pill` is its own token rather than reusing `--color-border-strong`, which flips for high-contrast borders elsewhere and was inverting the search-pill shadow to near-white in dark mode.

The Scout star SVG (`SCOUT_STAR_SVG`) was refactored to use `class="scout-star-outer"` / `class="scout-star-cutout"` instead of hard-coded fills so the same markup re-tints per theme.

### 9. Caching and Performance

- **Bounded LRU-style cache** — 30 entries max, 5-minute TTL, auto-prune on insert
- **`initId` counter** — monotonically increasing; every async callback checks if it's been superseded before updating the UI, preventing stale results on rapid tab switches
- **Concurrent request deduplication** — inflight Map prevents duplicate fetches for the same URL across parallel callers
- **`fetchWithTimeout` utility** — all network requests wrapped with 10-second timeout and `AbortController` support; user-initiated search cancels in-flight requests on tab switch
- **Debounced `init()`** — coalesces rapid triggers (tab switch + URL change + poller) into a single initialization
- **Parallel fetching** — web search, news search, video search, and article data requests run concurrently where possible
- **Streaming og:image fetch** — reads only the first ~50KB of HTML (stops at `</head>`) for non-Yahoo result thumbnails
- **Zero-cost thumbnails** — YouTube and X/Twitter thumbnails are constructed or fetched via dedicated APIs without scraping HTML

### 10. Permissions Model

The extension uses `host_permissions: ["<all_urls>"]` (Manifest V3) for reliable cross-tab page reading. The more common `activeTab` permission only grants access on user gesture, which breaks the auto-update-on-tab-switch workflow.

```
permissions: ["scripting", "sidePanel", "tabs", "storage", "declarativeNetRequestWithHostAccess"]
host_permissions: ["<all_urls>"]
```

`storage` persists the Scout settings-dropdown toggles. `declarativeNetRequestWithHostAccess` plus the `dnr_rules.json` resource lets the extension rewrite the `Origin` / `Referer` headers on requests to `scout.yahoo.com` so Scout's Next.js server-action CSRF check accepts them — this is what makes inline Scout streaming possible from a `chrome-extension://` origin (see `SCOUT_EMBED.md`).

### 11. Analytics and Attribution

All outbound links to Yahoo Search and Yahoo Scout include tracking parameters for internal analytics:

- **`fr=konchYSG`** — identifies traffic from the Yahoo Content Guide extension (tracking code retained from prior name for analytics continuity)
- **`fr2=konchYSGP`** — secondary marker for the side panel context

Search and Scout analytics teams can filter by `fr=konchYSG` to monitor extension-generated traffic volume and patterns.

### 12. New-Tab Dashboard Data Sources

Each of the three tabs (see [New Tab / Start-Page Experience](#new-tab--start-page-experience)) is backed by a different sourcing strategy, chosen per-vertical rather than one shared approach:

- **News — parsing React Server Component payload, not the rendered DOM.** `yahoo.com/trending/` is a Next.js App Router page under an active A/B test between two incompatible layouts: a classic one where each headline is a plain `<a href>`, and a newer "story cluster" one where the top-ranked slots render as non-link `<button>` elements with no article URL anywhere in the static HTML (the real per-source links only load client-side, on click). A DOM/regex scraper — the original approach — returns 0 usable articles on the newer variant after also filtering out interleaved "Ask Scout about X" chat prompts that share the exact same heading markup as real headlines. The fix: parse the `self.__next_f.push([id, "<chunk>"])` calls the page already embeds to hydrate itself client-side. Stripping each chunk's `<hex-id>:` prefix and `JSON.parse`-ing the rest yields the actual structured topic data (`headline`, `url`, `categoryGroup`, `rank`, `thumbnail` resolutions) that both DOM variants hydrate from identically — confirmed by fetching the live page repeatedly and finding an exact 50/50 split between the two response sizes/layouts, with the RSC-based parse returning the same ~16-19 correctly-ranked, correctly-categorized stories regardless of which layout came back. `categoryGroup` also restores the per-article "Yahoo Sports" / "Yahoo Business" / etc. source labels that DOM scraping derived from the URL path.
- **Sports — dedicated editorial APIs, not a filter over the News feed.** Game score cards come from `ydSportsTrendingGames(league)` (checks a fixed league priority list, prefers whichever has live games right now); articles come from `ydSportsTrending()`, Yahoo's own cross-sport editorial trending-headlines feed. Both already existed for the per-article Sports tile's "Trending in Sports" accordion — reused as-is here.
- **Finance — a real Finance API search, but not "trending finance news."** Stock symbols come from `query1.finance.yahoo.com/v1/finance/trending/US` (a public, anonymous, no-crumb endpoint distinct from the authenticated quote/search APIs), quoted via the existing `ydFinanceQuote`. Yahoo does not expose a Sports-equivalent no-query "trending finance headlines" feed, so the Finance tab's articles come from `ydFinanceNewsSearch` run per trending symbol instead — the same search API the per-article Finance tile already uses for its own headlines. In practice this means the Finance tab's news is about the 2-3 currently-trending tickers specifically, not general market news. See Fragility below.
- **Anonymous requests for public scrapes.** `fetchYahooTrending`, `fetchWebSearch`, and `fetchNewsSearch` all pass `credentials: "omit"`. Root-caused live via a real failure: a long-time yahoo.com user's browser accumulates enough cookies that requests carrying them can exceed the edge's header-size limit, returning `400 Request Header Or Cookie Too Large` (confirmed via the actual response body — an openresty error page). These are public pages needing no session, so omitting credentials sidesteps the failure mode entirely rather than hoping the cookie jar stays small.

---

## Key Technical Challenges Solved

| Challenge | Root Cause | Solution |
|---|---|---|
| Page reading failures across tabs | `activeTab` is gesture-scoped, not persistent | Replaced with `host_permissions: ["<all_urls>"]` |
| Cross-outlet headline matching | Different outlets rewrite the same headline | Merge keywords from multiple title sources (h1, og:title, twitter:title, document.title) |
| UUID extraction across Yahoo verticals | Entertainment, Finance, and Sports embed UUIDs differently | Two-pass regex: deep link pattern first, then broad JSON fallback |
| Stale results on rapid tab switches | Async callbacks from superseded `init()` calls | Monotonically increasing `initId` — callbacks bail out if superseded |
| X/Twitter thumbnails | Chrome service worker strips custom User-Agent headers | Twitter syndication API (`cdn.syndication.twimg.com`) — no special headers needed |
| YouTube thumbnails | og:image scraping wastes a network request | Direct URL construction: `img.youtube.com/vi/{ID}/hqdefault.jpg` |
| MSN/YouTube SPA navigation | pushState changes URL but DOM lags behind | 1.5-second delay before metadata extraction + direct tab URL polling from side panel |
| Social media "No article detected" | X pages have generic h1, og:title is just username | Platform detection with og:description fallback and shared URL extraction |
| Extension context invalidation errors | Content script keeps running after extension reload | Try/catch guard with `clearInterval` on caught error |
| Forbes article in wrong tier | Same-publisher match promoted regardless of relevance | Removed publisher match from Go Deeper criteria — keyword relevance only |
| Card parser including snippet in title | HTML parser captured all text between `<a>` tags | Heading extraction within links, fallback capped at 120 chars |
| Variety paywall false positive | `body.style.overflow === "hidden"` too generic; Piano tracking pixels passed size check | Removed generic overflow check; tightened JSON-LD corroboration to require `[style*="display"]` on paywall elements |
| Fortune paywall not detected | No CSS paywall classes; `isAccessibleForFree` required DOM corroboration | Added definitive `hasPart` schema detection — no corroboration needed when JSON-LD explicitly declares gated content |
| Lazy-loading paywalls (Houston Chronicle) | Piano/Tinypass injects overlay after initial render | Delayed re-check at 3.5s via `recheckPaywall()` executeScript; flips badge and adds "Free" to section headers |
| Wrong Jimmy in Go Deeper | "Jimmy" + "Trump" + "Melania" matched across unrelated celebrity stories at 40% | Tightened ratio to 50%, added coverage check (40% of original keywords) |
| Truncated titles from search | Yahoo search results truncated with "..." | NCP API title backfill replaces truncated titles with full headlines |
| Curly quotes breaking keyword matching | `'Perfect'` preserved as keyword, never matched `perfect` | Strip all quote variants (curly, straight, backtick) during keyword extraction |
| "Yahoo \u00B7 via Yahoo" on syndicated articles | URL hostname fallback set source to "Yahoo" before NCP could backfill | Skip yahoo.com in hostname fallback; NCP backfill provides real publisher |
| Source-match on Yahoo pages | Viewing HC article on Yahoo showed "Matched" on other HC results | Disable source-match detection when `currentUrl` is on Yahoo |
| Trending page scraper broke on ~50% of loads | Yahoo A/B tests two incompatible DOM layouts on `yahoo.com/trending/`; one has no article links in static HTML at all | Parse the page's own React Server Component hydration payload instead of the rendered DOM \u2014 see [New-Tab Dashboard Data Sources](#12-new-tab-dashboard-data-sources) |
| Public-page scrapes intermittently 400ing | A long-time yahoo.com user's cookie jar can exceed the edge's request-header size limit | `credentials: "omit"` on scrapes of public pages that need no session |
| Stale side-panel content after visiting a blocked/feed page | `init()`'s early-return paths (blocked URL, feed/search/homepage) never updated `currentUrl`/`currentTabId`, so a later tab-switch's same-URL check compared against a stale value from the last real article and silently no-opped | Both early-return branches now update `currentTabId`/`currentUrl` to the actual current tab before returning, same as the real-article path |
| "More conversation on Yahoo" hint never showed for a confirmed 0-comment source | Guard was `sourceCommentCount > 0`, which can't distinguish "confirmed zero" from "never found a count at all" \u2014 both default to 0 | Track `commentCountFound` separately in `extractPageMetadata`; hint now gates on that instead of `> 0` |

---

## Risks and Considerations

### Fragility

- **HTML scraping** — The search pipeline parses Yahoo search result HTML using CSS selectors and regex. Any markup change to `search.yahoo.com`, `news.search.yahoo.com`, or `video.search.yahoo.com` will break result parsing with no warning.
- **CaaS Data API** — The primary enrichment source for thumbnails, provider names, and titles (`yahoo.com/caas/content/article/dataApi`). Returns structured JSON but with no way to filter the response — every call returns the full article payload (18-66KB) even though we only need ~3KB of metadata. See [CaaS vs NCP Benchmark](#caas-vs-ncp-benchmark) for details.
- **NCP API** — Retained solely for comment counts (`ncp-gw-dailymail.media.yahoo.com`). NCP is scheduled for EOL (November 2028). Changes to the endpoint, response schema, or access controls would break comment count features. The full NCP response also serves as a fallback if CaaS fails.
- **NCP comment count staleness** — The NCP API's `commentCount` field can lag significantly behind the live count displayed on Yahoo article pages. Verified: an article showing 3 comments on-page returns `commentCount: 0` from NCP. The live count is loaded entirely via client-side JavaScript (not in server-rendered HTML, not in CaaS metadata), so there is no server-side fallback when NCP is stale. The extension currently uses a three-tier fallback chain (NCP → CaaS → HTML-scraped) with `||` coalescing so a stale 0 falls through, but all three sources can be empty simultaneously. **Resolution path:** Yahoo's real-time comment counts are served by the UGC (User Generated Content) platform, likely via a dedicated comment-count endpoint (e.g., `ugc-api.yahoo.com` or the BSP comments service). Integrating directly with this API instead of relying on NCP's stale `commentCount` field would provide accurate, real-time counts. This would also decouple comment counts from the NCP EOL timeline.
- **UUID extraction** — Relies on specific patterns in Yahoo article HTML. Template changes across Yahoo verticals could silently break UUID discovery.
- **Twitter syndication API** — The `cdn.syndication.twimg.com/tweet-result` endpoint is undocumented and could change or require authentication at any time.
- **Scout URL parameters** — The `?q=` parameter for pre-filling Scout queries was discovered through network inspection, not official documentation. Scout UI changes could break this integration.
- **New-tab dashboard's Finance tab has no real "trending finance news" source.** It reads as news about the 2-3 currently-trending tickers rather than broad market news — see [New-Tab Dashboard Data Sources](#12-new-tab-dashboard-data-sources) for why. Revisit if a real trending-finance-news source turns up, or reconsider the tab's framing — full rework tracked for the Phase 4 overview pass.

### Permissions Scope

- `host_permissions: ["<all_urls>"]` grants the extension read access to every page the user visits. This is the broadest permission available in Manifest V3. While necessary for the auto-update workflow, it would raise scrutiny in a Chrome Web Store review and should be clearly justified to users.

### Rate Limiting and Load

- Every tab switch triggers parallel requests to three Yahoo search endpoints, CaaS Data API calls, NCP comment count calls, and potentially multiple Yahoo article page fetches. Heavy tab-switching users could generate significant request volume.
- The 5-minute cache TTL mitigates repeated requests to the same URLs, but there is no global rate limiter.
- During testing, rapid repeated requests to the same URLs produced intermittent failures, suggesting Yahoo may apply per-IP rate limiting.

### Data Privacy

- The extension reads the title, URL, author, and source of every page the user visits (when the side panel is open) and sends derivatives of that data to Yahoo search.
- No data is stored persistently or transmitted to any third-party server beyond Yahoo's own endpoints and the Twitter syndication API (for tweet thumbnails only).
- User browsing context (what articles they read, what searches are performed) is visible in network traffic to Yahoo's servers.
- The `fr=konchYSG` tracking parameter allows internal teams to identify traffic from this extension.

### Not a Public Product

- This extension is built for internal review and is not designed for public distribution.
- It has no error reporting, analytics, update mechanism, or user onboarding.
- It relies on scraping for search and public APIs for enrichment — a production version should use the official Yahoo Search API (SIP endpoint, requires appid) and authenticated content APIs where available.

### Known risks / concerns for the Scout team

See `SCOUT_EMBED.md` for the full writeup. Summary of the current risk surface:

- **Stale Next.js action hash.** `SCOUT.actionHash` in `sidepanel.js` is a Next.js server-action hash that rotates on every scout.yahoo.com deploy. When it rotates, every inline Scout call fails until the hash is manually updated. Recovery: open scout.yahoo.com, DevTools Network tab, submit a query, find the POST with the `next-action` request header, paste that value into `sidepanel.js`. Fragile; would ideally be replaced by a supported/stable endpoint.
- **Undocumented endpoint use.** We are calling scout.yahoo.com server actions directly from an extension. If Scout adds auth, tightens CORS, or introduces rate limiting, inline mode breaks silently. The defaults-off toggles in v0.16.0 reduce blast radius by routing related-chip clicks and follow-up submissions externally by default.
- **DOM scraping for article metadata.** The extension reads the host page's DOM to identify the article. Any Yahoo News markup change can break detection, which cascades into the Scout query context.
- **Side panel is shared across tabs in a window.** Chrome MV3 side panel is window-scoped. v0.17.2's `uiSnapshotCache` mitigates the UX hit, but any memory held in `sidepanel.js` (including the snapshot cache) is shared across tabs in that window and capped at 10 entries. Long browsing sessions may evict entries silently.
- **Host permissions `<all_urls>`.** Broad permissions are required because the content script and background need to read arbitrary article pages. Worth flagging for any external review.
- **No telemetry on hash rotation.** We have no way to know the Next.js action hash rotated until a user reports breakage. A lightweight health-check ping would give us a leading indicator.

---

## File Structure

```
yahoo-everywhere/
├── manifest.json        — Extension config, permissions, entry points
├── background.js        — Search engine, CaaS/NCP enrichment, UUID extraction, thumbnail fetching, caching,
│                           property-tile orchestration, new-tab trending data sources
├── sidepanel.js         — UI logic, tab listeners, result rendering, Scout integration, theme/settings state,
│                           new-tab dashboard, paywall detection
├── sidepanel.html       — Side panel markup, theme tokens (:root / [data-theme="dark"]), Inter Tight font, animations
├── theme-boot.js        — Synchronous <head> script that sets data-theme from localStorage to prevent FOUC
├── content.js           — SPA URL change detection (polling watcher with context guard)
├── dnr_rules.json       — declarativeNetRequest rules that rewrite Origin/Referer for scout.yahoo.com (see Scout)
├── lib/                 — Phase 1 property-tile modules, loaded via <script>/importScripts (no bundler)
│   ├── yahoo-direct.js       — direct Yahoo Finance/Sports API fetchers (quotes, games, standings, trending)
│   ├── tile-components.js    — DOM renderers for Finance/Sports tiles (side panel + new-tab dashboard)
│   ├── entity-extractor.js   — regex/dictionary detection of companies and sports teams/leagues in text
│   └── sports-teams.js       — static team-name → team-id map (NFL/NBA/MLB/NHL)
├── injected/             — Scoped content scripts for specific sites (Scout embed + TikTok feed)
│   ├── scout-bridge.js       — injected into scout.yahoo.com for the inline Scout embed (see SCOUT_EMBED.md)
│   ├── scout-harvest.js
│   ├── scout-mainworld.js
│   └── tiktok-feed-watcher.js — watches TikTok's "For You" feed for scroll-driven video changes (the feed's own
│                                 URL never updates, unlike single-video permalink pages); reports the in-view
│                                 video's own DOM-extracted data via a `tiktokFeedVideoChanged` message
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── Reference docs (see "Related Documents" below): ROADMAP.md, PROPERTY_APIS.md, SEARCH_API.md,
    SCOUT_EMBED.md, SCOUT_FAILURE.md, SCOUT_MAINWORLD.md, SCOUT_OUTREACH.md, WATCH_AND_SHOP.md, CHANGELOG.md
```

---

## CaaS vs NCP Benchmark

As of v0.9.9, article enrichment uses a dual-source architecture: CaaS Data API for thumbnail/provider/title and NCP GraphQL for comment counts, running in parallel. This section documents the comparative benchmarks to support future optimization requests.

### Endpoints

| API | Endpoint | Purpose |
|---|---|---|
| **CaaS Data API** | `https://www.yahoo.com/caas/content/article/dataApi?uuid={UUID}&appid=news_web&lang=en-US&region=US&site=news` | Thumbnail, provider name, title (primary) |
| **NCP GraphQL** | `https://ncp-gw-dailymail.media.yahoo.com/api/v1/gql/content_view?namespace=dailymail&id=deeplink&version=v2&uuid={UUID}&imageTags=110x110` | Comment count (primary); full fallback if CaaS fails |

### Field Mapping (CaaS)

| Output field | CaaS path (primary) | Fallback 1 | Fallback 2 |
|---|---|---|---|
| `provider` | `items[0].data.contentMeta.attribution.provider.name` | — | — |
| `title` | `items[0].data.contentMeta.seoMeta.title` | `.seoMeta.socialHeadline` | — |
| `thumbnail` | `items[0].data.contentMeta.contentImages.primaryImage.resized.url` | `.primaryImage.original.url` | `.contentCover.cover.size.resized.url` |

### Latency Comparison (tested 2026-04-11)

Test source: Paywalled Business Insider article ("Here's what smart people are saying about Trump's ceasefire deal with Iran"). Four Yahoo search results enriched.

| Article | NCP Latency | CaaS Latency | NCP Payload | CaaS Payload |
|---|:---:|:---:|:---:|:---:|
| Business Insider via Yahoo | 190ms | 215ms | 2,066b | 48,302b |
| Jezebel via Yahoo Finance | 209ms | 168ms | 2,047b | 27,861b |
| Delaware Online via Yahoo | 205ms | 146ms | 1,440b | 24,042b |
| RealityTea via Yahoo | 165ms | 177ms | 2,280b | 18,879b |
| **Average** | **192ms** | **177ms** | **1,958b** | **29,771b** |

### Field Parity

All four results returned identical values for title, provider, and thumbnail between CaaS and NCP. Comment count is NCP-only.

| Field | NCP | CaaS | Match? |
|---|---|---|:---:|
| Title | "Here's what smart people are saying..." | "Here's what smart people are saying..." | Identical |
| Provider | Business Insider / Jezebel / Delaware Online / RealityTea | Same values | Identical |
| Thumbnail | Yes (2 resolutions per article) | Yes (resized + original) | Equivalent |
| Comment Count | 1250 / 11 / 0 / 22 | `commentsAllowed=true` (bool only) | NCP only |

### CaaS Payload Breakdown

CaaS returns the entire article in every response. There is currently **no parameter to filter the response** — `snippetCount=0` and `features=noRapid` had no effect on payload size. The bloat breakdown for a typical article:

| CaaS field | Size | % of payload | Used by Content Guide? |
|---|:---:|:---:|:---:|
| `commerce` | 26,775b | 48% | No |
| `storyAtoms` | 19,033b | 34% | No |
| `attribution` | 2,616b | 4% | Yes (provider name) |
| `seoMeta` | 924b | 1% | Yes (title) |
| `contentImages` | 905b | 1% | Yes (thumbnail) |
| All other fields | ~5,645b | 10% | Partially (entities, tags for future use) |

**82% of the CaaS payload is unused** — `commerce` and `storyAtoms` alone account for this. A server-side filtering parameter (e.g., `fields=seoMeta,attribution,contentImages,entities`) would reduce the average response from ~30KB to ~5KB and likely improve latency.

### CaaS-Exclusive Fields (available for future features)

| Field | CaaS path | Value | Potential use |
|---|---|---|---|
| Named entities | `contentMeta.entities[].label` | "Donald Trump", "Iran", "Strait of Hormuz" | Improved relevance scoring, query refinement |
| Content tags | `contentMeta.contentTags` | Category/topic tags | Topic matching, filtering |
| isOpinion | `contentMeta.isOpinion` | Boolean | Label opinion vs. news in results |
| commentsAllowed | `contentMeta.commentsAllowed` | Boolean | Show/hide comment badge when NCP unavailable |
| Canonical URL | `contentMeta.seoMeta.canonicalUrl` | Full URL | Deduplication across search results |
| Provider content URL | `contentMeta.seoMeta.providerContentUrl` | Original publisher URL | Source-match detection improvement |
| Read time | `contentMeta.readTime` | Minutes | Display estimated read time on cards |

---

## Potential Enhancements

Yahoo Everywhere started focused on news articles, but the page-reading and search architecture has already extended to other content types across Yahoo's ecosystem, and could go further:

| Enhancement | Description | Needs Internal API? | Status |
|---|---|---|---|
| **Product pages** | Surface Yahoo reviews, deals, and comparisons when browsing retailer or review sites | No | Planned |
| **Sports pages** | Team score cards, standings, live/trending games, editorial trending headlines | Yes (Sports API) | **Shipped — see "Property Tiles" above** |
| **Finance/stock pages** | Ticker price, change, 52-week range, market cap, news | Yes (Finance API) | **Shipped — see "Property Tiles" above** |
| **Wikipedia** | Surface recent Yahoo News coverage on the topic, bridging reference content with current events | No | Planned |
| **Podcast pages** | Detect podcast episode/show pages on Spotify, Apple Podcasts, Overcast, Pocket Casts, Castro, Podbean. Extracts show name from JSON-LD `PodcastEpisode`/`PodcastSeries` or `og:site_name`. Shows "Current episode" label and searches Yahoo for related coverage. | No | **Shipped v0.10.1** |
| **CaaS premium tier detection** | Badges Yahoo results as "Premium" or "Free Premium" using `contentMeta.contentTags.normalizedTags.yfinance.premium` from CaaS. Zero additional API calls — field already in enrichment response. | No (field already in CaaS response) | **Shipped v0.10.1** |
| **Paywall detection improvements** | 6 new CSS selectors (Leaky Paywall, pw-overlay, access-denied, c-gate, data-testid paywall, barrier-page). Expanded meta tags (`article:content_tier: metered`, `article:access: paid`). Known-paywall publisher database (WSJ, NYT, FT, WaPo, etc.) as safety net. | No | **Shipped v0.10.1** |
| **Result deduplication** | Title normalization strips trailing Yahoo suffixes before comparison. CaaS `canonicalUrl` and `providerContentUrl` used as data attributes to remove duplicate cards during enrichment. | No | **Shipped v0.10.1** |
| **site:yahoo.com always-on** | Removed `viaYahooCount === 0` gate — site:yahoo.com pass now runs for every article. Existing dedup Set prevents duplicate cards. One extra search request per page. | No | **Shipped v0.10.1** |
| **CaaS `isHosted` / `commentsAllowed` flags** | `commentsAllowed: false` immediately removes comment loading spinner (no flash). `isHosted` extracted and passed through for future use. | No (field already in CaaS response) | **Shipped v0.10.1** |
| **NCP comment threading** | Show top comments inline (currently only count) | Yes (NCP GQL) | Planned |
| **Real-time comment counts via UGC API** | Replace NCP `commentCount` (frequently stale/zero) with Yahoo's live UGC comment-count endpoint. NCP lags behind the client-side count visible on article pages — verified: article with 3 on-page comments returns 0 from NCP. The UGC/BSP comments service provides real-time counts and would also remove dependency on NCP's 2028 EOL timeline. | Yes (UGC/BSP API) | Planned |
| **Search traffic analysis** | Investigate declining `news.search.yahoo.com` result quality vs `search.yahoo.com`. News vertical relies on client-side JS rendering, often returns empty/sparse results via server-side fetch. Consider weighting web search higher or adding `site:yahoo.com` as a default pass to compensate. See v0.9.10 search notes. | No | Planned |
| **Yahoo Shopping comparisons** | Surface deals/price comparisons when browsing product pages | Yes (Shopping API) | Planned |
| **Personalized results** | Boost results from topics/publishers the user follows on Yahoo | Yes (User prefs API) | Planned |
| **Inline Scout answers** | Embed Scout AI responses directly in the side panel instead of opening a new tab. Streams the full answer inline and threads follow-ups via a back-bubble nav stack. | Works against Scout's server-action surface; see `SCOUT_EMBED.md` | **Shipped v0.12.0, extended v0.15–v0.17** |

---

## Installation

No build step or dependencies required — the extension is plain JS/HTML/CSS, loaded unpacked.

1. Clone the repo: `git clone https://github.com/imcconchie_yahoo/yahoo-everywhere-extension.git`
2. Open Chrome and navigate to `chrome://extensions`
3. Enable **Developer mode** (toggle in the top right)
4. Click **Load unpacked**
5. Select the cloned repo folder
6. The Yahoo Everywhere icon will appear in your toolbar — click it to open the side panel on any article, or open a new tab to see the start-page dashboard

After pulling new changes, click the reload icon on the extension's card in `chrome://extensions` (an already-open side panel needs to be closed and reopened to pick up the new code — a stale panel can otherwise keep running the previous version's JS).

---

*Yahoo Everywhere — Built with Claude Code*
