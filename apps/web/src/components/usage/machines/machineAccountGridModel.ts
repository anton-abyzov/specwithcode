/**
 * Which account each machine is signed in to, per provider: the grid at the
 * top of Usage > Machines. Rows are machines, columns are providers; a cell
 * names the account, its plan, whether it is signed in, and what the machine
 * used of that provider in the period.
 *
 * Pure, so it is testable without a page.
 *
 * @module usage/machines/machineAccountGridModel
 */
import { PROVIDER_DISPLAY_NAMES, type ServerProvider } from "@specweave-studio/contracts";
import { maskEmail } from "@specweave-studio/shared/maskEmail";
import { usageAccountKey, usageAccountKeyDriver } from "@specweave-studio/shared/usageAccountKey";
import type { ShareReport } from "@specweave-studio/shared/usageMachineShare";

/** A driver that hosts many agents: each agent is its own column, named by the instance. */
const HOST_DRIVERS = new Set(["acpRegistry"]);

export type GridSignIn = "in" | "out" | "unknown";

export interface GridAccount {
  /** Partly hidden, as everywhere on the Usage page; null when the provider names no email. */
  readonly email: string | null;
  readonly plan: string | null;
  readonly signIn: GridSignIn;
  /** The instance's own name when a machine has several of one provider. */
  readonly instance: string | null;
}

export interface GridCell {
  readonly accounts: readonly GridAccount[];
  /** Null when the machine sent no report for the period. */
  readonly usage: { readonly costUsd: number; readonly tokens: number } | null;
}

export interface GridColumn {
  readonly key: string;
  readonly label: string;
}

export interface GridRow {
  readonly machineId: string;
  readonly name: string;
  readonly online: boolean;
  /** When an offline machine's sign-ins were last read; null when online or never read. */
  readonly readAt: string | null;
  /** One per column; null where the machine has no such provider. */
  readonly cells: readonly (GridCell | null)[];
}

export interface AccountGrid {
  readonly columns: readonly GridColumn[];
  readonly rows: readonly GridRow[];
}

export interface GridMachineSource {
  readonly machineId: string;
  readonly name: string;
  readonly online: boolean;
  /** The providers as this device last knew them, reachable or not. */
  readonly providers: readonly ServerProvider[];
  readonly report: ShareReport | null;
}

function columnOf(provider: ServerProvider): GridColumn {
  const driver = String(provider.driver);
  const known = PROVIDER_DISPLAY_NAMES[provider.driver];
  if (HOST_DRIVERS.has(driver)) {
    const label = provider.displayName?.trim() || String(provider.instanceId);
    return { key: `${driver}:${label.toLowerCase()}`, label };
  }
  return { key: driver, label: known ?? provider.displayName?.trim() ?? driver };
}

function accountOf(provider: ServerProvider, several: boolean): GridAccount {
  const auth =
    provider.auth.status === "unknown" && provider.lastKnownAuth !== undefined
      ? provider.lastKnownAuth
      : provider.auth;
  const signIn: GridSignIn =
    auth.status === "authenticated" ? "in" : auth.status === "unauthenticated" ? "out" : "unknown";
  const email = auth.email ?? auth.login ?? null;
  return {
    email: email === null ? null : (maskEmail(email) ?? email),
    plan: auth.label ?? null,
    signIn,
    instance: several ? (provider.displayName?.trim() ?? String(provider.instanceId)) : null,
  };
}

const SIGN_IN_ORDER: Record<GridSignIn, number> = { in: 0, unknown: 1, out: 2 };

export function buildAccountGrid(input: {
  readonly machines: readonly GridMachineSource[];
  /** The page's provider filter; empty keeps every provider. */
  readonly drivers: ReadonlySet<string>;
  readonly sinceDay: string;
  readonly untilDay: string;
}): AccountGrid {
  const columns = new Map<string, GridColumn>();
  const perMachine = input.machines.map((machine) => {
    const byColumn = new Map<string, ServerProvider[]>();
    for (const provider of machine.providers) {
      if (!provider.enabled) continue;
      if (input.drivers.size > 0 && !input.drivers.has(String(provider.driver))) continue;
      const column = columnOf(provider);
      if (!columns.has(column.key)) columns.set(column.key, column);
      const list = byColumn.get(column.key) ?? [];
      list.push(provider);
      byColumn.set(column.key, list);
    }
    return { machine, byColumn };
  });

  // Columns in the order providers are most often present, then by name.
  const presence = (key: string) => perMachine.filter((entry) => entry.byColumn.has(key)).length;
  const ordered = [...columns.values()].toSorted(
    (a, b) => presence(b.key) - presence(a.key) || a.label.localeCompare(b.label),
  );

  const rows = perMachine.map(({ machine, byColumn }): GridRow => {
    const checked = machine.providers
      .map((provider) => Date.parse(provider.checkedAt))
      .filter((at) => Number.isFinite(at));
    const cells = ordered.map((column): GridCell | null => {
      const providers = byColumn.get(column.key);
      if (providers === undefined) return null;
      const accounts = providers
        .map((provider) => accountOf(provider, providers.length > 1))
        .toSorted((a, b) => SIGN_IN_ORDER[a.signIn] - SIGN_IN_ORDER[b.signIn]);
      return { accounts, usage: usageOf(machine.report, providers, input) };
    });
    return {
      machineId: machine.machineId,
      name: machine.name,
      online: machine.online,
      readAt:
        machine.online || checked.length === 0
          ? null
          : new Date(Math.max(...checked)).toISOString(),
      cells,
    };
  });
  return { columns: ordered, rows };
}

/**
 * What the machine used of a column's provider in the period, whichever of
 * its accounts it was charged to. A hosted agent counts only its own accounts.
 */
function usageOf(
  report: ShareReport | null,
  providers: readonly ServerProvider[],
  range: { readonly sinceDay: string; readonly untilDay: string },
): GridCell["usage"] {
  if (report === null) return null;
  const driver = String(providers[0]!.driver);
  const hosted = HOST_DRIVERS.has(driver);
  const keys = new Set(providers.map((provider) => usageAccountKey(provider)));
  let costUsd = 0;
  let tokens = 0;
  for (const cell of report.cells) {
    if (cell.day < range.sinceDay || cell.day > range.untilDay) continue;
    const matches = hosted
      ? keys.has(cell.accountKey)
      : usageAccountKeyDriver(cell.accountKey) === driver;
    if (!matches) continue;
    costUsd += cell.costUsd;
    tokens += cell.tokens;
  }
  return { costUsd, tokens };
}
