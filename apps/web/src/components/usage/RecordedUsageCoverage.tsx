import type { UsageProviderKind, UsageSummary } from "@specweave-studio/contracts";
import { fingerprintKey } from "@specweave-studio/shared/usageMerge";

export function RecordedUsageCoverage({
  environments,
  selected,
  filtered,
}: {
  environments: readonly { label: string; summary?: UsageSummary | null | undefined }[];
  selected: ReadonlySet<UsageProviderKind>;
  filtered: boolean;
}) {
  const seen = new Set<string>();
  const rows = environments.flatMap(
    ({ label, summary }) =>
      summary?.sources.flatMap(({ fingerprint, recorded }) => {
        if (!recorded || (filtered && !selected.has(fingerprint.provider))) return [];
        const key = fingerprintKey(fingerprint);
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ ...recorded, key, label }];
      }) ?? [],
  );
  if (!rows.length) return null;
  return (
    <section className="grid gap-2 rounded-xl border border-border p-4">
      <h2 className="text-sm font-medium text-foreground">Turns recorded by Persi</h2>
      <p className="text-xs text-muted-foreground">
        These sources contribute to the totals above. Counts cover the full date range across all
        models. Partial turns include only reported tokens. Missing turns add nothing. Account
        balances and resets appear under Limits.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-right text-xs tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              <th className="text-left font-medium">Source</th>
              {["Tokens", "Turns", "Partial", "Missing"].map((title) => (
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
                {[row.turns, row.partial, row.missing].map((count, index) => (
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
