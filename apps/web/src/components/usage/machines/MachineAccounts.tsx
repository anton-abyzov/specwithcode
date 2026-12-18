import type { ProviderDriverKind } from "@specweave-studio/contracts";
import { formatPercent } from "@specweave-studio/shared/usageFormat";
import type { ShareMeasure } from "@specweave-studio/shared/usageMachineShare";

import { ProviderInstanceIcon } from "../../chat/ProviderInstanceIcon";
import { Skeleton } from "../../ui/skeleton";
import { type ShareIdentityOf, ShareSwatch, formatMeasure } from "./UsageMachinesCharts";
import { noUseWords, unpricedNote, unpricedOnly } from "./machineUseWords";
import type {
  AccountGrid,
  GridAccount,
  GridCell,
  GridColumn,
  GridRow,
  GridUse,
} from "./machineAccountGridModel";
import type { MachineReadState } from "./machineReadState";

const SIGN_IN_WORDS: Record<GridAccount["signIn"], string> = {
  in: "Signed in",
  out: "Signed out",
  unknown: "Not checked",
  reported: "Seen in its report",
};

const SIGN_IN_DOT: Record<GridAccount["signIn"], string> = {
  in: "bg-success",
  out: "bg-muted-foreground/40",
  unknown: "bg-warning",
  reported: "border border-muted-foreground/60",
};

const UNIT: Record<ShareMeasure, string> = {
  cost: "API-equivalent cost",
  tokens: "tokens",
  requests: "requests",
};

function valueOf(use: GridUse, measure: ShareMeasure): number {
  return measure === "cost" ? use.costUsd : measure === "tokens" ? use.tokens : use.requests;
}

/** What the account is called: its masked address or login, else what is known of it. */
function accountName(account: GridAccount): string {
  if (account.email !== null) return account.email;
  if (account.signIn === "out") return "Signed out";
  if (account.instance !== null) return account.instance;
  return account.perToken ? "API key" : "No account named";
}

/**
 * One provider's measure: cost unless none of its use has a price, then
 * tokens, said in its heading, so one bar scale holds within a provider.
 */
function providerMeasure(cells: readonly (GridCell | null)[], measure: ShareMeasure): ShareMeasure {
  if (measure !== "cost") return measure;
  const uses = cells.flatMap((cell) => (cell?.usage ? [cell.usage] : []));
  const priced = uses.some((use) => use.costUsd > 0);
  const used = uses.some((use) => use.tokens > 0);
  return !priced && used ? "tokens" : "cost";
}

/** A machine's accounts for one provider, with sign-ins that read the same folded into one line. */
function accountLines(
  accounts: readonly GridAccount[],
): readonly { readonly key: string; readonly account: GridAccount; readonly count: number }[] {
  const lines = new Map<string, { key: string; account: GridAccount; count: number }>();
  for (const account of accounts) {
    const key = [
      accountName(account),
      account.signIn,
      account.instance ?? "",
      account.plan ?? "",
      account.perToken,
    ].join("\u0000");
    const line = lines.get(key);
    if (line) line.count += 1;
    else lines.set(key, { key, account, count: 1 });
  }
  return [...lines.values()];
}

function AccountLine({
  account,
  several,
  count,
}: {
  account: GridAccount;
  several: boolean;
  count: number;
}) {
  const name = accountName(account);
  const details = [
    // The name already says "Signed out" when nothing else is known.
    name === SIGN_IN_WORDS[account.signIn] ? null : SIGN_IN_WORDS[account.signIn],
    // Two sign-ins to one account on a machine are told apart by their instance.
    several && account.instance !== null && account.instance !== name ? account.instance : null,
    account.plan,
    account.perToken ? "Billed per token" : null,
    count > 1 ? `${count} sign-ins` : null,
  ].filter((part): part is string => part !== null && part.length > 0);
  return (
    <div className="flex min-w-0 items-start gap-1.5" data-account-line>
      <span
        aria-hidden
        className={`mt-[0.4em] size-1.5 shrink-0 rounded-full ${SIGN_IN_DOT[account.signIn]}`}
      />
      <div className="flex min-w-0 flex-col">
        <span
          className={`font-medium [overflow-wrap:anywhere] ${
            account.signIn === "out" ? "text-muted-foreground" : "text-foreground"
          }`}
        >
          {name}
        </span>
        {details.length > 0 ? (
          <span className="text-muted-foreground [overflow-wrap:anywhere]">
            {details.join(" · ")}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function UseCell({
  cell,
  state,
  measure,
  max,
  color,
}: {
  cell: GridCell;
  state: MachineReadState | undefined;
  measure: ShareMeasure;
  max: number;
  color: string;
}) {
  if (cell.usage === null) {
    if (state?.kind === "reading") {
      return (
        <div className="flex flex-col gap-1.5" data-use="reading">
          <Skeleton className="h-3 w-16" />
          <Skeleton shape="pill" className="h-1.5 w-full" />
          <span className="sr-only">Reading this machine's use</span>
        </div>
      );
    }
    return (
      <span className="text-muted-foreground" data-use="unknown">
        Use not known: {state ? state.words.toLowerCase() : "no report"}
      </span>
    );
  }
  const value = valueOf(cell.usage, measure);
  const other = cell.otherUsage === null ? 0 : valueOf(cell.otherUsage, measure);
  const note = measure === "cost" ? unpricedNote(cell.usage.unpricedRequests) : null;
  // Use with no price has an API-equivalent cost of 0; it is still use.
  const noPrice = unpricedOnly(measure, cell.usage);
  return (
    <div
      className="flex min-w-0 flex-col gap-1"
      data-use={value > 0 || noPrice ? "some" : "none"}
      data-use-tokens={cell.usage.tokens}
    >
      <span
        className={
          value > 0
            ? "text-foreground tabular-nums"
            : "text-muted-foreground [overflow-wrap:anywhere]"
        }
      >
        {value > 0
          ? formatMeasure(value, measure)
          : noPrice
            ? `${formatMeasure(cell.usage.tokens, "tokens")} tokens, no price known`
            : noUseWords(state, false)}
      </span>
      <span aria-hidden className="usage-accounts-track" data-empty={value > 0 ? undefined : ""}>
        <span
          className="usage-accounts-fill"
          data-machine-color={color}
          style={{ width: `${max > 0 ? Math.max((value / max) * 100, value > 0 ? 1.5 : 0) : 0}%` }}
        />
      </span>
      {other > 0 ? (
        <span className="text-muted-foreground [overflow-wrap:anywhere]">
          + {formatMeasure(other, measure)} on other accounts of this provider here
        </span>
      ) : null}
      {note && !noPrice ? <span className="text-muted-foreground">{note}</span> : null}
    </div>
  );
}

function ProviderGroup({
  column,
  index,
  grid,
  measure: pageMeasure,
  identityOf,
  states,
}: {
  column: GridColumn;
  index: number;
  grid: AccountGrid;
  measure: ShareMeasure;
  identityOf: ShareIdentityOf;
  states: ReadonlyMap<string, MachineReadState>;
}) {
  const present = grid.rows.flatMap((row) => {
    const cell = row.cells[index];
    return cell ? [{ row, cell }] : [];
  });
  const absent = grid.rows.filter((row) => row.cells[index] === null);
  const measure = providerMeasure(
    present.map(({ cell }) => cell),
    pageMeasure,
  );
  const values = present.map(({ cell }) => (cell.usage ? valueOf(cell.usage, measure) : 0));
  const max = Math.max(0, ...values);
  const total = values.reduce((sum, value) => sum + value, 0);
  const headingId = `machine-accounts-${column.key.replace(/[^a-z0-9]+/gi, "-")}`;
  return (
    <section
      className="usage-accounts-provider rounded-lg border border-border"
      aria-labelledby={headingId}
      data-account-provider={column.key}
    >
      <header className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b border-border/70 px-3 py-2">
        <ProviderInstanceIcon
          driverKind={column.driver as ProviderDriverKind}
          openModelPreset={column.openModelPreset}
          displayName={column.label}
          {...(column.iconUrl ? { acpRegistryIconUrl: column.iconUrl } : {})}
          className="size-4 shrink-0"
          iconClassName="size-4"
        />
        <h4 id={headingId} className="min-w-0 text-sm font-medium text-foreground">
          {column.label}
        </h4>
        <span className="text-xs text-muted-foreground">
          on {present.length} {present.length === 1 ? "machine" : "machines"}
        </span>
        {measure !== pageMeasure ? (
          <span className="w-full text-xs text-muted-foreground">
            No price is known for this provider, so its use is shown in tokens.
          </span>
        ) : null}
      </header>
      <ul className="usage-accounts-rows" aria-label={`${column.label} on each machine`}>
        {present.map(({ row, cell }) => (
          <li key={row.machineId} className="usage-accounts-row" data-machine-row={row.machineId}>
            <MachineCell row={row} identityOf={identityOf} state={states.get(row.machineId)} />
            <div className="flex min-w-0 flex-col gap-1.5">
              {accountLines(cell.accounts).map((line, _index, lines) => (
                <AccountLine
                  key={line.key}
                  account={line.account}
                  several={lines.length > 1}
                  count={line.count}
                />
              ))}
            </div>
            <UseCell
              cell={cell}
              state={states.get(row.machineId)}
              measure={measure}
              max={max}
              color={identityOf(row.machineId).color}
            />
            {cell.usage && total > 0 ? (
              <span className="sr-only">
                {formatPercent(valueOf(cell.usage, measure) / total, 0)} of this provider's use on
                these machines
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {absent.length > 0 ? (
        <p className="border-t border-border/70 px-3 py-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          Not set up on {absent.map((row) => row.name).join(", ")}
        </p>
      ) : null}
    </section>
  );
}

function MachineCell({
  row,
  identityOf,
  state,
}: {
  row: GridRow;
  identityOf: ShareIdentityOf;
  state: MachineReadState | undefined;
}) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <span className="mt-[0.2em] shrink-0">
        <ShareSwatch kind="app" machineId={row.machineId} identityOf={identityOf} />
      </span>
      <div className="flex min-w-0 flex-col">
        <span className="font-medium text-foreground [overflow-wrap:anywhere]">{row.name}</span>
        {state && state.kind !== "reporting" && state.kind !== "updating" ? (
          <span className="text-muted-foreground [overflow-wrap:anywhere]">{state.words}</span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Usage > Machines, accounts: each provider with one row per machine that has
 * it (its account, plan, sign-in and how it bills, and what it used, on one
 * scale within the provider), so machines compare side by side at any width.
 */
export function MachineAccounts({
  grid,
  measure,
  identityOf,
  states,
  rangeLabel,
}: {
  readonly grid: AccountGrid;
  readonly measure: ShareMeasure;
  readonly identityOf: ShareIdentityOf;
  readonly states: ReadonlyMap<string, MachineReadState>;
  readonly rangeLabel: string;
}) {
  if (grid.rows.length === 0 || grid.columns.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="machine-accounts-heading">
      <header className="flex flex-col gap-0.5">
        <h3 id="machine-accounts-heading" className="text-sm font-medium text-foreground">
          Accounts on each machine
        </h3>
        <p className="text-xs text-muted-foreground">
          Who each machine is signed in to for each provider, and its {UNIT[measure]} in{" "}
          {rangeLabel.toLowerCase()}. Bars compare machines within one provider.
        </p>
      </header>
      <div className="usage-accounts-providers">
        {grid.columns.map((column, index) => (
          <ProviderGroup
            key={column.key}
            column={column}
            index={index}
            grid={grid}
            measure={measure}
            identityOf={identityOf}
            states={states}
          />
        ))}
      </div>
    </section>
  );
}
