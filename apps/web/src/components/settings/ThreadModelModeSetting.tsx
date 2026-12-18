import type { ThreadModelMode } from "@specweave-studio/contracts";

import { useLocale, useTx } from "../../i18n";
import { machineNameWords } from "../studio/projectModelParts.logic";
import { InlineButton } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { planScopedSettingsClear, planScopedSettingsPatch } from "./scopedSettings";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import {
  summarizeThreadModelModeMachines,
  type ThreadModelModeMachineEntry,
} from "./threadModelModeBreakdown";
import {
  useRunScopedPlan,
  useScopedSettings,
  useScopedSettingsMixed,
  useScopedSettingSource,
} from "./useScopedSettings";

const MODES: ReadonlyArray<ThreadModelMode> = ["tracks", "model"];

/**
 * What new threads (or Personal assistant topics) start on when nobody names a
 * model: the track for the task (the recommendation), or the one model saved
 * for the project or machine.
 */
export function ThreadModelModeSetting({
  personal = false,
}: {
  /** Personal assistant uses "topics" and "Persi" instead of "threads" and "the coordinator". */
  readonly personal?: boolean;
} = {}) {
  const tx = useTx();
  const locale = useLocale();
  const settings = useScopedSettings();
  const { scope, environments, targets } = useSettingsScope();
  const run = useRunScopedPlan();
  const scopedMixed = useScopedSettingsMixed(["threadModelMode"]);
  const source = useScopedSettingSource(["threadModelMode"]);
  const projectScope = scope.kind === "project" || scope.kind === "checkout";

  const breakdown = summarizeThreadModelModeMachines(scope, environments, targets);
  const mixed = scopedMixed || breakdown.mixed;
  const allDisconnected = breakdown.allDisconnected;
  const skipped = breakdown.skipped;

  const title = personal ? tx("New topics use") : tx("New threads use");
  const optionLabel = (mode: ThreadModelMode) =>
    mode === "tracks" ? tx("Tracks (Recommended)") : tx("One model");
  const shortModeLabel = (mode: ThreadModelMode) =>
    mode === "tracks" ? tx("Tracks") : tx("One model");

  const feedback =
    skipped.length === 0
      ? undefined
      : {
          title: personal ? tx("New topics use saved") : tx("New threads use saved"),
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

  const description = (() => {
    if (projectScope && personal) {
      if (mixed) {
        return tx(
          "Connected machines use different modes for new topics without a named model and unpinned routines. Pick a mode to apply it to connected machines. Persi's model, explicit model picks, and pinned routines do not change.",
        );
      }
      if (allDisconnected) {
        return tx(
          "Applies to new topics without a named model and unpinned routines once a machine reconnects. Persi's model, explicit model picks, and pinned routines do not change.",
        );
      }
      return settings.threadModelMode === "tracks"
        ? tx(
            "New topics without a named model and unpinned routines start on the Complex track for hard work, else the Daily track, and fall back when a limit hits. Persi's model, explicit model picks, and pinned routines do not change.",
          )
        : tx(
            "New topics without a named model take the model below, or the machine default if unset. Persi's model, explicit model picks, and pinned routines do not change.",
          );
    }
    if (projectScope) {
      if (mixed) {
        return tx(
          "Connected machines use different modes for new threads without a named model and unpinned routines. Pick a mode to apply it to connected machines. The coordinator's model, explicit model picks, and pinned routines do not change.",
        );
      }
      if (allDisconnected) {
        return tx(
          "Applies to new threads without a named model and unpinned routines once a machine reconnects. The coordinator's model, explicit model picks, and pinned routines do not change.",
        );
      }
      return settings.threadModelMode === "tracks"
        ? tx(
            "New threads without a named model and unpinned routines start on the Complex track for hard work, else the Daily track, and fall back when a limit hits. The coordinator's model, explicit model picks, and pinned routines do not change.",
          )
        : tx(
            "New threads without a named model take the model below, or the machine default if unset. The coordinator's model, explicit model picks, and pinned routines do not change.",
          );
    }
    if (mixed) {
      return tx(
        "Connected machines use different defaults for new threads without a named model. Pick a mode to apply it to connected machines. Explicit model picks and pinned routines do not change.",
      );
    }
    if (allDisconnected) {
      return tx(
        "Default mode for new threads without a named model once a machine reconnects. Explicit model picks and pinned routines do not change.",
      );
    }
    return settings.threadModelMode === "tracks"
      ? tx(
          "New threads without a named model start on the Complex track for hard work, else the Daily track. Explicit model picks and pinned routines do not change.",
        )
      : tx(
          "New threads without a named model use the machine's default model. Explicit model picks and pinned routines do not change.",
        );
  })();

  const machineStatusDetail = (entry: ThreadModelModeMachineEntry): string => {
    if (entry.status === "disconnected") return tx("Not connected, not changed here");
    if (entry.status === "needs-update") return tx("Needs app update, not changed here");
    if (!projectScope) return "";
    return entry.source === "project" ? tx("Project override") : tx("Follows global");
  };

  // Rendered in SettingsRow's `status` slot (never `children`, which SettingsRow marks inert
  // when all machines are unavailable) so keyboard and screen-reader users can always inspect
  // every machine in scope.
  const status =
    mixed || breakdown.hasUnavailable ? (
      <div className="flex flex-col gap-1" data-thread-model-mode-status>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          {mixed ? (
            <span className="text-foreground/85" data-thread-model-mode-summary>
              {tx("Tracks on {tracks}; One model on {model}.", {
                tracks: machineNameWords(breakdown.tracks, locale).text,
                model: machineNameWords(breakdown.model, locale).text,
              })}
            </span>
          ) : null}
          {breakdown.needsUpdate.length > 0 ? (
            <span data-thread-model-mode-outdated>
              {tx("Needs app update (not changed here): {machines}.", {
                machines: machineNameWords(breakdown.needsUpdate, locale).text,
              })}
            </span>
          ) : null}
          {breakdown.disconnected.length > 0 ? (
            <span data-thread-model-mode-disconnected>
              {tx("Not connected (not changed here): {machines}.", {
                machines: machineNameWords(breakdown.disconnected, locale).text,
              })}
            </span>
          ) : null}
          <Popover>
            <PopoverTrigger
              render={
                <InlineButton
                  aria-label={tx("Machine details for all {count} machines", {
                    count: breakdown.machines.length,
                  })}
                  data-thread-model-mode-details-trigger
                />
              }
            >
              {tx("Machine details")}
            </PopoverTrigger>
            <PopoverPopup
              align="start"
              width="md"
              padding="compact"
              data-thread-model-mode-details-popup
            >
              <div className="space-y-2">
                <h4 className="text-xs font-medium text-muted-foreground">
                  {tx("Mode by machine")}
                </h4>
                <ul role="list" className="divide-y divide-border/50 text-xs">
                  {breakdown.machines.map((entry) => {
                    const detail = machineStatusDetail(entry);
                    return (
                      <li
                        key={entry.environmentId}
                        data-thread-model-mode-machine={entry.label}
                        data-thread-model-mode-status={entry.status}
                        className="flex items-start justify-between gap-3 py-1.5 first:pt-0 last:pb-0"
                      >
                        <span className="min-w-0 truncate font-medium text-foreground">
                          {entry.label}
                        </span>
                        <span className="shrink-0 text-right">
                          {entry.mode !== null ? (
                            <span className="block font-medium text-foreground">
                              {shortModeLabel(entry.mode)}
                            </span>
                          ) : null}
                          {detail ? (
                            <span className="block text-[11px] text-muted-foreground">
                              {detail}
                            </span>
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <p className="border-t border-border/50 pt-1.5 text-[11px] leading-normal text-muted-foreground">
                  {breakdown.skipped.length > 0
                    ? tx(
                        "Unavailable machines keep their current setting until reconnected or updated.",
                      )
                    : tx("Choosing Tracks or One model applies it to all connected machines.")}
                </p>
              </div>
            </PopoverPopup>
          </Popover>
        </div>
      </div>
    ) : null;

  return (
    <SettingsRow
      serverScoped
      settingKeys={["threadModelMode"]}
      mixed={mixed}
      id="thread-model-mode"
      title={title}
      description={description}
      status={status}
      onResetOverride={reset}
      resetAction={
        // A project's reset drops the override and inherits again; a machine's
        // returns to Tracks, the default and the recommendation.
        (
          projectScope
            ? source === "project" || source === "mixed"
            : settings.threadModelMode !== "tracks"
        ) ? (
          <SettingResetButton
            label={personal ? tx("new topic model choice") : tx("new thread model choice")}
            onClick={reset}
          />
        ) : null
      }
      control={
        <Select
          value={mixed || allDisconnected ? null : settings.threadModelMode}
          onValueChange={(value) => {
            if (value === "tracks" || value === "model") save(value);
          }}
        >
          <SelectTrigger
            size="sm"
            className="w-full min-w-44 max-w-full @min-[32rem]/settings-row:w-auto"
            aria-label={title}
          >
            <SelectValue>
              {(value: string | null) =>
                value === "tracks" || value === "model"
                  ? optionLabel(value)
                  : allDisconnected
                    ? tx("Unavailable")
                    : tx("Varies by machine")
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {MODES.map((mode) => (
              <SelectItem key={mode} value={mode}>
                {optionLabel(mode)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
