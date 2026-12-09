/**
 * The words for a switch whose targets disagree (1685). A settings page can
 * change several targets at once: every connected machine on a page that
 * applies everywhere, or every machine a project is on. When they hold
 * different values the switch shows neither on nor off; these words say which
 * targets are on and what a click does.
 */
export interface MixedSwitchTarget {
  /** The machine's name. */
  readonly label: string;
  readonly on: boolean;
}

export interface MixedSwitchWords {
  /** Short text beside the switch, such as "On for 1 of 2 machines". */
  readonly label: string;
  readonly labelValues: Readonly<Record<string, string | number>>;
  /** The hover text: who is on, who is off, and what a click sets. */
  readonly hint: string;
  readonly hintValues: Readonly<Record<string, string | number>>;
}

const unique = (names: readonly string[]) => [...new Set(names)];
const joinNames = (names: readonly string[]) => unique(names).join(", ");

/** At most three names in the language's list form, then "+N more". */
function shortNames(names: readonly string[], locale: string): string {
  const all = unique(names);
  const shown = all.slice(0, 3);
  return all.length > shown.length
    ? `${shown.join(", ")} +${all.length - shown.length} more`
    : new Intl.ListFormat(locale, { type: "conjunction" }).format(shown);
}

/**
 * `project`: the targets are the machines one project is on, so the words
 * name them instead of counting. `machines`: the targets are machines.
 * Returns null when they agree.
 */
export function mixedSwitchWords(
  targets: readonly MixedSwitchTarget[],
  kind: "machines" | "project",
  locale = "en",
): MixedSwitchWords | null {
  const on = targets.filter((target) => target.on);
  const off = targets.filter((target) => !target.on);
  if (on.length === 0 || off.length === 0) return null;
  const names = {
    onNames: joinNames(on.map((target) => target.label)),
    offNames: joinNames(off.map((target) => target.label)),
  };
  return kind === "project"
    ? {
        label: "On for {names}",
        labelValues: {
          names: shortNames(
            on.map((target) => target.label),
            locale,
          ),
        },
        hint: "This project differs by machine: on for {onNames}, off for {offNames}. Switching sets it on for every machine.",
        hintValues: names,
      }
    : {
        label: "On for {on} of {total} machines",
        labelValues: { on: on.length, total: targets.length },
        hint: "Your machines differ: on for {onNames}, off for {offNames}. Switching sets it on for every machine.",
        hintValues: names,
      };
}

/** Said when a switch is mixed and its caller did not name the targets. */
export const MIXED_SWITCH_LABEL = "Differs";
export const MIXED_SWITCH_HINT =
  "The machines this page changes have different values. Switching sets the same value on all of them.";
