# Changelog

All notable release-facing changes to Yahoo Everywhere. For in-progress work, known issues, and open questions see `ROADMAP.md`.

Format loosely follows [Keep a Changelog](https://keepachangelog.com/). Versions follow [SemVer](https://semver.org/).

## [Unreleased]

Nothing pending — `main` is caught up through `v0.2.24`.

## [0.2.24] - 2026-08-13

### Fixed
- **Instagram content going stale after navigating between reels/posts inside Instagram's own app.** Iain clicked from one reel into another via "More posts from..." — the URL bar updated correctly and our poll-based re-init did fire, but the "Current post" card kept showing the PREVIOUS reel's caption/author. Root cause: `extractPageMetadata()`'s Instagram capture trusts `document.querySelector('meta[property="og:description"]')`, but Instagram's client-side router evidently doesn't rewrite `<head>` meta tags on an in-app route change — only a real top-level page load gets a fresh one. Confirmed live that a genuinely fresh navigation to a URL gets correct meta tags; couldn't confirm the in-app-click side directly (Instagram's own signup-gate blocked that specific click in a logged-out test session), but the fix works either way since it no longer depends on the client DOM's freshness at all. Fixed the same way X's real tweet text already works: `enrichSocialPostMetadata()` now does an independent `background.js` fetch of the current tab's own URL via the existing `fetchLinkPreviewMeta`/`getLinkPreviewData` helper (already used for shared-link posts) and re-parses the same og:description format from that fresh response, overriding whatever the DOM's own (possibly stale) meta tag says.

## [0.2.23] - 2026-08-13

### Fixed
- **The current post could show up as its own "Other Results" duplicate.** Iain caught this on a real Instagram post — the exact post he was viewing was also listed as an Instagram search result underneath. `showResults()`'s current-URL exclusion filter (`cleanUrl()`) already had a comment claiming it "handles www vs non-www," but never actually implemented that — it compared raw `hostname + pathname` with no www-stripping. When the tab URL and the version indexed by Yahoo's search differ only by a `www.` prefix (common — sites often canonicalize one way while the browser shows the other), the comparison came out unequal and the exclusion silently missed. Fixed by stripping a leading `www.` from both sides before comparing, matching what the existing comment already claimed.

## [0.2.22] - 2026-08-13

### Changed
- **Reworked the Scout question template for Social/Post-mode pages per Iain's direction.** Comment/like counts dropped entirely — flagged as less relevant and stale the moment they're captured. In their place: post date (new — Instagram's date was previously parsed past and discarded; Reddit's comes from `shreddit-post`'s `created-timestamp` attribute; X/Twitter's from the syndication API's `created_at`, already fetched but unused until now), and the excerpt now takes at least the first 2 paragraphs (a new `firstParagraphs()` helper, up to 1200 chars) instead of a flat 600-char slice that could land mid-sentence. New template: `Tell me more about this <Platform> post from <Date> by <Author>. They say "<Post Content>" with people commenting things like "<Top Comment>" in response. <URL>` — each piece degrades gracefully when unavailable.

### Added
- **Top/first comment capture, where it's actually feasible.** Reddit: first `shreddit-comment` in DOM order (same "Best"-sorted default as the page itself) via its `[slot="comment"]` content — same custom-element family as the already-verified post-text selector, but this specific selector is NOT independently re-verified live (reddit.com became unreachable from this session's browser tooling partway through). X/Twitter: the no-auth syndication API has no reply/conversation content at all (confirmed live via a direct query — only `conversation_count`, no text) — captured instead via a passive DOM read of the tweet's own permalink page, where replies render server-side even logged out. Built against X's real, long-documented `data-testid="tweet"`/`data-testid="tweetText"` structure, but **not fully verified live**: this session's browser tooling returned a fundamentally different, `data-testid`-free markup shape for x.com (Tailwind-style classes, `itemprop` microdata, no React root) that looks like a bot-facing snapshot rather than the real hydrated app — needs a check against the real, authenticated extension. Instagram and TikTok comment text remain confirmed dead ends (Meta-internal JSON blob / hydration payload never populated) — no code change can fix either.
- **"Current post" card preview (`v0.2.21`) updated to match** — comment count dropped, top comment (where captured) now shows as a quoted line under the excerpt.

## [0.2.21] - 2026-08-13

### Added
- **"Current post" card now previews what actually gets sent to Scout, for Social/Post-mode pages.** Requested directly by Iain after a round of Instagram testing where the only way to check what content had really been captured was to open Scout's full answer and read its own restated question back. `showArticleInfo()` now shows the found comment count and a 3-line-clamped excerpt preview, sourced from the exact same `bodyExcerpt`/`description`/`commentCount` fields `buildScoutQuestion()`'s `currentPostContext` branch uses — what's shown is what Scout gets, not a separate approximation. Only renders when there's something real to show (post-based page with a found comment count or captured excerpt); no change to the card on regular articles/videos/podcasts.

## [0.2.20] - 2026-08-13

### Fixed
- **`bodyExcerpt` could silently end up as junk on Instagram (and, structurally, any video/Reddit page) instead of the real caption/post text.** Found while verifying `v0.2.19` live against the real Instagram post used throughout this session: the actual query sent to Scout quoted `"modem.works"` (11 characters — almost certainly a stray suggested-account link) instead of the real caption, even though `instagramCaption` was captured correctly. Root cause: `bodyExcerpt`'s assembly ran the generic `article`/`main` DOM scan *first*, and only fell back to `videoCaption`/`redditPostText`/`instagramCaption` `if (!bodyExcerpt)` — i.e., only when that generic scan found literally nothing. Instagram's page has a `<main>` wrapper the scan happily matches, so it always "found something," and the real caption fallback never ran. Fixed by flipping the precedence: on a page already identified as video/Reddit/Instagram, the platform-specific capture is now checked first and used unconditionally when present; the generic scan only runs as a last resort for platforms with no dedicated extraction. Re-verified live end-to-end (same real extracted functions, not a simplified stand-in) against the same Instagram post — `bodyExcerpt` now holds the full real caption, and Scout's question includes it properly.

## [0.2.19] - 2026-08-13

### Fixed
- **Scout got almost nothing to work with on Social/Post-mode pages (Reddit/X/Instagram/etc.) — just the caption's first-line title and the page URL.** Flagged directly by Iain testing a real Instagram post: Scout's own answer showed it clearly only had "Tell me more about Instagram: `<url>`" to go on and responded with generic Instagram-scraping-tool info instead of anything about the actual post. Root cause: `buildScoutQuestion()` already had a richer-framing branch for YouTube/TikTok videos (folding in creator + hashtags via `currentVideoContext`), but no equivalent for Social/Post-mode content — even though `extractPageMetadata()` (and, for X/Twitter, `enrichSocialPostMetadata()`'s syndication-API fetch) already captures real author, body text, and comment count for these pages, none of it ever reached the actual Scout query. Fixed by adding a parallel `currentPostContext` (mirrors `currentVideoContext`'s module-state/reset pattern exactly) and a matching branch in `buildScoutQuestion()` that folds in platform, author, a ~600-char body excerpt, and comment count. Verified live end-to-end (extraction → context caching → question-building, using the real extracted functions, not a simplified stand-in) against the same real Instagram post: the question now reads `Tell me more about this Instagram post by itsnicethat, 12 comments "Is technology designed to serve you..."` followed by the URL, instead of just the URL.

## [0.2.18] - 2026-08-13

### Fixed
- **`v0.2.17` broke the extension on every single page, not just Instagram.** `author` (computed unconditionally, near the top of `extractPageMetadata()`) referenced `instagramAuthor`, but `instagramAuthor` was declared with `let` much further down the function — a `let`/`const` reference before its own declaration throws `ReferenceError: Cannot access 'instagramAuthor' before initialization` in JavaScript (the "temporal dead zone"), regardless of which site the function actually runs on. `node --check` only validates syntax and can't catch this; the live verification done for `v0.2.17` tested a hand-simplified reproduction of the function rather than the real one in its actual line order, which is exactly how this got through. Fixed by moving the Instagram detection block to where video-platform detection already sits — before anything reads its output, not just physically near the similar Reddit code. Verified this time by running the complete, actual function (not a simplified stand-in) against both a real Yahoo News article (confirmed no error, correct title/source) and the original Instagram post (confirmed no regression — same author/caption/comment-count results as `v0.2.17`).

## [0.2.17] - 2026-08-06

### Added
- Instagram added to Social/Post mode (`isPostBased`). Real caption, author, and comment count now come from a single already-rendered meta tag (`og:description`) — no extra fetch needed, unlike X/Twitter. Confirmed live that a real public post's `og:description` follows a consistent, parseable format straight from Instagram's own server rendering: `"<N> likes, <M> comments - <username> on <date>: "<full caption>"."`. Title now derives from the caption's first line (same treatment as TikTok), since `og:title`/`og:description` both carry a prefix too long/messy to use directly.
- Investigated real Instagram comment text (visibly rendered on the page) as an additional signal — confirmed live it lives inside a Meta-internal `require()`-wrapped BigPipe JSON blob (deeply nested, no stable field path, changes often), not the DOM or a stable meta tag. Same call as TikTok/YouTube comments: too fragile to build against, not pursued.
- Instagram doesn't allow clickable links in captions at all (confirmed live in the "link in bio" wording of this exact test post) — added to `isPostBased` only, not `isSocialMedia`'s `sharedUrl`-seeking set, since there's nothing for that logic to find there.

## [0.2.16] - 2026-08-06

### Changed
- `answerRelatedInline`/`answerFollowUpInline` now default to `true` (were `false`). The initial "Ask Scout" answer was already inline by default (`scoutDisplay: "scrape"`), but clicking a related-question chip or asking a follow-up defaulted to opening a new tab to scout.yahoo.com — breaking the inline experience one step in. Settings toggles still let a user flip either back to the new-tab behavior. Confirmed via a fresh-install check (no persisted settings) that `theme: "system"`, `showPaywallBadge: false`, and `scoutDisplay: "scrape"` were already the shipped defaults — no change needed there.

## [0.2.15] - 2026-08-06

### Fixed
- **"Related on Yahoo" showed unrelated junk on thin-title pages** — real case: a Reddit post titled "saw this on my ceiling ?!?!?" reduced to just 2 keywords (`saw`, `ceiling`) after stop-word stripping, and `scoreRelevance()`'s "related" tier only required a single shared word >4 chars — so any article containing "ceiling" (ceiling fan care, sports "high ceiling" metaphors, mold removal) passed as a false match, none of them actually about the post's content. Fixed by requiring the match to cover the *entire* original keyword set when that set is very small (≤2 words) — a rich 4-6-keyword article title (the normal case) is unaffected, verified with both the exact failure case and a normal-article regression check.
- Confirms `v0.2.14`'s Reddit post-body DOM capture is working live — Scout is now producing on-topic answers from real post content (verified against a real post), which is what surfaced this separate search-relevance bug in the first place: Scout's answer and the search results were visibly about different things.

## [0.2.14] - 2026-08-06

### Added
- **Social/Post mode now captures real content** instead of relying on the generic article-body selector, which returns empty on these sites' actual DOM (confirmed live). X/Twitter: real tweet text, author, and stats via Twitter's public syndication API (`cdn.syndication.twimg.com`) — the same no-auth endpoint already used for tweet thumbnails, extended to also read the tweet's own text. Confirmed live this API call is CORS-blocked from the tweet's own page, so it runs from `background.js` via a new `fetchTweetData` message, not inside `extractPageMetadata`. Reddit: DOM-based post-body capture — **not independently live-verified** (environment restrictions blocked reaching reddit.com directly); please confirm the selectors still match a real post.
- **Shared-link posts now prioritize the linked article** over the wrapper post's own (often much thinner) text — reuses the existing `fetchLinkPreviewMeta`/`getLinkPreviewData` helper (no new fetch code) already used for Scout's own link-preview cards. The post's own text is kept as supplementary description rather than discarded, since a poster's own commentary can carry real signal too.
- **Commerce/retail pages now have a Scout entry point**, scoped to the product's own page title rather than the company-news search those pages already run — retail pages previously had zero Scout access.

### Fixed
- `currentVideoContext` (drives `buildScoutQuestion`'s video-specific phrasing) was never reset between pages — surfaced by the new retail Scout entry point, which would have inherited "tell me about this YouTube video" phrasing left over from a previous video page. Now reset unconditionally at the top of `init()`.

## [0.2.13] - 2026-08-06

### Added
- `extractPageMetadata()`'s TikTok branch now captures video duration (`item.video.duration`, plain seconds) and `videoTopics` — TikTok's own related-search suggestions for the specific video (`item.suggestedWords`), confirmed live to be genuinely on-topic keywords even when the caption itself is short/hashtag-free (a real video with caption "Every time" and zero hashtags still surfaced "heat aggression", "heat aggression science", "heat exhaustion"). Same duration capture added for YouTube (`VideoObject.duration`, parsed from ISO 8601). `buildScoutQuestion()` now folds topics into the Scout question as a fallback when hashtags are empty, rather than leaving Scout with just a bare caption.
- Investigated whether real comment text is capturable for extra context (Iain's ask) — confirmed live it is not, passively: `itemStruct.comments` is always empty in the page's own hydration payload, and no comment-fetch network request fires until the user manually clicks to open the comment panel (which would need its own, likely session-gated, API call). Not pursued further.

## [0.2.12] - 2026-08-05

### Fixed
- Paywall/"Free"/"Limited"/"Paywall" badge no longer appears on YouTube/TikTok "Current video" cards. `showArticleInfo()` now skips rendering it entirely whenever `metadata.isVideoPost` is true, regardless of the `showPaywallBadge` setting — a "Free" badge on a YouTube video made no sense, since the badge is about subscription-content gating, a concept that doesn't map onto a video platform page. Checked for a real false-positive risk before touching detection itself: ran the actual `extractPageMetadata()` paywall-detection code live against a real YouTube video (Rick Astley's "Never Gonna Give You Up") and a real TikTok video (a Khaby Lame clip) — `isPaywalled`/`isMetered` both resolved `false` on both, even though YouTube's own gated-actions overlay (`ytp-gated-actions-overlay`) does happen to collide with the `[class*="gate"]` selector (it just doesn't carry any of the corroborating "N of M free articles" text the detector requires). No evidence of a real false positive, so detection logic was left untouched — only the badge render needed suppressing. `syncSectionFreeBadges()`'s Go Deeper/Related "Free" section badges only show when the article-card badge is locked/limited, so they're covered by this same fix with no separate change needed.

## [0.2.11] - 2026-08-05

### Fixed
- TikTok's "For You" feed (`/foryou` and `/`) never updated the side panel as the user scrolled to new videos — it held onto whatever the first video was until the user navigated away entirely. Confirmed live that TikTok never updates `window.location`/`history.state` on this feed (unlike single-video permalink pages, which do), so the panel's existing URL-comparison re-init triggers never fired here. Fixed with a new scoped content script, `injected/tiktok-feed-watcher.js`, that watches each feed item's own container (`[data-e2e="recommend-list-item-container"]`) with an `IntersectionObserver` and reports the newly in-view video's own DOM-extracted data (creator, caption, hashtags, stats, aweme ID) directly to the side panel via a new `tiktokFeedVideoChanged` message — bypassing the URL-comparison gate entirely, since re-running `extractPageMetadata` against the feed's own top document would just re-read the same page shell (its hydration payload has no per-video data on this page either, confirmed live).
- (Pre-release correctness fix in the above) The first pass reassigned the shared `currentUrl` to a synthetic per-video permalink on every feed-video render. Since `currentUrl` is also what `chrome.tabs.onActivated`/`onUpdated` and the 3s SPA-poll compare the real tab URL against, and TikTok's feed URL never actually changes, that would've made the poll see a permanent "navigation" every ~3s and re-run `init()` against the generic feed root — flickering between the correct video display and broken generic state in a loop. Fixed by introducing a separate `currentTikTokFeedVideoUrl` for the per-video Scout-DOM-cache key and threading an explicit `pageUrl` parameter through the shared search/render pipeline (`searchYahooForMetadata`), leaving `currentUrl` untouched so it keeps matching the real tab URL.

## [0.2.10] - 2026-08-05

### Fixed
- Mini Crossword embed from `v0.2.9` rendered as a permanently blank white box — the iframe loaded (DNR rule 3's CSP strip worked as intended), but the Puzzmo game runner never initialized. Root cause: the runner (reverse-engineered from its own JS bundle) requires a postMessage handshake with its parent (`READY` → `READY_DATA` with host/theme config → `READY_GAME_LOADED`, mirrored in yahoo.com's own embedding code) before it renders anything, and both directions of that handshake reject any parent origin that doesn't match `*.yahoo.com`/`*.ouryahoo.com`/`localhost` — checked via `location.ancestorOrigins`/`document.referrer`, native browser properties that no DNR rule or extension-side code can spoof. A side panel's parent origin (`chrome-extension://<id>`) can never satisfy that check, so this isn't fixable by widening the DNR rule the way Scout's embed was (see `SCOUT_MAINWORLD.md`) — confirmed live that the identical iframe URL, loaded with no yahoo.com parent at all, also stays blank with zero follow-up network activity, while the same URL embedded on yahoo.com's own Mini Crossword page renders fine. Replaced the iframe with a "Play Yahoo Mini Crossword" button that opens the real page in a new tab via `chrome.tabs.create`. Removed the now-unused DNR rule 3 (`dnr_rules.json`) along with it.

## [0.2.9] - 2026-08-05

### Added
- Google Workspace pages (Docs/Sheets/Slides/Drive/Gmail/Calendar/Meet/Forms/Sites/Keep/Chat) are now excluded from article analysis entirely and get a distinct "want a distraction?" message with Yahoo's Mini Crossword embedded directly, instead of the generic feed/homepage treatment.
- New DNR rule (`dnr_rules.json` id 3) strips `X-Frame-Options`/CSP `frame-ancestors` for the crossword's game-runner iframe — confirmed live that Chrome otherwise blocks the frame outright, since that CSP only allows `*.yahoo.com`/`*.ouryahoo.com` as embedders. Same technique already used for the Scout embed (rule id 2).

### Known issue
- The crossword's embed URL is an internal/undocumented CloudFront endpoint discovered via network inspection of yahoo.com's own Mini Crossword page, not a published embed API — it can change or rotate without notice. Also **not yet verified end-to-end**: whether the DNR header-strip alone is sufficient for the game to actually load and play once framed, or whether (like Scout's rule 1) the game runner's own outbound requests also need Origin/Referer rewriting. Needs testing with the real unpacked extension loaded in Chrome — the file://+stub sandbox this project tests with can't exercise declarativeNetRequest.

## [0.2.8] - 2026-08-05

### Added
- `extractPageMetadata()` now recognizes YouTube and TikTok video pages and captures creator, upload date, caption/hashtags, and engagement stats, instead of the bare page title it fell back to before. Real caption text now reaches `description`/`bodyExcerpt`, so Finance/Sports property-tile entity detection works on video pages for free, and the "Ask Scout" question is enriched with creator + hashtags.
- Article-info card shows "Current video" (with the video's real title, creator, and platform icon) instead of a generic article treatment on these pages.

### Fixed
- TikTok video pages had no usable title source at all (no `<h1>`, empty `og:title`/`twitter:title`) — `title` now falls back to the caption's first line instead of the generic "TikTok - Make Your Day" tab title.

## [0.2.7] - 2026-08-05

### Changed
- Finance tile is now collapsed by default to the same compact ticker/price/change row used in the new-tab dashboard, with a disclosure arrow to expand for the 52W range, market cap, news headlines, and "View on Yahoo Finance" link — keeps the at-a-glance density of the mini card without losing the links.
- Property tiles (Finance/Sports) no longer have a per-type accent-colored left border — all tiles share one neutral border, with headers carrying the type distinction instead. (This landed in an untagged commit on 2026-08-04; noting it here since it was missed at the time.)

## [0.2.6] - 2026-08-05

### Changed
- Panel typeface switched from Google Fonts' Inter Tight to Yahoo's own house font, `YA Sans VF` (hosted on `s.yimg.com`, same CDN yahoo.com itself loads it from) — fallback stack unchanged.
- Added `Centra No2` bold/extrabold `@font-face` declarations for future bolder-headline treatments. Not yet applied to any element.

## [0.2.5] - 2026-08-04

### Changed
- "Trending in Sports" headlines now render as compact single-line rows (title + comment count) instead of the full thumbnail + source-badge result-card — less repeated chrome for what's meant to be a quick-skim list.

### Fixed
- Status banners (e.g. "No matches found on Yahoo News") could render either above or below the "Search Yahoo for more" bar depending on which of two independent async callbacks resolved last. Now always inserted ahead of the search bar.

## [0.2.4] - 2026-07-14

### Added
- Paywall detection labels (article-card "Free" / "Limited" / "Paywall" badge, plus the "Free" badges it triggers on Go Deeper/Related section headers) — now opt-in via Settings → Article → "Show paywall labels", off by default.

### Fixed
- Consolidated five independent, ad-hoc "should the Free badge show" checks (scattered across result rendering, NCP-backfill promotion, and two delayed-detection handlers) into one idempotent sync function. The badge could previously go missing depending on timing — e.g. a Go Deeper section created via NCP backfill (a network round-trip) racing against the 3.5s paywall recheck.
- Removed two leftover CSS rules that unconditionally hid the paywall badge and the section "Free" badge regardless of any setting — a holdover from an earlier ad-hoc hide that predated the opt-in toggle.
- "More conversation on Yahoo" comment-count hint now fires for a confirmed-zero source count, not only positive ones (a source page that genuinely shows "0 Comments" is a valid comparison baseline too).

## [0.2.0] - 2026-07-13

### Added
- New-tab/start-page dashboard: a Scout entry point, a "Continue Reading" card linking back to the last real article visited, and a News/Sports/Finance segmented control — replaces the old bare Top-10-headlines fallback.
- Sports and Finance tabs each source from their own dedicated vertical API (trending games + editorial headlines; trending tickers + per-symbol news search) rather than filtering the News tab's feed by category.

### Changed
- Rebuilt the trending-news parser on Yahoo's own React Server Component hydration payload instead of scraping rendered DOM — the old scraper returned zero usable articles on roughly half of all loads due to an A/B'd page layout with no article links in the static HTML.

### Fixed
- Oversized-cookie-jar `400` errors on public Yahoo page scrapes for long-time yahoo.com users (`credentials: "omit"` on requests that don't need a session).
- Stale side-panel content after visiting a blocked/feed page (e.g. a new tab) and then switching to a real article tab — `currentUrl`/`currentTabId` weren't being updated on those code paths.
- Segmented-control active-tab text contrast now meets WCAG AA in dark mode (was 3.56:1, below the 4.5:1 minimum).

## [0.1.31] - 2026-07-11

### Added
- Forked from `yahoo-content-guide@0.20.0` (SHA `d8f9be780842b99c4e1ca463a5696ca326abf295`) as a fresh product identity — new Chrome Web Store listing, new versioning starting at `0.1.0`. Renamed to **Yahoo Everywhere** in `manifest.json`.
- Per-property tiles: Finance (ticker, price, change, 52-week range, market cap, news) and Sports (team score cards, offseason content fallback, league-wide division standings, live/trending per-league games in a League/Games tab UI, "Trending in Sports" with real article thumbnails) — direct Yahoo API calls, no LLM, on any article that names a company or team.
- Retail/e-commerce page handling (~40 US/UK/Canada domains): property tiles plus a company-news search instead of the normal article flow.
- Scout inline answers via iframe embed, after the direct API-replay and MAIN-world routes both hit a 403 at the Envoy edge.

### Fixed
- Search-quality bug where retail order/cart/account pages with a generic title (e.g. "Jul 07, 2026 order") surfaced unrelated junk results in "Related on Yahoo".

### Notes
- `yahoo-content-guide` continues to exist untouched at `~/Documents/DEV/yahoo-content-guide` for reference and hotfix rollback.
