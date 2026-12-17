import { useTx } from "../../i18n";
import { useScopedSettingsWriteAllowed } from "./useScopedSettings";
import { SettingsIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { type BackgroundActivityProfile } from "@specweave-studio/contracts";
import { DEFAULT_UNIFIED_SETTINGS } from "@specweave-studio/contracts/settings";
import { resolveServerBackgroundActivitySettings } from "@specweave-studio/shared/backgroundActivitySettings";
import * as Duration from "effect/Duration";
import * as Equal from "effect/Equal";
import { isElectron } from "../../env";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { ManagedUpdatesSection } from "./ManagedUpdatesSection";
import { useSettingsScope } from "./SettingsScopeContext";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from "../ui/number-field";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { KEEP_AWAKE_BATTERY_OPTIONS, keepAwakeBatteryOption } from "../desktop/keepAwake.logic";
import { Switch } from "../ui/switch";
import { UpdatePreferencesSection } from "./UpdatePreferencesSection";
import { ScopedSwitch } from "./ScopedSwitch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  backgroundActivityOverrideSettings,
  backgroundActivitySharedPolicySettings,
  durationToSeconds,
  normalizeIntervalSeconds,
  PROVIDER_HEALTH_INTERVAL_STEP_SECONDS,
  resolveBackgroundActivityProfileOption,
} from "./SettingsPanels.logic";
import {
  PolicyTooltip,
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsCompactDescriptions,
  SettingsSection,
} from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";
import {
  BACKGROUND_ACTIVITY_PROFILE_LABELS,
  type BackgroundActivityProfileOption,
  resetBackgroundActivitySettings,
} from "./SettingsPanels";

const BACKGROUND_ACTIVITY_BOOLEAN_OVERRIDES: ReadonlyArray<{
  readonly key:
    | "pauseWhenHostLocked"
    | "pauseWhenHostLowPower"
    | "pauseWhenClientLowPower"
    | "pauseWhenOnBattery";
  readonly label: string;
}> = [
  { key: "pauseWhenHostLocked", label: "Pause when host is locked" },
  { key: "pauseWhenHostLowPower", label: "Pause on host low power" },
  { key: "pauseWhenClientLowPower", label: "Pause on client low power" },
  { key: "pauseWhenOnBattery", label: "Pause on battery" },
];

const BACKGROUND_ACTIVITY_PROFILE_OPTION_LABELS: Record<BackgroundActivityProfileOption, string> = {
  ...BACKGROUND_ACTIVITY_PROFILE_LABELS,
  advanced: "Advanced",
};

const BACKGROUND_ACTIVITY_PROFILE_DESCRIPTIONS: Record<BackgroundActivityProfile, string> = {
  balanced: "Pauses probes for idle clients, locked hosts, or low power mode.",
  performance: "Allows scoped background probes while any subscribed client remains connected.",
  "battery-saver": "Also pauses background probes when the host or client is on battery.",
};

const ADVANCED_BACKGROUND_ACTIVITY_DESCRIPTION = "Uses custom intervals.";

function backgroundActivityProfileSettings(profile: BackgroundActivityProfile) {
  return {
    backgroundActivity: {
      schemaVersion: 1 as const,
      profile,
      overrides: {},
    },
  };
}

function BackgroundActivityAdvancedDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const tx = useTx();
  const canWriteSettings = useScopedSettingsWriteAllowed();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const resolvedBackgroundActivity = resolveServerBackgroundActivitySettings(settings);
  const activeProfile = resolvedBackgroundActivity.profile;
  const automaticGitFetchIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.automaticGitFetchInterval,
  );
  const providerHealthRefreshIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.providerHealthRefreshInterval,
  );
  const hostPowerMonitorActiveIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.hostPowerMonitorActiveInterval,
  );
  const hostPowerMonitorIdleIntervalSeconds = durationToSeconds(
    resolvedBackgroundActivity.hostPowerMonitorIdleInterval,
  );

  return (
    <Dialog open={open && canWriteSettings} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{tx("Background Activity")}</DialogTitle>
          <DialogDescription>
            {tx("Tune the shared power policy and the background intervals that feed it.")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset
            disabled={!canWriteSettings}
            className="min-w-0 overflow-hidden rounded-xl border bg-card text-card-foreground"
          >
            <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="text-sm font-medium">{tx("Shared policy")}</div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {tx(
                    "Controls whether background work may run after a subscribed interval fires.",
                  )}
                </p>
              </div>
              <Select
                value={activeProfile}
                onValueChange={(value) => {
                  if (
                    value === "balanced" ||
                    value === "performance" ||
                    value === "battery-saver"
                  ) {
                    updateSettings({
                      backgroundActivity: backgroundActivitySharedPolicySettings(settings, value),
                    });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full sm:w-40"
                  aria-label={tx("Shared background policy")}
                >
                  <SelectValue>{BACKGROUND_ACTIVITY_PROFILE_LABELS[activeProfile]}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value="balanced">
                    {BACKGROUND_ACTIVITY_PROFILE_LABELS.balanced}
                  </SelectItem>
                  <SelectItem hideIndicator value="performance">
                    {BACKGROUND_ACTIVITY_PROFILE_LABELS.performance}
                  </SelectItem>
                  <SelectItem hideIndicator value="battery-saver">
                    {BACKGROUND_ACTIVITY_PROFILE_LABELS["battery-saver"]}
                  </SelectItem>
                </SelectPopup>
              </Select>
            </div>

            <div className="flex flex-col gap-3 border-b px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="text-sm font-medium">
                  {searchableSetting("git-fetch-interval").title}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {tx("Refresh remote branch status in the background.")}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <NumberField
                  value={automaticGitFetchIntervalSeconds}
                  min={0}
                  step={5}
                  size="sm"
                  className="w-32"
                  onValueChange={(value) =>
                    updateSettings(
                      backgroundActivityOverrideSettings(
                        settings.backgroundActivity,
                        resolvedBackgroundActivity,
                        {
                          automaticGitFetchInterval: Duration.seconds(
                            normalizeIntervalSeconds(value),
                          ),
                        },
                      ),
                    )
                  }
                >
                  <NumberFieldGroup>
                    <NumberFieldDecrement aria-label={tx("Decrease Git fetch interval")} />
                    <NumberFieldInput aria-label={tx("Git fetch interval in seconds")} />
                    <NumberFieldIncrement aria-label={tx("Increase Git fetch interval")} />
                  </NumberFieldGroup>
                </NumberField>
                <span className="text-xs text-muted-foreground">{tx("seconds")}</span>
              </div>
            </div>

            <div className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="text-sm font-medium">{tx("Provider health interval")}</div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {tx("Refresh provider availability, versions, auth state, and model metadata.")}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <NumberField
                  value={providerHealthRefreshIntervalSeconds}
                  min={0}
                  step={PROVIDER_HEALTH_INTERVAL_STEP_SECONDS}
                  size="sm"
                  className="w-32"
                  onValueChange={(value) =>
                    updateSettings(
                      backgroundActivityOverrideSettings(
                        settings.backgroundActivity,
                        resolvedBackgroundActivity,
                        {
                          providerHealthRefreshInterval: Duration.seconds(
                            normalizeIntervalSeconds(value),
                          ),
                        },
                      ),
                    )
                  }
                >
                  <NumberFieldGroup>
                    <NumberFieldDecrement aria-label={tx("Decrease provider health interval")} />
                    <NumberFieldInput aria-label={tx("Provider health interval in seconds")} />
                    <NumberFieldIncrement aria-label={tx("Increase provider health interval")} />
                  </NumberFieldGroup>
                </NumberField>
                <span className="text-xs text-muted-foreground">{tx("seconds")}</span>
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="text-sm font-medium">{tx("Host power monitor")}</div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {tx("Poll host power state while clients are active.")}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <NumberField
                  value={hostPowerMonitorActiveIntervalSeconds}
                  min={5}
                  step={5}
                  size="sm"
                  className="w-32"
                  onValueChange={(value) =>
                    updateSettings(
                      backgroundActivityOverrideSettings(
                        settings.backgroundActivity,
                        resolvedBackgroundActivity,
                        {
                          hostPowerMonitorActiveInterval: Duration.seconds(
                            normalizeIntervalSeconds(value, 5),
                          ),
                        },
                      ),
                    )
                  }
                >
                  <NumberFieldGroup>
                    <NumberFieldDecrement aria-label={tx("Decrease active host power interval")} />
                    <NumberFieldInput aria-label={tx("Active host power interval in seconds")} />
                    <NumberFieldIncrement aria-label={tx("Increase active host power interval")} />
                  </NumberFieldGroup>
                </NumberField>
                <span className="text-xs text-muted-foreground">{tx("seconds")}</span>
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <div className="text-sm font-medium">{tx("Idle host monitor")}</div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {tx("Poll host power state when no foreground client is active.")}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <NumberField
                  value={hostPowerMonitorIdleIntervalSeconds}
                  min={5}
                  step={30}
                  size="sm"
                  className="w-32"
                  onValueChange={(value) =>
                    updateSettings(
                      backgroundActivityOverrideSettings(
                        settings.backgroundActivity,
                        resolvedBackgroundActivity,
                        {
                          hostPowerMonitorIdleInterval: Duration.seconds(
                            normalizeIntervalSeconds(value, 5),
                          ),
                        },
                      ),
                    )
                  }
                >
                  <NumberFieldGroup>
                    <NumberFieldDecrement aria-label={tx("Decrease idle host power interval")} />
                    <NumberFieldInput aria-label={tx("Idle host power interval in seconds")} />
                    <NumberFieldIncrement aria-label={tx("Increase idle host power interval")} />
                  </NumberFieldGroup>
                </NumberField>
                <span className="text-xs text-muted-foreground">{tx("seconds")}</span>
              </div>
            </div>

            <div className="grid gap-0 border-t sm:grid-cols-2">
              {BACKGROUND_ACTIVITY_BOOLEAN_OVERRIDES.map(({ key, label }) => (
                <label
                  key={key}
                  className="flex items-center justify-between gap-3 border-b px-4 py-3 last:border-b-0 sm:border-r sm:even:border-r-0"
                >
                  <span className="text-sm font-medium">{label}</span>
                  <Switch
                    checked={resolvedBackgroundActivity[key]}
                    onCheckedChange={(checked) =>
                      updateSettings(
                        backgroundActivityOverrideSettings(
                          settings.backgroundActivity,
                          resolvedBackgroundActivity,
                          {
                            [key]: Boolean(checked),
                          },
                        ),
                      )
                    }
                    aria-label={label}
                  />
                </label>
              ))}
            </div>
          </fieldset>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={!canWriteSettings}
            onClick={() => updateSettings(resetBackgroundActivitySettings())}
          >
            {tx("Reset all")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Machines > Updates: updates, restarts, keep-awake and background work on each machine. */
export function UpdatesSettingsPanel() {
  const tx = useTx();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { scope, environment, connectedEnvironments } = useSettingsScope();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  // Keep-awake is this device's own setting: shown only for this machine.
  const onThisMachine = !environment || environment.environmentId === primaryEnvironmentId;
  // The representative environment supplies the provider list for pickers;
  // a fanned-out model choice is validated against every target before it
  // is written. Per-machine tuning (background activity overrides) still
  // needs exactly one environment.
  const environmentId = environment?.environmentId ?? null;
  const isEnvironmentScope = scope.environmentIds.length === 1 && environmentId !== null;
  const [backgroundActivityDialogOpen, setBackgroundActivityDialogOpen] = useState(false);
  const supportsRestartContinuation =
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every(
      (target) => target.serverConfig?.environment.capabilities.threadRestartContinuation === true,
    );

  const resolvedBackgroundActivity = resolveServerBackgroundActivitySettings(settings);
  const activeBackgroundActivityProfile = resolvedBackgroundActivity.profile;
  const backgroundActivityProfileOption = resolveBackgroundActivityProfileOption(settings);
  const mixedBackgroundActivity = useScopedSettingsMixed(["backgroundActivity"]);
  const backgroundActivityDescription =
    backgroundActivityProfileOption === "advanced"
      ? `${ADVANCED_BACKGROUND_ACTIVITY_DESCRIPTION} Shared policy: ${
          BACKGROUND_ACTIVITY_PROFILE_LABELS[activeBackgroundActivityProfile]
        }.`
      : BACKGROUND_ACTIVITY_PROFILE_DESCRIPTIONS[resolvedBackgroundActivity.profile];
  const canResetBackgroundActivity = !Equal.equals(
    settings.backgroundActivity,
    DEFAULT_UNIFIED_SETTINGS.backgroundActivity,
  );

  return (
    <SettingsCompactDescriptions>
      <SettingsPageContainer>
        <SettingsSection id="updates" title="Updates">
          {/*
           * This app's own update controls describe the machine it runs on;
           * another picked machine shows its own service updates instead.
           */}
          {!onThisMachine && environment ? (
            <ManagedUpdatesSection
              environmentId={environment.environmentId}
              label={environment.label}
              reachable={environment.connection.phase === "connected"}
            />
          ) : isElectron ? (
            <UpdatePreferencesSection />
          ) : null}
          <SettingsRow
            serverScoped
            settingKeys={["enableProviderUpdateChecks"]}
            {...searchableSetting("provider-update-checks")}
            description="Check installed provider CLIs for newer available versions."
            resetAction={
              settings.enableProviderUpdateChecks !==
              DEFAULT_UNIFIED_SETTINGS.enableProviderUpdateChecks ? (
                <SettingResetButton
                  label={tx("provider update checks")}
                  onClick={() =>
                    updateSettings({
                      enableProviderUpdateChecks:
                        DEFAULT_UNIFIED_SETTINGS.enableProviderUpdateChecks,
                    })
                  }
                />
              ) : null
            }
            control={
              <ScopedSwitch
                settingKeys={["enableProviderUpdateChecks"]}
                checked={settings.enableProviderUpdateChecks}
                onCheckedChange={(checked) =>
                  updateSettings({ enableProviderUpdateChecks: Boolean(checked) })
                }
                aria-label={tx("Check provider versions")}
              />
            }
          />
          <SettingsRow
            {...searchableSetting("continue-threads-after-server-update")}
            serverScoped
            settingKeys={["continueThreadsAfterServerUpdate"]}
            description="Automatically resume interrupted threads after an update, crash, or machine restart on the selected environments."
            status={
              !supportsRestartContinuation
                ? "All selected connected environments must support restart continuation."
                : undefined
            }
            resetAction={
              supportsRestartContinuation &&
              settings.continueThreadsAfterServerUpdate !==
                DEFAULT_UNIFIED_SETTINGS.continueThreadsAfterServerUpdate ? (
                <SettingResetButton
                  label={tx("continue threads after restarts")}
                  onClick={() =>
                    updateSettings({
                      continueThreadsAfterServerUpdate:
                        DEFAULT_UNIFIED_SETTINGS.continueThreadsAfterServerUpdate,
                    })
                  }
                />
              ) : null
            }
            control={
              <ScopedSwitch
                settingKeys={["continueThreadsAfterServerUpdate"]}
                checked={settings.continueThreadsAfterServerUpdate}
                disabled={!supportsRestartContinuation}
                onCheckedChange={(checked) =>
                  updateSettings({ continueThreadsAfterServerUpdate: Boolean(checked) })
                }
                aria-label={tx("Continue threads after restarts")}
              />
            }
          />
        </SettingsSection>

        <SettingsSection id="power" title="Power and background work">
          {isElectron && onThisMachine ? (
            <SettingsRow
              {...searchableSetting("keep-awake")}
              description="Hold off idle sleep while a session is working, so turns on this machine keep running. Closing the lid still sleeps."
              control={
                <Switch
                  checked={settings.keepAwakeWhileWorking}
                  onCheckedChange={(checked) => updateSettings({ keepAwakeWhileWorking: checked })}
                  aria-label={tx("Keep awake while sessions work")}
                />
              }
            />
          ) : null}
          {isElectron && onThisMachine && settings.keepAwakeWhileWorking ? (
            <SettingsRow
              {...searchableSetting("keep-awake-battery")}
              description="On battery, a laptop running agents empties in a few hours. By default it sleeps when idle and work on it waits; you can hand that work to a plugged-in machine."
              resetAction={
                settings.keepAwakeOnBattery !== DEFAULT_UNIFIED_SETTINGS.keepAwakeOnBattery ||
                settings.keepAwakeBatteryFloorPercent !==
                  DEFAULT_UNIFIED_SETTINGS.keepAwakeBatteryFloorPercent ? (
                  <SettingResetButton
                    label={tx("keep awake on battery")}
                    onClick={() =>
                      updateSettings({
                        keepAwakeOnBattery: DEFAULT_UNIFIED_SETTINGS.keepAwakeOnBattery,
                        keepAwakeBatteryFloorPercent:
                          DEFAULT_UNIFIED_SETTINGS.keepAwakeBatteryFloorPercent,
                      })
                    }
                  />
                ) : null
              }
              control={
                <Select
                  value={
                    keepAwakeBatteryOption(
                      settings.keepAwakeOnBattery,
                      settings.keepAwakeBatteryFloorPercent,
                    ).value
                  }
                  onValueChange={(value) => {
                    const option = KEEP_AWAKE_BATTERY_OPTIONS.find(
                      (entry) => entry.value === value,
                    );
                    if (option === undefined) return;
                    updateSettings({
                      keepAwakeOnBattery: option.policy,
                      ...(option.floor === null
                        ? {}
                        : { keepAwakeBatteryFloorPercent: option.floor }),
                    });
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-full sm:w-56"
                    aria-label={tx("Keep awake on battery")}
                  >
                    <SelectValue>
                      {tx(
                        keepAwakeBatteryOption(
                          settings.keepAwakeOnBattery,
                          settings.keepAwakeBatteryFloorPercent,
                        ).label,
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {KEEP_AWAKE_BATTERY_OPTIONS.map((option) => (
                      <SelectItem hideIndicator key={option.value} value={option.value}>
                        {tx(option.label)}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
          ) : null}
          <SettingsRow
            serverScoped
            settingKeys={["backgroundActivity"]}
            id={searchableSetting("background-activity").id}
            title={
              <span className="inline-flex items-center gap-1.5">
                {searchableSetting("background-activity").title}
                <PolicyTooltip>
                  {tx(
                    "This shared policy gates background work such as Git refreshes and provider health probes after their individual intervals elapse.",
                  )}
                </PolicyTooltip>
              </span>
            }
            description={backgroundActivityDescription}
            resetAction={
              canResetBackgroundActivity ? (
                <SettingResetButton
                  label={tx("background activity")}
                  onClick={() => updateSettings(resetBackgroundActivitySettings())}
                />
              ) : null
            }
            control={
              <>
                <Select
                  value={mixedBackgroundActivity ? null : backgroundActivityProfileOption}
                  onValueChange={(value) => {
                    if (value === "advanced") {
                      if (isEnvironmentScope) setBackgroundActivityDialogOpen(true);
                      return;
                    }
                    if (
                      value === "balanced" ||
                      value === "performance" ||
                      value === "battery-saver"
                    ) {
                      updateSettings(backgroundActivityProfileSettings(value));
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-full sm:w-40"
                    aria-label={tx("Background activity profile")}
                  >
                    <SelectValue>
                      {(value: BackgroundActivityProfileOption | null) =>
                        value === null ? "Mixed" : BACKGROUND_ACTIVITY_PROFILE_OPTION_LABELS[value]
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    <SelectItem hideIndicator value="balanced">
                      {BACKGROUND_ACTIVITY_PROFILE_LABELS.balanced}
                    </SelectItem>
                    <SelectItem hideIndicator value="performance">
                      {BACKGROUND_ACTIVITY_PROFILE_LABELS.performance}
                    </SelectItem>
                    <SelectItem hideIndicator value="battery-saver">
                      {BACKGROUND_ACTIVITY_PROFILE_LABELS["battery-saver"]}
                    </SelectItem>
                    <SelectItem hideIndicator value="advanced" disabled={!isEnvironmentScope}>
                      {isEnvironmentScope
                        ? BACKGROUND_ACTIVITY_PROFILE_OPTION_LABELS.advanced
                        : `${BACKGROUND_ACTIVITY_PROFILE_OPTION_LABELS.advanced} (one environment)`}
                    </SelectItem>
                  </SelectPopup>
                </Select>
                {backgroundActivityProfileOption === "advanced" && isEnvironmentScope ? (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          size="icon-sm"
                          variant="outline"
                          aria-label={tx("Configure advanced background activity")}
                          onClick={() => setBackgroundActivityDialogOpen(true)}
                        >
                          <SettingsIcon className="size-4" />
                        </Button>
                      }
                    />
                    <TooltipPopup side="top">{tx("Configure background activity")}</TooltipPopup>
                  </Tooltip>
                ) : null}
                <BackgroundActivityAdvancedDialog
                  open={backgroundActivityDialogOpen && isEnvironmentScope}
                  onOpenChange={setBackgroundActivityDialogOpen}
                />
              </>
            }
          />
        </SettingsSection>

        <SettingsSection id="diagnostics-section" title="Tools">
          {/* Hidden only when every connected machine runs Windows, which has no block. */}
          {!(
            connectedEnvironments.length > 0 &&
            connectedEnvironments.every(
              (target) => target.serverConfig?.environment.platform.os === "windows",
            )
          ) ? (
            <SettingsRow
              serverScoped
              settingKeys={["terminalCommands"]}
              {...searchableSetting("terminal-commands")}
              description="Lets a new Terminal window run claude, codex, specweave and the tools Persi installed, through one marked block in your shell startup file. Your own installs stay first. Off removes the block. macOS and Linux."
              resetAction={
                settings.terminalCommands !== DEFAULT_UNIFIED_SETTINGS.terminalCommands ? (
                  <SettingResetButton
                    label={tx("Terminal commands")}
                    onClick={() =>
                      updateSettings({
                        terminalCommands: DEFAULT_UNIFIED_SETTINGS.terminalCommands,
                      })
                    }
                  />
                ) : null
              }
              control={
                <ScopedSwitch
                  settingKeys={["terminalCommands"]}
                  checked={settings.terminalCommands}
                  onCheckedChange={(checked) =>
                    updateSettings({ terminalCommands: Boolean(checked) })
                  }
                  aria-label={tx("Use these commands in Terminal")}
                />
              }
            />
          ) : null}
          <SettingsRow
            {...searchableSetting("diagnostics")}
            description={
              isEnvironmentScope
                ? tx("Inspect processes, resource use, and logs on this environment.")
                : tx("Inspect processes, resource use, and logs on one environment at a time.")
            }
            control={
              <Button
                render={
                  <Link
                    to="/settings/diagnostics"
                    search={{ machine: environmentId ?? undefined }}
                  />
                }
                size="sm"
                variant="outline"
              >
                {tx("View diagnostics")}
              </Button>
            }
          />
          <SettingsRow
            {...searchableSetting("live-processes")}
            description={tx(
              "CPU, memory, child processes and resource history for this machine, on their own screen.",
            )}
            control={
              <Button
                render={<Link to="/processes" search={{ machine: environmentId ?? undefined }} />}
                size="sm"
                variant="outline"
              >
                {tx("Open Live Processes")}
              </Button>
            }
          />
        </SettingsSection>
      </SettingsPageContainer>
    </SettingsCompactDescriptions>
  );
}
