import { SETTINGS_AREA_LABELS, SETTINGS_MENU, type SettingsMenuArea } from "./settingsMenu.ts";

/**
 * Finds "Settings > ..." chains in text that no longer match the app's
 * Settings menu (`settingsMenu.ts`). Used by `settingsMenuLint.guard.test.ts`
 * over shipped prompts, messages and docs; not imported by runtime code.
 */

/** Names that are not areas of Settings any more, with the place that replaced them. */
export const RETIRED_SETTINGS_AREAS: Readonly<Record<string, string>> = {
  Agents:
    "Settings > Instructions (agent rules, response style) or Settings > Providers (sign-in, CLIs)",
  Connectors: "Settings > Integrations",
  Connections: "Settings > Machines > Advanced connections",
};

/** One problem in a "Settings > ..." chain: what it said and why it is wrong. */
export interface SettingsMenuIssue {
  readonly text: string;
  readonly reason: string;
}

const SEPARATOR = String.raw`\s*(?:>|›|→)\s*`;
const STEP = String.raw`\*{0,2}[A-Z][\w&-]*(?: (?:&|[A-Za-z][\w&-]*))*`;
const CHAIN = new RegExp(String.raw`Settings${SEPARATOR}(${STEP}(?:${SEPARATOR}${STEP})*)`, "g");

/**
 * Words that put a "Settings >" chain in another app's settings (macOS System
 * Settings, Chrome's or GitHub's own settings, a phone's Settings app).
 */
const OTHER_SETTINGS_OWNERS =
  /(?:System|Windows|iOS|iPhone|iPad|Android|Apple|macOS|GitHub|repository|repo|Chrome's|browser|phone|device|Cursor|VS Code|Codex|Claude|Gemini|Google Cloud|Cloudflare|Tailscale|Xcode|Play Console|Console|App Store|Android Studio|mobile app|the mobile|Simulator|Linux|GNOME|KDE)['’]?s?\s*(?:>|›|→)?\s*\**$/i;

function stepName(step: string): string {
  return step
    .replace(/\*/g, "")
    .replace(/[.,;:]+$/, "")
    .trim();
}

/**
 * The problems with the app "Settings > ..." chains in one piece of text.
 * The first step must be a sidebar area; a tab name used as an area
 * ("Settings > Chrome") is reported with the full path it should use.
 * A second step that names a different area's tab is reported too.
 */
export function findStaleSettingsPaths(text: string): SettingsMenuIssue[] {
  const issues: SettingsMenuIssue[] = [];
  const areas = SETTINGS_MENU as readonly SettingsMenuArea[];
  for (const match of text.matchAll(CHAIN)) {
    const before = text.slice(Math.max(0, match.index - 40), match.index);
    if (OTHER_SETTINGS_OWNERS.test(before)) continue;
    // A translated Claude Console hint keeps the owner elsewhere in its sentence.
    if (/\bClaude Console\b/.test(text)) continue;
    const after = text.slice(match.index + match[0].length, match.index + match[0].length + 40);
    if (
      // "Settings → Workspaces in the Claude Console": the owner follows the chain.
      /\b(?:in|of|on) (?:the )?(?:Claude|Google Cloud|Anthropic|GitHub|Apple|Play|mobile app|iOS|Android)\b/i.test(
        `${match[0]}${after}`,
      )
    )
      continue;
    const steps = match[1]!.split(new RegExp(SEPARATOR)).map(stepName);
    const first = steps[0]!;
    const firstWord = first.split(" ")[0]!;
    const area =
      areas.find((entry) => first === entry.label || first.startsWith(`${entry.label} `)) ??
      areas.find((entry) => firstWord === entry.label);
    if (!area) {
      const asTab = areas.flatMap((entry) =>
        entry.tabs
          .filter((tab) => first === tab.label || first.startsWith(`${tab.label} `))
          .map((tab) => ({ entry, tab })),
      )[0];
      const retired = RETIRED_SETTINGS_AREAS[firstWord];
      issues.push({
        text: match[0],
        reason: asTab
          ? `"${asTab.tab.label}" is a tab of ${asTab.entry.label}: write Settings > ${asTab.entry.label} > ${asTab.tab.label}`
          : retired
            ? `"${firstWord}" is no longer in Settings: use ${retired}`
            : `"${first}" is not a Settings area (${SETTINGS_AREA_LABELS.join(", ")})`,
      });
      continue;
    }
    const second = steps[1];
    if (second === undefined) continue;
    const elsewhere = areas.find(
      (entry) =>
        entry !== area &&
        (entry.label === second ||
          entry.tabs.some((tab) => tab.label === second && tab.label !== area.label)),
    );
    if (elsewhere && !area.tabs.some((tab) => tab.label === second)) {
      issues.push({
        text: match[0],
        reason: `"${second}" is under ${elsewhere.label}, not ${area.label}`,
      });
    }
  }
  return issues;
}
