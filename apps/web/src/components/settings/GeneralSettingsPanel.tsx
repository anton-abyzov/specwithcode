import { useTx } from "../../i18n";
import { SettingsGroup } from "./SettingsGroup";
import { NotificationSettings } from "./NotificationSettings";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { type SidebarProjectGroupingMode } from "@specweave-studio/contracts";
import {
  DEFAULT_UNIFIED_SETTINGS,
  type ResponseStreamingMode,
  PromptSuggestionsMode,
  type QuitConfirmationMode,
  SidebarProjectSortOrder,
} from "@specweave-studio/contracts/settings";
import * as Schema from "effect/Schema";
import {
  APP_TAGLINE,
  HOSTED_APP_CHANNEL,
  HOSTED_APP_CHANNEL_LABEL,
  SI_MEANING_LINE,
} from "../../branding";
import {
  canCheckForUpdate,
  describeDesktopUpdateStatus,
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateReleaseUrl,
  getDesktopUpdateInstallConfirmationMessage,
  isDesktopUpdateButtonDisabled,
  resolveDesktopUpdateButtonAction,
} from "../../components/desktopUpdate.logic";
import { openDesktopUpdateReleaseNotes } from "../../components/desktopUpdate.toast";
import { requestRestartToUpdate } from "../../components/sidebar/restartToUpdateRequests";
import { isElectron } from "../../env";
import { PersiWordmark } from "../PersiWordmark";
import { SiLabel } from "../SiLabel";
import { buildHostedChannelSelectionUrl, type HostedAppChannel } from "../../hostedPairing";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { ensureLocalApi } from "../../localApi";
import { isMacPlatform } from "../../lib/utils";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  isProjectGroupingEnabled,
  projectGroupingModeFromToggle,
  readLastEnabledProjectGroupingMode,
  rememberEnabledProjectGroupingMode,
} from "./SettingsPanels.logic";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsCollapsibleSection,
  SettingsCompactDescriptions,
  SettingsSection,
  useSettingsSearchTarget,
  useSettingsSearchTargetId,
} from "./settingsLayout";
import { searchableSetting } from "./settingsSearch";
import { GuidedTourButton } from "../studio/guidedTour/GuidedTourSetting";
import { GUIDED_TOUR_SETTING_DESCRIPTION } from "../studio/guidedTour/guidedTour.logic";
import { SendFeedbackButton } from "../github/SendFeedback";
import { StarOnGitHubButton } from "../github/StarOnGitHub";
import { AboutVersionTitle } from "./SettingsPanels";

const RESPONSE_STREAMING_MODE_LABELS: Record<ResponseStreamingMode, string> = {
  turn: "Wait for the full response",
  paragraph: "Show finished paragraphs",
};

const RESPONSE_STREAMING_MODE_DESCRIPTIONS: Record<ResponseStreamingMode, string> = {
  turn: "Text appears once the agent finishes its turn.",
  paragraph: "Each paragraph or code block appears as soon as it is complete.",
};

const PROMPT_SUGGESTIONS_MODE_LABELS: Record<PromptSuggestionsMode, string> = {
  all: "All providers",
  native: "Claude's own only",
  off: "Off",
};

const PROMPT_SUGGESTIONS_MODE_DESCRIPTIONS: Record<PromptSuggestionsMode, string> = {
  all: "Suggest a next prompt after each reply: Claude's own, or one written by the text generation model for other providers. Press Tab to use it.",
  native: "Suggest a next prompt only when Claude sends one with its reply. Press Tab to use it.",
  off: "Never suggest a next prompt.",
};

const SIDEBAR_PROJECT_SORT_ORDER_LABELS: Record<SidebarProjectSortOrder, string> = {
  updated_at: "Last user message",
  created_at: "Created at",
  manual: "Manual",
};

const isSidebarProjectSortOrder = Schema.is(SidebarProjectSortOrder);

const TIMESTAMP_FORMAT_LABELS = {
  locale: "System default",
  "12-hour": "12-hour",
  "24-hour": "24-hour",
} as const;

const QUIT_CONFIRMATION_MODE_LABELS: Record<QuitConfirmationMode, string> = {
  direct: "Direct",
  hold: "Hold",
  "double-click": "Double press",
};

function AboutVersionSection() {
  const tx = useTx();
  const updateState = useDesktopUpdateState();
  const [isUpdateActionPending, setIsUpdateActionPending] = useState(false);

  const hasDesktopBridge = typeof window !== "undefined" && Boolean(window.desktopBridge);

  // Opening this page checks when the last check is over a minute old, so
  // the row never reports an old "Up to date".
  useEffect(() => {
    void window.desktopBridge?.checkForUpdateIfStale?.().catch(() => undefined);
  }, []);
  const selectedHostedAppChannel = hasDesktopBridge ? null : HOSTED_APP_CHANNEL;

  const handleButtonClick = useCallback(async () => {
    const bridge = window.desktopBridge;
    if (!bridge) return;

    const action = updateState ? resolveDesktopUpdateButtonAction(updateState) : "none";

    if (action === "download") {
      void bridge.downloadUpdate().catch((error: unknown) => {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not download update",
            description: error instanceof Error ? error.message : "Download failed.",
          }),
        );
      });
      return;
    }

    if (action === "install") {
      if (isUpdateActionPending) return;
      // The same install as the sidebar's button: it asks only when work
      // runs, and updates the service on this Mac first when it is behind.
      if (requestRestartToUpdate()) return;
      setIsUpdateActionPending(true);
      let confirmed = false;
      try {
        confirmed = await ensureLocalApi().dialogs.confirm(
          getDesktopUpdateInstallConfirmationMessage(
            updateState ?? { availableVersion: null, downloadedVersion: null },
          ),
        );
      } catch (error) {
        setIsUpdateActionPending(false);
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not confirm update",
            description: error instanceof Error ? error.message : "Update confirmation failed.",
          }),
        );
        return;
      }
      if (!confirmed) {
        setIsUpdateActionPending(false);
        return;
      }
      const expectedVersion = updateState?.downloadedVersion ?? null;
      void bridge
        .installUpdate(expectedVersion ? { expectedVersion } : undefined)
        .catch((error: unknown) => {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: "Could not install update",
              description: error instanceof Error ? error.message : "Install failed.",
            }),
          );
        })
        .finally(() => setIsUpdateActionPending(false));
      return;
    }

    if (typeof bridge.checkForUpdate !== "function") return;
    void bridge
      .checkForUpdate()
      .then((result) => {
        if (!result.checked) {
          toastManager.add(
            stackedThreadToast({
              type: "error",
              title: "Could not check for updates",
              description:
                result.state.message ?? "Automatic updates are not available in this build.",
            }),
          );
        }
      })
      .catch((error: unknown) => {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: "Could not check for updates",
            description: error instanceof Error ? error.message : "Update check failed.",
          }),
        );
      });
  }, [isUpdateActionPending, updateState]);

  const action = updateState ? resolveDesktopUpdateButtonAction(updateState) : "none";
  const buttonTooltip = updateState ? getDesktopUpdateButtonTooltip(updateState) : null;
  const buttonDisabled =
    action === "none"
      ? !canCheckForUpdate(updateState)
      : isDesktopUpdateButtonDisabled(updateState);

  const actionLabel: Record<string, string> = { download: "Download", install: "Install" };
  // The status ("Up to date", "Last checked …") is in the description; the
  // button always says what a click does.
  const statusLabel: Record<string, string> = {
    checking: "Checking…",
    downloading: "Downloading…",
  };
  const buttonLabel = actionLabel[action] ?? statusLabel[updateState?.status ?? ""] ?? "Check now";
  const releaseNotesUrl =
    action === "download" || action === "install"
      ? getDesktopUpdateReleaseUrl(
          updateState?.downloadedVersion ?? updateState?.availableVersion ?? null,
        )
      : null;
  const description = (
    <>
      {describeDesktopUpdateStatus(
        updateState,
        updateState?.checkedAt ? formatRelativeTimeLabel(updateState.checkedAt) || null : null,
      )}
      {releaseNotesUrl ? (
        <button
          type="button"
          className="ml-1.5 inline cursor-pointer underline decoration-dotted underline-offset-4 hover:text-foreground"
          onClick={() => void openDesktopUpdateReleaseNotes(window.desktopBridge, releaseNotesUrl)}
        >
          {tx("What's new")}
        </button>
      ) : null}
    </>
  );

  return (
    <>
      <SettingsRow
        id={searchableSetting("about-version").id}
        title={<AboutVersionTitle />}
        description={description}
        control={
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={buttonDisabled || isUpdateActionPending}
                  onClick={handleButtonClick}
                >
                  {buttonLabel}
                </Button>
              }
            />
            {buttonTooltip ? <TooltipPopup>{buttonTooltip}</TooltipPopup> : null}
          </Tooltip>
        }
      />
      {selectedHostedAppChannel ? (
        <SettingsRow
          title="Update track"
          description="Switches the hosted app release channel."
          control={
            <Select
              value={selectedHostedAppChannel}
              onValueChange={(value) => {
                if (value === selectedHostedAppChannel) return;
                window.location.assign(
                  buildHostedChannelSelectionUrl({ channel: value as HostedAppChannel }),
                );
              }}
            >
              <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={tx("Update track")}>
                <SelectValue>{HOSTED_APP_CHANNEL_LABEL}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem hideIndicator value="latest">
                  {tx("Latest")}
                </SelectItem>
                <SelectItem hideIndicator value="nightly">
                  {tx("Nightly")}
                </SelectItem>
              </SelectPopup>
            </Select>
          }
        />
      ) : null}
    </>
  );
}

const LEGACY_FEATURE_TARGET_IDS: ReadonlySet<string> = new Set([
  "legacy-plan-mode",
  "legacy-sidebar",
  "inbox-sidebar",
]);

/**
 * Retired features kept only for users who still depend on them. Collapsed by
 * default so they stay out of the everyday settings path; a settings-search
 * jump to one of the rows unfolds the section.
 */
function LegacyFeaturesSection() {
  const tx = useTx();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const [open, setOpen] = useState(false);
  const searchTargetId = useSettingsSearchTargetId();
  const targetRef = useSettingsSearchTarget<HTMLElement>("legacy-features");
  // Unfold once per search jump; tracking the handled id lets the user fold
  // the section back up without the still-set target immediately reopening it.
  const lastExpandedTargetRef = useRef<string | null>(null);
  useEffect(() => {
    if (searchTargetId === null) {
      // A handled jump clears the target; forgetting it here lets a later
      // jump to the same row expand the section again.
      lastExpandedTargetRef.current = null;
      return;
    }
    if (!LEGACY_FEATURE_TARGET_IDS.has(searchTargetId)) return;
    if (lastExpandedTargetRef.current === searchTargetId) return;
    lastExpandedTargetRef.current = searchTargetId;
    setOpen(true);
  }, [searchTargetId]);

  return (
    <section id="legacy-features" ref={targetRef} tabIndex={-1} className="space-y-2.5">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger className="group flex min-h-8 w-full items-center gap-2 px-3 sm:px-4">
          <h2 className="text-sm font-normal text-foreground/70 transition-colors group-hover:text-foreground">
            {tx("Legacy features")}
          </h2>
          <ChevronRightIcon className="size-4 text-muted-foreground transition-transform duration-200 group-data-panel-open:rotate-90" />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <SettingsGroup>
            <SettingsRow
              {...searchableSetting("legacy-plan-mode")}
              description="Restore Build/Plan, /plan, /default, and Shift+Tab. Off uses build mode."
              control={
                <Switch
                  checked={settings.planModeEnabled}
                  onCheckedChange={(checked) => {
                    updateSettings({ planModeEnabled: Boolean(checked) });
                  }}
                  aria-label={tx("Plan mode (legacy)")}
                />
              }
            />
            <SettingsRow
              {...searchableSetting("legacy-sidebar")}
              description="Restore per-project thread trees instead of the default flat sidebar."
              control={
                <Switch
                  checked={settings.legacySidebarEnabled}
                  onCheckedChange={(checked) =>
                    updateSettings({ legacySidebarEnabled: Boolean(checked) })
                  }
                  aria-label={tx("Sidebar (legacy)")}
                />
              }
            />
            <SettingsRow
              {...searchableSetting("inbox-sidebar")}
              description="Restore the Projects and Recent tabs with pinning and snooze instead of projects and chats."
              control={
                <Switch
                  checked={settings.inboxSidebarEnabled}
                  onCheckedChange={(checked) =>
                    updateSettings({ inboxSidebarEnabled: Boolean(checked) })
                  }
                  aria-label={tx("Sidebar (inbox)")}
                />
              }
            />
          </SettingsGroup>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}

/** App > General: how the window looks and behaves. */
export function GeneralSettingsPanel() {
  const tx = useTx();
  const modifierLabel = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";
  const sendShortcutOptions = [
    { value: "enter", label: "Enter" },
    { value: "mod-enter-multiline", label: `${modifierLabel} + Enter for multiline prompts` },
    { value: "mod-enter", label: `${modifierLabel} + Enter always` },
  ] as const;
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixedResponseStreamingMode = useScopedSettingsMixed(["responseStreamingMode"]);
  const mixedPromptSuggestions = useScopedSettingsMixed(["promptSuggestions"]);
  const lastEnabledProjectGroupingMode = useRef<SidebarProjectGroupingMode>(
    readLastEnabledProjectGroupingMode(),
  );

  return (
    <SettingsCompactDescriptions>
      <SettingsPageContainer>
        <SettingsSection id="organization" title="Organization">
          <SettingsRow
            {...searchableSetting("project-grouping")}
            description="Combine matching repositories across environments."
            resetAction={
              settings.sidebarProjectGroupingMode !==
              DEFAULT_UNIFIED_SETTINGS.sidebarProjectGroupingMode ? (
                <SettingResetButton
                  label={tx("project grouping")}
                  onClick={() =>
                    updateSettings({
                      sidebarProjectGroupingMode:
                        DEFAULT_UNIFIED_SETTINGS.sidebarProjectGroupingMode,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={isProjectGroupingEnabled(settings.sidebarProjectGroupingMode)}
                onCheckedChange={(checked) => {
                  if (!checked && settings.sidebarProjectGroupingMode !== "separate") {
                    lastEnabledProjectGroupingMode.current = settings.sidebarProjectGroupingMode;
                    rememberEnabledProjectGroupingMode(settings.sidebarProjectGroupingMode);
                  }
                  updateSettings({
                    sidebarProjectGroupingMode: projectGroupingModeFromToggle(
                      checked,
                      lastEnabledProjectGroupingMode.current,
                    ),
                  });
                }}
                aria-label={tx("Project grouping")}
              />
            }
          />
          <SettingsRow
            {...searchableSetting("project-order")}
            description="Order of projects in the sidebar project picker and command palette."
            resetAction={
              settings.sidebarProjectSortOrder !==
              DEFAULT_UNIFIED_SETTINGS.sidebarProjectSortOrder ? (
                <SettingResetButton
                  label={tx("project order")}
                  onClick={() =>
                    updateSettings({
                      sidebarProjectSortOrder: DEFAULT_UNIFIED_SETTINGS.sidebarProjectSortOrder,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.sidebarProjectSortOrder}
                onValueChange={(value) => {
                  if (isSidebarProjectSortOrder(value)) {
                    updateSettings({ sidebarProjectSortOrder: value });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full sm:w-44"
                  aria-label={tx("Project order")}
                >
                  <SelectValue>
                    {SIDEBAR_PROJECT_SORT_ORDER_LABELS[settings.sidebarProjectSortOrder]}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {SidebarProjectSortOrder.literals.map((sortOrder) => (
                    <SelectItem hideIndicator key={sortOrder} value={sortOrder}>
                      {SIDEBAR_PROJECT_SORT_ORDER_LABELS[sortOrder]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />

          <SettingsRow
            {...searchableSetting("working-shelf")}
            description="Fold working and monitoring threads into a Working section. They return to the top of the inbox when they need you."
            resetAction={
              settings.sidebarWorkingShelfEnabled !==
              DEFAULT_UNIFIED_SETTINGS.sidebarWorkingShelfEnabled ? (
                <SettingResetButton
                  label={tx("working section")}
                  onClick={() =>
                    updateSettings({
                      sidebarWorkingShelfEnabled:
                        DEFAULT_UNIFIED_SETTINGS.sidebarWorkingShelfEnabled,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.sidebarWorkingShelfEnabled}
                onCheckedChange={(checked) =>
                  updateSettings({ sidebarWorkingShelfEnabled: Boolean(checked) })
                }
                aria-label={tx("Working section (beta)")}
              />
            }
          />
        </SettingsSection>

        <SettingsSection id="behavior" title="Behavior">
          <NotificationSettings />
          <SettingsRow
            {...searchableSetting("input-needed-alerts")}
            description="Notify when a thread needs your answer or approval. Connect notifications above first. Disconnect overrides this switch on this device."
            control={
              <Switch
                checked={settings.inputNeededAlertsEnabled}
                onCheckedChange={(checked) => updateSettings({ inputNeededAlertsEnabled: checked })}
                aria-label={tx("Alert when a thread needs you")}
              />
            }
          />
          <SettingsRow
            {...searchableSetting("in-app-notifications")}
            description="Show a toast when another thread finishes, fails, or needs input or approval while this app has focus."
            control={
              <Switch
                checked={settings.inAppNotificationsEnabled}
                onCheckedChange={(checked) =>
                  updateSettings({ inAppNotificationsEnabled: checked })
                }
                aria-label={tx("In-app notifications")}
              />
            }
          />
          <SettingsRow
            {...searchableSetting("time-format")}
            description="System default follows your browser or OS clock preference."
            resetAction={
              settings.timestampFormat !== DEFAULT_UNIFIED_SETTINGS.timestampFormat ? (
                <SettingResetButton
                  label={tx("time format")}
                  onClick={() =>
                    updateSettings({
                      timestampFormat: DEFAULT_UNIFIED_SETTINGS.timestampFormat,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.timestampFormat}
                onValueChange={(value) => {
                  if (value === "locale" || value === "12-hour" || value === "24-hour") {
                    updateSettings({ timestampFormat: value });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full sm:w-40"
                  aria-label={tx("Timestamp format")}
                >
                  <SelectValue>{TIMESTAMP_FORMAT_LABELS[settings.timestampFormat]}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value="locale">
                    {TIMESTAMP_FORMAT_LABELS.locale}
                  </SelectItem>
                  <SelectItem hideIndicator value="12-hour">
                    {TIMESTAMP_FORMAT_LABELS["12-hour"]}
                  </SelectItem>
                  <SelectItem hideIndicator value="24-hour">
                    {TIMESTAMP_FORMAT_LABELS["24-hour"]}
                  </SelectItem>
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            {...searchableSetting("send-shortcut")}
            description="Choose when Enter sends a prompt or inserts a new line"
            resetAction={
              settings.sendShortcut !== DEFAULT_UNIFIED_SETTINGS.sendShortcut ? (
                <SettingResetButton
                  label={tx("send shortcut")}
                  onClick={() =>
                    updateSettings({ sendShortcut: DEFAULT_UNIFIED_SETTINGS.sendShortcut })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={settings.sendShortcut}
                onValueChange={(value) => {
                  const option = sendShortcutOptions.find((option) => option.value === value);
                  if (option) updateSettings({ sendShortcut: option.value });
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-auto min-w-0 max-w-full"
                  aria-label={tx("Send shortcut")}
                >
                  <SelectValue>
                    {
                      sendShortcutOptions.find((option) => option.value === settings.sendShortcut)
                        ?.label
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {sendShortcutOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      <span className="flex items-center justify-between gap-4">
                        {option.label}
                        {settings.sendShortcut === option.value && <CheckIcon aria-hidden="true" />}
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />

          <SettingsRow
            {...searchableSetting("guided-tour")}
            description={GUIDED_TOUR_SETTING_DESCRIPTION}
            control={<GuidedTourButton />}
          />
        </SettingsSection>

        <SettingsCollapsibleSection id="composer-and-diffs" title="Composer" count={7}>
          <SettingsRow
            serverScoped
            settingKeys={["responseStreamingMode"]}
            {...searchableSetting("response-streaming")}
            description={
              mixedResponseStreamingMode
                ? "The selected targets use different streaming modes."
                : RESPONSE_STREAMING_MODE_DESCRIPTIONS[settings.responseStreamingMode]
            }
            resetAction={
              settings.responseStreamingMode !== DEFAULT_UNIFIED_SETTINGS.responseStreamingMode ? (
                <SettingResetButton
                  label={tx("response streaming")}
                  onClick={() =>
                    updateSettings({
                      responseStreamingMode: DEFAULT_UNIFIED_SETTINGS.responseStreamingMode,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={mixedResponseStreamingMode ? null : settings.responseStreamingMode}
                onValueChange={(value) => {
                  if (value === "turn" || value === "paragraph") {
                    updateSettings({ responseStreamingMode: value });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full sm:w-56"
                  aria-label={tx("Response streaming")}
                >
                  <SelectValue>
                    {(value: ResponseStreamingMode | null) =>
                      value === null ? "Mixed" : RESPONSE_STREAMING_MODE_LABELS[value]
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  <SelectItem hideIndicator value="turn">
                    {RESPONSE_STREAMING_MODE_LABELS.turn}
                  </SelectItem>
                  <SelectItem hideIndicator value="paragraph">
                    {RESPONSE_STREAMING_MODE_LABELS.paragraph}
                  </SelectItem>
                </SelectPopup>
              </Select>
            }
          />
          <SettingsRow
            {...searchableSetting("proactive-panels")}
            description="Open linked pull requests first. Otherwise, open Changes for edits to at least 3 files or 50 lines."
            resetAction={
              settings.proactivePanelsEnabled !==
              DEFAULT_UNIFIED_SETTINGS.proactivePanelsEnabled ? (
                <SettingResetButton
                  label={tx("proactive panels")}
                  onClick={() =>
                    updateSettings({
                      proactivePanelsEnabled: DEFAULT_UNIFIED_SETTINGS.proactivePanelsEnabled,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.proactivePanelsEnabled}
                onCheckedChange={(checked) =>
                  updateSettings({ proactivePanelsEnabled: Boolean(checked) })
                }
                aria-label={tx("Proactive panels")}
              />
            }
          />

          <SettingsRow
            {...searchableSetting("skills-in-slash-menu")}
            description="Also include skills in the / command menu. Skills always appear when you type $."
            resetAction={
              settings.showSkillsInSlashMenu !== DEFAULT_UNIFIED_SETTINGS.showSkillsInSlashMenu ? (
                <SettingResetButton
                  label={tx("skills in slash menu")}
                  onClick={() =>
                    updateSettings({
                      showSkillsInSlashMenu: DEFAULT_UNIFIED_SETTINGS.showSkillsInSlashMenu,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.showSkillsInSlashMenu}
                onCheckedChange={(checked) =>
                  updateSettings({ showSkillsInSlashMenu: Boolean(checked) })
                }
                aria-label={tx("Show skills in slash menu")}
              />
            }
          />

          <SettingsRow
            {...searchableSetting("composer-rich-text")}
            description="Show formatted Markdown as you type."
            resetAction={
              settings.composerRichTextEnabled !==
              DEFAULT_UNIFIED_SETTINGS.composerRichTextEnabled ? (
                <SettingResetButton
                  label={tx("rich text composer")}
                  onClick={() =>
                    updateSettings({
                      composerRichTextEnabled: DEFAULT_UNIFIED_SETTINGS.composerRichTextEnabled,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.composerRichTextEnabled}
                onCheckedChange={(checked) =>
                  updateSettings({ composerRichTextEnabled: Boolean(checked) })
                }
                aria-label={tx("Rich text composer")}
              />
            }
          />

          <SettingsRow
            {...searchableSetting("composer-collapse")}
            description="Rest the composer of an existing thread into a single line when you scroll the conversation. Focus the composer or start typing to expand it again."
            resetAction={
              settings.composerCollapseOnScroll !==
              DEFAULT_UNIFIED_SETTINGS.composerCollapseOnScroll ? (
                <SettingResetButton
                  label={tx("collapse composer on scroll")}
                  onClick={() =>
                    updateSettings({
                      composerCollapseOnScroll: DEFAULT_UNIFIED_SETTINGS.composerCollapseOnScroll,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.composerCollapseOnScroll}
                onCheckedChange={(checked) =>
                  updateSettings({ composerCollapseOnScroll: Boolean(checked) })
                }
                aria-label={tx("Collapse composer on scroll")}
              />
            }
          />

          <SettingsRow
            {...searchableSetting("context-window-indicator")}
            description="Shows context window usage as a circular indicator in the composer, with where the conversation compacts."
            resetAction={
              settings.contextWindowMeterEnabled !==
              DEFAULT_UNIFIED_SETTINGS.contextWindowMeterEnabled ? (
                <SettingResetButton
                  label={tx("context window indicator")}
                  onClick={() =>
                    updateSettings({
                      contextWindowMeterEnabled: DEFAULT_UNIFIED_SETTINGS.contextWindowMeterEnabled,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.contextWindowMeterEnabled}
                onCheckedChange={(checked) =>
                  updateSettings({ contextWindowMeterEnabled: Boolean(checked) })
                }
                aria-label={tx("Context window indicator")}
              />
            }
          />

          <SettingsRow
            serverScoped
            settingKeys={["promptSuggestions"]}
            {...searchableSetting("prompt-suggestions")}
            description={
              mixedPromptSuggestions
                ? "The selected targets suggest prompts differently."
                : PROMPT_SUGGESTIONS_MODE_DESCRIPTIONS[settings.promptSuggestions]
            }
            resetAction={
              settings.promptSuggestions !== DEFAULT_UNIFIED_SETTINGS.promptSuggestions ? (
                <SettingResetButton
                  label={tx("suggested prompts")}
                  onClick={() =>
                    updateSettings({
                      promptSuggestions: DEFAULT_UNIFIED_SETTINGS.promptSuggestions,
                    })
                  }
                />
              ) : null
            }
            control={
              <Select
                value={mixedPromptSuggestions ? null : settings.promptSuggestions}
                onValueChange={(value) => {
                  if (Schema.is(PromptSuggestionsMode)(value)) {
                    updateSettings({ promptSuggestions: value });
                  }
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="w-full sm:w-44"
                  aria-label={tx("Suggested prompts")}
                >
                  <SelectValue>
                    {(value: PromptSuggestionsMode | null) =>
                      value === null ? "Mixed" : PROMPT_SUGGESTIONS_MODE_LABELS[value]
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {PromptSuggestionsMode.literals.map((mode) => (
                    <SelectItem hideIndicator key={mode} value={mode}>
                      {PROMPT_SUGGESTIONS_MODE_LABELS[mode]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
        </SettingsCollapsibleSection>

        <SettingsCollapsibleSection
          id="confirmations"
          title="Confirmations"
          count={isElectron ? 4 : 3}
        >
          <SettingsRow
            {...searchableSetting("unpin-confirmation")}
            description="Ask before unpinning a thread from the pinned section."
            resetAction={
              settings.confirmThreadUnpin !== DEFAULT_UNIFIED_SETTINGS.confirmThreadUnpin ? (
                <SettingResetButton
                  label={tx("unpin confirmation")}
                  onClick={() =>
                    updateSettings({
                      confirmThreadUnpin: DEFAULT_UNIFIED_SETTINGS.confirmThreadUnpin,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.confirmThreadUnpin}
                onCheckedChange={(checked) =>
                  updateSettings({ confirmThreadUnpin: Boolean(checked) })
                }
                aria-label={tx("Confirm thread unpinning")}
              />
            }
          />

          <SettingsRow
            {...searchableSetting("archive-confirmation")}
            description="Require a second click on the inline archive action before a thread is archived."
            resetAction={
              settings.confirmThreadArchive !== DEFAULT_UNIFIED_SETTINGS.confirmThreadArchive ? (
                <SettingResetButton
                  label={tx("archive confirmation")}
                  onClick={() =>
                    updateSettings({
                      confirmThreadArchive: DEFAULT_UNIFIED_SETTINGS.confirmThreadArchive,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.confirmThreadArchive}
                onCheckedChange={(checked) =>
                  updateSettings({ confirmThreadArchive: Boolean(checked) })
                }
                aria-label={tx("Confirm thread archiving")}
              />
            }
          />

          <SettingsRow
            {...searchableSetting("delete-confirmation")}
            description="Ask before deleting a thread and its chat history."
            resetAction={
              settings.confirmThreadDelete !== DEFAULT_UNIFIED_SETTINGS.confirmThreadDelete ? (
                <SettingResetButton
                  label={tx("delete confirmation")}
                  onClick={() =>
                    updateSettings({
                      confirmThreadDelete: DEFAULT_UNIFIED_SETTINGS.confirmThreadDelete,
                    })
                  }
                />
              ) : null
            }
            control={
              <Switch
                checked={settings.confirmThreadDelete}
                onCheckedChange={(checked) =>
                  updateSettings({ confirmThreadDelete: Boolean(checked) })
                }
                aria-label={tx("Confirm thread deletion")}
              />
            }
          />

          {isElectron ? (
            <SettingsRow
              {...searchableSetting("quit-confirmation")}
              description="Hold mode also quits on two quick presses."
              resetAction={
                settings.confirmQuit !== DEFAULT_UNIFIED_SETTINGS.confirmQuit ? (
                  <SettingResetButton
                    label={tx("quit shortcut behavior")}
                    onClick={() =>
                      updateSettings({ confirmQuit: DEFAULT_UNIFIED_SETTINGS.confirmQuit })
                    }
                  />
                ) : null
              }
              control={
                <Select
                  value={settings.confirmQuit}
                  onValueChange={(value) => {
                    if (value === "direct" || value === "hold" || value === "double-click") {
                      updateSettings({ confirmQuit: value });
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-full sm:w-40"
                    aria-label={tx("Quit shortcut behavior")}
                  >
                    <SelectValue>{QUIT_CONFIRMATION_MODE_LABELS[settings.confirmQuit]}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {Object.entries(QUIT_CONFIRMATION_MODE_LABELS).map(([value, label]) => (
                      <SelectItem hideIndicator key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              }
            />
          ) : null}
        </SettingsCollapsibleSection>

        <SettingsCollapsibleSection id="general-advanced" title="Advanced" count={1}>
          <SettingsRow
            {...searchableSetting("what-you-can-do")}
            description="A short checklist on Overview, ticked from what you have set up. It goes away once everything is done."
            control={
              <Switch
                checked={!settings.whatYouCanDoDismissed}
                onCheckedChange={(checked) => updateSettings({ whatYouCanDoDismissed: !checked })}
                aria-label={tx("Show What you can do")}
              />
            }
          />
        </SettingsCollapsibleSection>

        <SettingsSection id="about" title="About">
          <div className="flex flex-col gap-2 px-4 py-3" data-about-brand="">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <PersiWordmark className="h-6 w-auto shrink-0 text-foreground" />
              <span className="text-sm text-muted-foreground">{APP_TAGLINE}</span>
            </div>
            <div className="flex flex-col gap-1" data-about-si="">
              <SiLabel />
              <span className="text-xs text-muted-foreground">{SI_MEANING_LINE}</span>
            </div>
          </div>
          {isElectron || HOSTED_APP_CHANNEL ? (
            <>
              <AboutVersionSection />
            </>
          ) : (
            <SettingsRow
              id={searchableSetting("about-version").id}
              title={<AboutVersionTitle />}
              description="Current version of the application."
            />
          )}
          <SettingsRow
            {...searchableSetting("star-on-github")}
            description="Persi is open source under the MIT License. A star helps other developers find it."
            control={<StarOnGitHubButton />}
          />
          <SettingsRow
            {...searchableSetting("send-feedback")}
            description="Report a bug, suggest an idea or ask a question. Opens a GitHub issue form with the app version, OS and machine count filled in; nothing else is sent."
            control={<SendFeedbackButton />}
          />
          <SettingsRow
            {...searchableSetting("usage-data")}
            description="Off by default. The server sends product usage events only when STUDIO_TELEMETRY_ENABLED is set to true in its environment."
          />
          <SettingsRow
            {...searchableSetting("open-source-licenses")}
            description="Notices for dependencies, assets, and optional tools used by Persi."
            control={
              <Button
                render={<Link to="/settings/open-source-licenses" />}
                size="sm"
                variant="outline"
              >
                {tx("View licenses")}
              </Button>
            }
          />
        </SettingsSection>

        <LegacyFeaturesSection />
      </SettingsPageContainer>
    </SettingsCompactDescriptions>
  );
}
