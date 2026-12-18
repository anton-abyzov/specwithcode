import { describeModel } from "@specweave-studio/shared/modelIdentity";
import { type ReactNode, useMemo, useState } from "react";

import { requestConfirmDialog } from "../../confirmDialog";
import { useLocale, useTx } from "../../i18n";
import { AdversarialReviewSettings } from "../settings/AdversarialReviewSettings";
import { AdvisorSettings, advisorSettingsAvailable } from "../settings/AdvisorSettings";
import { FoldedSettingsSection } from "../settings/FoldedSettingsSection";
import { ModelTracksSettings } from "../settings/ModelTracksSettings";
import { ProviderLimitSettings } from "../settings/ProviderLimitSettings";
import {
  planProjectOverrideEdits,
  planProjectPartSet,
  planScopedSettingsPatch,
  snapshotProjectOverrideEdits,
  unreachableScopeMachines,
  type ScopedSettingsPatch,
} from "../settings/scopedSettings";
import { SettingsGroup } from "../settings/SettingsGroup";
import { AUTO_REVIEW_COVERAGE_NOTE } from "../settings/slowerWorkNotes";
import { useSettingsScope } from "../settings/SettingsScopeContext";
import { formatSettingValueFor } from "../settings/settingValueLabels";
import { summarizeThreadModelModeMachines } from "../settings/threadModelModeBreakdown";
import { ThreadModelModeSetting } from "../settings/ThreadModelModeSetting";
import {
  projectPartNotice,
  useRunScopedPlan,
  useScopedSettingsWriteAllowed,
} from "../settings/useScopedSettings";
import { Switch } from "../ui/switch";
import { ProjectAutoReviewChoice, type ProjectAutoReviewValue } from "./ProjectAutoReviewChoice";
import { ProjectModelPart } from "./ProjectModelPart";
import {
  complexPartFields,
  describeProjectModelParts,
  machineNameWords,
  ownedProjectModelParts,
  planProjectModelPartsReset,
  PROJECT_MODEL_PART_IDS,
  PROJECT_MODEL_PART_LABELS,
  PROJECT_MODEL_PART_STORAGE,
  projectModelPartKeys,
  projectModelPartLine,
  projectModelPartsFor,
  type ProjectModelPartId,
  type ProjectModelPartState,
  type ProjectModelPartTarget,
} from "./projectModelParts.logic";

const TRACK_OF_PART = { daily: "daily", complex: "complex", reviewOrder: "review" } as const;

/**
 * Project settings > Models (1733). A project follows its machine's global
 * model setup part by part; this page says so in a few lines, and a part
 * opens as an editor only once the project customizes it. Must render inside
 * the project's `SettingsScopeProvider`.
 */
export function ProjectModelsTab(props: {
  readonly personal: boolean;
  readonly disabled: boolean;
  /** The coordinator's model row, saved with the dialog's Save button. */
  readonly coordinator: ReactNode;
  /** The one model new threads run on, shown in One model mode; also saved with Save. */
  readonly worker: ReactNode;
  /** Opens global Settings > Models, at the shared setup card when `shared` is set. */
  readonly onOpenGlobal: (shared: boolean) => void;
}) {
  const tx = useTx();
  const locale = useLocale();
  const { scope, environments, connectedEnvironments, targets, target } = useSettingsScope();
  const run = useRunScopedPlan();
  const writable = useScopedSettingsWriteAllowed();
  const disabled = props.disabled || !writable;

  const partTargets = useMemo(
    (): ProjectModelPartTarget[] =>
      targets.flatMap((candidate) => {
        const global = connectedEnvironments.find(
          (environment) => environment.environmentId === candidate.environmentId,
        )?.serverConfig?.settings;
        return global === undefined
          ? []
          : [
              {
                environmentId: candidate.environmentId,
                label: candidate.label,
                settings: candidate.settings,
                overrides: candidate.overrides,
                global,
              },
            ];
      }),
    [connectedEnvironments, targets],
  );
  const view = target?.settings;
  const trackMachines = targets
    .filter((candidate) => candidate.settings.threadModelMode === "tracks")
    .map((candidate) => candidate.label);
  const modelMachines = targets
    .filter((candidate) => candidate.settings.threadModelMode === "model")
    .map((candidate) => candidate.label);
  const anyTracks =
    targets.length > 0 ? trackMachines.length > 0 : view?.threadModelMode === "tracks";
  const anyModel =
    targets.length > 0 ? modelMachines.length > 0 : view?.threadModelMode !== "tracks";
  const mixedModes = anyTracks && anyModel;
  const parts = projectModelPartsFor({
    usesTracks: anyTracks,
    personal: props.personal,
    advisor: advisorSettingsAvailable(connectedEnvironments),
  });
  const states = describeProjectModelParts(partTargets, target?.environmentId ?? null, parts);
  const owned = ownedProjectModelParts(states);
  // Customize stays on once pressed, also before any part is the project's own.
  const [customizeOn, setCustomizeOn] = useState(false);
  const [opened, setOpened] = useState<ReadonlySet<ProjectModelPartId>>(new Set());
  const customizing = owned.length > 0 || customizeOn;

  const providers = connectedEnvironments.find(
    (environment) => environment.environmentId === target?.environmentId,
  )?.serverConfig?.providers;
  const modelName = (selection: { readonly instanceId: string; readonly model: string }) =>
    describeModel(
      providers?.find((entry) => entry.instanceId === selection.instanceId),
      selection.model,
    ).name ?? selection.model;
  const line = (part: ProjectModelPartId, value: unknown) =>
    tx(projectModelPartLine(part, value, modelName, formatSettingValueFor));

  const unreachable = unreachableScopeMachines(scope, environments);
  const disconnected = summarizeThreadModelModeMachines(scope, environments, targets).disconnected;
  const undoFor = (keys: Parameters<typeof snapshotProjectOverrideEdits>[2]) =>
    planProjectOverrideEdits(environments, snapshotProjectOverrideEdits(scope, environments, keys));
  const confirm = async (message: string, confirmLabel: string) =>
    (await requestConfirmDialog(message, { confirmLabel })) ?? window.confirm(message);

  const reset = async (ids: readonly ProjectModelPartId[], ask: boolean) => {
    const plan = planProjectModelPartsReset(scope, environments, ids);
    const names = ids.map((id) => PROJECT_MODEL_PART_LABELS[id]);
    const whole = plan.wholeKeyResets.filter((entry) => entry.alsoReset.length > 0);
    if (ask || whole.length > 0) {
      const machines = machineNameWords(
        states
          .filter((state) => ids.includes(state.id))
          .flatMap((state) => state.owners.map((owner) => owner.label)),
        locale,
      ).title;
      // A server that stores the key whole resets its other parts too: name them per machine.
      const also = whole
        .map((entry) => {
          const named = entry.alsoReset.map((field) => {
            const id = PROJECT_MODEL_PART_IDS.find((candidate) => {
              const storage = PROJECT_MODEL_PART_STORAGE[candidate];
              return (
                !("keys" in storage) &&
                storage.key === entry.key &&
                (storage.field === field ||
                  storage.also?.includes(field) === true ||
                  // An empty-by-choice mark goes with the Complex list.
                  (storage.field === "complex" && field === "complexEmpty"))
              );
            });
            return id === undefined ? field : PROJECT_MODEL_PART_LABELS[id];
          });
          const others = [...new Set(named)];
          return ` On ${entry.label} the server stores these together, so ${others.join(", ")} there ${others.length === 1 ? "follows" : "follow"} global again too.`;
        })
        .join("");
      const message = `Reset ${names.join(", ")} to global${machines ? ` on ${machines}` : ""}? The project follows Settings > Models for ${names.length === 1 ? "it" : "them"} again.${also} You can undo right after.`;
      if (!(await confirm(message, "Reset to global"))) return false;
    }
    // The switch stays on after a single reset; only the switch itself turns it off.
    if (!ask) setCustomizeOn(true);
    const result = await run(plan, {
      title:
        names.length === 1
          ? `${names[0]} follows global again`
          : `${names.length} parts follow global again`,
      ...projectPartNotice(unreachable, locale),
      undo: undoFor(ids.flatMap((id) => projectModelPartKeys(id))),
    });
    // Nothing saved: the parts are still the project's own, so the page stays as it is.
    if (plan.serverWrites.length > 0 && result.savedEnvironmentIds.size === 0) return false;
    setOpened((current) => new Set([...current].filter((id) => !ids.includes(id))));
    return true;
  };

  /** Save the value of the machine in view as the project's own on every machine. */
  const useEverywhere = (state: ProjectModelPartState) => {
    // Automatic review shows Follow global when the machine in view follows: that, everywhere, is a reset.
    if (
      state.id === "autoReview" &&
      !state.owners.some((owner) => owner.environmentId === target?.environmentId)
    ) {
      void reset(["autoReview"], false);
      return;
    }
    const storage = PROJECT_MODEL_PART_STORAGE[state.id];
    const plan =
      "keys" in storage
        ? planScopedSettingsPatch(
            scope,
            environments,
            Object.fromEntries(
              storage.keys.map((key) => [key, view?.[key]]),
            ) as ScopedSettingsPatch,
            { explicit: true },
          )
        : planProjectPartSet(
            scope,
            environments,
            storage.key,
            // What the page shows for the machine in view, never another machine's hidden value.
            state.id === "complex"
              ? complexPartFields(state.resolved)
              : { [storage.field]: state.resolved },
          );
    void run(plan, {
      title: `${PROJECT_MODEL_PART_LABELS[state.id]} saved for this project`,
      ...projectPartNotice(unreachable, locale),
      undo: undoFor(projectModelPartKeys(state.id)),
    });
  };

  const setAutoReview = (value: ProjectAutoReviewValue) => {
    if (value === "follow") {
      void reset(["autoReview"], false);
      return;
    }
    void run(
      planProjectPartSet(scope, environments, "adversarialReview", {
        autoOnFeatureComplete: value === "on",
      }),
      {
        title: `Automatic review ${value} for this project`,
        ...projectPartNotice(unreachable, locale),
        undo: undoFor(["adversarialReview"]),
      },
    );
  };

  const editor = (part: ProjectModelPartId): ReactNode => {
    switch (part) {
      case "daily":
      case "complex":
      case "reviewOrder":
        return (
          <ModelTracksSettings
            sources={false}
            tracks={[TRACK_OF_PART[part]]}
            reviewSwitch={false}
          />
        );
      case "reviewDepth":
        return <AdversarialReviewSettings part="depth" />;
      case "limits":
        return anyTracks ? (
          <>
            <ProviderLimitSettings part="policy" />
            <FoldedSettingsSection
              id="project-model-advanced"
              title="Advanced"
              summary="Custom fallback order, exclusions, spending"
            >
              <SettingsGroup>
                <ProviderLimitSettings part="advanced" tracks />
              </SettingsGroup>
            </FoldedSettingsSection>
          </>
        ) : (
          <ProviderLimitSettings />
        );
      case "advisor":
        return <AdvisorSettings id="project-advisor" />;
      case "autoReview":
        return null;
    }
  };

  const ownedNames = owned.map((id) => tx(PROJECT_MODEL_PART_LABELS[id]));
  return (
    <div className="flex min-w-0 flex-col gap-3" data-project-models>
      {props.coordinator}
      <ThreadModelModeSetting personal={props.personal} />
      {anyModel ? (
        mixedModes ? (
          <div className="flex min-w-0 flex-col gap-2" data-project-models-worker>
            <p className="project-muted" data-project-models-worker-scope>
              {tx(
                "Applies on machines using One model ({machines}). Machines on Tracks ({tracks}) use the Daily and Complex tracks below.",
                {
                  machines: machineNameWords(modelMachines, locale).text,
                  tracks: machineNameWords(trackMachines, locale).text,
                },
              )}
            </p>
            {props.worker}
          </div>
        ) : (
          props.worker
        )
      ) : null}
      <div
        className="flex flex-wrap items-center gap-3 rounded-xl border border-border/60 bg-muted/30 px-3 py-2.5"
        data-project-models-banner={owned.length > 0 ? "own" : "global"}
      >
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-medium text-foreground">
            {owned.length === 0
              ? tx("Using your global setup")
              : owned.length === 1
                ? tx("Global setup, with 1 part of its own")
                : tx("Global setup, with {count} parts of its own", { count: owned.length })}
          </h3>
          <p className="text-xs leading-normal text-muted-foreground">
            {owned.length === 0
              ? customizing
                ? tx(
                    "Still following Settings > Models. A part becomes this project's own when you change it.",
                  )
                : tx("This project follows Settings > Models. Changes there apply here.")
              : tx("{parts}: this project's own. Everything else follows Settings > Models.", {
                  parts: new Intl.ListFormat(locale, { type: "conjunction" }).format(ownedNames),
                })}
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-foreground">
          {tx("Customize for this project")}
          <Switch
            aria-label={tx("Customize for this project")}
            checked={customizing}
            disabled={disabled}
            onCheckedChange={(checked) => {
              if (checked) {
                setCustomizeOn(true);
                return;
              }
              if (owned.length === 0) {
                setCustomizeOn(false);
                setOpened(new Set());
                return;
              }
              void reset(owned, true).then((done) => {
                if (!done) return;
                setCustomizeOn(false);
                setOpened(new Set());
              });
            }}
          />
        </label>
      </div>
      {states.map((state) => {
        const auto = state.id === "autoReview";
        return (
          <ProjectModelPart
            key={state.id}
            state={state}
            line={line(state.id, state.resolved)}
            globalLine={line(state.id, state.global)}
            customizing={customizing}
            open={!auto && (state.owned || (customizing && opened.has(state.id)))}
            disabled={disabled}
            machineCount={partTargets.length}
            locale={locale}
            onCustomize={() => setOpened((current) => new Set([...current, state.id]))}
            onReset={() => void reset([state.id], false)}
            onUseEverywhere={() => useEverywhere(state)}
            onOpenGlobal={() => props.onOpenGlobal(true)}
            {...(auto
              ? {
                  note: tx(AUTO_REVIEW_COVERAGE_NOTE),
                }
              : {})}
            {...(auto && customizing
              ? {
                  control: (
                    <ProjectAutoReviewChoice
                      value={
                        // The machine in view decides: it follows unless it holds the project's own value.
                        state.owners.some((owner) => owner.environmentId === target?.environmentId)
                          ? state.resolved === true
                            ? "on"
                            : "off"
                          : "follow"
                      }
                      globalOn={state.global === true}
                      reapply={state.split}
                      disabled={disabled}
                      onChange={setAutoReview}
                    />
                  ),
                }
              : {})}
          >
            {editor(state.id)}
          </ProjectModelPart>
        );
      })}
      {disconnected.length > 0 ? (
        <p className="project-muted">
          {tx("Not connected, so not shown or changed here: {machines}.", {
            machines: machineNameWords(disconnected, locale).title,
          })}
        </p>
      ) : null}
      <div>
        <button type="button" className="project-control" onClick={() => props.onOpenGlobal(false)}>
          {tx("Open global Models settings")}
        </button>
      </div>
    </div>
  );
}
