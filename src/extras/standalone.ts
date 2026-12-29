/* eslint-disable no-restricted-globals */
// Handlers for standalone.xhtml. Inline handlers are blocked by the chrome CSP
// in Zotero 11.
window.addEventListener(
  "load",
  () => {
    (window as any).arguments[0].loadLock.resolve();
  },
  { once: true },
);

document.getElementById("cmd_close")?.addEventListener("command", () => {
  window.close();
});
