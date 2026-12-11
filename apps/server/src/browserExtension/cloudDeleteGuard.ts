// @effect-diagnostics globalTimers:off -- plain async helpers over the relay hub, driven by tests with a fake extension.
/**
 * The cloud-console hold (1679) for `chrome_evaluate` and script-triggered
 * clicks during key presses. A script can click a button itself, so on a
 * guarded console page a guard in the page refuses a click or form submit that
 * no person (and no `chrome_click`) started, when its control reads as deleting
 * or shutting down a guarded resource. It records what it refused, and the
 * server turns that into the same hold and card as a click.
 *
 * The guard lives in a separate script world of each frame (CDP isolated
 * world): it shares the page's DOM and events but none of its JavaScript, so
 * the agent's script, which runs in the page's own world, cannot read or
 * change the guard's approvals. It is set up again in every new document of
 * the tab, so it stays for the page's life and catches a deferred click too.
 * It only acts on clicks and submits a script caused: the person's own input
 * and `chrome_click`'s trusted clicks pass, and so does what the page does in
 * direct answer to a trusted click or activating key press (Enter or Space) of
 * that same guarded control.
 *
 * What it cannot see: `form.submit()`, which fires no event; a call to the
 * console's own API (fetch) or to a page framework's handler; a script that
 * rewrites a control's text, attributes or surrounding dialog before clicking
 * it (or before a later click or key press), since the guard reads the DOM at
 * the moment of the action; a window the script opens itself, which is another
 * tab; a frame on another site, which runs in another process. Those stay with
 * the rule agents are given.
 */
import {
  classifyDestructiveCloudClick,
  DESTRUCTIVE_CLOUD_CLICK_SOURCE,
  type HeldCloudClick,
} from "@specweave-studio/shared/destructiveCloudAction";

import { CONTROL_SELECTOR, DESCRIBE_CONTROL, type ElementTarget, NAME_OF } from "./pageScripts.ts";

export const CLOUD_GUARD_WORLD = "swc-cloud-guard";
export const GUARD_ARM_MARK = "swc-cloud-guard-arm";
export const GUARD_TAKE_MARK = "swc-cloud-guard-take";
export const GUARD_CLICK_MARK = "swc-cloud-guard-click";
/** Frames past this many are left without the guard's approvals; most console frames are other sites. */
const MAX_FRAMES = 12;
/** How long a script's quick follow-up click has to land before its refusals are read. */
const GUARD_SETTLE_MS = 100;

const SUBMIT_BUTTON = "button:not([type]),button[type=submit],input[type=submit],input[type=image]";

/**
 * Splits a wire-carried approval string into individual approved action keys.
 * A single key stays plain text for compatibility with older peers; multiple
 * keys accumulated across retry rounds are newline-separated.
 */
export function parseApprovedCloudActions(approved: string | undefined): ReadonlyArray<string> {
  if (approved === undefined || approved === "") return [];
  return approved
    .split("\n")
    .map((key) => key.trim())
    .filter((key) => key.length > 0);
}

/**
 * Sets the guard up in this world once, then lets through `allowed` (the
 * approved keys) until the next call and forgets earlier refusals. Answers
 * "installed" when the guard was not there yet, else "present".
 */
export function guardArmScript(allowed: ReadonlyArray<string>): string {
  return `(() => {
  /* ${GUARD_ARM_MARK} */
  const ALLOWED = ${JSON.stringify(allowed)};
  const existing = globalThis.__swcCloudGuard;
  if (existing) {
    existing.allowed = ALLOWED;
    existing.refused.length = 0;
    return 'present';
  }
  const classify = ${DESTRUCTIVE_CLOUD_CLICK_SOURCE};
  const nameOf = ${NAME_OF};
  const describe = ${DESCRIBE_CONTROL};
  const state = { allowed: ALLOWED, refused: [], allowTarget: null, trusted: null };
  globalThis.__swcCloudGuard = state;
  const controlOf = (path) => {
    for (const node of path) if (node && node.nodeType === 1 && node.matches(${JSON.stringify(CONTROL_SELECTOR)})) return node;
    return path[0] && path[0].nodeType === 1 ? path[0] : null;
  };
  const defaultButtonOf = (form) =>
    form && form.elements ? [...form.elements].find((item) => item.matches(${JSON.stringify(SUBMIT_BUTTON)})) || null : null;
  const heldOf = (control) => {
    if (!control) return null;
    const seen = describe(control);
    const held = classify(location.href, seen.label, seen.context);
    return held === null ? null : { key: held.key, label: seen.label, context: seen.context };
  };
  // A trusted click or activating key press (Enter, Space) of a guarded
  // control lets the page act on that same control in the same task, as
  // consoles often do with a second, scripted click. Non-activating keys
  // (such as letter keys) never grant this exemption.
  const noteTrusted = (event) => {
    if (!event.isTrusted) return;
    if (event.type !== 'click') {
      const key = event.key;
      if (key !== 'Enter' && key !== ' ' && key !== 'Spacebar') return;
    }
    const path = event.composedPath();
    const keys = [];
    const pressed = heldOf(controlOf(path));
    if (pressed) keys.push(pressed.key);
    const field = path[0];
    if (event.key === 'Enter' && field && field.tagName === 'INPUT' && field.form) {
      const submit = heldOf(defaultButtonOf(field.form));
      if (submit) keys.push(submit.key);
    }
    if (keys.length === 0) return;
    const mark = { keys };
    state.trusted = mark;
    setTimeout(() => {
      if (state.trusted === mark) state.trusted = null;
    }, 0);
  };
  for (const type of ['click', 'keydown', 'keypress', 'keyup']) window.addEventListener(type, noteTrusted, true);
  const refuse = (event, control) => {
    if (state.allowTarget !== null && (event.target === state.allowTarget || event.submitter === state.allowTarget)) return;
    const held = heldOf(control);
    if (held === null || state.allowed.includes(held.key)) return;
    if (state.trusted !== null && state.trusted.keys.includes(held.key)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (state.refused.length < 20) state.refused.push({ label: held.label, context: held.context, url: location.href });
  };
  window.addEventListener('click', (event) => {
    if (!event.isTrusted) refuse(event, controlOf(event.composedPath()));
  }, true);
  // The page fires submit itself even when a script asked for it, so every
  // submit is checked; the person's own press passes through the rule above.
  window.addEventListener('submit', (event) => {
    refuse(event, event.submitter || defaultButtonOf(event.target));
  }, true);
  return 'installed';
})()`;
}

/** Hands over and forgets what the guard refused in this world. */
export const GUARD_TAKE_SCRIPT = `(() => {
  /* ${GUARD_TAKE_MARK} */
  const state = globalThis.__swcCloudGuard;
  if (!state) return [];
  state.allowed = [];
  return state.refused.splice(0, state.refused.length);
})()`;

/**
 * `chrome_click`'s DOM click for an element with no box, from the guard's own
 * world, so the guard lets that exact element's click (and any form submit it
 * submits) through while still blocking any other untrusted click dispatched
 * by listeners. The server held it first.
 */
export function guardedDomClickScript(target: ElementTarget): string {
  return `(() => {
  /* ${GUARD_CLICK_MARK} */
  const ref = ${JSON.stringify(target.ref ?? null)};
  const selector = ${JSON.stringify(target.selector ?? null)};
  const el = ref ? document.querySelector('[data-swc-ref="' + CSS.escape(ref) + '"]') : document.querySelector(selector);
  if (!el) return false;
  const state = globalThis.__swcCloudGuard;
  if (state) state.allowTarget = el;
  try {
    el.click();
  } finally {
    if (state && state.allowTarget === el) state.allowTarget = null;
  }
  return true;
})()`;
}

/** One CDP command in the tab. */
export type TabCommand = (method: string, params?: object) => Promise<unknown>;

interface FrameTree {
  readonly frame?: { readonly id?: unknown };
  readonly childFrames?: ReadonlyArray<FrameTree>;
}

const frameIds = async (cdp: TabCommand): Promise<Array<string>> => {
  const answer = (await cdp("Page.getFrameTree").catch(() => null)) as {
    frameTree?: FrameTree;
  } | null;
  const ids: Array<string> = [];
  const walk = (tree: FrameTree | undefined) => {
    if (tree === undefined || ids.length >= MAX_FRAMES) return;
    if (typeof tree.frame?.id === "string") ids.push(tree.frame.id);
    for (const child of tree.childFrames ?? []) walk(child);
  };
  walk(answer?.frameTree);
  return ids;
};

/** The guard world's context in one frame, created on first use; null when the frame has none here. */
const worldOf = async (cdp: TabCommand, frameId: string): Promise<number | null> => {
  const made = (await cdp("Page.createIsolatedWorld", {
    frameId,
    worldName: CLOUD_GUARD_WORLD,
  }).catch(() => null)) as { executionContextId?: unknown } | null;
  return typeof made?.executionContextId === "number" ? made.executionContextId : null;
};

const inWorld = async (cdp: TabCommand, contextId: number, expression: string) => {
  const answer = (await cdp("Runtime.evaluate", {
    expression,
    contextId,
    returnByValue: true,
  }).catch(() => null)) as { result?: { value?: unknown }; exceptionDetails?: unknown } | null;
  return answer === null || answer.exceptionDetails !== undefined ? null : answer.result?.value;
};

/**
 * Evaluates a read-only inspection script in the main frame's isolated guard
 * world so page-world prototype overrides (such as `Document.prototype.activeElement`)
 * cannot spoof the guard. Answers `{ available: false }` only when the
 * isolated world itself is unavailable.
 */
export async function inMainGuardWorld<T>(
  cdp: TabCommand,
  expression: string,
): Promise<{ readonly available: true; readonly value: T } | { readonly available: false }> {
  const [main] = await frameIds(cdp);
  if (main === undefined) return { available: false };
  const contextId = await worldOf(cdp, main);
  if (contextId === null) return { available: false };
  const answer = (await cdp("Runtime.evaluate", {
    expression,
    contextId,
    returnByValue: true,
  }).catch(() => null)) as { result?: { value?: unknown }; exceptionDetails?: unknown } | null;
  if (answer === null || answer.exceptionDetails !== undefined) return { available: false };
  return { available: true, value: answer.result?.value as T };
}

/**
 * Sets the guard up in the tab's frames before a script runs, with `approved`
 * let through, and in every later document of the tab. Answers the worlds to
 * read refusals from; none when the page could not take the guard (a page that
 * cannot be read is not held, as for a click).
 */
export async function armCloudGuard(
  cdp: TabCommand,
  approved: string | undefined,
): Promise<Array<number>> {
  const contexts: Array<number> = [];
  const arm = guardArmScript(parseApprovedCloudActions(approved));
  for (const [index, frameId] of (await frameIds(cdp)).entries()) {
    const contextId = await worldOf(cdp, frameId);
    if (contextId === null) continue;
    const armed = await inWorld(cdp, contextId, arm);
    if (armed !== "installed" && armed !== "present") continue;
    contexts.push(contextId);
    // New in the main frame: this tab has no guard for its next documents yet.
    if (index === 0 && armed === "installed")
      await cdp("Page.addScriptToEvaluateOnNewDocument", {
        source: guardArmScript([]),
        worldName: CLOUD_GUARD_WORLD,
      }).catch(() => {});
  }
  return contexts;
}

/**
 * What the guard refused while the script ran, as the hold a click gets, or
 * null. The server classifies again; the page's copy only decides what to stop.
 */
export async function heldByCloudGuard(
  cdp: TabCommand,
  contexts: ReadonlyArray<number>,
  approved: string | undefined,
): Promise<HeldCloudClick | null> {
  if (contexts.length === 0) return null;
  const approvedSet = new Set(parseApprovedCloudActions(approved));
  await new Promise((resolve) => setTimeout(resolve, GUARD_SETTLE_MS));
  for (const contextId of contexts) {
    const refused = await inWorld(cdp, contextId, GUARD_TAKE_SCRIPT);
    for (const item of Array.isArray(refused) ? refused : []) {
      const { label, context, url } = (item ?? {}) as Record<string, unknown>;
      if (typeof label !== "string" || typeof url !== "string") continue;
      const held = classifyDestructiveCloudClick({
        url,
        label,
        context: typeof context === "string" ? context : "",
      });
      if (held !== null && !approvedSet.has(held.key)) return { ...held, label, via: "script" };
    }
  }
  return null;
}

/**
 * Runs `chrome_click`'s DOM click in the main frame's guard world. Answers
 * whether the element was there, or null when that world is not available
 * (the caller then clicks from the page's own world, where no guard is set).
 */
export async function guardedDomClick(
  cdp: TabCommand,
  target: ElementTarget,
): Promise<boolean | null> {
  const [main] = await frameIds(cdp);
  if (main === undefined) return null;
  const contextId = await worldOf(cdp, main);
  if (contextId === null) return null;
  const clicked = await inWorld(cdp, contextId, guardedDomClickScript(target));
  return typeof clicked === "boolean" ? clicked : null;
}
