// SPDX-License-Identifier: AGPL-3.0-only
// Preserves private #edit=<secret> live-sheet URLs seamlessly while keeping /l/<id> 200 OK SSR for readers & crawlers.
(function () {
  try {
    var m = (window.location.pathname || "").match(/^\/l\/([a-f0-9]{8,24})\/?$/i);
    var h = window.location.hash || "";
    if (m && /^#edit=[A-Za-z0-9_-]{16,96}$/.test(h)) {
      window.location.replace("/?live-sheet=" + encodeURIComponent(m[1].toLowerCase()) + h);
    }
  } catch (_err) {
    // No-op on restricted environments
  }
})();
