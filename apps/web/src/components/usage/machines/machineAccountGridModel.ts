import { keepsProviderKey } from "../usageProviderFilter";
import { accountMaskNumbers } from "@specweave-studio/shared/maskEmail";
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
import { maskedAccountText } from "@specweave-studio/shared/accountIdentity";
import {
  usageAccountKey,
  usageAccountKeyDriver,
  usageAccountKeyName,
} from "@specweave-studio/shared/usageAccountKey";
import type { ShareReport } from "@specweave-studio/shared/usageMachineShare";
import { isPerTokenProvider } from "@specweave-studio/shared/providerFallback";
import { openModelPresetById } from "@specweave-studio/shared/openModelPresets";

import {
  isOpenModelGroup,
  type ProviderGroupSource,
  REGISTRY_DRIVER,
  providerGroupOf,
} from "../subscriptions/providerGroups";

/** A driver that hosts many agents: each agent is its own column, named by the instance. */
const HOST_DRIVERS = new Set<string>([REGISTRY_DRIVER]);

/** `reported`: known only from the machine's report, so not a sign-in seen now. */
export type GridSignIn = "in" | "out" | "unknown" | "reported";

export interface GridAccount {
  /** Partly hidden, as everywhere on the Usage page; null when the provider names no account. */
  readonly email: string | null;
  readonly plan: string | null;
  readonly signIn: GridSignIn;
  /** The instance's own name when a machine has several of one provider. */
  readonly instance: string | null;
  /** The provider bills this sign-in per token (an API key); false when not known to. */
  readonly perToken: boolean;
}

export interface GridUse {
  readonly costUsd: number;
  readonly tokens: number;
  readonly requests: number;
  /** Requests whose tokens count but for which no price is known. */
  readonly unpricedRequests: number;
}

export interface GridCell {
  readonly accounts: readonly GridAccount[];
  /** Use charged to the cell's accounts; null when the machine sent no report for the period. */
  readonly usage: GridUse | null;
  /** Use of the same provider on the machine charged to other accounts, or to none. */
  readonly otherUsage: GridUse | null;
}

export interface GridColumn {
  readonly key: string;
  readonly label: string;
  /** What draws its mark: the driver, an open model's preset, a registry agent's icon. */
  readonly driver: string;
  readonly openModelPreset: string | null;
  readonly iconUrl: string | null;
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
  /** The providers as this device last knew them; empty when it never saw the machine. */
  readonly providers: readonly ServerProvider[];
  /** The machine's report for the period, live or kept. */
  readonly report: ShareReport | null;
}

/** One account slot of one machine, from a provider snapshot or a kept report. */
interface GridEntry {
  readonly column: GridColumn;
  readonly driver: string;
  readonly account: GridAccount;
  readonly accountKey: string;
}

function labelOfDriver(driver: string): string {
  return PROVIDER_DISPLAY_NAMES[driver as ServerProvider["driver"]] ?? driver;
}

/**
 * A column is a Providers filter key (1571): a built-in driver, or one ACP
 * Registry agent, so the page's filter keeps exactly the columns it names.
 */
function columnOf(source: ProviderGroupSource): GridColumn {
  const group = providerGroupOf(source);
  const mark = {
    driver: String(source.driver),
    openModelPreset: source.openModelPreset ?? null,
    iconUrl: source.iconUrl ?? null,
  };
  if (isOpenModelGroup(group)) return { key: group.key, label: group.label, ...mark };
  return {
    key: group.key,
    ...mark,
    label:
      group.driver === REGISTRY_DRIVER
        ? (maskedAccountText(group.label) ?? "Account")
        : labelOfDriver(String(source.driver)),
  };
}

function entryOfProvider(provider: ServerProvider): GridEntry {
  const auth =
    provider.auth.status === "unknown" && provider.lastKnownAuth !== undefined
      ? provider.lastKnownAuth
      : provider.auth;
  const signIn: GridSignIn =
    auth.status === "authenticated" ? "in" : auth.status === "unauthenticated" ? "out" : "unknown";
  const name = auth.email ?? auth.login ?? null;
  const group = providerGroupOf(provider);
  // An open-model instance is its vendor's own account, never a Claude sign-in.
  const driver = isOpenModelGroup(group) ? group.key : String(provider.driver);
  const instanceName = provider.displayName?.trim() || String(provider.instanceId);
  return {
    column: columnOf(provider),
    driver,
    account: {
      email: name,
      plan: auth.label ?? null,
      signIn,
      instance: maskedAccountText(instanceName),
      // An open model on its own key bills per token; a local runtime (Ollama, LM Studio) does not.
      perToken:
        (isOpenModelGroup(group) &&
          openModelPresetById(provider.openModelPreset)?.kind !== "local") ||
        isPerTokenProvider({ ...provider, auth }),
    },
    // Keyed by the sign-in shown, so a machine's last known account still finds its use.
    accountKey:
      driver !== String(provider.driver)
        ? `${driver}:instance:${provider.instanceId}`
        : usageAccountKey({ ...provider, auth }),
  };
}

/** What a kept report says was signed in, for a machine this device has no snapshot of. */
function entriesOfReport(report: ShareReport): GridEntry[] {
  return report.accounts.flatMap((account): GridEntry[] => {
    if (!account.signedIn) return [];
    const driver = String(account.driver);
    const name = usageAccountKeyName(account.accountKey);
    return [
      {
        column: columnOf({
          driver: account.driver as ServerProvider["driver"],
          displayName: account.label ?? null,
        }),
        driver,
        account: {
          email: name,
          plan: null,
          signIn: "reported",
          instance: maskedAccountText(account.label),
          perToken: false,
        },
        accountKey: account.accountKey,
      },
    ];
  });
}

const SIGN_IN_ORDER: Record<GridSignIn, number> = { in: 0, reported: 1, unknown: 2, out: 3 };

interface GridPeriod {
  readonly sinceDay: string;
  readonly untilDay: string;
  readonly resetUsage?:
    | readonly {
        readonly costUsd: number;
        readonly tokens: number;
        readonly requests?: number;
        readonly unpricedRequests?: number;
        readonly machineId: string;
        readonly accountKey: string;
      }[]
    | undefined;
}

export function buildAccountGrid(
  input: GridPeriod & {
    readonly machines: readonly GridMachineSource[];
    /** The page's Providers filter keys; empty keeps every provider. */
    readonly drivers: ReadonlySet<string>;
  },
): AccountGrid {
  const columns = new Map<string, GridColumn>();
  const perMachine = input.machines.map((machine) => {
    const fromSnapshot = machine.providers.length > 0;
    const entries = fromSnapshot
      ? machine.providers.filter((provider) => provider.enabled).map(entryOfProvider)
      : machine.report === null
        ? []
        : entriesOfReport(machine.report);
    const byColumn = new Map<string, GridEntry[]>();
    for (const entry of entries) {
      if (!keepsProviderKey(input.drivers, entry.column.key)) continue;
      if (!columns.has(entry.column.key)) columns.set(entry.column.key, entry.column);
      const list = byColumn.get(entry.column.key) ?? [];
      list.push(entry);
      byColumn.set(entry.column.key, list);
    }
    const readAt = fromSnapshot
      ? latest(machine.providers.map((provider) => provider.checkedAt))
      : (machine.report?.readAt ?? null);
    return { machine, byColumn, readAt };
  });

  const numbers = accountMaskNumbers(
    perMachine.flatMap(({ byColumn }) =>
      [...byColumn.values()].flatMap((entries) => entries.map((entry) => entry.account.email)),
    ),
  );
  const cellOf = (
    machine: GridMachineSource,
    entries: readonly GridEntry[] | undefined,
  ): GridCell | null => {
    if (entries === undefined) return null;
    const several = entries.length > 1;
    const accounts = entries
      .map((entry) => ({
        ...entry.account,
        email: maskedAccountText(
          entry.account.email,
          numbers.get(entry.account.email?.trim().toLowerCase() ?? ""),
        ),
        instance: several ? entry.account.instance : null,
      }))
      .toSorted((a, b) => SIGN_IN_ORDER[a.signIn] - SIGN_IN_ORDER[b.signIn]);
    const use = usageOf(machine, entries, input);
    return { accounts, usage: use?.own ?? null, otherUsage: use?.other ?? null };
  };
  const grid = perMachine.map(({ machine, byColumn, readAt }) => ({
    machine,
    readAt,
    cells: new Map(
      [...columns.keys()].map((key) => [key, cellOf(machine, byColumn.get(key))] as const),
    ),
  }));

  // A provider no machine is signed in to, or has used, says nothing about accounts.
  const telling = [...columns.values()].filter((column) =>
    grid.some(({ cells }) => {
      const cell = cells.get(column.key);
      return (
        cell != null &&
        (cell.accounts.some((account) => account.email !== null) ||
          (cell.usage?.costUsd ?? 0) + (cell.otherUsage?.costUsd ?? 0) > 0 ||
          (cell.usage?.tokens ?? 0) + (cell.otherUsage?.tokens ?? 0) > 0 ||
          (cell.usage?.requests ?? 0) + (cell.otherUsage?.requests ?? 0) > 0)
      );
    }),
  );
  // Columns in the order providers are most often present, then by name.
  const presence = (key: string) => grid.filter(({ cells }) => cells.get(key) != null).length;
  const ordered = telling.toSorted(
    (a, b) => presence(b.key) - presence(a.key) || a.label.localeCompare(b.label),
  );

  const rows = grid.map(({ machine, readAt, cells }): GridRow => ({
    machineId: machine.machineId,
    name: machine.name,
    online: machine.online,
    readAt: machine.online ? null : readAt,
    cells: ordered.map((column) => cells.get(column.key) ?? null),
  }));
  return { columns: ordered, rows };
}

function latest(instants: readonly string[]): string | null {
  const times = instants.map((instant) => Date.parse(instant)).filter(Number.isFinite);
  return times.length === 0 ? null : new Date(Math.max(...times)).toISOString();
}

/**
 * What the machine used of a cell's provider in the period: on the cell's own
 * accounts, and on any other account of that provider (an earlier sign-in, or
 * none known). A hosted agent counts only its own accounts.
 */
function usageOf(
  machine: GridMachineSource,
  entries: readonly GridEntry[],
  range: GridPeriod,
): { readonly own: GridUse; readonly other: GridUse } | null {
  const report = machine.report;
  if (report === null) return null;
  const driver = entries[0]!.driver;
  const hosted = HOST_DRIVERS.has(driver);
  const keys = new Set(entries.map((entry) => entry.accountKey));
  const own = { costUsd: 0, tokens: 0, requests: 0, unpricedRequests: 0 };
  const other = { costUsd: 0, tokens: 0, requests: 0, unpricedRequests: 0 };
  const cells =
    range.resetUsage?.filter((cell) => cell.machineId === machine.machineId) ??
    report.cells.filter((cell) => cell.day >= range.sinceDay && cell.day <= range.untilDay);
  for (const cell of cells) {
    const target = keys.has(cell.accountKey)
      ? own
      : !hosted && usageAccountKeyDriver(cell.accountKey) === driver
        ? other
        : null;
    if (target === null) continue;
    target.costUsd += cell.costUsd;
    target.tokens += cell.tokens;
    target.requests += cell.requests ?? 0;
    target.unpricedRequests += cell.unpricedRequests ?? 0;
  }
  return { own, other };
}
