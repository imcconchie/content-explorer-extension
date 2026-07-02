// FOUC prevention: read saved theme from localStorage and apply
// data-theme="dark" on <html> before the first paint, so dark-mode
// users don't see a flash of light theme on every panel open.
// Lives in an external file because manifest v3 CSP forbids inline scripts.
(function () {
  try {
    var t = localStorage.getItem("yaf.theme") || "system";
    var dark =
      t === "dark" ||
      (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    if (dark) document.documentElement.setAttribute("data-theme", "dark");
  } catch (e) {}
})();
