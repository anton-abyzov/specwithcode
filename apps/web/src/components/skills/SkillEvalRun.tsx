/** The Run section of the Evals view: settings, call budget, start, cancel and live progress. */
import {
  ProviderInstanceId,
  type ModelSelection,
  type SkillEvalCell,
  type SkillEvalCellOutcome,
  type SkillEvalRefusal,
  type SkillEvalRepeats,
  type SkillEvalRun as SkillEvalRunRecord,
  type SkillEvalStage,
} from "@specweave-studio/contracts";
import { useMemo, useState } from "react";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import {
  armLabel,
  failColumnLabel,
  FAIL_COLUMNS,
  failCounts,
  formatPoints,
  outcomeLabel,
  progressRows,
  refusalLabel,
  runCallProgress,
  runStartLabel,
  runStatusLabel,
  runStopLabel,
  SKILL_EVAL_SECOND_CONFIRM_CALLS,
  splitDrawNote,
  timesLabel,
  type HoldoutGate,
  type SkillEvalBudgetPlan,
} from "./SkillEvalsPanel.logic";

export interface SkillEvalRunSettings {
  readonly repeats: SkillEvalRepeats;
  readonly minGainPoints: number;
  readonly stage: SkillEvalStage;
  readonly acknowledged: boolean;
}

const OUTCOME_CLASS: Record<SkillEvalCellOutcome, string> = {
  pass: "bg-success/70",
  fail: "bg-destructive/70",
  timeout: "bg-warning/70",
  truncated: "bg-warning/70",
  refusal: "bg-warning/70",
  excluded: "bg-muted-foreground/40",
  "not-run": "border border-dashed border-muted-foreground/50",
  pending: "bg-muted",
  running: "bg-info/60 animate-pulse",
};

export function SkillEvalRunSection({
  agents,
  selection,
  onSelection,
  settings,
  onSettings,
  holdout,
  budget,
  blocker,
  latestFloor,
  activeRun,
  refusal,
  starting,
  onStart,
  onCancel,
}: {
  agents: readonly ProviderInstanceEntry[];
  selection: ModelSelection | undefined;
  onSelection: (selection: ModelSelection) => void;
  settings: SkillEvalRunSettings;
  onSettings: (next: SkillEvalRunSettings) => void;
  holdout: HoldoutGate;
  budget: SkillEvalBudgetPlan;
  /** The first reason Start is disabled, or null. */
  blocker: string | null;
  /** Measured floor of the latest dev run on these cases, in points. */
  latestFloor: number | null;
  /** A running run, else the run shown in Results. */
  activeRun: SkillEvalRunRecord | null;
  refusal: SkillEvalRefusal | null;
  starting: boolean;
  onStart: () => void;
  onCancel: (runId: string) => void;
}) {
  const [confirmLarge, setConfirmLarge] = useState(false);
  const modelOptions = useMemo(
    () => new Map(agents.map((agent) => [agent.instanceId, agent.models])),
    [agents],
  );
  const running = activeRun?.status === "running";
  const set = (patch: Partial<SkillEvalRunSettings>) => {
    setConfirmLarge(false);
    onSettings({ ...settings, ...patch });
  };
  const floorNearGain =
    latestFloor !== null &&
    settings.repeats === 3 &&
    Math.abs(settings.minGainPoints - latestFloor) <= 3;
  const start = () => {
    if (blocker !== null || starting) return;
    if (budget.calls > SKILL_EVAL_SECOND_CONFIRM_CALLS && !confirmLarge) {
      setConfirmLarge(true);
      return;
    }
    setConfirmLarge(false);
    onStart();
  };
  const splitNote = splitDrawNote(budget);
  const callsText = `${budget.upperBound ? "up to " : ""}${budget.calls} ${budget.calls === 1 ? "call" : "calls"}`;
  // The design system fades a disabled control only a little, so a blocked
  // Start drops its primary fill as well.
  const startBlocked = blocker !== null || confirmLarge;

  return (
    <section className="space-y-3" aria-label="Run">
      <h3 className="font-medium">Run</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1 text-xs text-muted-foreground">
          <span>Run with</span>
          {agents.length === 0 ? (
            <p className="text-sm text-foreground">
              No Claude subscription is ready on this machine. Evals do not run on providers billed
              per token.
            </p>
          ) : (
            <ProviderModelPicker
              activeInstanceId={
                selection?.instanceId ?? ProviderInstanceId.make("studio_no_provider")
              }
              model={selection?.model ?? ""}
              instanceEntries={agents}
              modelOptionsByInstance={modelOptions}
              lockedProvider={null}
              isComposerOwned={false}
              unset={!selection}
              disabled={running || starting}
              triggerClassName="border border-input bg-background px-2.5"
              {...(!selection ? { triggerLabel: "Choose a Claude model" } : {})}
              onInstanceModelChange={(instanceId, model) => onSelection({ instanceId, model })}
            />
          )}
        </div>
        <fieldset className="space-y-1 text-xs text-muted-foreground" disabled={running}>
          <legend>Repeats</legend>
          <div className="flex gap-1" role="group" aria-label="Repeats">
            {([3, 5] as const).map((value) => (
              <Button
                key={value}
                type="button"
                size="sm"
                aria-pressed={settings.repeats === value}
                variant={settings.repeats === value ? "secondary" : "outline"}
                onClick={() => set({ repeats: value })}
              >
                {value}
              </Button>
            ))}
          </div>
        </fieldset>
        <label className="space-y-1 text-xs text-muted-foreground">
          Smallest gain worth having, in points
          <Input
            type="number"
            min={1}
            max={100}
            aria-label="Smallest gain worth having"
            className="w-24"
            disabled={running}
            value={settings.minGainPoints}
            onChange={(e) => {
              const value = Number(e.target.value);
              set({
                minGainPoints: Number.isFinite(value) ? Math.max(1, Math.min(100, value)) : 10,
              });
            }}
          />
        </label>
        <fieldset className="space-y-1 text-xs text-muted-foreground" disabled={running}>
          <legend>Stage</legend>
          <div className="flex gap-1" role="group" aria-label="Stage">
            <Button
              type="button"
              size="sm"
              aria-pressed={settings.stage === "dev"}
              variant={settings.stage === "dev" ? "secondary" : "outline"}
              onClick={() => set({ stage: "dev" })}
            >
              Dev
            </Button>
            <Button
              type="button"
              size="sm"
              aria-pressed={settings.stage === "holdout"}
              variant={settings.stage === "holdout" ? "secondary" : "outline"}
              disabled={!holdout.enabled}
              title={holdout.reason ?? undefined}
              onClick={() => set({ stage: "holdout" })}
            >
              Holdout
            </Button>
          </div>
          {holdout.reason ? <p>{holdout.reason}</p> : null}
          <p>Holdout looked at {timesLabel(holdout.looks)}</p>
          {holdout.earlierLooks > 0 ? (
            <p>Earlier versions of these cases: {timesLabel(holdout.earlierLooks)}</p>
          ) : null}
        </fieldset>
      </div>
      {floorNearGain ? (
        <p className="text-xs text-muted-foreground">
          The last noise floor ({formatPoints(latestFloor, false)}) is close to your smallest gain.
          5 repeats give a firmer answer.
        </p>
      ) : null}

      <p className="text-sm" data-testid="eval-budget-line">
        {budget.line}
      </p>
      {splitNote ? (
        <p className="text-xs text-muted-foreground" data-testid="eval-split-note">
          {splitNote}
        </p>
      ) : null}
      <label className="flex items-start gap-2 text-sm">
        <Checkbox
          aria-label="I read every case"
          checked={settings.acknowledged}
          disabled={running}
          onCheckedChange={(checked) => set({ acknowledged: checked === true })}
        />
        I read every case
      </label>
      {confirmLarge ? (
        <div role="alert" className="space-y-2 rounded-md border border-warning/40 p-3 text-sm">
          <p>
            This run makes {callsText} on your Claude subscription. It may use a large share of your
            usage limit.
          </p>
          <div className="flex gap-2">
            <Button size="sm" disabled={starting || blocker !== null} onClick={start}>
              Start {callsText}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setConfirmLarge(false)}>
              Go back
            </Button>
          </div>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={startBlocked ? "outline" : "default"}
          disabled={startBlocked || starting}
          onClick={start}
        >
          {starting ? <Spinner className="size-3.5" /> : null}
          Start
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={!running || !activeRun}
          onClick={() => activeRun && onCancel(activeRun.runId)}
        >
          Cancel
        </Button>
        {blocker ? (
          <span className="text-xs text-muted-foreground" data-testid="eval-start-blocker">
            {blocker}
          </span>
        ) : null}
      </div>
      {refusal ? (
        <div role="alert" className="space-y-1 text-sm text-destructive-foreground">
          <p>The run was refused. {refusalLabel(refusal.reason)}</p>
          {refusal.detail ? <p data-testid="eval-refusal-detail">{refusal.detail}</p> : null}
        </div>
      ) : null}
      {activeRun ? <SkillEvalProgress run={activeRun} /> : null}
    </section>
  );
}

function SkillEvalProgress({ run }: { run: SkillEvalRunRecord }) {
  const progress = runCallProgress(run);
  const holdout = run.config.stage === "holdout";
  return (
    <div className="space-y-2 rounded-md border p-3" aria-label="Run progress">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Badge variant={run.status === "running" ? "info" : "outline"}>
          {runStopLabel(run) ?? runStatusLabel(run.status)}
        </Badge>
        <span data-testid="eval-progress-run">
          {holdout ? "Holdout" : "Dev"} run started {runStartLabel(run.startedAt)} · {progress.done}{" "}
          of {progress.total} calls finished
          {progress.running > 0 ? ` · ${progress.running} running` : ""}
          {progress.notRun > 0 ? ` · ${progress.notRun} did not run` : ""}
        </span>
        <span className="text-muted-foreground">
          Budget {run.budget.used} of {run.budget.cap} calls used
        </span>
        {run.status === "running" ? <Spinner className="size-3.5" /> : null}
      </div>
      {run.refusal ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {refusalLabel(run.refusal.reason)}
          {run.refusal.detail ? ` ${run.refusal.detail}` : ""}
        </p>
      ) : null}
      {holdout ? (
        <SkillEvalAggregateProgress run={run} />
      ) : (
        <SkillEvalProgressGrid cells={run.cells} />
      )}
    </div>
  );
}

/**
 * Holdout progress shows totals only, never a per-case outcome (AC-07). The
 * server sends no graded cell until the run ends, so the fail totals appear
 * only for a run that ran to the end.
 */
function SkillEvalAggregateProgress({ run }: { run: SkillEvalRunRecord }) {
  const progress = runCallProgress(run);
  const counts = failCounts(run.cells);
  const share = progress.total === 0 ? 0 : progress.done / progress.total;
  return (
    <div className="space-y-1" data-testid="eval-holdout-progress">
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-info/60" style={{ width: `${Math.round(share * 100)}%` }} />
      </div>
      <p className="text-2xs text-muted-foreground">
        Holdout shows totals only.{" "}
        {run.status === "running"
          ? "Outcomes appear when the run ends."
          : runStopLabel(run) !== null
            ? "The run did not finish, so its outcomes stay hidden."
            : `${FAIL_COLUMNS.map((column) => `${failColumnLabel(column)} ${counts[column]}`).join(", ")}.`}
      </p>
    </div>
  );
}

function SkillEvalProgressGrid({ cells }: { cells: ReadonlyArray<SkillEvalCell> }) {
  const rows = progressRows(cells);
  return (
    <div className="max-h-72 overflow-auto" data-testid="eval-progress-grid">
      <table className="text-2xs">
        <tbody>
          {rows.map((row) => (
            <tr key={row.caseId}>
              <th className="whitespace-nowrap pe-2 text-start font-mono font-normal text-muted-foreground">
                {row.caseId}
              </th>
              {row.arms.map((entry) => (
                <td key={entry.arm} className="pe-3">
                  <span
                    className="flex gap-0.5"
                    aria-label={`${row.caseId} ${armLabel(entry.arm)}`}
                  >
                    {entry.cells.map((cell) => (
                      <span
                        key={cell.repeat}
                        role="img"
                        aria-label={`${armLabel(cell.arm)} repeat ${cell.repeat + 1}: ${outcomeLabel(cell.outcome)}`}
                        className={`inline-block size-2.5 rounded-xs ${OUTCOME_CLASS[cell.outcome]}`}
                      />
                    ))}
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-1 text-2xs text-muted-foreground">
        Columns: with skill, without skill, control. One square per repeat.
      </p>
    </div>
  );
}
