import { useTx } from "../../i18n";
import { THREAD_LIFECYCLE_LABELS } from "@specweave-studio/shared/threadLifecycleLabels";
import { TeamRulesSection } from "./TeamRulesSection";
import { DEFAULT_UNIFIED_SETTINGS, type DiffLayout } from "@specweave-studio/contracts/settings";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";
import { useSettingsScope } from "./SettingsScopeContext";
import { ProjectDefaultsSettings } from "./ProjectDefaultsSettings";
import { isMacPlatform } from "../../lib/utils";
import { DraftInput } from "../ui/draft-input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { ScopedSwitch } from "./ScopedSwitch";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsCompactDescriptions,
  SettingsSection,
} from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";

const DIFF_LAYOUT_LABELS: Record<DiffLayout, string> = {
  stacked: "Stacked",
  split: "Split",
};

/** Projects > Threads: what new threads start with and how threads behave. */
export function ThreadsSettingsPanel() {
  const tx = useTx();
  const modifierLabel = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { scope, environment, connectedEnvironments } = useSettingsScope();
  // The representative environment supplies the provider list for pickers;
  // a fanned-out model choice is validated against every target before it
  // is written. Per-machine tuning (background activity overrides) still
  // needs exactly one environment.
  const environmentId = environment?.environmentId ?? null;
  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  const supportsAutoSettlement =
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every(
      (target) => target.serverConfig?.environment.capabilities.threadAutoSettlement === true,
    );
  const mixedAddProjectBaseDirectory = useScopedSettingsMixed(["addProjectBaseDirectory"]);

  return (
    <SettingsCompactDescriptions>
      <SettingsPageContainer>
        <TeamRulesSection environmentId={environmentId} />
        <ProjectDefaultsSettings category="general" modelRow="elsewhere" />

        <SettingsSection id="projects-and-threads" title="Projects & threads">
          {/* A picked project sets this with its other new-thread settings on the Project page. */}
          {isProjectScope ? null : (
            <SettingsRow
              serverScoped
              settingKeys={["newWorktreesStartFromOrigin"]}
              {...searchableSetting("start-from-origin")}
              description="Creates the worktree from the latest matching branch on origin instead of your local branch."
              resetAction={
                settings.newWorktreesStartFromOrigin !==
                DEFAULT_UNIFIED_SETTINGS.newWorktreesStartFromOrigin ? (
                  <SettingResetButton
                    label={tx("new worktrees start from origin")}
                    onClick={() =>
                      updateSettings({
                        newWorktreesStartFromOrigin:
                          DEFAULT_UNIFIED_SETTINGS.newWorktreesStartFromOrigin,
                      })
                    }
                  />
                ) : null
              }
              control={
                <ScopedSwitch
                  settingKeys={["newWorktreesStartFromOrigin"]}
                  checked={settings.newWorktreesStartFromOrigin}
                  onCheckedChange={(checked) =>
                    updateSettings({ newWorktreesStartFromOrigin: Boolean(checked) })
                  }
                  aria-label={tx("Start new worktrees from origin by default")}
                />
              }
            />
          )}
          <SettingsRow
            serverScoped
            settingKeys={["addProjectBaseDirectory"]}
            {...searchableSetting("add-project-starts-in")}
            description={tx('Leave empty to use "~/" when the Add Project browser opens.')}
            resetAction={
              settings.addProjectBaseDirectory !==
              DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory ? (
                <SettingResetButton
                  label={tx("add project base directory")}
                  onClick={() =>
                    updateSettings({
                      addProjectBaseDirectory: DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory,
                    })
                  }
                />
              ) : null
            }
            control={
              <DraftInput
                size="sm"
                className="w-full sm:w-72"
                value={mixedAddProjectBaseDirectory ? "" : settings.addProjectBaseDirectory}
                onCommit={(next) => updateSettings({ addProjectBaseDirectory: next })}
                placeholder={mixedAddProjectBaseDirectory ? tx("Mixed") : "~/"}
                spellCheck={false}
                aria-label={tx("Add project base directory")}
              />
            }
          />
        </SettingsSection>

        <SettingsSection id="thread-behavior" title="Thread behavior">
          <SettingsRow
            {...searchableSetting("follow-up-behavior")}
            description={
              settings.sendShortcut === "mod-enter-multiline"
                ? tx(
                    "Queue follow-ups while the agent runs or steer the current run. Press {modifier} + Enter for single-line prompts or {modifier} + Shift + Enter for multiline prompts to do the opposite for one message.",
                    { modifier: modifierLabel },
                  )
                : tx(
                    "Queue follow-ups while the agent runs or steer the current run. Press {shortcut} + Enter to do the opposite for one message.",
                    {
                      shortcut:
                        settings.sendShortcut === "mod-enter"
                          ? `${modifierLabel} + Shift`
                          : modifierLabel,
                    },
                  )
            }
            resetAction={
              settings.followUpBehavior !== DEFAULT_UNIFIED_SETTINGS.followUpBehavior ? (
                <SettingResetButton
                  label={tx("follow-up behavior")}
                  onClick={() =>
                    updateSettings({
                      followUpBehavior: DEFAULT_UNIFIED_SETTINGS.followUpBehavior,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.followUpBehavior}
                onValueChange={(value) => {
                  if (value === "queue" || value === "steer") {
                    updateSettings({ followUpBehavior: value });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-auto min-w-0"
                  aria-label={tx("Follow-up behavior")}
                >
                  <SelectValue>
                    {settings.followUpBehavior === "queue" ? tx("Queue") : tx("Steer")}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem value="queue">{tx("Queue")}</SelectItem>
                  <SelectItem value="steer">{tx("Steer")}</SelectItem>
                </SelectPopup>
              </Select>
            }
          />
          {supportsAutoSettlement ? (
            <>
              <SettingsRow
                serverScoped
                settingKeys={["sidebarAutoSettleOnMerge"]}
                {...searchableSetting("auto-settle-merged-threads")}
                description="Resolve only when every relevant pull request is merged and the latest turn has recorded delivery evidence: push, merge, deployment and verification. A merge alone or unknown evidence keeps the thread active."
                resetAction={
                  settings.sidebarAutoSettleOnMerge !==
                  DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnMerge ? (
                    <SettingResetButton
                      label={tx("auto-resolve on verified merge")}
                      onClick={() =>
                        updateSettings({
                          sidebarAutoSettleOnMerge:
                            DEFAULT_UNIFIED_SETTINGS.sidebarAutoSettleOnMerge,
                        })
                      }
                    />
                  ) : null
                }
                control={
                  <ScopedSwitch
                    settingKeys={["sidebarAutoSettleOnMerge"]}
                    checked={settings.sidebarAutoSettleOnMerge}
                    onCheckedChange={(checked) =>
                      updateSettings({ sidebarAutoSettleOnMerge: Boolean(checked) })
                    }
                    aria-label={THREAD_LIFECYCLE_LABELS.autoResolveMerged}
                  />
                }
              />

              <p className="px-3 py-3 text-sm text-muted-foreground sm:px-4">
                {tx(
                  "Inactivity never resolves work. Snooze hides a thread temporarily while work remains active; completion, errors and approval requests can wake it early.",
                )}
              </p>
            </>
          ) : null}
          <SettingsRow
            serverScoped
            {...searchableSetting("auto-resume-limited-threads")}
            description="Resume usage-limit stops at the reported reset time. Each thread can cancel its scheduled continuation."
            settingKeys={["autoResumeLimitedThreads"]}
            control={
              <ScopedSwitch
                settingKeys={["autoResumeLimitedThreads"]}
                checked={settings.autoResumeLimitedThreads}
                onCheckedChange={(checked) =>
                  updateSettings({ autoResumeLimitedThreads: Boolean(checked) })
                }
                aria-label={tx("Auto-resume limited threads")}
              />
            }
          />
          <SettingsRow
            serverScoped
            {...searchableSetting("snooze-limited-threads")}
            description="Snooze usage-limit stops until the reported reset time. Combine with auto-resume to continue when they wake."
            settingKeys={["snoozeLimitedThreads"]}
            control={
              <ScopedSwitch
                settingKeys={["snoozeLimitedThreads"]}
                checked={settings.snoozeLimitedThreads}
                onCheckedChange={(checked) =>
                  updateSettings({ snoozeLimitedThreads: Boolean(checked) })
                }
                aria-label={tx("Snooze limited threads")}
              />
            }
          />
        </SettingsSection>

        <SettingsSection id="diffs" title="Diffs">
          <SettingsRow
            {...searchableSetting("hide-whitespace-changes")}
            description="Set whether the diff panel ignores whitespace-only edits by default."
            resetAction={
              settings.diffIgnoreWhitespace !== DEFAULT_UNIFIED_SETTINGS.diffIgnoreWhitespace ? (
                <SettingResetButton
                  label={tx("diff whitespace changes")}
                  onClick={() =>
                    updateSettings({
                      diffIgnoreWhitespace: DEFAULT_UNIFIED_SETTINGS.diffIgnoreWhitespace,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.diffIgnoreWhitespace}
                onCheckedChange={(checked) =>
                  updateSettings({ diffIgnoreWhitespace: Boolean(checked) })
                }
                aria-label={tx("Hide whitespace changes by default")}
              />
            }
          />
          <SettingsRow
            {...searchableSetting("default-diff-file-state")}
            description="Start with files expanded or collapsed when opening diffs or a pull request's Code tab."
            resetAction={
              settings.diffFilesCollapsed !== DEFAULT_UNIFIED_SETTINGS.diffFilesCollapsed ? (
                <SettingResetButton
                  label={tx("default diff file state")}
                  onClick={() =>
                    updateSettings({
                      diffFilesCollapsed: DEFAULT_UNIFIED_SETTINGS.diffFilesCollapsed,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.diffFilesCollapsed ? "collapsed" : "expanded"}
                onValueChange={(value) => {
                  if (value === "expanded" || value === "collapsed") {
                    updateSettings({ diffFilesCollapsed: value === "collapsed" });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full sm:w-40"
                  aria-label={tx("Default diff file state")}
                >
                  <SelectValue>
                    {settings.diffFilesCollapsed ? tx("Collapsed") : tx("Expanded")}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value="expanded">
                    {tx("Expanded")}
                  </SelectItem>
                  <SelectItem hideIndicator value="collapsed">
                    {tx("Collapsed")}
                  </SelectItem>
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            {...searchableSetting("diff-layout")}
            description="Show diffs stacked or side by side. The toggle in the diff toolbar changes this too."
            resetAction={
              settings.diffLayout !== DEFAULT_UNIFIED_SETTINGS.diffLayout ? (
                <SettingResetButton
                  label={tx("diff layout")}
                  onClick={() =>
                    updateSettings({ diffLayout: DEFAULT_UNIFIED_SETTINGS.diffLayout })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.diffLayout}
                onValueChange={(value) => {
                  if (value === "stacked" || value === "split") {
                    updateSettings({ diffLayout: value });
                  }
                }}
              >
                <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={tx("Diff layout")}>
                  <SelectValue>{DIFF_LAYOUT_LABELS[settings.diffLayout]}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value="stacked">
                    {DIFF_LAYOUT_LABELS.stacked}
                  </SelectItem>
                  <SelectItem hideIndicator value="split">
                    {DIFF_LAYOUT_LABELS.split}
                  </SelectItem>
                </SelectPopup>
              </Select>
            }
          />
        </SettingsSection>
      </SettingsPageContainer>
    </SettingsCompactDescriptions>
  );
}
