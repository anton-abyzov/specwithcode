import { SETTINGS_SEARCH_ITEMS, type SettingsPath } from "./settingsSearch";

/**
 * Rows and sections that left Settings > App > General for their own areas
 * (increment 1685). A link written before the move, such as
 * `/settings/general#percy-shared`, opens the row on its new page.
 */
const MOVED_ROW_IDS: readonly string[] = [
  "project-defaults",
  "default-model",
  "default-permissions",
  "snooze-limited-threads",
  "auto-resume-limited-threads",
  "auto-settle-merged-threads",
  "hide-whitespace-changes",
  "default-diff-file-state",
  "diff-layout",
  "follow-up-behavior",
  "new-threads",
  "worktree-submodules",
  "start-from-origin",
  "add-project-starts-in",
  "keep-awake",
  "keep-awake-battery",
  "provider-update-checks",
  "terminal-commands",
  "continue-threads-after-server-update",
  "background-activity",
  "app-updates",
  "pause-work-for-updates",
  "diagnostics",
  "voice-calls",
  "dictation-language",
  "dictation-mode",
  "aide-enabled",
  "percy-shared",
  "text-generation-model",
];

/** Section anchors of General that moved whole. */
const MOVED_SECTIONS: Readonly<Record<string, SettingsPath>> = {
  "team-rules": "/settings/threads",
  "projects-and-threads": "/settings/threads",
  "personal-assistant": "/settings/percy",
  "text-generation": "/settings/model-defaults",
  "diagnostics-section": "/settings/updates",
};

const ITEMS: ReadonlyArray<{ readonly id: string; readonly to: SettingsPath }> =
  SETTINGS_SEARCH_ITEMS;

export const GENERAL_MOVED_ANCHORS: Readonly<Record<string, SettingsPath>> = {
  ...MOVED_SECTIONS,
  ...Object.fromEntries(
    MOVED_ROW_IDS.flatMap((id) => {
      const item = ITEMS.find((entry) => entry.id === id);
      return item ? [[id, item.to] as const] : [];
    }),
  ),
};

/** The page an old General anchor now lives on, or null when it stayed. */
export function generalAnchorDestination(hash: string): SettingsPath | null {
  const anchor = hash.replace(/^#/, "");
  return Object.hasOwn(GENERAL_MOVED_ANCHORS, anchor) ? GENERAL_MOVED_ANCHORS[anchor]! : null;
}
