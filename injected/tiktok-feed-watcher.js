// --- TikTok "For You" feed scroll-position watcher ---
//
// TikTok's main vertical swipe feed (paths "/" and "/foryou") NEVER updates
// window.location.href or history.state as the user scrolls between videos
// — confirmed live (real tiktok.com, scrolled through 6+ videos): both stay
// pinned to the page's initial URL the whole time. That means content.js's
// generic urlChanged polling (and everything sidepanel.js builds on top of
// it — chrome.tabs.onUpdated, the 3s active-tab poll) never fires here, so
// the side panel gets stuck showing whatever video was first in view when
// it last initialized. This script is the fix: it watches for scroll
// instead of URL change, and reports the new in-view video directly.
//
// Also confirmed live, for contrast: single-video permalink pages
// (/@user/video/id) DO update window.location (via what's presumably
// history.replaceState) as you scroll into the related videos below them —
// chrome.tabs.onUpdated already catches that case today. So this watcher
// deliberately no-ops off the feed-root paths, to avoid sending a competing/
// redundant signal there.
//
// Per-item DOM signal (confirmed live): each video sits in its own
// `[data-e2e="recommend-list-item-container"]` div, exactly one
// viewport-height tall, stacked in a scrolling ancestor. Only the current +
// adjacent 1-2 containers are hydrated with real content at any time —
// distant ones are empty placeholders until scrolled near. There's no
// hydration-payload shortcut here either: the page's own
// __UNIVERSAL_DATA_FOR_REHYDRATION__ has no "video-detail" scope on the feed
// (unlike permalink pages), so extraction reads straight off each
// container's own DOM:
//   - aweme/video ID: a nested element with id="xgwrapper-{slot}-{awemeId}"
//     (the xgplayer video-player wrapper) — reliable and unique per video,
//     lets us build a real permalink even though the address bar never moves.
//   - creator: the container's own `a[href*="/@"]` anchor (NOT any `/@` link
//     inside the caption, which can contain @mentions of other users).
//   - caption: `[data-e2e="video-desc"]` textContent.
//   - hashtags: `a[href*="/tag/"]` anchors within the container.
//   - stats: `[data-e2e="like-count"|"comment-count"|"favorite-count"|"share-count"]`.
//
// Verified end-to-end with a live IntersectionObserver (threshold 0.5)
// attached to these containers on the real site: it fired exactly once per
// new video crossing 50% visibility, each time returning that video's own
// creator/awemeId/caption — never the stale first one.
(function watchTikTokFeed() {
  // Only the main swipe-feed views ("/" and "/foryou") are known to never
  // update the URL — confirmed live for both. "/following" is presumed to
  // share the same feed component (same virtualized-list UI, same nav
  // pattern) but was not independently spot-checked.
  const FEED_PATH_RE = /^\/(foryou\/?|following\/?)?$/i;
  const ITEM_SELECTOR = '[data-e2e="recommend-list-item-container"]';
  const VISIBILITY_THRESHOLD = 0.5;
  const SEND_DEBOUNCE_MS = 500; // mirrors content.js's SPA-settle delay
  const RESCAN_INTERVAL_MS = 1500; // TikTok keeps appending new item containers as the user scrolls

  let io = null;
  let observedItems = new Set();
  let onFeed = false;
  let lastSentAwemeId = null;
  let debounceTimer = null;

  function isFeedPageNow() {
    return FEED_PATH_RE.test(window.location.pathname);
  }

  function extractFromContainer(container) {
    const wrapperEl = container.querySelector('[id^="xgwrapper-"]');
    const idMatch = wrapperEl?.id.match(/^xgwrapper-\d+-(\d+)$/);
    const awemeId = idMatch ? idMatch[1] : null;

    const authorLink = container.querySelector('a[href*="/@"]');
    const creator = authorLink
      ? (authorLink.getAttribute("href").match(/\/@([^/?#]+)/)?.[1] || "")
      : "";

    const descEl = container.querySelector('[data-e2e="video-desc"]');
    const caption = descEl?.textContent?.trim() || "";

    const hashtags = Array.from(container.querySelectorAll('a[href*="/tag/"]'))
      .map((a) => a.textContent.replace(/^#/, "").trim())
      .filter(Boolean);

    const stats = {
      likes: container.querySelector('[data-e2e="like-count"]')?.textContent?.trim() || null,
      comments: container.querySelector('[data-e2e="comment-count"]')?.textContent?.trim() || null,
      favorites: container.querySelector('[data-e2e="favorite-count"]')?.textContent?.trim() || null,
      shares: container.querySelector('[data-e2e="share-count"]')?.textContent?.trim() || null,
    };

    return { awemeId, creator, caption, hashtags, stats };
  }

  // Diagnostic logging — this whole feature has been hard to verify against
  // a real loaded extension (only exercised via injected-script simulation
  // so far), so every decision point logs to make an actual failure visible
  // in the TikTok tab's own console instead of silently doing nothing.
  function log(...args) { try { console.log("[YE][tiktok-feed]", ...args); } catch {} }

  function scheduleSend(container, retryCount = 0) {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!isFeedPageNow()) { log("skip: left feed mid-debounce"); return; }
      const data = extractFromContainer(container);
      // Guard against a blank/half-hydrated read — e.g. TikTok's anonymous-
      // session login-nag modal can blank out feed content mid-scroll
      // (confirmed live during testing). Distinct from that: TikTok's feed
      // is virtualized (see ITEM_SELECTOR comment above) — a container can
      // cross the visibility threshold slightly before its own content has
      // hydrated, so a single empty read isn't necessarily a dead item.
      // Retry a couple of times with a short backoff before giving up.
      if (!data.awemeId && !data.caption) {
        if (retryCount < 3) {
          log("empty read, retrying", { retryCount, container });
          setTimeout(() => scheduleSend(container, retryCount + 1), 400);
        } else {
          log("skip: empty read after retries", { container });
        }
        return;
      }
      if (data.awemeId && data.awemeId === lastSentAwemeId) { log("skip: duplicate awemeId", data.awemeId); return; }
      lastSentAwemeId = data.awemeId || lastSentAwemeId;
      try {
        if (chrome.runtime?.id) {
          log("sending", data);
          chrome.runtime.sendMessage({ action: "tiktokFeedVideoChanged", video: data })
            .then(() => log("send resolved"))
            .catch((err) => log("send failed", err));
        } else {
          log("skip: no chrome.runtime.id (context invalidated?)");
        }
      } catch (err) {
        log("send threw", err);
        /* extension context invalidated */
      }
    }, SEND_DEBOUNCE_MS);
  }

  function handleIntersections(entries) {
    for (const entry of entries) {
      if (entry.isIntersecting && entry.intersectionRatio >= VISIBILITY_THRESHOLD) {
        log("intersection crossed threshold", { ratio: entry.intersectionRatio });
        scheduleSend(entry.target);
      }
    }
  }

  function teardown() {
    if (io) {
      io.disconnect();
      io = null;
    }
    observedItems = new Set();
  }

  function scan() {
    let feedNow = false;
    try {
      feedNow = isFeedPageNow();
    } catch {
      return;
    }
    if (feedNow !== onFeed) {
      // Crossed a feed/permalink boundary via TikTok's own SPA soft-nav —
      // reset tracking so stale observers from the previous view don't linger.
      teardown();
      onFeed = feedNow;
      lastSentAwemeId = null;
    }
    if (!onFeed) return;
    if (!io) io = new IntersectionObserver(handleIntersections, { threshold: [VISIBILITY_THRESHOLD] });
    let newlyObserved = 0;
    document.querySelectorAll(ITEM_SELECTOR).forEach((el) => {
      if (!observedItems.has(el)) {
        observedItems.add(el);
        io.observe(el);
        newlyObserved++;
      }
    });
    if (newlyObserved) log("now observing", newlyObserved, "new item(s), total tracked:", observedItems.size);
  }

  const scanIntervalId = setInterval(() => {
    try {
      if (!chrome.runtime?.id) {
        clearInterval(scanIntervalId);
        teardown();
        return;
      }
      scan();
    } catch {
      clearInterval(scanIntervalId);
    }
  }, RESCAN_INTERVAL_MS);

  console.log("[YE][tiktok-feed] content script loaded", { pathname: window.location.pathname, isFeed: isFeedPageNow() });
  scan();
})();
