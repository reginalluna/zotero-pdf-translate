import { getTopWindow } from "../utils/window";

const concatKey = Zotero.isMac ? "Meta" : "Control";

export function registerShortcuts() {
  ztoolkit.Keyboard.register((ev, data) => {
    if (data.type === "keydown") {
      if (ev.key === concatKey) {
        addon.data.translate.concatKey = true;
      }
    }
    if (data.type === "keyup") {
      addon.data.translate.concatKey = false;
      if (data.keyboard?.equals("accel,T")) {
        const win = getTopWindow((ev.target as Node | null)?.ownerDocument);
        const tabs = win?.Zotero_Tabs;
        if (!tabs) {
          // Separate reader windows have no tabs before Zotero 11
          if (win?.location?.href === "chrome://zotero/content/reader.xhtml") {
            addon.hooks.onShortcuts("reader");
          }
          return;
        }
        addon.hooks.onShortcuts(
          // Zotero 11 can have several library tabs
          (tabs as any).selectedIsLibrary ? "library" : tabs.selectedType,
          win,
        );
      }
    }
  });
}
