import type { ThreadModelMode } from "@specweave-studio/contracts";

import { useTx } from "../../i18n";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import {
  planScopedSettingsClear,
  planScopedSettingsPatch,
  unreachableScopeMachines,
} from "./scopedSettings";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import {
  useRunScopedPlan,
  useScopedSettings,
  useScopedSettingsMixed,
  useScopedSettingSource,
} from "./useScopedSettings";

const MODES: ReadonlyArray<ThreadModelMode> = ["tracks", "model"];

/**
 * What a project's new threads start on when nobody names a model: the track
 * for the task (the recommendation), or the one model the project saved.
 */
export function ThreadModelModeSetting() {
  const tx = useTx();
  const settings = useScopedSettings();
  const { scope, environments } = useSettingsScope();
  const run = useRunScopedPlan();
  const mixed = useScopedSettingsMixed(["threadModelMode"]);
  const source = useScopedSettingSource(["threadModelMode"]);
  const projectScope = scope.kind === "project" || scope.kind === "checkout";
  const label = (mode: ThreadModelMode) =>
    mode === "tracks" ? tx("Tracks (Recommended)") : tx("One model");
  // Machines in the scope the write cannot reach now; the change must not look fleet-wide.
  const connected = new Set(
    environments
      .filter(
        (environment) =>
          environment.connection.phase === "connected" && environment.serverConfig !== null,
      )
      .map((environment) => environment.environmentId),
  );
  const skipped = projectScope
    ? unreachableScopeMachines(scope, environments)
    : scope.environmentIds
        .filter((id) => !connected.has(id))
        .map(
          (id) => environments.find((environment) => environment.environmentId === id)?.label ?? id,
        );
  const feedback =
    skipped.length === 0
      ? undefined
      : {
          title: tx("New threads use saved"),
          description: tx("Not saved on {machines}. Reconnect or update the app and try again.", {
            machines: skipped.join(", "),
          }),
        };
  const save = (value: ThreadModelMode) =>
    void run(planScopedSettingsPatch(scope, environments, { threadModelMode: value }), feedback);
  const reset = () =>
    projectScope
      ? void run(planScopedSettingsClear(scope, environments, ["threadModelMode"]), feedback)
      : save("tracks");
  return (
    <SettingsRow
      serverScoped
      settingKeys={["threadModelMode"]}
      mixed={mixed}
      id="thread-model-mode"
      title={tx("New threads use")}
      description={
        settings.threadModelMode === "tracks"
          ? tx(
              "A thread started without a named model takes the first available model of the Complex track for hard work, else the Daily track.",
            )
          : tx("A thread started without a named model takes the model below.")
      }
      resetAction={
        // A project's reset drops the override and inherits again; a machine's
        // returns to Tracks, the default and the recommendation.
        (
          projectScope
            ? source === "project" || source === "mixed"
            : settings.threadModelMode !== "tracks"
        ) ? (
          <SettingResetButton label={tx("new thread model choice")} onClick={reset} />
        ) : null
      }
      control={
        <Select
          value={mixed ? null : settings.threadModelMode}
          onValueChange={(value) => {
            if (value === "tracks" || value === "model") save(value);
          }}
        >
          <SelectTrigger size="sm" aria-label={tx("New threads use")}>
            <SelectValue>
              {(value: string | null) =>
                value === "tracks" || value === "model" ? label(value) : tx("Mixed")
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {MODES.map((mode) => (
              <SelectItem key={mode} value={mode}>
                {label(mode)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
