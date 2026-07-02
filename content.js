// --- SPA URL change detection ---
// SPAs like MSN use pushState/replaceState which may not trigger chrome.tabs.onUpdated.
// Poll for URL changes and notify the extension when detected.
(function watchUrlChanges() {
  let lastUrl = window.location.href;
  const intervalId = setInterval(() => {
    try {
      // Stop polling if extension was reloaded/updated (stale context)
      if (!chrome.runtime?.id) {
        clearInterval(intervalId);
        return;
      }
      const currentUrl = window.location.href;
      if (currentUrl !== lastUrl) {
        lastUrl = currentUrl;
        // Small delay to let the SPA update the DOM before we notify
        setTimeout(() => {
          try {
            if (chrome.runtime?.id) {
              chrome.runtime.sendMessage({ action: "urlChanged", url: currentUrl }).catch(() => {});
            }
          } catch { /* context invalidated */ }
        }, 500);
      }
    } catch {
      // Extension context invalidated — stop polling
      clearInterval(intervalId);
    }
  }, 1000);
})();
