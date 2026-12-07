/**
 * The words for a switch whose targets disagree (1685). A settings page can
 * change several targets at once: every connected machine on a page that
 * applies everywhere, or each machine's copy of a project. When they hold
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

const joinNames = (names: readonly string[]) => [...new Set(names)].join(", ");

/**
 * `copies`: the targets are one project's copies on several machines.
 * `machines`: the targets are machines. Returns null when they agree.
 */
export function mixedSwitchWords(
  targets: readonly MixedSwitchTarget[],
  kind: "machines" | "copies",
): MixedSwitchWords | null {
  const on = targets.filter((target) => target.on);
  const off = targets.filter((target) => !target.on);
  if (on.length === 0 || off.length === 0) return null;
  return {
    label: kind === "copies" ? "On for {on} of {total} copies" : "On for {on} of {total} machines",
    labelValues: { on: on.length, total: targets.length },
    hint:
      kind === "copies"
        ? "This project's copies differ: on for {onNames}, off for {offNames}. Switching sets it on for every copy."
        : "Your machines differ: on for {onNames}, off for {offNames}. Switching sets it on for every machine.",
    hintValues: {
      onNames: joinNames(on.map((target) => target.label)),
      offNames: joinNames(off.map((target) => target.label)),
    },
  };
}

/** Said when a switch is mixed and its caller did not name the targets. */
export const MIXED_SWITCH_LABEL = "Differs";
export const MIXED_SWITCH_HINT =
  "The machines or copies this page changes have different values. Switching sets the same value on all of them.";
