# WATCH_AND_SHOP.md — "Where to watch" + shopping/affiliate research

Research note, not a build. Origin: an NFL-streaming article mentioned "Amazon" (as Prime Video, the broadcaster) only in the body text, which our title/description-only entity detection missed. That led to two questions: (1) how do we scan more of the article for entities without slowing anything down, and (2) could a detected streaming/shopping context (e.g., "watch on Amazon Prime") surface something more useful than a bare stock-price card — mirroring Yahoo's own "What to Watch" homepage widget.

## Part 1 — Lens's entity-extraction approach (reference, not adopted as-is)

`yahoo-cross-property-explorer/backend/utils/article_fetcher.py`: re-fetches the article via a fresh server-side HTTP GET + BeautifulSoup parse (selectors: `article`, `[class*="article-body"]`, `[class*="caas-body"]`, `main`; caps at 30 paragraphs, 30+ char minimum per paragraph).

`backend/agents/entity_extractor.py`: truncates to 8,000 chars, sends to **Claude Haiku** with a structured-output schema that tags every company with a **role**: `primary_subject | competitor | supplier | affected | mentioned`. That role is what lets Lens distinguish "this article is ABOUT Amazon" from "Amazon was mentioned in passing."

**Why we don't adopt this directly:** an LLM call per page view is exactly the cost model Yahoo Everywhere ruled out for v1 (see ROADMAP "Deferred" — Bedrock LLM enrichment). We can't reuse the mechanism, only the underlying idea.

**What we take instead:** replicate "role" classification with a **heuristic context-phrase requirement** instead of an LLM judgment call — see Part 3.

**One advantage we have over Lens:** we're already live in the page DOM via `chrome.scripting.executeScript` (see `sidepanel.js` `extractPageMetadata()`), which already locates the article body container for paywall detection (`document.querySelector('article, [role="article"], .article-body, .story-body, main')`). We don't need Lens's separate HTTP re-fetch — reading `.innerText` off the container we've already found is free.

## Part 2 — "What to Watch" / streaming-availability research

Traced live: Yahoo homepage's "What to Watch" convenience-bar widget (`sec:convenience-bar`, `fr2=p:fp,m:cbar-wtw`) links a movie/show to a Yahoo Search results page carrying a Yahoo Knowledge Graph entity reference:

```
https://search.yahoo.com/search?p=<title>&d={"type":"yk","domain":"movie","id":"<uuid>"}&fr=fp-cbar-wtw
```

That SERP renders a rich **Knowledge Card** (CSS class `KgMoviesYKC`) — cast, rating, trailer, Rotten Tomatoes score, editor reviews ("Why to watch"). For titles with digital availability, the same card includes streaming-provider clickout links:

```
https://click.justwatch.com/a?cx=<base64 JSON>&r=https://www.netflix.com/title/...
```

Decoded `cx` payload includes `"clickoutType":"jw-content-partner-export-api"` — an explicit reference to **JustWatch's Content Partner Export API**. JustWatch is a third-party streaming-availability aggregator; Yahoo is a licensed content partner, not a first-party data owner here.

Also observed on the same homepage module: `shopping.yahoo.com/rdlw?merchantId=...&signature=...&custData=...` — a real, live affiliate-redirect mechanism (seen wrapping a Ticketmaster/Universe event-ticket link). Requires a registered `merchantId` and a signed payload; not something callable without Yahoo Shopping partner credentials.

### Why this isn't buildable now
- The Knowledge Card is server-rendered into the SERP, not a discrete JSON GET we can call from an extension.
- The actual streaming-availability data belongs to JustWatch, not Yahoo — reusing it means either (a) Yahoo internally exposing a Knowledge Graph movie/TV lookup API (unconfirmed whether one exists for partners), or (b) a **new commercial integration with JustWatch directly**, which is a real vendor relationship + cost, outside this project's current scope.
- The shopping-affiliate redirect requires merchant credentials we don't have — same shape of ask as the Search API v3 proxy (APIGTWY provisioning), but for a different team/system.

### Recommended next step (not started)
Bundle a question into the outreach we already plan to send for Search API v3 / Scout (`SCOUT_OUTREACH.md`): ask Curtis Holland's team (Consumer Search Core Engineering, who own the Search API and are the likely adjacent team to the Knowledge Graph) whether an internal movie/TV/streaming-availability lookup exists for partner use, and who owns Yahoo Shopping's merchant/affiliate program for a `rdlw`-style deal link. Until answered, this stays research-only.

## Part 3 — What we ARE building now: body-excerpt entity scanning

Extends entity detection (Finance/Sports) to see body text, not just title/description, using the DOM we already have — no new fetch, no new traversal, negligible cost. Implementation:

1. `extractPageMetadata()` (`sidepanel.js`) gains a `bodyExcerpt` field: first ~2,500 chars of `.innerText` from the article body container it already locates for paywall detection.
2. `loadPropertyTiles(title, description, bodyExcerpt)` forwards the excerpt to `fetchPropertyTiles`.
3. **Title/description matches keep today's behavior** (no context phrase required — these have proven reliable).
4. **Body-only matches require a nearby context phrase** — the heuristic analog to Lens's LLM role classification:
   - Finance context signals: "stream on", "available on", "stock", "shares of", "trading at", "subscription", "deal with", "sponsor(ship)"
   - Without a context phrase nearby, a bare body mention doesn't count — kills the "shipped in an Amazon box" / brand name-drop noise while catching "...deal signed between Amazon and the NFL..." style mentions.

This directly fixes the article that started this thread — "Amazon" appears once in the body next to "deal signed between," which reads as a legitimate context phrase.
