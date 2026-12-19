// @effect-diagnostics globalTimers:off globalDate:off -- A static page's countdown and clock, in a preload with no Effect runtime.
import { ipcRenderer } from "electron";

import { SCREEN_SHARE_WINDOW_CHANNEL } from "./ipc/channels.ts";
import { formatElapsed } from "./screenShare/screenShareWindows.logic.ts";

// This preload belongs only to the screen sharing prompt and banner (1490).
// No general desktop bridge is exposed: the page can say Deny, Allow once,
// Always allow (with Can unlock or without) or Stop, and nothing else. Allowing
// still needs Touch ID or the password, which the main process asks the system for.
window.addEventListener("DOMContentLoaded", () => {
  const { window: kind, sid, expires, started } = document.body.dataset;
  const on = (id: string, message: () => unknown) =>
    document.getElementById(id)?.addEventListener("click", () => {
      ipcRenderer.send(SCREEN_SHARE_WINDOW_CHANNEL, message());
    });
  if (kind === "prompt" && sid !== undefined) {
    // 1958: Can unlock is read when Always allow is clicked, not when the page opened, and only
    // on the control prompt. An unticked or missing box sends no `unlock` at all.
    const unlockTicked = () =>
      document.body.dataset.kind === "control" &&
      (document.getElementById("canUnlock") as HTMLInputElement | null)?.checked === true;
    for (const answer of ["deny", "once", "always"] as const)
      on(answer, () =>
        answer === "always" && unlockTicked()
          ? { window: "prompt", sid, answer, unlock: true }
          : { window: "prompt", sid, answer },
      );
    const left = document.getElementById("left");
    const until = Number(expires);
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      if (left !== null) left.textContent = `${seconds} s left.`;
    };
    if (Number.isFinite(until)) {
      tick();
      setInterval(tick, 500);
    }
  } else if (kind === "banner") {
    // 1519 security review: the banner counts only once it says so, and only after its Stop
    // button is there and wired. A page without one never says it.
    const stop = document.getElementById("stop");
    if (stop !== null) {
      stop.addEventListener("click", () => {
        ipcRenderer.send(SCREEN_SHARE_WINDOW_CHANNEL, { window: "banner", action: "stop" });
      });
      ipcRenderer.send(SCREEN_SHARE_WINDOW_CHANNEL, { window: "banner", action: "ready" });
    }
    const elapsed = document.getElementById("elapsed");
    const since = Number(started);
    const tick = () => {
      if (elapsed !== null) elapsed.textContent = formatElapsed(Date.now() - since);
    };
    if (Number.isFinite(since)) {
      tick();
      setInterval(tick, 1000);
    }
  }
});
