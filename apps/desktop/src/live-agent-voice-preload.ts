import { ipcRenderer } from "electron";

import { VOICE_PAGE_PORT, VOICE_WINDOW_PORT_CHANNEL } from "./liveAgent/liveAgentVoicePage.ts";

// This preload belongs only to the hidden Persi Jarvis voice window (1953). It exposes no
// bridge at all: it hands the page the one port the main process sent, once, and nothing else.
ipcRenderer.once(VOICE_WINDOW_PORT_CHANNEL, (event) => {
  const [port] = event.ports;
  if (port !== undefined) window.postMessage(VOICE_PAGE_PORT, "*", [port]);
});
