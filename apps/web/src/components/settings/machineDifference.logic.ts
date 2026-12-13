/**
 * Which machines hold which value of one setting (1709). A page that writes
 * every machine at once used to say only "Mixed"; this names each value and
 * the machines that hold it, so a person can pick one for all of them.
 */
import type { EnvironmentId } from "@specweave-studio/contracts";

export interface MachineValue<V> {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly value: V;
  /** What the person reads, such as "GPT-6.2-Sol on Codex". */
  readonly words: string;
}

export interface MachineValueGroup<V> {
  readonly value: V;
  readonly words: string;
  readonly machines: readonly string[];
  readonly environmentIds: readonly EnvironmentId[];
  /** Another value reads the same; the note adds "other settings". */
  readonly alike: boolean;
}

/** A stable text for a value, so two equal objects with keys in another order match. */
export function valueIdentity(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(valueIdentity).join(",")}]`;
  return `{${Object.keys(value as Record<string, unknown>)
    .toSorted()
    .map(
      (key) => `${JSON.stringify(key)}:${valueIdentity((value as Record<string, unknown>)[key])}`,
    )
    .join(",")}}`;
}

/**
 * The values held, most machines first, or null when every machine holds the
 * same one. Two different values that read alike are marked `alike`, so the
 * note can tell the choices apart.
 */
export function machineValueGroups<V>(
  values: ReadonlyArray<MachineValue<V>>,
): ReadonlyArray<MachineValueGroup<V>> | null {
  const groups = new Map<
    string,
    { value: V; words: string; machines: string[]; ids: EnvironmentId[] }
  >();
  for (const entry of values) {
    const key = valueIdentity(entry.value);
    const group = groups.get(key) ?? {
      value: entry.value,
      words: entry.words,
      machines: [],
      ids: [],
    };
    group.machines.push(entry.label);
    group.ids.push(entry.environmentId);
    groups.set(key, group);
  }
  if (groups.size < 2) return null;
  const list = [...groups.values()].toSorted((a, b) => b.machines.length - a.machines.length);
  const seen = new Map<string, number>();
  for (const group of list) seen.set(group.words, (seen.get(group.words) ?? 0) + 1);
  return list.map((group) => ({
    value: group.value,
    words: group.words,
    alike: (seen.get(group.words) ?? 0) > 1,
    machines: group.machines,
    environmentIds: group.ids,
  }));
}
