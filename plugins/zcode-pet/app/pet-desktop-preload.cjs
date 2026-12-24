"use strict";

// src/app/pet-desktop-preload.ts
var import_electron = require("electron");

// src/shared/protocol.ts
var CHANNEL_PET_GET = "zcode-pet:get";
var CHANNEL_PET = "zcode-pet:update";
var CHANNEL_PET_POINTER = "zcode-pet:pointer";
var CHANNEL_PET_PROBE = "zcode-pet:probe";
var CHANNEL_PET_DRAG = "zcode-pet:drag";
var CHANNEL_JUMP = "agent-pet:jump";
var CHANNEL_SESSIONS = "agent-pet:sessions";
var CHANNEL_DETAILS = "agent-pet:details";
var CHANNEL_PET_MENU = "zcode-pet:menu";
var CHANNEL_PET_FACING = "zcode-pet:facing";
var CHANNEL_PET_HOVER = "zcode-pet:hover";
var CHANNEL_PET_LOG = "zcode-pet:log";

// src/app/pet-desktop-preload.ts
import_electron.contextBridge.exposeInMainWorld("zcodePet", {
  get: () => import_electron.ipcRenderer.invoke(CHANNEL_PET_GET),
  onUpdate: (listener) => {
    import_electron.ipcRenderer.on(CHANNEL_PET, (_event, payload) => listener(payload));
  },
  onNotice: (listener) => {
    import_electron.ipcRenderer.on("pet:notice", (_, message) => {
      if (typeof message === "string") listener(message.slice(0, 80));
    });
  },
  onFacing: (listener) => {
    import_electron.ipcRenderer.on(CHANNEL_PET_FACING, (_event, left) => listener(left === true));
  },
  onHover: (listener) => {
    import_electron.ipcRenderer.on(CHANNEL_PET_HOVER, (_event, on) => listener(on === true));
  },
  onProbe: (listener) => {
    import_electron.ipcRenderer.on(CHANNEL_PET_PROBE, (_event, point) => {
      if (typeof point?.x === "number" && typeof point.y === "number" && Number.isFinite(point.x) && Number.isFinite(point.y)) listener(point.x, point.y);
    });
  },
  pointer: (report) => import_electron.ipcRenderer.send(CHANNEL_PET_POINTER, report),
  drag: (kind) => {
    if (kind === "start" || kind === "move" || kind === "end") import_electron.ipcRenderer.send(CHANNEL_PET_DRAG, kind);
  },
  details: () => import_electron.ipcRenderer.send(CHANNEL_DETAILS),
  jump: (agent, id) => import_electron.ipcRenderer.invoke(CHANNEL_JUMP, agent, id),
  sessions: () => import_electron.ipcRenderer.invoke(CHANNEL_SESSIONS),
  menu: () => import_electron.ipcRenderer.send(CHANNEL_PET_MENU),
  log: (message) => {
    if (typeof message === "string") import_electron.ipcRenderer.send(CHANNEL_PET_LOG, message.slice(0, 1e3));
  }
});
