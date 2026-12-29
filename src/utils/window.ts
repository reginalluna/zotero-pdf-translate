export { isWindowAlive, getFocusedWindow, getTopWindow };

/**
 * The Zotero window that hosts a document, e.g. a reader iframe. Zotero 11 can
 * have several main windows, so getMainWindow() may return another one.
 */
function getTopWindow(doc?: Document | null) {
  return ((doc?.defaultView?.browsingContext as any)?.topChromeWindow ??
    Zotero.getMainWindow()) as _ZoteroTypes.MainWindow | null;
}

function isWindowAlive(win?: Window) {
  return win && !Components.utils.isDeadWrapper(win) && !win.closed;
}

function getFocusedWindow() {
  const wins = Services.wm.getEnumerator("") as unknown as Window[];
  for (const win of wins) {
    if (win.document?.hasFocus()) {
      return win;
    }
  }
}
