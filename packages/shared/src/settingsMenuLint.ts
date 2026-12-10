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

// A space before ">" keeps type arguments such as `Promise<ServerSettings>` out.
const SEPARATOR = String.raw`(?:\s+>|\s*[›→])\s*`;
const STEP = String.raw`\*{0,2}[A-Z][\w&-]*(?: (?:&|[A-Za-z][\w&-]*))*`;
const CHAIN = new RegExp(
  String.raw`(?<![\w<])Settings${SEPARATOR}(${STEP}(?:${SEPARATOR}${STEP})*)`,
  "g",
);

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
export function findStaleSettingsPaths(raw: string): SettingsMenuIssue[] {
  const text = normalizeSettingsText(raw);
  const issues: SettingsMenuIssue[] = [];
  const areas = SETTINGS_MENU as readonly SettingsMenuArea[];
  for (const match of text.matchAll(CHAIN)) {
    const before = text.slice(Math.max(0, match.index - 40), match.index);
    if (OTHER_SETTINGS_OWNERS.test(before)) continue;
    // A translated Claude Console hint keeps the owner elsewhere in its sentence.
    const around = text.slice(Math.max(0, match.index - 80), match.index + match[0].length + 80);
    if (/\bClaude Console\b/.test(around)) continue;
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
    const secondWord = second.split(" ")[0]!;
    if (
      RETIRED_SETTINGS_AREAS[secondWord] &&
      !area.tabs.some((tab) => namesStep(second, tab.label))
    ) {
      issues.push({
        text: match[0],
        reason: `"${secondWord}" is no longer in Settings: use ${RETIRED_SETTINGS_AREAS[secondWord]}`,
      });
      continue;
    }
    const elsewhere = areas.find(
      (entry) =>
        entry !== area &&
        (namesStep(second, entry.label) ||
          entry.tabs.some((tab) => namesStep(second, tab.label) && tab.label !== area.label)),
    );
    if (elsewhere && !area.tabs.some((tab) => namesStep(second, tab.label))) {
      issues.push({
        text: match[0],
        reason: `"${second}" is under ${elsewhere.label}, not ${area.label}`,
      });
    }
  }
  return issues;
}

/** Whether a step is `label`, alone or followed by ordinary prose ("Usage to see limits"). */
function namesStep(step: string, label: string): boolean {
  if (step === label) return true;
  // Only ordinary words, so a section such as "Usage reporting" is not read as the Usage tab.
  return (
    step.startsWith(`${label} `) &&
    /^(?:to|for|and|or|if|when|then|on|in|where|which|so|first|again|there|here)\b/.test(
      step.slice(label.length + 1),
    )
  );
}

/**
 * Text as a reader sees it: HTML arrows decoded and bold markers around
 * "Settings" dropped, so `Settings &gt; Chrome` and `**Settings** > **Chrome**`
 * are checked like `Settings > Chrome`.
 */
export function normalizeSettingsText(text: string): string {
  return text
    .replace(/&gt;|&#62;|&#x3e;/gi, ">")
    .replace(/&rsaquo;|&#8250;|&#x203a;/gi, "›")
    .replace(/&rarr;|&#8594;|&#x2192;/gi, "→")
    .replace(/\*\*/g, "")
    .replace(/<\/?(?:b|strong|em|code|kbd)>/gi, "");
}

/** One problem in a file, with its 1-based line. */
export interface SettingsMenuFileIssue extends SettingsMenuIssue {
  readonly line: number;
}

/**
 * The problems in a whole file. A chain wrapped onto the next line (prose
 * or a comment's `*` / `//` continuation) is joined with that line first.
 */
export function findStaleSettingsPathsInFile(text: string): SettingsMenuFileIssue[] {
  const lines = text.split("\n");
  const found: SettingsMenuFileIssue[] = [];
  const continuation = (line: string) => line.replace(/^\s*(?:\*(?!\*)|\/\/|#|>)?\s*/, "");
  lines.forEach((line, index) => {
    if (
      !line.includes("Settings") &&
      !/^\s*(?:\*(?!\*)|\/\/|#|>)?\s*(?:>|›|→|&gt;)/.test(lines[index + 1] ?? "")
    ) {
      return;
    }
    const own = findStaleSettingsPaths(line);
    for (const issue of own) found.push({ ...issue, line: index + 1 });
    const next = lines[index + 1];
    if (
      next === undefined ||
      !/(?<![\w<])Settings\**$|\s(?:>|›|→|&gt;|&rsaquo;|&rarr;)\**$/.test(line.trimEnd())
    )
      return;
    const nextOwn = new Set(findStaleSettingsPaths(next).map((issue) => issue.text));
    const ownTexts = new Set(own.map((issue) => issue.text));
    for (const issue of findStaleSettingsPaths(`${line.trimEnd()} ${continuation(next)}`)) {
      if (ownTexts.has(issue.text) || nextOwn.has(issue.text)) continue;
      if (own.some((o) => issue.text.startsWith(o.text))) continue;
      found.push({ ...issue, line: index + 1 });
    }
  });
  return found;
}
