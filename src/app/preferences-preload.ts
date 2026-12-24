import { contextBridge, ipcRenderer } from "electron";
import type { PreferencesApi } from "../shared/preferences.ts";
const api: PreferencesApi = {
  state: () => ipcRenderer.invoke("prefs:state"),
  report: () => ipcRenderer.invoke("prefs:report"),
  change: (patch) => ipcRenderer.invoke("prefs:change", patch),
  onOpen: (fn) => {
    ipcRenderer.on("prefs:open", (_, section) => fn(section));
  },
  onUpdate: (fn) => {
    ipcRenderer.on("prefs:update", () => fn());
  },
};
contextBridge.exposeInMainWorld("preferences", api);
