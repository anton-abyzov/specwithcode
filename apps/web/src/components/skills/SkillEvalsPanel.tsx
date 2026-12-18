/**
 * The skill sheet's Evals view (increment 1928): does this skill beat the
 * bare model on a fixed set of cases. Sections: Cases, Grader, Run, Results.
 */
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ModelSelection,
  type ProjectSkillRow,
  type SkillEvalCase,
  type SkillEvalRefusal,
  type SkillEvalRun,
  type SkillEvalRunConfig,
  type SkillEvalSkillRef,
  type SkillEvalsReadResult,
  type SkillEvalsSaveCasesResult,
  type SkillEvalsStartResult,
} from "@specweave-studio/contracts";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { projectWorkspace } from "../../studio/projectWorkspace";
import { skillActionErrorText } from "../settings/ProjectSkillActions.logic";
import { useSkillControls } from "../settings/ProjectSkillControls";
import { useProviderEntries } from "../studio/shell/ModelBadge";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { SkillEvalCases, type SkillEvalSaveState } from "./SkillEvalCases";
import { SkillEvalGrader } from "./SkillEvalGrader";
import { SkillEvalResults } from "./SkillEvalResults";
import { SkillEvalRunSection, type SkillEvalRunSettings } from "./SkillEvalRun";
import {
  budgetPlan,
  casesKey,
  evalRunAgents,
  evalsPathLabel,
  holdoutGate,
  latestDevFloor,
  mergeLiveRuns,
  nextCaseId,
  sameSkill,
  startBlocker,
} from "./SkillEvalsPanel.logic";

export interface SkillEvalsActions {
  readonly save: (
    cases: ReadonlyArray<SkillEvalCase>,
    confirm: boolean,
    expectedDigest?: string,
  ) => Promise<SkillEvalsSaveCasesResult>;
  readonly draft: (
    count: number,
    modelSelection: ModelSelection,
  ) => Promise<ReadonlyArray<SkillEvalCase>>;
  readonly start: (
    config: SkillEvalRunConfig,
    caseSetDigest: string,
  ) => Promise<SkillEvalsStartResult>;
  readonly cancel: (runId: string) => Promise<boolean>;
}

export function SkillEvalsPanel({ row }: { row: ProjectSkillRow }) {
  const controls = useSkillControls();
  if (!controls)
    return <p className="text-muted-foreground">Evals are available from a project's skills.</p>;
  const ref: SkillEvalSkillRef = {
    projectId: controls.projectId,
    skill: row.name,
    ...(controls.cwd ? { cwd: controls.cwd } : {}),
    ...(controls.threadId ? { threadId: controls.threadId } : {}),
    ...(controls.userLevel ? { userLevel: true } : {}),
  };
  return (
    <ConnectedSkillEvalsPanel
      key={`${controls.environmentId}:${ref.projectId}:${ref.cwd ?? ""}:${ref.userLevel ?? false}:${ref.skill}`}
      environmentId={controls.environmentId}
      skillRef={ref}
    />
  );
}

function ConnectedSkillEvalsPanel({
  environmentId,
  skillRef,
}: {
  environmentId: EnvironmentId;
  skillRef: SkillEvalSkillRef;
}) {
  const canRead = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canWrite = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const query = useEnvironmentQuery(
    canRead ? projectWorkspace.skillEvals({ environmentId, input: skillRef }) : null,
  );
  const stream = useEnvironmentQuery(
    canRead
      ? projectWorkspace.skillEvalRuns({
          environmentId,
          input: { projectId: skillRef.projectId },
        })
      : null,
  );
  const [live, setLive] = useState<ReadonlyMap<string, SkillEvalRun>>(new Map());
  const refresh = query.refresh;
  useEffect(() => {
    const run = stream.data?.run;
    if (!run || !sameSkill(run.skill, skillRef)) return;
    setLive((current) => new Map(current).set(run.runId, run));
    // Any status but running is final, including ones added after this build.
    if (run.status !== "running") refresh();
  }, [stream.data, refresh]);

  const saveCommand = useAtomCommand(projectWorkspace.skillEvalsSaveCases, {
    reportFailure: false,
  });
  const draftCommand = useAtomCommand(projectWorkspace.skillEvalsDraftCases, {
    reportFailure: false,
  });
  const startCommand = useAtomCommand(projectWorkspace.skillEvalsStart, { reportFailure: false });
  const cancelCommand = useAtomCommand(projectWorkspace.skillEvalsCancel, {
    reportFailure: false,
  });
  const actions = useMemo<SkillEvalsActions>(() => {
    const unwrap = <A,>(result: { _tag: string; value?: A }): A => {
      if (result._tag === "Success") return result.value as A;
      throw new Error(skillActionErrorText(squashAtomCommandFailure(result as never)));
    };
    return {
      save: async (cases, confirm, expectedDigest) =>
        unwrap(
          await saveCommand({
            environmentId,
            input: {
              ...skillRef,
              cases: [...cases],
              confirm,
              ...(expectedDigest ? { expectedDigest } : {}),
            },
          }),
        ),
      draft: async (count, modelSelection) =>
        unwrap(await draftCommand({ environmentId, input: { ...skillRef, count, modelSelection } }))
          .cases,
      start: async (config, caseSetDigest) =>
        unwrap(
          await startCommand({ environmentId, input: { ...skillRef, config, caseSetDigest } }),
        ),
      cancel: async (runId) =>
        unwrap(await cancelCommand({ environmentId, input: { runId } })).cancelled,
    };
  }, [saveCommand, draftCommand, startCommand, cancelCommand, environmentId, skillRef]);

  const entries = useProviderEntries(environmentId);
  // Subscription Claude instances only, with no model billed per token; the server refuses the rest.
  const agents = useMemo(() => evalRunAgents(entries.values()), [entries]);

  return (
    <SkillEvalsView
      data={query.data}
      loading={query.isPending}
      loadError={query.error}
      onRetry={refresh}
      liveRuns={live}
      agents={agents}
      canRead={canRead}
      canWrite={canWrite}
      canOperate={canOperate}
      actions={actions}
      onChanged={refresh}
      projectFolder={skillRef.cwd}
    />
  );
}

const errorText = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback;

export function SkillEvalsView({
  data,
  loading,
  loadError,
  onRetry,
  liveRuns,
  agents,
  canRead,
  canWrite,
  canOperate,
  actions,
  onChanged,
  projectFolder,
}: {
  data: SkillEvalsReadResult | null;
  loading: boolean;
  loadError: string | null;
  onRetry: () => void;
  liveRuns: ReadonlyMap<string, SkillEvalRun>;
  /** Claude subscription instances ready on this machine; arms run on Claude only. */
  agents: readonly ProviderInstanceEntry[];
  canRead: boolean;
  canWrite: boolean;
  canOperate: boolean;
  actions: SkillEvalsActions;
  onChanged: () => void;
  /** The project folder (or worktree) the skill is read from, to show paths inside it. */
  projectFolder?: string | undefined;
}) {
  const [working, setWorking] = useState<ReadonlyArray<SkillEvalCase> | null>(null);
  const [save, setSave] = useState<SkillEvalSaveState>({
    busy: false,
    error: null,
    notice: null,
    preview: null,
  });
  const defaultAgent = agents.find((agent) => agent.isDefault) ?? agents[0];
  const [chosen, setChosen] = useState<ModelSelection | undefined>(undefined);
  const selection =
    chosen ??
    (defaultAgent && defaultAgent.models[0]
      ? { instanceId: defaultAgent.instanceId, model: defaultAgent.models[0].slug }
      : undefined);
  const [settings, setSettings] = useState<SkillEvalRunSettings>({
    repeats: 3,
    minGainPoints: 10,
    stage: "dev",
    acknowledged: false,
  });
  const [refusal, setRefusal] = useState<SkillEvalRefusal | null>(null);
  const [starting, setStarting] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);

  const stored = data?.caseSet.cases ?? [];
  const cases = working ?? stored;
  const unsaved = working !== null && casesKey(working) !== casesKey(stored);
  const runs = useMemo(() => mergeLiveRuns(data?.runs ?? [], liveRuns), [data?.runs, liveRuns]);
  const runningRun = runs.find((run) => run.status === "running") ?? null;
  // Run progress follows the run shown in Results, unless a run is in progress.
  const shownRun = runs.find((run) => run.runId === selectedRunId) ?? runs[0] ?? null;
  const activeRun = runningRun ?? shownRun;
  const running = runningRun !== null;
  const holdout = data
    ? holdoutGate(data.caseSet, runs)
    : { enabled: false, reason: null, looks: 0, earlierLooks: 0 };
  const stage = settings.stage === "holdout" && !holdout.enabled ? "dev" : settings.stage;
  // A run uses the saved cases only, so unsaved drafts do not count.
  const budget = budgetPlan(stored, settings.repeats, stage);
  const latestFloor = latestDevFloor(runs, data?.caseSet.digest);
  const blocker = startBlocker({
    cases,
    saved: stored,
    unsaved,
    acknowledged: settings.acknowledged,
    canOperate,
    hasModel: selection !== undefined,
    running,
    holdout,
    stage,
  });
  const selectedAgent = agents.find((agent) => agent.instanceId === selection?.instanceId);
  const draftModelLabel = selection
    ? `${selectedAgent?.displayName ?? "Claude"}, ${selection.model}`
    : null;
  const draftBlocker = !canOperate
    ? "You do not have permission to run agents on this machine."
    : !selection
      ? "Choose a model under Run with to draft cases."
      : null;

  const edit = useCallback((next: ReadonlyArray<SkillEvalCase>) => {
    setWorking(next);
    setSave((current) => ({ ...current, preview: null, notice: null, error: null }));
    setSettings((current) => ({ ...current, acknowledged: false }));
  }, []);

  if (!canRead)
    return (
      <p className="text-muted-foreground">
        You do not have permission to read files on this machine.
      </p>
    );
  if (!data)
    return loadError ? (
      <div role="alert" className="space-y-2 text-destructive-foreground">
        <p>{loadError}</p>
        <Button size="xs" variant="outline" onClick={onRetry}>
          Retry reading evals
        </Button>
      </div>
    ) : (
      <p className="flex gap-2 text-muted-foreground">
        <Spinner className="size-4" />
        {loading ? "Reading evals…" : "Evals are not loaded yet."}
      </p>
    );

  const draft = async (count: number): Promise<string | null> => {
    if (!selection) return "Choose a model under Run with to draft cases.";
    try {
      const drafted = await actions.draft(count, selection);
      if (drafted.length === 0) return "The model drafted no usable cases. Try again.";
      const next = [...cases];
      for (const c of drafted) {
        const id = next.some((other) => other.id === c.id) ? nextCaseId(next) : c.id;
        next.push({ ...c, id, verified: false });
      }
      edit(next);
      return null;
    } catch (error) {
      return errorText(error, "The model could not draft cases.");
    }
  };

  const previewSave = async () => {
    setSave({ busy: true, error: null, notice: null, preview: null });
    try {
      const preview = await actions.save(cases, false);
      setSave({ busy: false, error: null, notice: null, preview });
    } catch (error) {
      setSave({
        busy: false,
        error: errorText(error, "The change could not be previewed."),
        notice: null,
        preview: null,
      });
    }
  };

  const confirmSave = async () => {
    const preview = save.preview;
    setSave((current) => ({ ...current, busy: true, error: null }));
    try {
      const result = await actions.save(cases, true, preview?.caseSet.digest);
      if (!result.saved) throw new Error("The cases were not saved.");
      setWorking(null);
      setSave({
        busy: false,
        error: null,
        notice: result.targetPath
          ? `Cases saved to ${evalsPathLabel(result.targetPath, projectFolder)}.`
          : "Cases saved.",
        preview: null,
      });
      onChanged();
    } catch (error) {
      setSave({
        busy: false,
        error: errorText(error, "The cases could not be saved."),
        notice: null,
        preview: null,
      });
    }
  };

  const startRun = async () => {
    if (!selection) return;
    setStarting(true);
    setRefusal(null);
    setRunError(null);
    try {
      const result = await actions.start(
        {
          repeats: settings.repeats,
          minGainPoints: settings.minGainPoints,
          modelSelection: selection,
          stage,
          acknowledgedCases: settings.acknowledged,
        },
        data.caseSet.digest,
      );
      if (result.status === "refused") setRefusal(result.refusal);
      else setSelectedRunId(result.runId);
      onChanged();
    } catch (error) {
      setRunError(errorText(error, "The run could not start."));
    } finally {
      setStarting(false);
    }
  };

  const cancelRun = async (runId: string) => {
    setRunError(null);
    try {
      const cancelled = await actions.cancel(runId);
      if (!cancelled) setRunError("The run had already stopped.");
    } catch (error) {
      setRunError(errorText(error, "The run could not be cancelled."));
    }
  };

  return (
    <div className="space-y-8" data-testid="skill-evals-panel">
      <p className="text-sm text-muted-foreground">
        Measure whether this skill beats the bare model. Each case runs with the skill, without it,
        and a second time without it to measure the noise.
      </p>
      <SkillEvalCases
        cases={cases}
        caseSet={data.caseSet}
        unsaved={unsaved}
        canWrite={canWrite}
        canDraft={canOperate}
        draftBlocker={draftBlocker}
        draftModelLabel={draftModelLabel}
        save={save}
        projectFolder={projectFolder}
        onChange={edit}
        onDraft={draft}
        onPreviewSave={() => void previewSave()}
        onConfirmSave={() => void confirmSave()}
        onCancelSave={() => setSave((current) => ({ ...current, preview: null }))}
        onDiscard={() => {
          setWorking(null);
          setSave({ busy: false, error: null, notice: null, preview: null });
        }}
      />
      <SkillEvalGrader cases={cases} />
      <div className="space-y-2">
        <SkillEvalRunSection
          agents={agents}
          selection={selection}
          onSelection={setChosen}
          settings={{ ...settings, stage }}
          onSettings={setSettings}
          holdout={holdout}
          budget={budget}
          blocker={blocker}
          latestFloor={latestFloor}
          activeRun={activeRun}
          refusal={refusal}
          starting={starting}
          onStart={() => void startRun()}
          onCancel={(runId) => void cancelRun(runId)}
        />
        {runError ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            {runError}
          </p>
        ) : null}
      </div>
      <SkillEvalResults runs={runs} selectedRunId={selectedRunId} onSelectRun={setSelectedRunId} />
    </div>
  );
}
