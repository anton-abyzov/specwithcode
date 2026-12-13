import type {
  UsageDeliveredBinding,
  UsageDeliveredCost,
  UsageDeliveredGroup,
  UsageDeliveredIncrement,
  UsageDeliveredModelCost,
  UsageDeliveredReport,
  UsageDeliveredState,
  UsageDeliveredThread,
} from "@specweave-studio/contracts";

import type { ProviderGroupSource } from "../subscriptions/providerGroups";
import { matchesModelQuery } from "../usageFilters";
import {
  keepsProviderSource,
  providerFilterKeyOf,
  providerFilterCatalog,
} from "../usageProviderFilter";

/** One machine's answer to `usage.deliveredReport`. */
export type DeliveredAnswer =
  | { readonly kind: "report"; readonly report: UsageDeliveredReport }
  | { readonly kind: "failed" }
  /** Connected, but its version cannot report Delivered. */
  | { readonly kind: "unsupported" }
  /** Out of reach. */
  | { readonly kind: "unreachable" }
  /** Reachable, but this app may not read its diagnostics and files. */
  | { readonly kind: "forbidden" };

export interface DeliveredMachine {
  readonly machineId: string;
  readonly name: string;
  readonly answer: DeliveredAnswer;
}

export interface DeliveredFilters {
  readonly drivers: ReadonlySet<string>;
  readonly modelQuery: string;
  readonly projects: ReadonlySet<string>;
}

export interface MergedThread {
  readonly machine: string;
  readonly threadId: string;
  readonly title: string | null;
  readonly binding: UsageDeliveredBinding | null;
  readonly cost: UsageDeliveredCost;
}

export interface MergedIncrement {
  readonly key: string;
  readonly project: string;
  readonly incrementId: string;
  readonly number: string;
  readonly title: string;
  readonly state: UsageDeliveredState;
  readonly closedAt: string | null;
  readonly mergedAt: string | null;
  readonly pullRequests: readonly number[];
  /** Created before the range began: earlier spend is not counted. */
  readonly startedBeforeRange: boolean;
  readonly tasks: { readonly total: number; readonly done: number; readonly doneInRange: number };
  readonly cost: UsageDeliveredCost;
  readonly byModel: readonly UsageDeliveredModelCost[];
  readonly threads: readonly MergedThread[];
  readonly threadCount: number;
  readonly machines: readonly string[];
  /** Closed or merged inside the range on some machine. */
  readonly deliveredInRange: boolean;
}

export interface MergedGroup {
  readonly cost: UsageDeliveredCost;
  readonly byModel: readonly UsageDeliveredModelCost[];
  readonly threadCount: number;
  readonly threads: readonly MergedThread[];
}

export interface DeliveredView {
  readonly increments: readonly MergedIncrement[];
  readonly coordinators: MergedGroup;
  readonly otherThreads: MergedGroup;
  readonly outsideApp: MergedGroup;
  /** Increments plus the three groups; with a project filter, only the increments. */
  readonly measured: UsageDeliveredCost;
  readonly attributed: UsageDeliveredCost;
  /** Closed or merged in the range. */
  readonly deliveredCount: number;
  readonly tasksDone: number;
  readonly incrementsWithTasksDone: number;
  /** Median cost of delivered increments that recorded any cost; null with none. */
  readonly medianDeliveredUsd: number | null;
  /** Some priced delivered increment also has unpriced use, so the median is a lower bound. */
  readonly medianPartial: boolean;
  /** Delivered increments with no priced use, left out of the median and highest. */
  readonly unpricedDelivered: number;
  /** Machines skipped because they read exactly the folders another machine read (the same machine twice). */
  readonly duplicates: readonly (readonly [string, string])[];
  readonly highest: MergedIncrement | null;
  /** Machines whose numbers are missing, with why. */
  readonly missing: readonly { readonly name: string; readonly reason: string }[];
  /** Machines that read some, not all, of the same transcript folders: their shared spend may count twice. */
  readonly overlaps: readonly (readonly [string, string])[];
  /** A machine had Cursor account history in the range, which Delivered leaves out. */
  readonly cursorHistoryExcluded: boolean;
  readonly answered: readonly string[];
  /** The project filter hides the groups, which carry no project. */
  readonly groupsHidden: boolean;
  /** Projects named in the answers, for the Project filter. */
  readonly projects: readonly string[];
}

const ZERO: UsageDeliveredCost = { costUsd: 0, tokens: 0, records: 0, unpricedRecords: 0 };
const STATE_RANK: Record<UsageDeliveredState, number> = { closed: 2, merged: 1, in_progress: 0 };
const MISSING_REASON: Record<Exclude<DeliveredAnswer["kind"], "report">, string> = {
  failed: "could not build its report",
  unsupported: "runs a version that cannot report Delivered yet",
  unreachable: "is out of reach",
  forbidden: "does not let this app read its diagnostics and files (both are needed)",
};

function addCost(left: UsageDeliveredCost, right: UsageDeliveredCost): UsageDeliveredCost {
  return {
    costUsd: left.costUsd + right.costUsd,
    tokens: left.tokens + right.tokens,
    records: left.records + right.records,
    unpricedRecords: left.unpricedRecords + right.unpricedRecords,
  };
}

function sumCosts(costs: Iterable<UsageDeliveredCost>): UsageDeliveredCost {
  let total = ZERO;
  for (const cost of costs) total = addCost(total, cost);
  return total;
}

/** What a by-model row counts under: its driver, or the registry agent it names (1571). */
export function deliveredProviderSource(entry: UsageDeliveredModelCost): ProviderGroupSource {
  return {
    driver: entry.driver as ProviderGroupSource["driver"],
    displayName: entry.instanceName ?? null,
    iconUrl: entry.instanceIconUrl ?? null,
  };
}

/** Unfiltered options include agents present only in historical Delivered records. */
export function deliveredProviders(answers: Iterable<DeliveredAnswer>) {
  const sources: ProviderGroupSource[] = [];
  for (const answer of answers) {
    if (answer.kind !== "report") continue;
    const report = answer.report;
    for (const group of [
      ...report.increments,
      report.coordinators,
      report.otherThreads,
      report.outsideApp,
    ]) {
      for (const entry of group.byModel) sources.push(deliveredProviderSource(entry));
    }
  }
  return providerFilterCatalog(sources);
}

/** Whether a provider and model pass the provider and model filters. */
export function keepsModel(entry: UsageDeliveredModelCost, filters: DeliveredFilters): boolean {
  return (
    keepsProviderSource(filters.drivers, deliveredProviderSource(entry)) &&
    (filters.modelQuery.trim() === "" || matchesModelQuery(entry.model, filters.modelQuery))
  );
}

function narrowsModels(filters: DeliveredFilters): boolean {
  return filters.drivers.size > 0 || filters.modelQuery.trim() !== "";
}

function keptModels(
  byModel: readonly UsageDeliveredModelCost[],
  filters: DeliveredFilters,
): UsageDeliveredModelCost[] {
  return byModel.filter((entry) => keepsModel(entry, filters));
}

function mergeModels(
  lists: Iterable<readonly UsageDeliveredModelCost[]>,
): UsageDeliveredModelCost[] {
  const merged = new Map<string, UsageDeliveredModelCost>();
  for (const list of lists) {
    for (const entry of list) {
      const key = `${providerFilterKeyOf(deliveredProviderSource(entry))}\u0000${entry.model}`;
      const known = merged.get(key);
      merged.set(key, known === undefined ? entry : { ...known, ...addCost(known, entry) });
    }
  }
  return [...merged.values()].toSorted((left, right) => right.costUsd - left.costUsd);
}

function threadOf(
  machine: string,
  thread: UsageDeliveredThread,
  filters: DeliveredFilters,
): MergedThread | null {
  const cost = narrowsModels(filters) ? sumCosts(keptModels(thread.byModel, filters)) : thread.cost;
  if (narrowsModels(filters) && cost.records === 0) return null;
  return { machine, threadId: thread.threadId, title: thread.title, binding: thread.binding, cost };
}

function groupOf(
  parts: readonly { readonly machine: string; readonly group: UsageDeliveredGroup }[],
  filters: DeliveredFilters,
): MergedGroup {
  const byModel = mergeModels(parts.map(({ group }) => keptModels(group.byModel, filters)));
  const cost = narrowsModels(filters)
    ? sumCosts(byModel)
    : sumCosts(parts.map(({ group }) => group.cost));
  const threads = parts
    .flatMap(({ machine, group }) =>
      group.threads.flatMap((thread) => threadOf(machine, thread, filters) ?? []),
    )
    .toSorted((left, right) => right.cost.costUsd - left.cost.costUsd);
  return {
    cost,
    byModel,
    threads,
    // Narrowed, the report cannot say how many of the group's threads match: show none.
    threadCount: narrowsModels(filters)
      ? 0
      : parts.reduce((sum, { group }) => sum + group.threadCount, 0),
  };
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

function newer(left: string | null, right: string | null): string | null {
  if (left === null) return right;
  if (right === null) return left;
  return left > right ? left : right;
}

/**
 * Merges every machine's answer into one view and applies the page filters.
 * Increments meet across machines by project title and folder name; the most
 * advanced state wins (closed, then merged, then in progress), costs and
 * threads add up, and task counts take the most complete checkout.
 */
export function mergeDelivered(
  machines: readonly DeliveredMachine[],
  filters: DeliveredFilters,
): DeliveredView {
  const reports: { readonly machine: string; readonly report: UsageDeliveredReport }[] = [];
  const missing: { name: string; reason: string }[] = [];
  const seenSources = new Map<string, string>();
  const seenSets: { readonly name: string; readonly keys: string }[] = [];
  const overlaps: (readonly [string, string])[] = [];
  const duplicates: (readonly [string, string])[] = [];
  let cursorHistoryExcluded = false;
  for (const machine of machines) {
    if (machine.answer.kind !== "report") {
      missing.push({ name: machine.name, reason: MISSING_REASON[machine.answer.kind] });
      continue;
    }
    const keys = machine.answer.report.sourceKeys;
    // Two machines reading one home (a shared folder) would count it twice.
    if (machine.answer.report.cursorHistoryExcluded) cursorHistoryExcluded = true;
    // Exactly the same folders: the same machine reached twice. Count it once, and say so.
    const keySet = keys.toSorted().join("\n");
    const twin = keys.length > 0 ? seenSets.find((seen) => seen.keys === keySet) : undefined;
    if (twin !== undefined) {
      duplicates.push([twin.name, machine.name]);
      continue;
    }
    seenSets.push({ name: machine.name, keys: keySet });
    // A partly shared folder cannot be split out of a machine's totals: keep both, warn, and drop the headline share.
    const sharedWith = keys.flatMap((key) => seenSources.get(key) ?? []);
    for (const other of new Set(sharedWith)) overlaps.push([other, machine.name]);
    for (const key of keys) if (!seenSources.has(key)) seenSources.set(key, machine.name);
    reports.push({ machine: machine.name, report: machine.answer.report });
  }

  const projectTitles = new Set<string>();
  const merged = new Map<
    string,
    { entries: { machine: string; increment: UsageDeliveredIncrement }[]; project: string }
  >();
  for (const { machine, report } of reports) {
    const titles = new Map(report.projects.map((project) => [project.projectId, project.title]));
    for (const increment of report.increments) {
      const project = titles.get(increment.projectId) ?? increment.projectId;
      projectTitles.add(project);
      if (filters.projects.size > 0 && !filters.projects.has(project)) continue;
      const key = `${project}\u0000${increment.incrementId}`;
      const known = merged.get(key) ?? { entries: [], project };
      known.entries.push({ machine, increment });
      merged.set(key, known);
    }
  }

  const increments: MergedIncrement[] = [];
  for (const [key, { entries, project }] of merged) {
    const byModel = mergeModels(
      entries.map(({ increment }) => keptModels(increment.byModel, filters)),
    );
    const cost = narrowsModels(filters)
      ? sumCosts(byModel)
      : sumCosts(entries.map(({ increment }) => increment.cost));
    if (narrowsModels(filters) && cost.records === 0) continue;
    const best = entries.reduce((left, right) =>
      STATE_RANK[right.increment.state] > STATE_RANK[left.increment.state] ? right : left,
    ).increment;
    const threads = entries
      .flatMap(({ machine, increment }) =>
        increment.threads.flatMap((thread) => threadOf(machine, thread, filters) ?? []),
      )
      .toSorted((left, right) => right.cost.costUsd - left.cost.costUsd);
    const first = entries[0]!.increment;
    const number = /^\d+/u.exec(first.incrementId)?.[0] ?? first.incrementId;
    increments.push({
      key,
      project,
      incrementId: first.incrementId,
      number,
      title: entries.find(({ increment }) => increment.title)?.increment.title ?? first.incrementId,
      state: best.state,
      closedAt: entries.reduce<string | null>(
        (at, { increment }) => newer(at, increment.closedAt),
        null,
      ),
      mergedAt: entries.reduce<string | null>(
        (at, { increment }) => newer(at, increment.mergedAt),
        null,
      ),
      pullRequests: [
        ...new Set(entries.flatMap(({ increment }) => increment.pullRequests)),
      ].toSorted((left, right) => left - right),
      // The server sets createdAt only for work begun before the requested local day.
      startedBeforeRange: entries.some(({ increment }) => increment.createdAt !== null),
      tasks: {
        total: Math.max(...entries.map(({ increment }) => increment.tasks.total)),
        done: Math.max(...entries.map(({ increment }) => increment.tasks.done)),
        doneInRange: Math.max(...entries.map(({ increment }) => increment.tasks.doneInRange)),
      },
      cost,
      byModel,
      threads,
      threadCount: entries.reduce((sum, { increment }) => {
        if (
          !narrowsModels(filters) ||
          increment.byModel.every((model) => keepsModel(model, filters))
        )
          return sum + increment.threadCount;
        const named = increment.threads.filter((thread) =>
          thread.byModel.some((model) => keepsModel(model, filters)),
        ).length;
        const omitted =
          increment.omittedThreadModels?.filter((indexes) =>
            indexes.some((index) => {
              const model = increment.byModel[index];
              return model !== undefined && keepsModel(model, filters);
            }),
          ).length ?? 0;
        return sum + named + omitted;
      }, 0),
      machines: [...new Set(entries.map(({ machine }) => machine))],
      deliveredInRange: entries.some(({ increment }) => increment.deliveredInRange),
    });
  }
  increments.sort(
    (left, right) =>
      right.cost.costUsd - left.cost.costUsd ||
      STATE_RANK[right.state] - STATE_RANK[left.state] ||
      right.incrementId.localeCompare(left.incrementId),
  );

  const groupsHidden = filters.projects.size > 0;
  const emptyGroup: MergedGroup = { cost: ZERO, byModel: [], threadCount: 0, threads: [] };
  const group = (pick: (report: UsageDeliveredReport) => UsageDeliveredGroup) =>
    groupsHidden
      ? emptyGroup
      : groupOf(
          reports.map(({ machine, report }) => ({ machine, group: pick(report) })),
          filters,
        );
  const coordinators = group((report) => report.coordinators);
  const otherThreads = group((report) => report.otherThreads);
  const outsideApp = group((report) => report.outsideApp);
  const attributed = sumCosts(increments.map((increment) => increment.cost));
  // Delivered in the range, not merely closed by now: spend this week, closure next week is not this week's delivery.
  const delivered = increments.filter((increment) => increment.deliveredInRange);
  // A fully unpriced increment has no dollar figure to compare.
  const priced = delivered.filter(
    (increment) => increment.cost.records > increment.cost.unpricedRecords,
  );
  const highest = priced.reduce<MergedIncrement | null>(
    (best, increment) =>
      best === null || increment.cost.costUsd > best.cost.costUsd ? increment : best,
    null,
  );
  return {
    increments,
    coordinators,
    otherThreads,
    outsideApp,
    attributed,
    measured: sumCosts([attributed, coordinators.cost, otherThreads.cost, outsideApp.cost]),
    deliveredCount: delivered.length,
    tasksDone: increments.reduce((sum, increment) => sum + increment.tasks.doneInRange, 0),
    incrementsWithTasksDone: increments.filter((increment) => increment.tasks.doneInRange > 0)
      .length,
    medianDeliveredUsd: median(priced.map((increment) => increment.cost.costUsd)),
    unpricedDelivered: delivered.length - priced.length,
    medianPartial: priced.some((increment) => increment.cost.unpricedRecords > 0),
    highest,
    missing,
    overlaps,
    duplicates,
    cursorHistoryExcluded,
    answered: reports.map(({ machine }) => machine),
    groupsHidden,
    projects: [...projectTitles].toSorted((left, right) => left.localeCompare(right)),
  };
}

/** "Closed Nov 20", "Merged Nov 21" or "In progress". */
export function stateLabel(
  increment: Pick<MergedIncrement, "state" | "closedAt" | "mergedAt">,
  formatDay: (iso: string) => string,
): string {
  if (increment.state === "closed")
    return increment.closedAt === null ? "Closed" : `Closed ${formatDay(increment.closedAt)}`;
  if (increment.state === "merged")
    return increment.mergedAt === null ? "Merged" : `Merged ${formatDay(increment.mergedAt)}`;
  return "In progress";
}

export const BINDING_LABEL: Record<UsageDeliveredBinding, string> = {
  manual: "linked by hand",
  claim: "claim",
  branch: "branch",
  checkpoint: "matched by title",
  name: "matched by title",
  parent: "parent thread",
};

/** Bindings shown as the weakest link. */
export function isWeakBinding(binding: UsageDeliveredBinding | null): boolean {
  return binding === "checkpoint" || binding === "name";
}
