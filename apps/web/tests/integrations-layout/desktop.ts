/** Stands in for the app's `env` module in the Preview tab: `?desktop=1` is the desktop app. */
export const isElectron = new URLSearchParams(location.search).get("desktop") === "1";
