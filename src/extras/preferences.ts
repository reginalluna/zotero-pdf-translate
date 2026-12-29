/* eslint-disable no-restricted-globals */
// Zotero runs this in the settings window before it inserts the pane, then
// dispatches a non-bubbling "load" event on the pane's root element.
// Inline onload handlers are blocked by the chrome CSP in Zotero 11.
import { config } from "../../package.json";

document.addEventListener(
  "load",
  (event) => {
    if (
      (event.target as Element | null)?.id !==
      `zotero-prefpane-${config.addonRef}`
    ) {
      return;
    }
    // @ts-ignore - Plugin instance is not typed
    Zotero[config.addonInstance]?.hooks.onPrefsLoad(event);
  },
  true,
);
