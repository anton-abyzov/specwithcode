import type { UsageProviderKind, UsageSummary } from "@specweave-studio/contracts";
import { fingerprintKey } from "@specweave-studio/shared/usageMerge";

import { keepsDriver } from "./usageScope";

export function RecordedUsageCoverage({
  environments,
  selected,
  filtered,
  drivers,
  otherDrivers,
}: {
  environments: readonly {
    environmentId: string;
    label: string;
    summary?: UsageSummary | null | undefined;
  }[];
  selected: ReadonlySet<UsageProviderKind>;
  filtered: boolean;
  drivers: ReadonlySet<string>;
  otherDrivers: ReadonlyMap<string, string>;
}) {
  const seen = new Set<string>();
  // Same precedence as usageMerge: complete scans first, newest read, then environment id.
  const ordered = environments.toSorted(
    (a, b) =>
      (Date.parse(b.summary?.readAt ?? "") || 0) - (Date.parse(a.summary?.readAt ?? "") || 0) ||
      a.environmentId.localeCompare(b.environmentId),
  );
  const rows = (["ok", "partial", "failed"] as const).flatMap((status) =>
    ordered.flatMap(
      ({ label, summary }) =>
        summary?.sources.flatMap(({ fingerprint, recorded, status: sourceStatus }) => {
          if (status !== sourceStatus) return [];
          if (!recorded || (filtered && !selected.has(fingerprint.provider))) return [];
          if (
            filtered &&
            fingerprint.provider === "other" &&
            !keepsDriver(drivers, otherDrivers.get(fingerprint.resolvedHomePath) ?? "other")
          )
            return [];
          const key = fingerprintKey(fingerprint);
          if (seen.has(key)) return [];
          seen.add(key);
          return [{ ...recorded, key, label }];
        }) ?? [],
    ),
  );
  if (!rows.length) return null;
  return (
    <section className="grid gap-2 rounded-xl border border-border p-4">
      <h2 className="text-sm font-medium text-foreground">Turns recorded by Persi</h2>
      <p className="text-xs text-muted-foreground">
        Counts cover all models in the selected date range. Partial turns contribute only known
        tokens. Missing turns have no counts. Unpriced turns contribute tokens only. See Limits for
        account balances and resets.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-right text-xs tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              <th className="text-left font-medium">Source</th>
              {["Tokens", "Turns", "Partial", "Missing", "Unpriced"].map((title) => (
                <th key={title} className="px-2 py-1 font-medium">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className="border-t border-border">
                <th className="py-2 text-left font-medium">
                  {row.name}
                  {environments.length > 1 ? " · " + row.label : null}
                </th>
                <td className="px-2">
                  {row.missing === row.turns ? "Unknown" : row.tokens.toLocaleString()}
                </td>
                {[row.turns, row.partial, row.missing, row.unpriced].map((count, index) => (
                  <td className="px-2" key={index}>
                    {count.toLocaleString()}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
