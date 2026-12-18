/** The Results section of the Evals view: verdict, numbers, interval plot, per-case tallies and trade-offs. */
import type {
  SkillEvalRun,
  SkillEvalRunSummary,
  SkillEvalVerdict,
} from "@specweave-studio/contracts";
import { Badge } from "../ui/badge";
import { SkillEvalTableScroll } from "./SkillEvalTableScroll";
import {
  devResultNotes,
  devResultSentence,
  failColumnLabel,
  FAIL_COLUMNS,
  failCounts,
  formatInterval,
  formatPoints,
  formatRate,
  intervalMarks,
  intervalPlotGeometry,
  isDevResult,
  runCallProgress,
  runStartLabel,
  runStatusLabel,
  runStopLabel,
  tallyText,
  timesLabel,
  tradeOffRows,
  verdictLabel,
  verdictSentence,
} from "./SkillEvalsPanel.logic";

const VERDICT_TONE: Record<SkillEvalVerdict | "none", string> = {
  helps: "border-success/40 bg-success/8 text-success-foreground",
  hurts: "border-destructive/40 bg-destructive/8 text-destructive-foreground",
  saturated: "border-info/40 bg-info/8 text-info-foreground",
  "cannot-tell": "border-border bg-muted/40 text-foreground",
  none: "border-border bg-muted/40 text-foreground",
};

export function SkillEvalResults({
  runs,
  selectedRunId,
  onSelectRun,
}: {
  runs: ReadonlyArray<SkillEvalRun>;
  selectedRunId: string | null;
  onSelectRun: (runId: string) => void;
}) {
  const run = runs.find((candidate) => candidate.runId === selectedRunId) ?? runs[0];
  return (
    <section className="space-y-3" aria-label="Results">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Results</h3>
        {runs.length > 1 && run ? (
          <select
            aria-label="Run"
            className="max-w-full rounded-md border bg-background p-1.5 text-xs"
            value={run.runId}
            onChange={(e) => onSelectRun(e.target.value)}
          >
            {runs.map((candidate) => (
              <option key={candidate.runId} value={candidate.runId}>
                {runStartLabel(candidate.startedAt)} ·{" "}
                {candidate.config.stage === "holdout" ? "Holdout" : "Dev"} ·{" "}
                {runStopLabel(candidate) ?? runStatusLabel(candidate.status)}
              </option>
            ))}
          </select>
        ) : null}
      </div>
      {!run ? (
        <p className="text-muted-foreground">No runs yet. Results appear here after a run.</p>
      ) : run.status === "running" ? (
        <p className="text-muted-foreground">Results appear when enough calls finish.</p>
      ) : run.summary === null ? (
        runStopLabel(run) !== null ? (
          <SkillEvalIncomplete run={run} />
        ) : (
          <p className="text-muted-foreground">
            {runStatusLabel(run.status)}. This run has no results.
          </p>
        )
      ) : (
        <SkillEvalRunResults run={run} summary={run.summary} />
      )}
    </section>
  );
}

/**
 * A run that stopped before the end: its status, the calls that did not run
 * and no verdict, whatever the partial numbers say (AC-04, AC-06).
 */
export function SkillEvalIncomplete({ run }: { run: SkillEvalRun }) {
  const progress = runCallProgress(run);
  return (
    <div
      className="space-y-1 rounded-md border border-warning/40 bg-warning/8 p-3"
      data-testid="eval-run-incomplete"
    >
      <p className="text-base font-semibold">{runStopLabel(run) ?? runStatusLabel(run.status)}</p>
      {progress.notRun > 0 ? (
        <p className="text-sm">
          {progress.notRun} of {progress.total} {progress.total === 1 ? "call" : "calls"} did not
          run.
        </p>
      ) : null}
      <p className="text-sm">No verdict: the run did not finish.</p>
    </div>
  );
}

export function SkillEvalRunResults({
  run,
  summary,
}: {
  run: SkillEvalRun;
  summary: SkillEvalRunSummary;
}) {
  const holdout = run.config.stage === "holdout";
  const devResult = isDevResult(run, summary);
  const tone = VERDICT_TONE[devResult ? "none" : (summary.verdict ?? "none")];
  const counts = failCounts(run.cells);
  const stopped = runStopLabel(run) !== null;
  return (
    <div className="space-y-4">
      {stopped ? (
        <SkillEvalIncomplete run={run} />
      ) : (
        <SkillEvalVerdictBanner
          summary={summary}
          holdout={holdout}
          devResult={devResult}
          tone={tone}
        />
      )}
      <SkillEvalNumbers summary={summary} />

      <SkillEvalIntervalPlot summary={summary} />

      {holdout ? (
        <div className="space-y-1" data-testid="eval-holdout-aggregate">
          <p className="text-xs text-muted-foreground">
            Holdout results show totals only, so the holdout cases stay unseen.
          </p>
          <FailTotals counts={counts} />
        </div>
      ) : (
        <SkillEvalCaseTable run={run} summary={summary} />
      )}

      <SkillEvalTradeOffs summary={summary} />
    </div>
  );
}

/**
 * The verdict, or for a dev run of a split suite the dev result: the
 * difference and its interval with no verdict word, since the holdout run
 * gives the verdict.
 */
function SkillEvalVerdictBanner({
  summary,
  holdout,
  devResult,
  tone,
}: {
  summary: SkillEvalRunSummary;
  holdout: boolean;
  devResult: boolean;
  tone: string;
}) {
  // The dev line already points to the holdout; no reason repeats it or names a verdict.
  const reasons = devResult ? devResultNotes(summary) : summary.reasons;
  return (
    <div className={`space-y-1 rounded-md border p-3 ${tone}`} data-testid="eval-verdict">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-base font-semibold">
          {devResult ? "Dev result" : verdictLabel(summary.verdict)}
        </p>
        {summary.directional && !devResult ? <Badge variant="outline">Directional</Badge> : null}
        {summary.syntheticOnly ? <Badge variant="warning">Synthetic only</Badge> : null}
        <Badge variant="outline">{holdout ? "Holdout" : "Dev"}</Badge>
        <span className="text-xs">Holdout looked at {timesLabel(summary.holdoutLooks)}</span>
        {summary.earlierHoldoutLooks ? (
          <span className="text-xs">
            Earlier versions of these cases: {timesLabel(summary.earlierHoldoutLooks)}
          </span>
        ) : null}
      </div>
      <p className="text-sm">
        {devResult ? devResultSentence(summary) : verdictSentence(summary.verdict)}
      </p>
      {reasons.length > 0 ? (
        <ul className="list-disc ps-5 text-xs" aria-label="Verdict reasons">
          {reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function SkillEvalNumbers({ summary }: { summary: SkillEvalRunSummary }) {
  return (
    <p className="text-sm" data-testid="eval-numbers">
      With {formatRate(summary.passRate.with)} · Without {formatRate(summary.passRate.without)} ·
      Difference {formatPoints(summary.delta)} (
      {formatInterval(summary.intervalLow, summary.intervalHigh)}) · {summary.groups}{" "}
      {summary.groups === 1 ? "group" : "groups"} · Measured noise floor{" "}
      {formatPoints(summary.measuredFloor, false)} · Control difference{" "}
      {formatPoints(summary.controlDelta)} · Engaged {formatRate(summary.engagedRate)} · Excluded{" "}
      {formatRate(summary.excludedRate)} · Holdout looks {summary.holdoutLooks}
    </p>
  );
}

function FailTotals({ counts }: { counts: ReturnType<typeof failCounts> }) {
  return (
    <dl className="flex flex-wrap gap-3 text-xs">
      {FAIL_COLUMNS.map((column) => (
        <div key={column} className="flex gap-1">
          <dt className="text-muted-foreground">{failColumnLabel(column)}</dt>
          <dd>{counts[column]}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SkillEvalIntervalPlot({ summary }: { summary: SkillEvalRunSummary }) {
  const width = 360;
  const height = 56;
  const axis = 30;
  const plot = intervalPlotGeometry(summary, width);
  const floor = summary.measuredFloor;
  const marks =
    summary.intervalLow !== null && summary.intervalHigh !== null
      ? intervalMarks(plot, summary.intervalLow, summary.intervalHigh)
      : null;
  return (
    <figure className="space-y-1">
      <p className="text-xs" data-testid="eval-interval-values">
        Difference {formatPoints(summary.delta)},{" "}
        {formatInterval(summary.intervalLow, summary.intervalHigh)}
      </p>
      <svg
        role="img"
        aria-label={`Difference ${formatPoints(summary.delta)}, ${formatInterval(summary.intervalLow, summary.intervalHigh)}, noise floor ${formatPoints(floor, false)}`}
        viewBox={`0 0 ${width} ${height}`}
        className="w-full max-w-md text-foreground"
      >
        {floor !== null ? (
          <rect
            data-testid="eval-floor-band"
            x={plot.x(-floor)}
            y={axis - 12}
            width={Math.max(0, plot.x(floor) - plot.x(-floor))}
            height={24}
            className="fill-muted-foreground/15"
          />
        ) : null}
        <line
          x1={plot.x(plot.min)}
          x2={plot.x(plot.max)}
          y1={axis}
          y2={axis}
          className="stroke-border"
          strokeWidth={1}
        />
        <line
          data-testid="eval-zero-line"
          x1={plot.x(0)}
          x2={plot.x(0)}
          y1={axis - 16}
          y2={axis + 16}
          className="stroke-muted-foreground"
          strokeWidth={1}
          strokeDasharray="2 2"
        />
        {marks ? (
          <g data-testid="eval-interval" stroke="currentColor" strokeWidth={2}>
            <line x1={marks.x1} x2={marks.x2} y1={axis} y2={axis} />
            {/* Whiskers stand taller than the dot, so an interval at the edge stays visible. */}
            <line x1={marks.x1} x2={marks.x1} y1={axis - 9} y2={axis + 9} />
            <line x1={marks.x2} x2={marks.x2} y1={axis - 9} y2={axis + 9} />
          </g>
        ) : null}
        {summary.delta !== null ? (
          <circle
            cx={plot.x(summary.delta)}
            cy={axis}
            r={3.5}
            className="fill-background"
            stroke="currentColor"
            strokeWidth={2}
          />
        ) : null}
        <text x={plot.x(plot.min)} y={height - 2} className="fill-muted-foreground text-3xs">
          {Math.round(plot.min)}
        </text>
        <text
          x={plot.x(0)}
          y={height - 2}
          textAnchor="middle"
          className="fill-muted-foreground text-3xs"
        >
          0
        </text>
        <text
          x={plot.x(plot.max)}
          y={height - 2}
          textAnchor="end"
          className="fill-muted-foreground text-3xs"
        >
          +{Math.round(plot.max)}
        </text>
      </svg>
      <figcaption className="text-2xs text-muted-foreground">
        The dot is the difference in points. The whiskers mark its 95% interval. The shaded band is
        the measured noise floor.
      </figcaption>
    </figure>
  );
}

function SkillEvalCaseTable({ run, summary }: { run: SkillEvalRun; summary: SkillEvalRunSummary }) {
  if (summary.cases.length === 0)
    return <p className="text-xs text-muted-foreground">No per-case results for this run.</p>;
  const hasControl = summary.cases.some((c) => c.control !== null);
  return (
    <SkillEvalTableScroll>
      <table className="w-full text-left text-xs" aria-label="Per-case results">
        <thead className="bg-muted/40 text-muted-foreground">
          <tr>
            <th className="px-2 py-1.5 font-medium">Case</th>
            <th className="px-2 py-1.5 font-medium">With skill</th>
            <th className="px-2 py-1.5 font-medium">Without skill</th>
            {hasControl ? <th className="px-2 py-1.5 font-medium">Control</th> : null}
            <th className="px-2 py-1.5 font-medium">Difference</th>
            {FAIL_COLUMNS.map((column) => (
              <th key={column} className="px-2 py-1.5 font-medium">
                {failColumnLabel(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {summary.cases.map((result) => {
            const counts = failCounts(run.cells.filter((cell) => cell.caseId === result.caseId));
            return (
              <tr key={result.caseId} className="border-t">
                <td className="whitespace-nowrap px-2 py-1.5 font-mono">{result.caseId}</td>
                <td className="whitespace-nowrap px-2 py-1.5">{tallyText(result.with)}</td>
                <td className="whitespace-nowrap px-2 py-1.5">{tallyText(result.without)}</td>
                {hasControl ? (
                  <td className="whitespace-nowrap px-2 py-1.5">{tallyText(result.control)}</td>
                ) : null}
                <td className="whitespace-nowrap px-2 py-1.5">{formatPoints(result.difference)}</td>
                {FAIL_COLUMNS.map((column) => (
                  <td
                    key={column}
                    className={`px-2 py-1.5 ${counts[column] === 0 ? "text-muted-foreground" : ""}`}
                  >
                    {counts[column]}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </SkillEvalTableScroll>
  );
}

export function SkillEvalTradeOffs({ summary }: { summary: SkillEvalRunSummary }) {
  const rows = tradeOffRows(summary);
  return (
    <div className="space-y-1">
      <h4 className="text-xs font-medium">Trade-offs</h4>
      <SkillEvalTableScroll>
        <table className="w-full text-left text-xs" aria-label="Trade-offs">
          <thead className="bg-muted/40 text-muted-foreground">
            <tr>
              <th className="px-2 py-1.5 font-medium">Measure</th>
              <th className="px-2 py-1.5 font-medium">With skill</th>
              <th className="px-2 py-1.5 font-medium">Without skill</th>
              <th className="px-2 py-1.5 font-medium">Difference</th>
              <th className="px-2 py-1.5 font-medium">With / without</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.key}
                data-testid={`eval-tradeoff-${row.key}`}
                data-inside-noise={row.insideNoise ? "true" : undefined}
                className={`border-t ${row.insideNoise ? "text-muted-foreground opacity-60" : ""}`}
              >
                <td className="px-2 py-1.5">
                  {row.label}
                  {row.target ? (
                    <Badge variant="outline" size="sm" className="ms-1.5">
                      Target
                    </Badge>
                  ) : null}
                </td>
                <td className="whitespace-nowrap px-2 py-1.5">{row.with}</td>
                <td className="whitespace-nowrap px-2 py-1.5">{row.without}</td>
                <td className="whitespace-nowrap px-2 py-1.5">
                  {row.difference}
                  {row.insideNoise ? <span className="ms-1.5 italic">inside noise</span> : null}
                </td>
                <td className="whitespace-nowrap px-2 py-1.5">{row.ratio}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </SkillEvalTableScroll>
    </div>
  );
}
