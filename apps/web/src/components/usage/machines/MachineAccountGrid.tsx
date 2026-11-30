import { formatDateTimeShort } from "@specweave-studio/shared/usageFormat";

import { cn } from "../../../lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../../ui/table";
import { type ShareIdentityOf, ShareSwatch, formatMeasure } from "./UsageMachinesCharts";
import type { AccountGrid, GridAccount, GridCell, GridUse } from "./machineAccountGridModel";
import "./usage-machines.css";

const SIGN_IN_LABEL: Record<GridAccount["signIn"], string> = {
  in: "Signed in",
  out: "Signed out",
  unknown: "Not checked",
};

function AccountLine({ account }: { readonly account: GridAccount }) {
  const name =
    account.email ?? (account.signIn === "out" ? "Signed out" : (account.instance ?? "No account"));
  return (
    <span className="flex min-w-0 items-center gap-1.5" data-grid-sign-in={account.signIn}>
      <span
        aria-label={SIGN_IN_LABEL[account.signIn]}
        role="img"
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          account.signIn === "in"
            ? "bg-success"
            : account.signIn === "out"
              ? "bg-muted-foreground/40"
              : "bg-warning",
        )}
      />
      <span
        className={cn(
          "min-w-0 truncate",
          account.signIn === "out" ? "text-muted-foreground" : "text-foreground",
        )}
        title={[account.email, account.instance].filter(Boolean).join(" · ") || undefined}
      >
        {name}
      </span>
    </span>
  );
}

function formatUse(use: GridUse): string | null {
  if (use.costUsd > 0) return formatMeasure(use.costUsd, "cost");
  if (use.tokens > 0) return `${formatMeasure(use.tokens, "tokens")} tokens`;
  return null;
}

function CellBody({ cell }: { readonly cell: GridCell }) {
  const plans = [...new Set(cell.accounts.flatMap((account) => account.plan ?? []))];
  const own = cell.usage === null ? "no report" : (formatUse(cell.usage) ?? "no use");
  const other = cell.otherUsage === null ? null : formatUse(cell.otherUsage);
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {cell.accounts.map((account, index) => (
        <AccountLine key={index} account={account} />
      ))}
      {plans.length > 0 ? (
        <span className="truncate text-muted-foreground">{plans.join(", ")}</span>
      ) : null}
      <span className="truncate text-muted-foreground tabular-nums">{own}</span>
      {other === null ? null : (
        <span
          className="truncate text-muted-foreground tabular-nums"
          title={`${other} of this provider was charged to other accounts on this machine`}
        >
          + {other} other accounts
        </span>
      )}
    </div>
  );
}

/**
 * Which account each machine is signed in to, per provider, with the period's
 * use: the answer to "who is signed in where" without scrolling.
 */
export function MachineAccountGrid({
  grid,
  identityOf,
  rangeLabel,
}: {
  readonly grid: AccountGrid;
  readonly identityOf: ShareIdentityOf;
  readonly rangeLabel: string;
}) {
  if (grid.rows.length === 0 || grid.columns.length === 0) return null;
  return (
    <section
      className="flex flex-col gap-2 rounded-lg border border-border p-3"
      aria-label="Accounts by machine"
      data-account-grid
    >
      <header className="flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-sm font-medium text-foreground">Accounts by machine</h3>
        <span className="text-xs text-muted-foreground">
          Who each machine is signed in to, and its use of each account, {rangeLabel}
        </span>
      </header>
      <Table className="table-fixed text-xs" data-account-grid-table>
        <TableHeader>
          <TableRow>
            <TableHead className="h-7 w-28">Machine</TableHead>
            {grid.columns.map((column) => (
              <TableHead key={column.key} className="h-7 truncate" title={column.label}>
                {column.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {grid.rows.map((row) => (
            <TableRow key={row.machineId} data-account-grid-machine={row.machineId}>
              <TableCell className="py-1.5 align-top whitespace-normal">
                <span className="flex min-w-0 items-center gap-1.5">
                  <ShareSwatch kind="app" machineId={row.machineId} identityOf={identityOf} />
                  <span className="truncate font-medium text-foreground">{row.name}</span>
                </span>
                {row.online ? null : (
                  <span className="block text-muted-foreground">
                    {row.readAt === null
                      ? "out of reach"
                      : `out of reach, read ${formatDateTimeShort(row.readAt)}`}
                  </span>
                )}
              </TableCell>
              {row.cells.map((cell, index) => (
                <TableCell key={grid.columns[index]!.key} className="py-1.5 align-top">
                  {cell === null ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <CellBody cell={cell} />
                  )}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
