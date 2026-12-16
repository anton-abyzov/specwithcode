/**
 * The held-input warning (H3). After Persi Hands exited without proving it let go of a key or
 * mouse button, the person on this Mac must say they pressed and released it before anything can
 * control this Mac again. This prompt is the only caller of `acknowledgeHeldWarning`: no start
 * path, project call, screen share or settings check lifts the record by trying.
 */
import * as Electron from "electron";

import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";

import { HELD_WARNING, liveControlGate } from "./liveControlGate.ts";

/** Shows the warning and resolves true only when the person picked the release answer. */
export type HeldReleasePrompt = (held: readonly string[]) => Promise<boolean>;

/** `key:55` → "key code 55", `button:left` → "left mouse button". */
function heldName(entry: string): string {
  const [kind, value] = entry.split(":", 2);
  if (kind === "button" && value) return `${value} mouse button`;
  if (kind === "key" && value) return `key code ${value}`;
  return entry;
}

export function heldDetail(held: readonly string[]): string {
  return held.length === 0
    ? `${LIVE_AGENT_NAME} could not tell which key or button.`
    : `May still be held: ${held.map(heldName).join(", ")}.`;
}

const electronPrompt: HeldReleasePrompt = async (held) => {
  const answer = await Electron.dialog.showMessageBox({
    type: "warning",
    message: HELD_WARNING,
    detail: heldDetail(held),
    buttons: ["I pressed and released it", "Not yet"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  return answer.response === 0;
};

let asking = false;

/**
 * Asks the person on this Mac to press and release what may be held. Clears the record only when
 * they answer yes and the record is still the one they were shown. A prompt that cannot be shown,
 * fails or is dismissed clears nothing. One prompt at a time.
 */
export async function askHeldRelease(prompt: HeldReleasePrompt = electronPrompt): Promise<boolean> {
  const shown = liveControlGate.heldWarning();
  if (shown === null) return true;
  if (asking) return false;
  asking = true;
  let released = false;
  try {
    released = (await prompt(shown.held)) === true;
  } catch {
    released = false;
  } finally {
    asking = false;
  }
  return released && liveControlGate.acknowledgeHeldWarning(shown);
}
