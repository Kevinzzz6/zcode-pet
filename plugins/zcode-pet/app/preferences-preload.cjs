"use strict";

// src/app/preferences-preload.ts
var import_electron = require("electron");
var api = {
  state: () => import_electron.ipcRenderer.invoke("prefs:state"),
  report: () => import_electron.ipcRenderer.invoke("prefs:report"),
  change: (patch) => import_electron.ipcRenderer.invoke("prefs:change", patch),
  onOpen: (fn) => {
    import_electron.ipcRenderer.on("prefs:open", (_, section) => fn(section));
  },
  onUpdate: (fn) => {
    import_electron.ipcRenderer.on("prefs:update", () => fn());
  }
};
import_electron.contextBridge.exposeInMainWorld("preferences", api);
