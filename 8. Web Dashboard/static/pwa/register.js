/* Registers the Finance Commission app's service worker (PWA, 2026-12-07),
 * which makes the dashboard installable: "Add to Home Screen" on a phone,
 * "Install app" in Chrome or Edge. Nothing is cached; see /sw.js. */
(function () {
    if (!("serviceWorker" in navigator)) return;
    // Browsers allow service workers only on https or localhost.
    if (!window.isSecureContext) return;
    window.addEventListener("load", function () {
        navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(function () { /* not installable here */ });
    });
})();
