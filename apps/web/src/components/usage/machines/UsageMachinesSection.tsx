import {
  AuthDiagnosticsReadScope,
  type EnvironmentId,
  type UsageLimitHistorySeries,
  type UsageMachineReport,
} from "@specweave-studio/contracts";
import { useAtomValue } from "@effect/atom-react";
import { usageAccountKey } from "@specweave-studio/shared/usageAccountKey";
import {
  type ShareMachineInput,
  shareMachineInput,
} from "@specweave-studio/shared/usageMachineShare";
import { useEffect, useMemo, useRef, useState } from "react";

import { environmentPresentations } from "../../../state/presentation";
import { serverEnvironment } from "../../../state/server";
import { useEnvironmentsWithScope } from "../../../state/session";
import type { EnvironmentUsageStatus } from "../../../state/usage";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useMachineIdentities } from "../../../studio/machineIdentity";
import { UsageMachines } from "./UsageMachines";
import { buildAccountGrid } from "./machineAccountGridModel";
import { readMachineReportCache, saveMachineReports } from "./machineReportCache";
import {
  type SharePeriod,
  VIEWER_TIME_ZONE,
  reportRange,
  buildSubscriptionViews,
} from "./machineShareView";
import { keptCoversStart } from "./keptReport";
import { machineReadState } from "./machineReadState";
import { accountProviderKeyResolver } from "../usageProviderFilter";

const EMPTY_SET: ReadonlySet<string> = new Set();

type Answer =
  | { readonly kind: "report"; readonly report: UsageMachineReport }
  | { readonly kind: "failed" };

/**
 * Usage > Machines with live data: asks every selected machine what it
 * recorded, keeps each answer for when the machine is out of reach, and lets a
 * machine too old to answer stand in with the usage summary the page has.
 */
export function UsageMachinesSection({
  selectedEnvironmentIds,
  usage,
  refreshKey,
  now,
  range: pageRange,
  rangeLabel,
  drivers,
}: {
  /** Null selects every machine. */
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  /** The page's usage summaries, for machines that cannot send a report yet. */
  readonly usage: readonly EnvironmentUsageStatus[];
  readonly refreshKey: number;
  readonly now: number;
  /** The page range (1456); Machines reads it unless the reset window is picked. */
  readonly range: { readonly sinceDay: string; readonly untilDay: string };
  readonly rangeLabel: string;
  readonly drivers: ReadonlySet<string>;
}) {
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const identities = useMachineIdentities();
  const [followReset, setFollowReset] = useState(false);
  const period = useMemo<SharePeriod>(
    () =>
      followReset
        ? { kind: "reset" }
        : { kind: "custom", sinceDay: pageRange.sinceDay, untilDay: pageRange.untilDay },
    [followReset, pageRange.sinceDay, pageRange.untilDay],
  );
  // Answers for one range. A refresh keeps them while the new round reads; each machine's
  // answer lands on its own, and one from an older round is dropped.
  const [read, setRead] = useState<{
    readonly rangeKey: string;
    readonly round: number;
    readonly answers: ReadonlyMap<string, Answer>;
    readonly reading: ReadonlySet<string>;
  } | null>(null);
  const round = useRef(0);
  const [retryKey, setRetryKey] = useState(0);
  const [histories, setHistories] = useState<ReadonlyArray<ReadonlyArray<UsageLimitHistorySeries>>>(
    [],
  );
  const readReport = useAtomCommand(serverEnvironment.usageMachineReport, {
    reportFailure: false,
    reportDefect: false,
  });
  const readHistory = useAtomCommand(serverEnvironment.usageLimitHistory, {
    reportFailure: false,
    reportDefect: false,
  });

  const machineIds = useMemo(
    () =>
      [...presentations.keys()]
        .filter((id) => selectedEnvironmentIds === null || selectedEnvironmentIds.has(id))
        .sort(),
    [presentations, selectedEnvironmentIds],
  );
  const requested = useMemo(
    () => machineIds.map((environmentId) => ({ environmentId })),
    [machineIds],
  );
  const permitted = useEnvironmentsWithScope(requested, AuthDiagnosticsReadScope);
  const range = reportRange(period, now, VIEWER_TIME_ZONE);
  // Answers only stand for the range they were read for; a new range shows loading until its own arrive.
  const rangeKey = `${range.sinceDay}|${range.untilDay}`;
  const current = read?.rangeKey === rangeKey ? read : null;
  const answers = current?.answers ?? null;
  const reading = current?.reading ?? EMPTY_SET;
  // Only machines that can answer are asked; the key changes when one joins or leaves.
  const askKey = machineIds
    .filter((id) => {
      const presentation = presentations.get(id);
      return (
        permitted.has(id) &&
        presentation?.connection.phase === "connected" &&
        presentation.serverConfig?.environment.capabilities.usageMachineReport === true
      );
    })
    .join("\n");
  const historyKey = machineIds
    .filter((id) => presentations.get(id)?.connection.phase === "connected")
    .join("\n");

  useEffect(() => {
    const ids = askKey === "" ? [] : (askKey.split("\n") as EnvironmentId[]);
    const key = `${range.sinceDay}|${range.untilDay}`;
    const mine = (round.current += 1);
    setRead((previous) => ({
      rangeKey: key,
      round: mine,
      // A refresh of the same range keeps what is shown until each machine answers again.
      answers:
        previous?.rangeKey === key
          ? new Map([...previous.answers].filter(([id]) => ids.includes(id as EnvironmentId)))
          : new Map(),
      reading: new Set(ids),
    }));
    for (const environmentId of ids) {
      void Promise.resolve(
        readReport({
          environmentId,
          input: {
            sinceDay: range.sinceDay as UsageMachineReport["sinceDay"],
            untilDay: range.untilDay as UsageMachineReport["untilDay"],
            timeZone: VIEWER_TIME_ZONE,
          },
        }),
      )
        .then((result): Answer =>
          // Only an answer for exactly this range counts as live.
          result?._tag === "Success" &&
          result.value.sinceDay === range.sinceDay &&
          result.value.untilDay === range.untilDay
            ? { kind: "report", report: result.value }
            : { kind: "failed" },
        )
        .catch((): Answer => ({ kind: "failed" }))
        .then((answer) => {
          if (round.current !== mine) return;
          setRead((previous) => {
            if (previous === null || previous.round !== mine) return previous;
            const answers = new Map(previous.answers);
            // A failed refresh falls back to the kept report, named as such.
            answers.set(environmentId, answer);
            const reading = new Set(previous.reading);
            reading.delete(environmentId);
            return { ...previous, answers, reading };
          });
          if (answer.kind === "report") {
            saveMachineReports(new Map([[environmentId, answer.report]]), Date.now());
          }
        });
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- refreshKey and retryKey re-read.
  }, [askKey, range.sinceDay, range.untilDay, readReport, refreshKey, retryKey]);

  useEffect(() => {
    let cancelled = false;
    const ids = historyKey === "" ? [] : (historyKey.split("\n") as EnvironmentId[]);
    void Promise.all(
      ids.map((environmentId) =>
        Promise.resolve(readHistory({ environmentId, input: { sinceHours: 336 } }))
          .then((result) => (result?._tag === "Success" ? result.value.series : []))
          .catch((): readonly UsageLimitHistorySeries[] => []),
      ),
    ).then((next) => {
      if (!cancelled) setHistories(next);
    });
    return () => {
      cancelled = true;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- refreshKey re-reads on refresh.
  }, [historyKey, readHistory, refreshKey]);

  const asked = useMemo(() => new Set(askKey === "" ? [] : askKey.split("\n")), [askKey]);
  const inputs = useMemo((): readonly ShareMachineInput[] => {
    const cache = readMachineReportCache(now);
    const summaries = new Map(usage.map((entry) => [entry.environmentId as string, entry.summary]));
    return machineIds.map((machineId) => {
      const presentation = presentations.get(machineId);
      const answer = answers?.get(machineId);
      return shareMachineInput({
        machineId,
        name: identities(machineId, presentation?.entry.target.label).name,
        connected: presentation?.connection.phase === "connected",
        canReport: presentation?.serverConfig?.environment.capabilities.usageMachineReport === true,
        permitted: permitted.has(machineId),
        heldAccountKeys: (presentation?.serverConfig?.providers ?? [])
          .filter((provider) => provider.auth.status === "authenticated")
          .map((provider) => usageAccountKey(provider)),
        answer: answer === undefined ? null : answer.kind === "report" ? answer.report : "failed",
        // A kept report stands in only when it starts by the first shown day and reaches into the
        // shown days (its tail may be stale: the merge flags reports built before the period ended),
        // and never while this range is still being read.
        kept: (() => {
          const kept = cache[machineId]?.report ?? null;
          if (kept === null || (answer === undefined && asked.has(machineId))) return null;
          if (followReset) return kept;
          return keptCoversStart(kept, pageRange.sinceDay) ? kept : null;
        })(),
        summary: summaries.get(machineId) ?? null,
      });
    });
  }, [
    machineIds,
    presentations,
    identities,
    answers,
    permitted,
    usage,
    now,
    asked,
    range.untilDay,
    followReset,
    pageRange.sinceDay,
    pageRange.untilDay,
  ]);

  const scopedWindowIds = useMemo(() => {
    const ids = new Set<string>();
    for (const presentation of presentations.values()) {
      for (const provider of presentation.serverConfig?.providers ?? []) {
        for (const window of provider.usageLimits?.windows ?? []) {
          if (window.modelScope !== undefined) ids.add(window.id);
        }
      }
    }
    return ids;
  }, [presentations]);

  const providerKeyOf = useMemo(
    () =>
      accountProviderKeyResolver(
        [...presentations.values()].flatMap(
          (presentation) => presentation.serverConfig?.providers ?? [],
        ),
      ),
    [presentations],
  );

  // The report includes extra days for switching periods. Reset boundaries differ by account.
  const resetUsage = useMemo(() => {
    if (!followReset) return undefined;
    const views = buildSubscriptionViews({
      inputs,
      histories,
      scopedWindowIds,
      period,
      measure: "tokens",
      now,
      timeZone: VIEWER_TIME_ZONE,
    });
    return views.flatMap(({ accountKey, subscription }) =>
      subscription.machines.map((machine) => ({
        machineId: machine.machineId,
        accountKey,
        ...machine.total,
      })),
    );
  }, [followReset, inputs, histories, scopedWindowIds, period, now]);

  const grid = useMemo(
    () =>
      buildAccountGrid({
        machines: inputs.map((input) => {
          const presentation = presentations.get(input.machineId as EnvironmentId);
          return {
            machineId: input.machineId,
            name: input.name,
            online: presentation?.connection.phase === "connected",
            providers: presentation?.serverConfig?.providers ?? [],
            report: input.report,
          };
        }),
        drivers,
        sinceDay: pageRange.sinceDay,
        untilDay: pageRange.untilDay,
        resetUsage,
      }),
    [inputs, presentations, drivers, pageRange.sinceDay, pageRange.untilDay, resetUsage],
  );

  const machineStates = useMemo(
    () =>
      new Map(
        inputs.map((input) => [
          input.machineId,
          machineReadState(input, {
            connected:
              presentations.get(input.machineId as EnvironmentId)?.connection.phase === "connected",
            reading: reading.has(input.machineId),
          }),
        ]),
      ),
    [inputs, presentations, reading],
  );

  return (
    <UsageMachines
      inputs={inputs}
      machineStates={machineStates}
      grid={grid}
      providerKeyOf={providerKeyOf}
      histories={histories}
      scopedWindowIds={scopedWindowIds}
      identityOf={identities}
      now={now}
      period={period}
      pageRangeLabel={rangeLabel}
      onFollowResetChange={setFollowReset}
      drivers={drivers}
      onRetry={() => setRetryKey((key) => key + 1)}
    />
  );
}
