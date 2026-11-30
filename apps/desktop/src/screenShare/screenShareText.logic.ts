/**
 * Text typed as characters on a controlled machine, and the input source it types with (1519
 * `text`). No Electron and no helper in here: which `text` events are well formed, what the
 * helper may say about its input source, and the controlling state that carries it.
 *
 * A `text` event is posted by the helper as one key-down and key-up pair with the characters set
 * and no key code, so the machine's keyboard layout does not change them. Like a key press, it is
 * refused while the machine is locked, and the lock is read for each post (D-02).
 */
import {
  isScreenShareText,
  isWellFormedText,
  SCREEN_SHARE_INPUT_SOURCE_NAME_MAX,
  SCREEN_SHARE_LAYOUT_SAMPLE_CODES,
  type ScreenShareControlState,
  type ScreenShareInputSource,
  type ScreenShareTypingBlock,
} from "@specweave-studio/contracts";

/** One `text` event, or null when it is not what a viewer sends (the session then ends). */
export const parseTextEvent = (
  event: Record<string, unknown>,
): { readonly t: "text"; readonly text: string } | null =>
  Object.keys(event).every((key) => key === "t" || key === "text") && isScreenShareText(event.text)
    ? { t: "text", text: event.text }
    : null;

/**
 * What the helper says about the input source, or null when it says nothing usable. A name is
 * cut to its limit; a key list of the wrong length, or with a key over four characters, is left
 * out, so nothing is compared that was not read whole.
 */
export const parseHelperInputSource = (message: unknown): ScreenShareInputSource | null => {
  if (typeof message !== "object" || message === null) return null;
  const { name, keys } = message as Record<string, unknown>;
  if (typeof name !== "string") return null;
  // Cut by whole characters to the limit in UTF-16 units, which a viewer checks: over it, a
  // viewer would end the session.
  let trimmed = "";
  for (const point of name.trim()) {
    if (trimmed.length + point.length > SCREEN_SHARE_INPUT_SOURCE_NAME_MAX) break;
    trimmed += point;
  }
  if (trimmed === "" || !isWellFormedText(trimmed)) return null;
  const whole =
    Array.isArray(keys) &&
    keys.length === SCREEN_SHARE_LAYOUT_SAMPLE_CODES.length &&
    keys.every((key) => typeof key === "string" && key.length <= 4 && isWellFormedText(key));
  return whole ? { name: trimmed, keys: keys as Array<string> } : { name: trimmed };
};

export const sameInputSource = (
  a: ScreenShareInputSource | undefined,
  b: ScreenShareInputSource | undefined,
): boolean =>
  a?.name === b?.name && (a?.keys ?? []).join("\u0000") === (b?.keys ?? []).join("\u0000");

/**
 * The controlling state a viewer is sent: why input is off, if it is, the input source, and
 * `text` only when the helper running now said in its ready line that it posts text. A helper
 * built before `text` leaves it out, so the viewer sends keys, never text that would be lost.
 */
export const controllingStateOf = (control: {
  readonly blocked: ScreenShareTypingBlock | null;
  readonly inputSource?: ScreenShareInputSource;
  readonly link?: { readonly text?: boolean };
}): ScreenShareControlState => ({
  mode: "controlling",
  ...(control.blocked === null ? {} : { blocked: control.blocked }),
  ...(control.inputSource === undefined ? {} : { inputSource: control.inputSource }),
  ...(control.link?.text === true ? { text: true } : {}),
});

/** Events a helper built before `text` can post: its text events are dropped, nothing else. */
export const withoutText = <E extends { readonly t: string }>(
  events: ReadonlyArray<E>,
  helperText: boolean,
): ReadonlyArray<E> => (helperText ? events : events.filter((event) => event.t !== "text"));
