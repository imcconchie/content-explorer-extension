// scout-main.js — runs in the MAIN world of scout.yahoo.com/chat at document_start.
//
// Purpose: patch window.fetch *before* Scout's own code gets a reference to it,
// so we can tee the response stream of POST /api/v1/chat?fr=sct and forward
// chunks to the ISOLATED-world content script via window.postMessage.
//
// Why MAIN world (not ISOLATED)?
//   Content scripts run in an isolated JS world. Their `window.fetch` override
//   would NOT replace the page's `fetch` — the page still sees the original.
//   MAIN world shares the page's window, so overriding here actually replaces
//   the binding Scout's bundle will use.
//
// Why document_start?
//   If Scout's entry bundle captures `const f = window.fetch` before we patch,
//   we miss everything. document_start + declarative content_script is the
//   earliest injection point available in MV3.
//
// Why NOT write the fetch call ourselves?
//   The task brief established that Scout's chat_id must come from a
//   server-action call (submitNewQuery) that we can't replicate from curl.
//   Scout's own page, when loaded with ?q=..., does the chat_id mint + the
//   /api/v1/chat POST itself. We just passively observe.

(function () {
  "use strict";

  const CHAT_ENDPOINT_RE = /\/api\/v1\/chat(\?|$)/;
  const CHANNEL = "scout-proto-v1";

  const origFetch = window.fetch;
  if (typeof origFetch !== "function") return;

  let streamId = 0;

  window.fetch = function patchedFetch(input, init) {
    const url = (() => {
      try {
        if (typeof input === "string") return input;
        if (input instanceof Request) return input.url;
        if (input && typeof input.url === "string") return input.url;
      } catch { /* ignore */ }
      return "";
    })();

    const method = (init?.method || (input instanceof Request ? input.method : "GET") || "GET").toUpperCase();

    // Only tee the Scout chat streaming endpoint. POST only.
    if (!CHAT_ENDPOINT_RE.test(url) || method !== "POST") {
      return origFetch.apply(this, arguments);
    }

    const id = ++streamId;
    post({ type: "chat-start", streamId: id, url });

    return origFetch.apply(this, arguments).then((response) => {
      if (!response.ok || !response.body) {
        post({ type: "chat-error", streamId: id, status: response.status });
        return response;
      }

      // Tee the body so Scout's UI still gets it AND we get our own copy.
      const [a, b] = response.body.tee();

      // Consume `b` in the background → forward chunks to isolated world.
      readAndForward(b, id).catch((err) => {
        post({ type: "chat-error", streamId: id, message: String(err) });
      });

      // Return a Response that wraps `a` so the page works unchanged.
      return new Response(a, {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
    });
  };

  async function readAndForward(stream, id) {
    const reader = stream.getReader();
    const decoder = new TextDecoder("utf-8");
    let buffer = "";

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        const text = decoder.decode(value, { stream: true });
        buffer += text;

        // Scout uses SSE: events are delimited by \n\n. Emit complete events
        // as we parse them so the sidepanel can render incrementally. Keep
        // partial trailer in `buffer` for next iteration.
        let idx;
        while ((idx = buffer.indexOf("\n\n")) !== -1) {
          const event = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (event.trim()) {
            post({ type: "chat-chunk", streamId: id, raw: event });
          }
        }
      }

      // Flush trailing buffer.
      if (buffer.trim()) {
        post({ type: "chat-chunk", streamId: id, raw: buffer });
      }

      post({ type: "chat-done", streamId: id });
    } catch (err) {
      post({ type: "chat-error", streamId: id, message: String(err) });
    } finally {
      try { reader.releaseLock(); } catch {}
    }
  }

  function post(payload) {
    try {
      window.postMessage({ __scoutProto: CHANNEL, ...payload }, "*");
    } catch {
      /* cross-origin object — shouldn't happen for plain objects, but guard */
    }
  }

  // Announce readiness (isolated content script listens for this before
  // declaring the page "hooked").
  post({ type: "hook-ready" });
})();
