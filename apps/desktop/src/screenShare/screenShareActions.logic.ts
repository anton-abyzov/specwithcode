/**
 * Named actions, open apps and display changes for a controlled machine (1519 `actions`, design
 * T-04, T-06 and T-11). No Electron and no helper in here: which action records are well formed,
 * what the helper's app list may hold, and whether the displays changed.
 */
import {
  SCREEN_SHARE_ACTION_NAMES,
  SCREEN_SHARE_APPS_MAX,
  type ScreenShareAction,
  type ScreenShareActionName,
  type ScreenShareActionResult,
  type ScreenShareApp,
  type ScreenShareDisplay,
} from "@specweave-studio/contracts";

/** How often the machine looks for a display connected or removed during a session. */
export const DISPLAYS_CHECK_MS = 1_000;

const NAMES: ReadonlySet<string> = new Set(SCREEN_SHARE_ACTION_NAMES);
/** A bundle identifier as macOS writes them. */
const BUNDLE_ID = /^[A-Za-z0-9][A-Za-z0-9.-]{0,254}$/;
/** A 32 px PNG is a few KB; this leaves room and still bounds a record. */
const ICON_MAX = 16 * 1024;

const isName = (value: unknown): value is ScreenShareActionName =>
  typeof value === "string" && NAMES.has(value);

/** One action record, or null when it is not one a viewer sends. `activate` needs an app. */
export const parseAction = (value: unknown): ScreenShareAction | null => {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (!isName(record.name)) return null;
  if (record.name === "activate") {
    return typeof record.bundleId === "string" && BUNDLE_ID.test(record.bundleId)
      ? { name: "activate", bundleId: record.bundleId }
      : null;
  }
  return record.bundleId === undefined ? { name: record.name } : null;
};

/** The helper's app list, trimmed to what a viewer may get; null when it is not a list. */
export const parseHelperApps = (value: unknown): Array<ScreenShareApp> | null => {
  if (!Array.isArray(value)) return null;
  const apps: Array<ScreenShareApp> = [];
  for (const raw of value.slice(0, SCREEN_SHARE_APPS_MAX)) {
    if (typeof raw !== "object" || raw === null) continue;
    const app = raw as Record<string, unknown>;
    if (typeof app.bundleId !== "string" || !BUNDLE_ID.test(app.bundleId)) continue;
    if (typeof app.name !== "string") continue;
    apps.push({
      bundleId: app.bundleId,
      name: app.name.slice(0, 80),
      active: app.active === true,
      hidden: app.hidden === true,
      ...(typeof app.icon === "string" &&
      app.icon.length <= ICON_MAX &&
      /^[A-Za-z0-9+/=]+$/.test(app.icon)
        ? { icon: app.icon }
        : {}),
    });
  }
  return apps;
};

/** The helper's word on one action; null when it is not one. */
export const parseHelperActionDone = (
  value: Record<string, unknown>,
): ScreenShareActionResult | null =>
  isName(value.name) && typeof value.ok === "boolean"
    ? {
        name: value.name,
        ok: value.ok,
        ...(typeof value.bundleId === "string" && BUNDLE_ID.test(value.bundleId)
          ? { bundleId: value.bundleId }
          : {}),
      }
    : null;

/** Whether two display lists say the same: same displays, names and primary, in order. */
export const sameDisplays = (
  a: ReadonlyArray<ScreenShareDisplay>,
  b: ReadonlyArray<ScreenShareDisplay>,
): boolean =>
  a.length === b.length &&
  a.every(
    (display, index) =>
      display.id === b[index]!.id &&
      display.label === b[index]!.label &&
      display.primary === b[index]!.primary,
  );
