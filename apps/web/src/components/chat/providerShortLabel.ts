import type { ProviderInstanceId } from "@specweave-studio/contracts";
import type { ProviderInstanceEntry } from "../../providerInstances";

type LabelEntry = Pick<
  ProviderInstanceEntry,
  "instanceId" | "driverKind" | "displayName" | "acpRegistryAgentId"
> & { readonly snapshot: { readonly auth: ProviderInstanceEntry["snapshot"]["auth"] } };

const withoutParenthetical = (name: string) => name.replace(/\s*\([^)]*\)\s*/gu, " ").trim();
const words = (name: string) => withoutParenthetical(name).split(/\s+/u).filter(Boolean);
const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Which product an instance is: two Copilot accounts share one, Claude and Codex do not. */
export function providerBrand(
  entry: Pick<LabelEntry, "instanceId" | "driverKind" | "displayName" | "acpRegistryAgentId">,
): string {
  if (entry.driverKind !== "acpRegistry") return entry.driverKind;
  return entry.acpRegistryAgentId ?? words(entry.displayName)[0]?.toLowerCase() ?? entry.instanceId;
}

/**
 * The few words beside a provider's logo on a model row, and in the picker's left
 * column when a product is there twice. A provider is always named by its product
 * ("Antigravity", "Claude"), never by its plan or sign-in method ("Agent Platform",
 * "Claude Max Subscription"), so a row matches the left column. Two accounts of one
 * product are told apart by the words that differ ("Copilot", "Copilot Enterprise").
 * The plan, account and harness stay in the logo's tooltip and the group's pill.
 */
export function providerShortLabels(
  entries: ReadonlyArray<LabelEntry>,
): ReadonlyMap<ProviderInstanceId, string> {
  const byBrand = new Map<string, LabelEntry[]>();
  for (const entry of entries) {
    const brand = providerBrand(entry);
    byBrand.set(brand, [...(byBrand.get(brand) ?? []), entry]);
  }
  const labels = new Map<ProviderInstanceId, string>();
  for (const group of byBrand.values()) {
    if (group.length > 1) {
      // Drop the words every account of the product shares ("Copilot"), keep what differs.
      const lists = group.map((entry) => words(entry.displayName));
      let shared = 0;
      while (
        lists.every((list) => list.length > shared + 1) &&
        lists.every((list) => list[shared]!.toLowerCase() === lists[0]![shared]!.toLowerCase())
      ) {
        shared += 1;
      }
      group.forEach((entry, index) => {
        const rest = lists[index]!.slice(shared).join(" ");
        labels.set(entry.instanceId, upperFirst(rest || withoutParenthetical(entry.displayName)));
      });
      // Names that still read alike fall back to the whole name, which the person chose.
      const seen = new Set<string>();
      for (const entry of group) {
        const label = labels.get(entry.instanceId)!;
        if (seen.has(label))
          for (const twin of group) labels.set(twin.instanceId, twin.displayName);
        seen.add(label);
      }
      continue;
    }
    const entry = group[0]!;
    labels.set(entry.instanceId, withoutParenthetical(entry.displayName) || entry.displayName);
  }
  return labels;
}

/**
 * The left column's names: the label that tells accounts apart for a product that is
 * there more than once ("GitHub Copilot" and "GitHub Copilot Enterprise" both truncate to
 * "GitHub Cop…" there); every other provider keeps its own full name.
 */
export function providerColumnLabels(
  entries: ReadonlyArray<LabelEntry>,
): ReadonlyMap<ProviderInstanceId, string> {
  const counts = new Map<string, number>();
  for (const entry of entries)
    counts.set(providerBrand(entry), (counts.get(providerBrand(entry)) ?? 0) + 1);
  const short = providerShortLabels(entries);
  return new Map(
    entries.map((entry) => [
      entry.instanceId,
      (counts.get(providerBrand(entry)) ?? 0) > 1
        ? (short.get(entry.instanceId) ?? entry.displayName)
        : entry.displayName,
    ]),
  );
}

/**
 * The account tag on a composer's model chip: the label that tells this account
 * apart from another account of the same product ("Enterprise", "Personal"), or
 * null when the product is signed in once and the logo already says it all.
 */
export function chipAccountTag(
  entries: ReadonlyArray<LabelEntry>,
  instanceId: ProviderInstanceId,
): string | null {
  const signedIn = entries.filter(
    (candidate) => candidate.snapshot.auth.status === "authenticated",
  );
  const entry = signedIn.find((candidate) => candidate.instanceId === instanceId);
  if (!entry) return null;
  const brand = providerBrand(entry);
  const twins = signedIn.filter((candidate) => providerBrand(candidate) === brand);
  if (twins.length < 2) return null;
  const tag = providerShortLabels(twins).get(instanceId) ?? null;
  // Names that read alike fall back to the whole name: too long for a chip.
  return tag === null || tag === entry.displayName ? null : tag;
}
