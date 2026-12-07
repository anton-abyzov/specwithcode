import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import type { EnvironmentProject } from "@specweave-studio/client-runtime/state/shell";
import type {
  EnvironmentId,
  ModelSelection,
  ProjectEnvironmentEntryRef,
  ProjectWorkerMachine,
  ProjectWorkspaceReadResult,
  ThreadId,
} from "@specweave-studio/contracts";
import {
  PERSONAL_ASSISTANT_LABEL,
  ProjectEnvironmentEntryRef as ProjectEnvironmentEntryRefSchema,
  projectAssistantAccess,
  providerEnforcesNoShell,
  projectWorkerMachineOrder,
  PROJECT_GOAL_MAX_LENGTH,
  PROJECT_INSTRUCTIONS_MAX_LENGTH,
  personalAssistantDisplayName,
  projectDisplayTitle,
} from "@specweave-studio/contracts";
import { squashAtomCommandFailure } from "@specweave-studio/client-runtime/state/runtime";
import * as Schema from "effect/Schema";
import { resolveCoordinatorModelSelection } from "@specweave-studio/shared/coordinatorDefault";
import {
  projectThreadModel,
  resolveProjectSettings,
} from "@specweave-studio/shared/projectSettings";
import { useEnvironment } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { AssistantReachControl } from "./AssistantReachControl";
import { useAtomCommand } from "../../state/use-atom-command";
import { Dialog, DialogPopup, DialogTitle, DialogDescription } from "../ui/dialog";
import { COORDINATOR_RECOMMENDED_TRAITS } from "../../studio/shellModel";
import { paneWords } from "../../studio/assistantTerms";
import { useStudioFleet } from "../../studio/fleet";
import { workerMachineChoices, workerMachinesPatch } from "../../studio/fleetWorkers";
import { ProjectWorkerMachines } from "./ProjectWorkerMachines";
import { useMachineNicknames } from "../../studio/machineNickname";
import { ProjectModels } from "./ProjectModels";
import { ProjectMemory } from "./ProjectMemory";
import { ProjectKnowledge } from "./ProjectKnowledge";
import { ProjectUsage } from "./ProjectUsage";
import { ProjectRoutines } from "./ProjectRoutines";
import {
  FolderIcon,
  PlugIcon,
  Settings2Icon,
  NotebookPenIcon,
  ChartNoAxesCombinedIcon,
  Clock3Icon,
} from "lucide-react";
import { ProjectFolderChange } from "./ProjectFolderChange";
import { ProjectFolderDetach } from "./ProjectFolderDetach";
import { supportsFolderlessProjects } from "../../studio/folderlessProjects";
import { ProjectSpecweaveSetting } from "./ProjectSpecweaveSetting";
import { useProjectDeletionWorktrees } from "./ProjectDeletionWorktrees";
import { ProjectThreadsDeletion } from "./ProjectThreadsDeletion";
import { ProjectEnvironment } from "./ProjectEnvironment";
import { AssistantServices } from "./AssistantServices";
import { ProjectConnections } from "./ProjectConnections";
import { useProjectIconEditor } from "./ProjectIconEditor";
import { ProjectFavicon } from "../ProjectFavicon";
import { CharacterCount } from "../ui/character-count";
import { FoldedSettingsSection } from "../settings/FoldedSettingsSection";
import { ModelTracksSettings } from "../settings/ModelTracksSettings";
import { ProviderLimitSettings } from "../settings/ProviderLimitSettings";
import { SettingsGroup } from "../settings/SettingsGroup";
import { AdversarialReviewSettings } from "../settings/AdversarialReviewSettings";
import { AdvisorSettings } from "../settings/AdvisorSettings";
import { RecommendedModelProviders } from "../settings/RecommendedModelProviders";
import { ThreadModelModeSetting } from "../settings/ThreadModelModeSetting";
import { SettingsScopeProvider } from "../settings/SettingsScopeContext";
import { SettingsSection } from "../settings/settingsLayout";
import { ProjectOverrides } from "../settings/ProjectOverrides";
import {
  UseWorktreesSetting,
  WithProjectWorktreesSwitch,
} from "../settings/ProjectDefaultsSettings";
import { ProjectSettingsSearch } from "./ProjectSettingsSearch";
import {
  findProjectSettingsAnchor,
  PROJECT_SETTINGS_SEARCH_ROWS,
  projectSettingsTabs,
  type ProjectSettingsTab,
} from "./projectSettingsSearch.logic";

export type { ProjectSettingsTab };
const tabIcons = {
  general: Settings2Icon,
  memory: NotebookPenIcon,
  services: PlugIcon,
  environment: FolderIcon,
  usage: ChartNoAxesCombinedIcon,
  routines: Clock3Icon,
};
/** Arrow keys, Home and End move between sections; selection follows focus. */
function moveTabFocus(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
  if (step === undefined && event.key !== "Home" && event.key !== "End") return;
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-tab]")];
  const current = items.indexOf(document.activeElement as HTMLButtonElement);
  if (current === -1) return;
  event.preventDefault();
  const next =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : (current + step! + items.length) % items.length;
  items[next]?.focus();
  items[next]?.click();
}
/** Scrolls a search result's row into view and pulses it, waiting for lazy tabs to render. */
function useSettingsRowJump(body: RefObject<HTMLElement | null>, tab: ProjectSettingsTab) {
  const [rowId, setRowId] = useState<string | null>(null);
  useEffect(() => {
    const row = PROJECT_SETTINGS_SEARCH_ROWS.find((candidate) => candidate.id === rowId);
    if (!row || row.tab !== tab) return;
    let frame = 0;
    let tries = 0;
    const attempt = () => {
      const target = body.current ? findProjectSettingsAnchor(body.current, row) : null;
      if (!target) {
        if (++tries < 120) frame = requestAnimationFrame(attempt);
        else setRowId(null);
        return;
      }
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      target.scrollIntoView?.({ block: "center", behavior: reduced ? "auto" : "smooth" });
      target.classList.remove("project-search-target-pulse");
      void target.offsetWidth;
      target.classList.add("project-search-target-pulse");
      setTimeout(() => target.classList.remove("project-search-target-pulse"), 1600);
      setRowId(null);
    };
    attempt();
    return () => cancelAnimationFrame(frame);
  }, [body, rowId, tab]);
  return setRowId;
}
// The usage limit rows edit this project's overrides only; there is no scope picker here.
const keepProjectScope = () => {};
const isEnvironmentEntryRef = Schema.is(ProjectEnvironmentEntryRefSchema);

export function ProjectWorkspaceSettings({
  project,
  coordinatorThreadModel = null,
  iconCheckouts,
  projectKey,
  snapshot,
  initialTab,
  initialRow = null,
  focusName = false,
  onClose,
  onSaved,
  onDeleted,
  onOpenThread,
  canOperate,
  accessNotice = "Read-only connection. Reconnect with permission to edit this project.",
}: {
  project: EnvironmentProject;
  /** The model the project's coordinator thread runs on, once it has one. */
  coordinatorThreadModel?: ModelSelection | null;
  /** Every checkout of this project; an icon change applies to all of them. */
  iconCheckouts?: readonly EnvironmentProject[];
  projectKey: string;
  snapshot: ProjectWorkspaceReadResult;
  initialTab: ProjectSettingsTab;
  /** A search result's row to scroll to and highlight once the tab renders. */
  initialRow?: string | null;
  /** Opened to rename: the name starts focused and selected, and Enter saves and closes. */
  focusName?: boolean;
  onClose: () => void;
  onSaved: () => void;
  onDeleted: () => void;
  /** `environmentId` names the machine holding the thread when it is not this copy's. */
  onOpenThread: (id: ThreadId, environmentId?: EnvironmentId) => void;
  canOperate: boolean;
  /** Why editing is off; defaults to a missing permission. */
  accessNotice?: string | undefined;
}) {
  const countId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState(initialTab);
  const bodyRef = useRef<HTMLDivElement>(null);
  const jumpToRow = useSettingsRowJump(bodyRef, tab);
  useEffect(() => {
    setTab(initialTab);
    if (initialRow) jumpToRow(initialRow);
  }, [initialRow, initialTab, jumpToRow]);
  const limitScope = useMemo(() => ({ project: projectKey }), [projectKey]);
  const projectTitle = projectDisplayTitle(project);
  const confirmationTitle =
    project.workspaceSettings?.kind === "personal"
      ? personalAssistantDisplayName(project.title)
      : project.title;
  const [title, setTitle] = useState(projectTitle);
  const [titleEdited, setTitleEdited] = useState(false);
  const ownsName =
    !project.workspaceSettings?.logicalProject ||
    project.workspaceSettings.coordinatorBinding?.state === "active";
  const personal = snapshot.settings.kind === "personal";
  // Persi calls its threads topics, and itself Persi where a project says the coordinator.
  const say = paneWords(personal);
  const [goal, setGoal] = useState(snapshot.settings.goal);
  const [instructions, setInstructions] = useState(snapshot.settings.instructions);
  const [coordinator, setCoordinator] = useState<ModelSelection | null>(
    snapshot.settings.coordinatorModelSelection,
  );
  const [environment, setEnvironment] = useState(
    snapshot.settings.environment ?? { additionalFolders: [], repositories: [] },
  );
  const [autoResume, setAutoResume] = useState(snapshot.settings.autoResume);
  const [assistantAccess, setAssistantAccess] = useState(projectAssistantAccess(snapshot.settings));
  const [sharedOrWork, setSharedOrWork] = useState(snapshot.settings.sharedOrWork === true);
  const [narrowConversations, setNarrowConversations] = useState(
    snapshot.settings.narrowConversations === true,
  );
  const [workerMachines, setWorkerMachines] = useState<ReadonlyArray<ProjectWorkerMachine>>(() =>
    projectWorkerMachineOrder(snapshot.settings, project.environmentId),
  );
  const fleet = useStudioFleet(project.environmentId);
  const nickname = useMachineNicknames();
  const machineChoices = workerMachineChoices(
    fleet.snapshot,
    project.environmentId,
    workerMachines,
    nickname,
  );
  const [baseRevision, setBaseRevision] = useState(snapshot.settings.revision);
  const [dirty, setDirty] = useState(false);
  const [environmentDraftDirty, setEnvironmentDraftDirty] = useState(false);
  // Folder access is sent only when it was edited, so saving the goal never re-checks it.
  const [environmentEdited, setEnvironmentEdited] = useState(false);
  const [connectionDirty, setConnectionDirty] = useState(false);
  const [environmentBusy, setEnvironmentBusy] = useState(false);
  const [memoryDirty, setMemoryDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A rejected save that named one folder or repository: shown beside that entry.
  const [environmentEntryError, setEnvironmentEntryError] = useState<{
    readonly entry: ProjectEnvironmentEntryRef;
    readonly message: string;
  } | null>(null);
  const [environmentFieldErrors, setEnvironmentFieldErrors] = useState(0);
  const [urlEditOpen, setUrlEditOpen] = useState(false);
  const [discards, setDiscards] = useState(0);
  const reportFieldErrors = useCallback((count: number, editOpen: boolean) => {
    setEnvironmentFieldErrors(count);
    setUrlEditOpen(editOpen);
  }, []);
  // A flagged entry blocks only a save that sends the environment; an
  // unapplied URL edit always blocks, or Save would drop it.
  const environmentBlocked = environmentFieldErrors > 0 && (environmentEdited || urlEditOpen);
  const [confirmation, setConfirmation] = useState("");
  const [closeWarning, setCloseWarning] = useState(false);
  const hostConfig = useEnvironment(project.environmentId)?.serverConfig;
  // The model new threads really start on: a saved project override wins over the
  // project's own field, so the picker shows it and an unchanged save keeps it.
  const effectiveWorker = hostConfig?.settings
    ? projectThreadModel(hostConfig.settings, project.id, project)
    : project.defaultModelSelection;
  const usesTracks =
    hostConfig?.settings !== undefined &&
    resolveProjectSettings(hostConfig.settings, project.id, project).settings.threadModelMode ===
      "tracks";
  const [workerEdit, setWorker] = useState<ModelSelection | null | undefined>(undefined);
  const worker = workerEdit === undefined ? (effectiveWorker ?? null) : workerEdit;
  // What the coordinator runs on while no override is saved, in the same order as the
  // project view, so both name the same model; shown so the picker is never blank.
  const inheritedCoordinator = resolveCoordinatorModelSelection({
    coordinatorThreadModel,
    projectDefault: worker,
    scopedDefault: hostConfig?.settings
      ? resolveProjectSettings(hostConfig.settings, project.id, project).settings
          .defaultModelSelection
      : null,
    providers: hostConfig?.providers,
  });
  const update = useAtomCommand(projectEnvironment.update);
  const remove = useAtomCommand(projectEnvironment.delete);
  const {
    load: loadWorktrees,
    reset: resetWorktrees,
    remove: removeWorktrees,
    section: worktreeSection,
    confirmed: confirmedWorktrees,
  } = useProjectDeletionWorktrees();
  // Reading worktree sizes walks their folders, so wait until deletion starts.
  const typeConfirmation = (value: string) => {
    if ((confirmation === "") !== (value === "")) {
      if (value === "") resetWorktrees();
      else void loadWorktrees({ environmentId: project.environmentId, projectId: project.id });
    }
    setConfirmation(value);
  };
  const disabled = !canOperate || busy || environmentBusy;
  const icon = useProjectIconEditor({
    project,
    ...(iconCheckouts ? { checkouts: iconCheckouts } : {}),
    disabled: !canOperate,
  });
  const change = <T,>(set: (v: T) => void, v: T) => {
    set(v);
    setDirty(true);
  };
  function failure(result: Parameters<typeof squashAtomCommandFailure>[0]) {
    const e = squashAtomCommandFailure(result);
    const entry =
      e && typeof e === "object" && "entry" in e && isEnvironmentEntryRef(e.entry)
        ? e.entry
        : undefined;
    if (entry !== undefined && e instanceof Error) {
      setEnvironmentEntryError({ entry, message: e.message });
      setTab("environment");
      setError("1 Environment entry needs attention. The reason is shown beside it.");
      return;
    }
    setError(
      e instanceof Error
        ? e.message
        : "Change rejected. Reload the project and try again; your draft is preserved.",
    );
  }
  async function save(): Promise<boolean> {
    if (disabled || environmentBlocked) return false;
    if (titleEdited && title.trim() !== projectTitle && !ownsName) {
      setError(
        personal
          ? "Rename Persi from the machine it runs on."
          : "Open the active coordinator to rename this project. This checkout does not own its name.",
      );
      return false;
    }
    setBusy(true);
    setError(null);
    setEnvironmentEntryError(null);
    const result = await update({
      environmentId: project.environmentId,
      input: {
        projectId: project.id,
        ...(titleEdited && ownsName ? { title: title.trim() } : {}),
        // Only a model the person picked here is sent, so saving another field
        // never rewrites the project's model or drops a saved override.
        ...(workerEdit === undefined ? {} : { defaultModelSelection: workerEdit }),
        workspaceSettings: {
          expectedRevision: baseRevision,
          goal,
          instructions,
          coordinatorModelSelection: coordinator,
          autoResume,
          // Sent only when changed, so a project keeps following the default until then.
          ...(assistantAccess === projectAssistantAccess(snapshot.settings) &&
          sharedOrWork === (snapshot.settings.sharedOrWork === true)
            ? {}
            : { assistantAccess, sharedOrWork }),
          ...(narrowConversations === (snapshot.settings.narrowConversations === true)
            ? {}
            : { narrowConversations }),
          ...(environmentEdited ? { environment } : {}),
          ...workerMachinesPatch(workerMachines),
        },
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      failure(result);
      return false;
    }
    setDirty(false);
    setWorker(undefined);
    setTitleEdited(false);
    setEnvironmentEdited(false);
    setBaseRevision(baseRevision + 1);
    onSaved();
    return true;
  }
  async function lifecycle(kind: "paused" | "archived") {
    if (disabled) return;
    setBusy(true);
    setError(null);
    const result = await update({
      environmentId: project.environmentId,
      input: {
        projectId: project.id,
        workspaceSettings: {
          expectedRevision: snapshot.settings.revision,
          [kind]: !snapshot.settings[kind],
        },
      },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      failure(result);
      return;
    }
    setBaseRevision(snapshot.settings.revision + 1);
    onSaved();
  }
  async function deleteProject() {
    if (disabled || confirmation !== confirmationTitle) return;
    setBusy(true);
    setError(null);
    const result = await remove({
      environmentId: project.environmentId,
      input: { projectId: project.id, force: true, confirmationTitle: project.title },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      failure(result);
      return;
    }
    const confirmed = confirmedWorktrees();
    if (confirmed !== null)
      void removeWorktrees(
        { environmentId: project.environmentId, projectId: project.id },
        confirmed,
      );
    onDeleted();
  }
  const tabs = projectSettingsTabs(personal);
  // A remembered or linked tab this project does not have.
  if (!tabs.includes(tab)) setTab("general");
  // Persi has no Use worktrees switch, so its Environment names none.
  const environmentPanel = (useWorktrees: boolean | null) => (
    <ProjectEnvironment
      useWorktrees={useWorktrees}
      onOpenGeneral={() => setTab("general")}
      project={project}
      projectKey={projectKey}
      kind={snapshot.settings.kind ?? "code"}
      value={environment}
      revision={baseRevision}
      dirty={dirty}
      navigationBlocked={
        disabled || dirty || memoryDirty || environmentDraftDirty || connectionDirty
      }
      disabled={disabled}
      admissionBlocked={snapshot.settings.paused || snapshot.settings.archived}
      onChange={(v) => {
        change(setEnvironment, v);
        setEnvironmentEdited(true);
        // The rejected entry is being edited; the next save checks it again.
        if (environmentEntryError) {
          setEnvironmentEntryError(null);
          setError(null);
        }
      }}
      onPrepared={(revision, value) => {
        setBaseRevision(revision);
        setEnvironment(value);
        setEnvironmentEdited(false);
        onSaved();
      }}
      onDraftChange={setEnvironmentDraftDirty}
      onBusyChange={setEnvironmentBusy}
      entryError={environmentEntryError}
      onFieldErrorsChange={reportFieldErrors}
      resetKey={discards}
    />
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !environmentBusy) {
          if (dirty || memoryDirty || environmentDraftDirty || connectionDirty)
            setCloseWarning(true);
          else onClose();
        }
      }}
    >
      <DialogPopup
        className="h-[min(800px,90dvh)] w-[min(1000px,calc(100vw-32px))] max-w-none overflow-hidden max-[760px]:h-[94dvh]"
        bottomStickOnMobile={false}
        {...(focusName && tab === "general" ? { initialFocus: nameInput } : {})}
      >
        <div className="project-surface project-settings-dialog">
          <header className="project-settings-heading">
            <DialogTitle className="text-lg font-semibold tracking-tight">
              {personal ? "Assistant settings" : "Project settings"}
            </DialogTitle>
            <DialogDescription className="project-settings-identity" title={projectTitle}>
              {projectTitle}
            </DialogDescription>
            {snapshot.settings.kind === "personal" ? (
              <p className="project-muted text-xs">{PERSONAL_ASSISTANT_LABEL}</p>
            ) : null}
          </header>
          <div className="project-settings-layout">
            <nav aria-label="Project settings sections" onKeyDown={moveTabFocus}>
              <ProjectSettingsSearch
                tabs={tabs}
                hasAdvisor={hostConfig?.environment?.capabilities.advisor === true}
                onPick={(result) => {
                  setTab(result.section);
                  if (result.kind === "row") jumpToRow(result.row.id);
                }}
              >
                {tabs.map((t) => {
                  const Icon = tabIcons[t];
                  return (
                    <button
                      type="button"
                      className="project-settings-nav-item"
                      key={t}
                      data-tab={t}
                      aria-current={tab === t ? "page" : undefined}
                      onClick={() => setTab(t)}
                    >
                      <Icon size={16} aria-hidden="true" />
                      <span>
                        {t[0]?.toUpperCase()}
                        {t.slice(1)}
                      </span>
                    </button>
                  );
                })}
              </ProjectSettingsSearch>
            </nav>
            <div className="project-settings-body" ref={bodyRef}>
              {!canOperate && <p className="project-notice">{accessNotice}</p>}
              {error && (
                <p className="project-notice" role="alert">
                  {error}
                </p>
              )}
              {tab === "general" && (
                <section className="project-settings-section">
                  <h2>General</h2>
                  <div className="project-name-field">
                    <label htmlFor="project-settings-name">Name and icon</label>
                    <div className="project-name-control">
                      {icon.iconPicker(
                        <button
                          type="button"
                          className="project-name-icon"
                          aria-label={`Change the icon for ${projectTitle}`}
                          disabled={icon.blocked !== null || !canOperate}
                        >
                          <ProjectFavicon project={project} className="size-5" />
                        </button>,
                        "Change icon",
                      )}
                      <input
                        ref={nameInput}
                        id="project-settings-name"
                        value={title}
                        disabled={disabled}
                        onFocus={(e) => {
                          if (focusName && !titleEdited) e.currentTarget.select();
                        }}
                        onKeyDown={(e) => {
                          if (!focusName || e.key !== "Enter" || e.nativeEvent.isComposing) return;
                          e.preventDefault();
                          if (!dirty || title.trim() === "") return;
                          void save().then((saved) => {
                            if (saved && !memoryDirty && !environmentDraftDirty && !connectionDirty)
                              onClose();
                          });
                        }}
                        onChange={(e) => {
                          setTitleEdited(true);
                          change(setTitle, e.target.value);
                        }}
                      />
                    </div>
                    {icon.blocked ? <p className="project-muted">{icon.blocked}</p> : null}
                  </div>
                  {/* Where it runs: each machine's optional folder, right under the name (1700).
                      Detach sits in this machine's row; only servers that keep projects with no
                      folder take it. */}
                  {snapshot.settings.kind !== "personal" ? (
                    <SettingsScopeProvider search={limitScope} onChange={keepProjectScope}>
                      <WithProjectWorktreesSwitch>
                        {(worktrees) => (
                          <ProjectFolderChange
                            project={project}
                            members={iconCheckouts}
                            disabled={disabled}
                            blockedReason={
                              dirty
                                ? "Save or discard your unsaved changes to change the folder."
                                : null
                            }
                            onChanged={onSaved}
                            useWorktrees={worktrees.on}
                            onUseWorktreesChange={worktrees.set}
                            startOpen={initialRow === "project-folder"}
                            detach={
                              project.workspaceRoot !== null &&
                              supportsFolderlessProjects(hostConfig) ? (
                                <ProjectFolderDetach
                                  project={project}
                                  disabled={disabled}
                                  blockedReason={
                                    dirty
                                      ? "Save or discard your unsaved changes to change the folder."
                                      : null
                                  }
                                  onDetached={onSaved}
                                />
                              ) : null
                            }
                          />
                        )}
                      </WithProjectWorktreesSwitch>
                    </SettingsScopeProvider>
                  ) : null}
                  {/* Where threads run, next to the folder; the same setting as Settings > Projects.
                      A project with no folder has no checkout to make worktrees of. */}
                  {snapshot.settings.kind !== "personal" && project.workspaceRoot !== null ? (
                    <SettingsScopeProvider search={limitScope} onChange={keepProjectScope}>
                      <SettingsSection
                        id="project-use-worktrees"
                        title="Workspace"
                        className="pt-3"
                      >
                        <UseWorktreesSetting onOpenRepositories={() => setTab("environment")} />
                      </SettingsSection>
                    </SettingsScopeProvider>
                  ) : null}
                  <label>
                    Goal
                    <textarea
                      rows={4}
                      maxLength={PROJECT_GOAL_MAX_LENGTH}
                      aria-describedby={`${countId}-goal`}
                      value={goal}
                      disabled={disabled}
                      onChange={(e) => change(setGoal, e.target.value)}
                      placeholder="The outcome this project is working toward."
                    />
                    <CharacterCount
                      id={`${countId}-goal`}
                      value={goal}
                      max={PROJECT_GOAL_MAX_LENGTH}
                    />
                  </label>
                  <ProjectModels
                    environmentId={project.environmentId}
                    label={personal ? "Persi's model" : "Coordinator model"}
                    title={personal ? "Persi's model" : "Coordinator model"}
                    coordinator
                    recommendedTraits={COORDINATOR_RECOMMENDED_TRAITS}
                    value={coordinator ?? inheritedCoordinator}
                    onChange={(v) => change(setCoordinator, v)}
                    disabled={disabled}
                  />
                  <p className="project-muted">
                    {coordinator
                      ? say("The coordinator runs on this model.")
                      : personal
                        ? "No override saved: Persi keeps the model it runs on now, and a new Persi starts on the recommended model for topics, then the Settings > Defaults model or, without either, this host's default (Opus 5.5 on a Claude subscription when it is signed in). Pick a model to pin it."
                        : "No override saved: an existing coordinator keeps its thread model, and a new one starts on the recommended model for threads, then the Settings > Defaults model or, without either, this host's default (Opus 5.5 on a Claude subscription when it is signed in). Pick a model to pin it."}
                  </p>
                  {/* One scope for the project's model rules: what new threads start on, then
                      the chain under it. */}
                  <SettingsScopeProvider search={limitScope} onChange={keepProjectScope}>
                    <ThreadModelModeSetting />
                    {usesTracks ? (
                      <>
                        <p className="project-muted">
                          {say(
                            "Threads the coordinator starts, including the ones a routine needs, start on the top model of their track and move down the list when it runs out. Daily is regular work, Complex the hardest work, Review the adversarial reviewer.",
                          )}
                        </p>
                        {/* One place for this project's models: the top of a track is where a
                            thread starts and the rest are its fallbacks. */}
                        <ModelTracksSettings sources={false} />
                        <SettingsSection
                          id="project-provider-limits"
                          title="When a limit hits"
                          className="pt-3"
                        >
                          <ProviderLimitSettings part="policy" />
                        </SettingsSection>
                        <FoldedSettingsSection
                          id="project-model-advanced"
                          title="Advanced"
                          summary="Custom fallback order, exclusions, spending, review depth"
                        >
                          <SettingsGroup>
                            <ProviderLimitSettings part="advanced" tracks />
                            <AdversarialReviewSettings part="depth" />
                          </SettingsGroup>
                        </FoldedSettingsSection>
                      </>
                    ) : (
                      <>
                        <ProjectModels
                          environmentId={project.environmentId}
                          label={say("Recommended model for threads")}
                          title={say("Model for new threads")}
                          value={worker}
                          onChange={(v) => change(setWorker, v)}
                          disabled={disabled}
                        />
                        <p className="project-muted">
                          {say(
                            "Threads the coordinator starts, including the ones a routine needs, run on this model, on whichever provider serving it has room.",
                          )}
                        </p>
                        {/* One chain under the models it guards: the same model elsewhere, then the
                        rules for another model, then recovery for a thread that stops anyway. */}
                        <SettingsSection
                          id="project-provider-limits"
                          title="When a model runs out"
                          className="pt-3"
                        >
                          <RecommendedModelProviders model={worker} />
                          <ProviderLimitSettings />
                        </SettingsSection>
                        <SettingsSection
                          id="project-adversarial-review"
                          title="Adversarial review"
                          className="pt-3"
                        >
                          <AdversarialReviewSettings />
                        </SettingsSection>
                      </>
                    )}
                    <AdvisorSettings id="project-advisor" className="pt-3" />
                  </SettingsScopeProvider>
                  <label className="project-checkbox">
                    <input
                      type="checkbox"
                      checked={autoResume}
                      disabled={disabled}
                      onChange={(e) => change(setAutoResume, e.target.checked)}
                    />
                    {personal
                      ? "Auto-continue Persi's topics when limits reset"
                      : "Auto-continue this project's threads when limits reset"}
                  </label>
                  <p className="project-muted">
                    {say(
                      "Threads stopped on a usage limit continue by themselves at the reset, including threads already waiting, unless you turned a thread's own auto-continue off. This never changes accounts or enables paid overage.",
                    )}
                  </p>
                  {personal ? null : (
                    <>
                      <label className="project-checkbox">
                        <input
                          type="checkbox"
                          checked={assistantAccess}
                          disabled={disabled}
                          onChange={(e) => change(setAssistantAccess, e.target.checked)}
                        />
                        Persi can read and send work here
                      </label>
                      <p className="project-muted">
                        Your personal assistant may list this project, read its threads to report
                        status and pass your requests to its coordinator. Off, it does neither. It
                        never gets this project's files, and work here runs under this project's own
                        permissions.
                      </p>
                      <label className="project-checkbox">
                        <input
                          type="checkbox"
                          checked={sharedOrWork}
                          disabled={disabled}
                          onChange={(e) => {
                            change(setSharedOrWork, e.target.checked);
                            // Other people's text lives in a shared project: Persi stays out
                            // until you turn it back on above.
                            if (e.target.checked) setAssistantAccess(false);
                          }}
                        />
                        Shared or work project
                      </label>
                      <p className="project-muted">
                        Mark a project you share with other people or that belongs to your employer.
                        Marking it turns Persi off here until you turn it on again.
                      </p>
                    </>
                  )}
                  <ProjectWorkerMachines
                    choices={machineChoices}
                    list={workerMachines}
                    disabled={disabled}
                    onChange={(list) => change(setWorkerMachines, list)}
                  />
                  {/* SpecWeave lives in the folder: offered once one is attached. */}
                  {snapshot.settings.kind !== "personal" && project.workspaceRoot !== null ? (
                    <ProjectSpecweaveSetting
                      project={project}
                      specweave={snapshot.specweave}
                      gitRepository={snapshot.gitRepository}
                      disabled={disabled || dirty}
                      onChanged={onSaved}
                    />
                  ) : null}
                  <div className="project-setting-row">
                    <div>
                      <h3>{snapshot.settings.paused ? "Resume project" : "Pause new work"}</h3>
                      <p className="project-muted">
                        {personal
                          ? "Blocks new work from Persi and its routines. Running native turns retain their existing controls."
                          : "Blocks new coordinator and routine dispatch. Running native turns retain their existing controls."}
                      </p>
                    </div>
                    <button
                      className="project-control"
                      disabled={disabled || dirty}
                      onClick={() => void lifecycle("paused")}
                    >
                      {snapshot.settings.paused ? "Resume" : "Pause"}
                    </button>
                  </div>
                  <div className="project-setting-row">
                    <div>
                      <h3>
                        {snapshot.settings.archived ? "Unarchive project" : "Archive project"}
                      </h3>
                      <p className="project-muted">
                        {say(
                          "Stops admission of new work; history remains available. Running threads are preserved.",
                        )}
                      </p>
                    </div>
                    <button
                      className="project-control"
                      disabled={disabled || dirty}
                      onClick={() => void lifecycle("archived")}
                    >
                      {snapshot.settings.archived ? "Unarchive" : "Archive"}
                    </button>
                  </div>
                  <div className="mt-6">
                    <ProjectOverrides checkouts={iconCheckouts ?? [project]} />
                  </div>
                  <section className="project-danger-zone">
                    <h3>Danger zone</h3>
                    <ProjectThreadsDeletion project={project} disabled={disabled} />
                    <h4>Delete project</h4>
                    <p>
                      {personal
                        ? "Permanently delete Persi and all of its topics. This cannot be undone."
                        : "Permanently delete this project and all of its threads. This cannot be undone."}
                    </p>
                    <p className="project-muted">
                      Project memory, plans, and routines are removed. Your project folder and Git
                      branches stay intact. Active work must stop first.
                    </p>
                    <label>
                      Type {confirmationTitle} to confirm
                      <input
                        aria-label="Confirm project deletion"
                        autoComplete="off"
                        value={confirmation}
                        onChange={(e) => typeConfirmation(e.target.value)}
                        disabled={disabled}
                      />
                    </label>
                    {worktreeSection}
                    <button
                      className="project-control project-danger"
                      disabled={
                        disabled ||
                        dirty ||
                        memoryDirty ||
                        environmentDraftDirty ||
                        connectionDirty ||
                        confirmation !== confirmationTitle
                      }
                      onClick={() => void deleteProject()}
                    >
                      {personal ? "Delete Persi and topics" : "Delete project and threads"}
                    </button>
                  </section>
                </section>
              )}
              <div hidden={tab !== "memory"}>
                <section className="project-settings-section">
                  <h2>Project instructions</h2>
                  <p className="project-muted">
                    {personal
                      ? "Standing context supplied to Persi. Native topic histories and compaction stay with each provider."
                      : "Standing context supplied to coordinator turns. Native thread histories and compaction stay with each provider."}
                  </p>
                  <textarea
                    aria-label="Project instructions"
                    rows={6}
                    maxLength={PROJECT_INSTRUCTIONS_MAX_LENGTH}
                    aria-describedby={`${countId}-instructions`}
                    value={instructions}
                    disabled={disabled}
                    onChange={(e) => change(setInstructions, e.target.value)}
                  />
                  <CharacterCount
                    id={`${countId}-instructions`}
                    className="mt-1.5"
                    value={instructions}
                    max={PROJECT_INSTRUCTIONS_MAX_LENGTH}
                  />
                </section>
                <ProjectMemory
                  environmentId={project.environmentId}
                  projectId={project.id}
                  memory={snapshot.memory}
                  personal={snapshot.settings.kind === "personal"}
                  localOnlyMemoryFiles={snapshot.settings.localOnlyMemoryFiles}
                  settingsRevision={snapshot.settings.revision}
                  disabled={disabled}
                  onSaved={onSaved}
                  onDirtyChange={setMemoryDirty}
                />
                {tab === "memory" && (
                  <ProjectKnowledge
                    environmentId={project.environmentId}
                    projectId={project.id}
                    memory={snapshot.memory}
                  />
                )}
              </div>
              <div hidden={tab !== "environment"}>
                {/* Use worktrees comes from the project's scoped setting, the one General
                    shows and launches read, never the old project column. */}
                {personal ? (
                  <>
                    <label className="project-checkbox">
                      <input
                        type="checkbox"
                        checked={narrowConversations}
                        disabled={disabled}
                        onChange={(e) => change(setNarrowConversations, e.target.checked)}
                      />
                      Narrow conversations
                    </label>
                    <p className="project-muted">
                      {providerEnforcesNoShell(
                        hostConfig?.providers?.find(
                          (p) => p.instanceId === (coordinator ?? inheritedCoordinator)?.instanceId,
                        )?.driver,
                      )
                        ? "Persi's conversations run with no shell tool and write files only inside Persi's own folder. Workers Persi starts keep shell and files in the approved folders, but lose the Gmail, Calendar, Drive and connection tools: Persi reads those itself."
                        : "Persi's current provider cannot enforce this. Conversations keep today's folder rule until Persi runs on Claude; workers still lose the Gmail, Calendar, Drive and connection tools."}
                    </p>
                    <AssistantReachControl
                      environmentId={project.environmentId}
                      projectId={project.id}
                      reach={snapshot.settings.reach}
                      revision={snapshot.settings.revision}
                      disabled={disabled}
                      onSaved={onSaved}
                    />
                    {environmentPanel(null)}
                  </>
                ) : (
                  <SettingsScopeProvider search={limitScope} onChange={keepProjectScope}>
                    <WithProjectWorktreesSwitch>
                      {(worktrees) => environmentPanel(worktrees.on)}
                    </WithProjectWorktreesSwitch>
                  </SettingsScopeProvider>
                )}
                <ProjectConnections
                  environmentId={project.environmentId}
                  projectId={project.id}
                  disabled={disabled}
                  admissionBlocked={snapshot.settings.paused || snapshot.settings.archived}
                  onDirtyChange={setConnectionDirty}
                  onBusyChange={setEnvironmentBusy}
                />
              </div>
              {tab === "services" && snapshot.settings.kind === "personal" && (
                <AssistantServices
                  environmentId={project.environmentId}
                  projectId={project.id}
                  disabled={disabled}
                  admissionBlocked={snapshot.settings.paused || snapshot.settings.archived}
                  onOpenEnvironment={() => setTab("environment")}
                />
              )}
              {tab === "usage" && (
                <ProjectUsage
                  environmentId={project.environmentId}
                  projectId={project.id}
                  onOpenThread={(id) => {
                    if (dirty || memoryDirty || environmentDraftDirty || connectionDirty) {
                      setCloseWarning(true);
                      return;
                    }
                    onClose();
                    onOpenThread(id);
                  }}
                />
              )}
              {tab === "routines" && (
                <ProjectRoutines
                  environmentId={project.environmentId}
                  projectId={project.id}
                  projectKey={projectKey}
                  canOperate={!disabled}
                  admissionBlocked={snapshot.settings.paused || snapshot.settings.archived}
                  // The model a template's routine runs on: the coordinator's, as the picker shows it.
                  modelSelection={coordinator ?? inheritedCoordinator ?? null}
                  onOpenThread={(id, environmentId) => {
                    if (dirty || memoryDirty || environmentDraftDirty || connectionDirty) {
                      setCloseWarning(true);
                      return;
                    }
                    onClose();
                    onOpenThread(id, environmentId);
                  }}
                />
              )}
            </div>
          </div>
          {dirty && (
            <footer className="project-settings-footer">
              {/* The tab can be long; repeat a refusal where Save was pressed. */}
              {error ? (
                <span className="project-settings-footer-error">{error}</span>
              ) : environmentBlocked ? (
                <span className="project-settings-footer-error">
                  {urlEditOpen && environmentFieldErrors === 1
                    ? "Press Done on the repository URL, or Cancel it, before saving."
                    : environmentFieldErrors === 1
                      ? "Fix the highlighted Environment entry before saving."
                      : `Fix the ${environmentFieldErrors} highlighted Environment entries before saving.`}
                </span>
              ) : (
                <span>Unsaved project settings</span>
              )}
              <button
                className="project-control"
                disabled={busy}
                onClick={() => {
                  setTitle(projectTitle);
                  setTitleEdited(false);
                  setGoal(snapshot.settings.goal);
                  setInstructions(snapshot.settings.instructions);
                  setCoordinator(snapshot.settings.coordinatorModelSelection);
                  setWorker(undefined);
                  setAutoResume(snapshot.settings.autoResume);
                  setAssistantAccess(projectAssistantAccess(snapshot.settings));
                  setSharedOrWork(snapshot.settings.sharedOrWork === true);
                  setNarrowConversations(snapshot.settings.narrowConversations === true);
                  setEnvironment(
                    snapshot.settings.environment ?? { additionalFolders: [], repositories: [] },
                  );
                  setEnvironmentEdited(false);
                  setBaseRevision(snapshot.settings.revision);
                  setDirty(false);
                  setError(null);
                  setEnvironmentEntryError(null);
                  setDiscards((count) => count + 1);
                }}
              >
                Discard
              </button>
              <button
                className="project-control project-primary"
                disabled={disabled || !title.trim() || environmentBlocked}
                onClick={() => void save()}
              >
                Save changes
              </button>
            </footer>
          )}
          {closeWarning && (
            <div className="project-notice" role="alert">
              <p>Project settings or memory have unsaved changes.</p>
              <button className="project-control" onClick={() => setCloseWarning(false)}>
                Keep editing
              </button>
              <button className="project-control" onClick={onClose}>
                Discard and close
              </button>
            </div>
          )}
        </div>
        {icon.dialogs}
      </DialogPopup>
    </Dialog>
  );
}
