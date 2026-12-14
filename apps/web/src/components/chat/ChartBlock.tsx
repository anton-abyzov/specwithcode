import { projectIconColorClassName } from "~/projectIconColors";

// The same small grammar is read by SwiftUI and Compose. Keep all three readers
// on the vectors in packages/shared/test-fixtures/markdown-charts.json.
export interface Chart {
  readonly title: string;
  readonly total: string | null;
  readonly rows: ReadonlyArray<{
    readonly label: string;
    readonly amount: string;
    readonly share: string | null;
    readonly fraction: number;
  }>;
}

const amounts = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

// Allocate tenths by largest remainder so a three-way split reads 33.4, 33.3,
// 33.3. Geometry always uses the original quantities, including thin slices.
function shares(values: number[], total: number): string[] {
  const tenths = values.map((v) => Math.floor((v * 1000) / total));
  const order = values
    .map((v, i) => ({ i, remainder: (v * 1000) % total }))
    .sort((a, b) => b.remainder - a.remainder || a.i - b.i);
  const left = 1000 - tenths.reduce((a, b) => a + b, 0);
  for (const { i } of order.slice(0, left)) tenths[i] = tenths[i]! + 1;
  return tenths.map((value, i) => {
    if (value === 0 && values[i] !== 0) return `<${amounts.format(0.1)}%`;
    if (value === 1000 && values[i] !== total) return `>${amounts.format(99.9)}%`;
    return `${amounts.format(value / 10)}%`;
  });
}

export function parseChart(source: string): Chart | null {
  if (source.length > 4096) return null;
  const [header, ...lines] = source.trim().split("\n");
  const fields = header?.split("|").map((part) => part.trim());
  if (fields?.length !== 3 || lines.length < 2 || lines.length > 8) return null;
  const [mode, title, unit] = fields;
  if (
    (mode !== "stack" && mode !== "bars") ||
    !title ||
    title.length > 120 ||
    !unit ||
    unit.length > 24
  )
    return null;
  const entries = [];
  for (const line of lines) {
    const parts = line.split("|").map((part) => part.trim());
    const [label, raw] = parts;
    // Thousandths keep totals and remainders exact for up to eight 9-digit values.
    if (
      parts.length !== 2 ||
      !label ||
      label.length > 120 ||
      !raw ||
      !/^[0-9]{1,9}(?:\.[0-9]{1,3})?$/.test(raw)
    )
      return null;
    entries.push({ label, value: Math.round(Number(raw) * 1000) });
  }
  const values = entries.map((entry) => entry.value);
  const sum = values.reduce((a, b) => a + b, 0);
  const stack = mode === "stack";
  const percent = unit === "%";
  const max = Math.max(...values);
  if (!sum || (percent && (max > 100000 || (stack && sum !== 100000)))) return null;
  const scale = stack ? sum : percent ? 100000 : max;
  const sharesByRow = stack && !percent ? shares(values, sum) : null;
  const amount = (n: number) => amounts.format(n / 1000) + (percent ? "%" : " " + unit);
  return {
    title,
    total: stack ? amount(sum) : null,
    rows: entries.map(({ label, value }, i) => ({
      label,
      amount: amount(value),
      share: sharesByRow?.[i] ?? null,
      fraction: value / scale,
    })),
  };
}

const palette = (["indigo", "teal", "amber", "sky", "rose", "gray", "violet", "lime"] as const).map(
  projectIconColorClassName,
);

export function ChartBlock({ chart }: { readonly chart: Chart }) {
  const stacked = chart.total !== null;
  const bar = (index: number) => (
    <div aria-hidden="true" className="flex overflow-hidden rounded-sm bg-muted" dir="ltr">
      {chart.rows.map(({ fraction }, i) =>
        stacked || index === i ? (
          <span
            key={i}
            data-chart-segment=""
            className={`shrink-0 bg-current ${stacked ? "h-5 " + palette[i] : "h-2 " + palette[0]}`}
            style={{ width: `${fraction * 100}%` }}
          />
        ) : null,
      )}
    </div>
  );
  return (
    <figure className="m-0 flex min-w-0 flex-col gap-3 rounded-lg border border-border/70 bg-card/40 p-4 font-sans text-sm leading-snug text-foreground tabular-nums [overflow-wrap:anywhere]">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-base font-semibold">
        <bdi>{chart.title}</bdi>
        {chart.total && (
          <bdi className="text-sm font-medium text-muted-foreground">{chart.total}</bdi>
        )}
      </figcaption>
      {stacked && bar(0)}
      <div className="flex flex-col gap-2.5" role="list">
        {chart.rows.map(({ label, amount, share }, i) => (
          <div role="listitem" key={i} className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
              <span className="flex min-w-0 flex-[1_1_8rem] items-baseline gap-2">
                {stacked && (
                  <span
                    aria-hidden="true"
                    className={`size-2.5 shrink-0 rounded-full bg-current ${palette[i]}`}
                  />
                )}
                <bdi>{label}</bdi>
              </span>
              <span className="ml-auto flex max-w-full flex-wrap justify-end gap-x-3 text-right">
                <bdi className="font-medium">{amount}</bdi>
                {share && <bdi className="min-w-[4em] text-muted-foreground">{share}</bdi>}
              </span>
            </div>
            {!stacked && bar(i)}
          </div>
        ))}
      </div>
    </figure>
  );
}
