import {
  ArchiveInactiveThreadsAfterDays,
  DEFAULT_KEEP_ACTIVE_THREADS_PER_PROJECT,
  KeepActiveThreadsPerProject,
  WorktreeLocationMode,
} from "./workspaceLifecycleSettings.ts";
export {
  ArchiveInactiveThreadsAfterDays,
  DEFAULT_KEEP_ACTIVE_THREADS_PER_PROJECT,
  KeepActiveThreadsPerProject,
  WorktreeLocationMode,
  resolveWorktreeLocationMode,
} from "./workspaceLifecycleSettings.ts";
import {
  StorageCleanupSettings,
  StorageCleanupSettingsPatch,
  StorageRetentionDays,
} from "./storageCleanupSettings.ts";
export * from "./storageCleanupSettings.ts";
import { MaxBootedDevices, SshDeviceHostConfigs } from "./device.ts";
import { SkillInstallScope } from "./projectSkillRepos.ts";
import { ExternalBrowserTarget } from "./externalBrowser.ts";
import {
  DEFAULT_KEEP_AWAKE_BATTERY_FLOOR_PERCENT,
  DEFAULT_KEEP_AWAKE_ON_BATTERY,
  KeepAwakeBatteryFloorPercent,
  KeepAwakeOnBattery,
} from "./keepAwake.ts";
import {
  AuthSettingsWriteScope,
  AuthProvidersManageScope,
  AuthOrchestrationOperateScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
} from "./auth.ts";
import * as Effect from "effect/Effect";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import {
  EnvironmentId,
  ForwardCompatibleNullable,
  ForwardCompatibleOptional,
  OmittedWhenNull,
  ProjectId,
  TrimmedNonEmptyString,
  TrimmedString,
} from "./baseSchemas.ts";
import { UsageLimitSourceId } from "./usageLimitSourceId.ts";
import { EnvironmentMachineKind, ThreadEnvMode, WorktreeSubmodules } from "./environment.ts";
import { KeybindingShortcut } from "./keybindings.ts";
import {
  CustomModelSetting,
  DEFAULT_TEXT_GENERATION_MODEL,
  DEFAULT_TEXT_GENERATION_REASONING_EFFORT,
  ProviderOptionSelections,
} from "./model.ts";
import { ModelSelection } from "./modelSelection.ts";
import {
  LearnedModelPreferences,
  ModelLanes,
  ModelLanesOverride,
  TaskRoutingSettings,
} from "./taskRouting.ts";
import {
  AdversarialReviewSettings,
  AdversarialReviewSettingsPatch,
  ProviderModelTiers,
} from "./adversarialReview.ts";
import { AdvisorSettings, AdvisorSettingsPatch } from "./advisor.ts";
import { WritingStyleSettings, WritingStyleSettingsPatch } from "./writingStyle.ts";
import {
  DEFAULT_SHARED_MODEL_SETUP,
  MachineSetupSnapshot,
  SharedModelSetup,
  SharedModelSetupPatch,
} from "./sharedModelSetup.ts";
import { ProjectScript } from "./project.ts";
import { DEFAULT_RUNTIME_MODE, RuntimeMode } from "./providerPolicy.ts";
import { TeamRulesRefusal } from "./teamRules.ts";
import { BrowserProfile, BrowserProfileId, DEFAULT_BROWSER_PROFILE_ID } from "./browserProfile.ts";
import {
  DEFAULT_PREVIEW_APPEARANCE,
  DEFAULT_PREVIEW_ZOOM_FACTOR,
  FILL_PREVIEW_VIEWPORT,
  PreviewAppearancePreference,
  PreviewViewportSetting,
  PreviewZoomFactor,
} from "./preview.ts";
import {
  ProviderInstanceConfig,
  ProviderInstanceId,
  type ProviderDriverKind,
} from "./providerInstance.ts";
import { PullRequestMergeMethod } from "./pullRequest.ts";
import {
  AgentInstructions,
  ClaudeWorkflowMode,
  DEFAULT_AGENT_INSTRUCTIONS,
  ResponseStyle,
} from "./agentInstructions.ts";

// ── Client Settings (local-only) ───────────────────────────────

export const TimestampFormat = Schema.Literals(["locale", "12-hour", "24-hour"]);
export type TimestampFormat = typeof TimestampFormat.Type;
const DEFAULT_TIMESTAMP_FORMAT: TimestampFormat = "locale";

export const DiffLayout = Schema.Literals(["stacked", "split"]);
export type DiffLayout = typeof DiffLayout.Type;
const DEFAULT_DIFF_LAYOUT: DiffLayout = "stacked";

/**
 * A choice older versions asked for on first run: this machine is the main one, or it only
 * serves a main machine elsewhere. Setup no longer asks or saves it; saved values are still read.
 */
export const OnboardingMachineRole = Schema.Literals(["main", "joined"]);
export type OnboardingMachineRole = typeof OnboardingMachineRole.Type;

/** How the person answered the one-time Full access recommendation. */
export const FullAccessRecommendationAnswer = Schema.Literals(["accepted", "declined"]);
export type FullAccessRecommendationAnswer = typeof FullAccessRecommendationAnswer.Type;

export const SidebarProjectSortOrder = Schema.Literals(["updated_at", "created_at", "manual"]);
export type SidebarProjectSortOrder = typeof SidebarProjectSortOrder.Type;
export const DEFAULT_SIDEBAR_PROJECT_SORT_ORDER: SidebarProjectSortOrder = "updated_at";

export const SidebarThreadSortOrder = Schema.Literals(["updated_at", "created_at"]);
export type SidebarThreadSortOrder = typeof SidebarThreadSortOrder.Type;
// Not exported: mobile was the last consumer of the value itself; the
// wire field keeps its decoding default below.
const DEFAULT_SIDEBAR_THREAD_SORT_ORDER: SidebarThreadSortOrder = "updated_at";

export const SidebarProjectGroupingMode = Schema.Literals([
  "repository",
  "repository_path",
  "separate",
]);
export type SidebarProjectGroupingMode = typeof SidebarProjectGroupingMode.Type;
const DEFAULT_SIDEBAR_PROJECT_GROUPING_MODE: SidebarProjectGroupingMode = "repository";
export const MIN_SIDEBAR_THREAD_PREVIEW_COUNT = 1;
export const MAX_SIDEBAR_THREAD_PREVIEW_COUNT = 15;
export const SidebarThreadPreviewCount = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_SIDEBAR_THREAD_PREVIEW_COUNT,
    maximum: MAX_SIDEBAR_THREAD_PREVIEW_COUNT,
  }),
);
export type SidebarThreadPreviewCount = typeof SidebarThreadPreviewCount.Type;
const DEFAULT_SIDEBAR_THREAD_PREVIEW_COUNT: SidebarThreadPreviewCount = 6;
export const MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS = 1;
export const MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS = 90;
export const SidebarAutoSettleAfterDays = Schema.Number.check(
  Schema.isBetween({
    minimum: MIN_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
    maximum: MAX_SIDEBAR_AUTO_SETTLE_AFTER_DAYS,
  }),
);
export type SidebarAutoSettleAfterDays = typeof SidebarAutoSettleAfterDays.Type;
const DEFAULT_SIDEBAR_AUTO_SETTLE_AFTER_DAYS: SidebarAutoSettleAfterDays = 3;
export const AmbientGlow = Schema.Literals(["off", "subtle", "rich"]);
export const MIN_GLASS_OPACITY = 40;
export const MAX_GLASS_OPACITY = 100;
export const GlassOpacity = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_GLASS_OPACITY,
    maximum: MAX_GLASS_OPACITY,
  }),
);
export type GlassOpacity = typeof GlassOpacity.Type;
const DEFAULT_GLASS_OPACITY: GlassOpacity = 80;

export const MIN_APPEARANCE_CONTRAST = 50;
export const MAX_APPEARANCE_CONTRAST = 200;
export const AppearanceContrast = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_APPEARANCE_CONTRAST, maximum: MAX_APPEARANCE_CONTRAST }),
);
export type AppearanceContrast = typeof AppearanceContrast.Type;
const DEFAULT_APPEARANCE_CONTRAST: AppearanceContrast = 100;
export const MIN_PANEL_ANIMATION_DURATION_MS = 0;
export const MAX_PANEL_ANIMATION_DURATION_MS = 400;
export const PanelAnimationDurationMs = Schema.Int.check(
  Schema.isBetween({
    minimum: MIN_PANEL_ANIMATION_DURATION_MS,
    maximum: MAX_PANEL_ANIMATION_DURATION_MS,
  }),
);
export type PanelAnimationDurationMs = typeof PanelAnimationDurationMs.Type;
const DEFAULT_PANEL_ANIMATION_DURATION_MS: PanelAnimationDurationMs = 0;
/**
 * Font size preferences, in CSS pixels. The ranges are deliberately narrow:
 * the interface size scales every rem-based dimension in the app, so the
 * bounds keep layouts intact rather than offering unusable extremes.
 */
export const MIN_INTERFACE_FONT_SIZE = 12;
export const MAX_INTERFACE_FONT_SIZE = 20;
export const InterfaceFontSize = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_INTERFACE_FONT_SIZE, maximum: MAX_INTERFACE_FONT_SIZE }),
);
export type InterfaceFontSize = typeof InterfaceFontSize.Type;
export const DEFAULT_INTERFACE_FONT_SIZE: InterfaceFontSize = 16;

export const MIN_PROMPT_FONT_SIZE = 12;
export const MAX_PROMPT_FONT_SIZE = 20;
export const PromptFontSize = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_PROMPT_FONT_SIZE, maximum: MAX_PROMPT_FONT_SIZE }),
);
export type PromptFontSize = typeof PromptFontSize.Type;
export const DEFAULT_PROMPT_FONT_SIZE: PromptFontSize = 14;

export const MIN_CODE_FONT_SIZE = 10;
export const MAX_CODE_FONT_SIZE = 18;
export const CodeFontSize = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_CODE_FONT_SIZE, maximum: MAX_CODE_FONT_SIZE }),
);
export type CodeFontSize = typeof CodeFontSize.Type;
export const DEFAULT_CODE_FONT_SIZE: CodeFontSize = 13;

export const MIN_TERMINAL_FONT_SIZE = 8;
export const MAX_TERMINAL_FONT_SIZE = 20;
export const TerminalFontSize = Schema.Int.check(
  Schema.isBetween({ minimum: MIN_TERMINAL_FONT_SIZE, maximum: MAX_TERMINAL_FONT_SIZE }),
);
export type TerminalFontSize = typeof TerminalFontSize.Type;
const DEFAULT_TERMINAL_FONT_SIZE: TerminalFontSize = 12;

export const EnvironmentIdentificationMode = Schema.Literals(["artwork", "pill", "none"]);
export type EnvironmentIdentificationMode = typeof EnvironmentIdentificationMode.Type;
export const DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE: EnvironmentIdentificationMode = "artwork";

export const SnapShotKeyChord = KeybindingShortcut.check(
  Schema.makeFilter(
    (shortcut) =>
      shortcut.metaKey ||
      shortcut.ctrlKey ||
      shortcut.shiftKey ||
      shortcut.altKey ||
      shortcut.modKey ||
      "Snapshot shortcut requires a modifier.",
  ),
);
export type SnapShotKeyChord = typeof SnapShotKeyChord.Type;
export const SNAP_SHOT_MODIFIERS = ["shift", "meta", "control", "alt"] as const;
export const SnapShotModifier = Schema.Literals(SNAP_SHOT_MODIFIERS);
export type SnapShotModifier = typeof SnapShotModifier.Type;
export const SnapShotShortcut = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("both-shift-keys") }),
  Schema.Struct({ kind: Schema.Literal("modifier-pair"), modifier: SnapShotModifier }),
  SnapShotKeyChord,
]);
export type SnapShotShortcut = typeof SnapShotShortcut.Type;
export const SnapShotSound = Schema.Literals(["soft-pop", "camera-shutter"]);
export type SnapShotSound = typeof SnapShotSound.Type;
const DEFAULT_SNAP_SHOT_SOUND: SnapShotSound = "soft-pop";

export type SnapShotModifierPairShortcut = Extract<SnapShotShortcut, { readonly kind: string }>;

export function isModifierPairShortcut(
  shortcut: SnapShotShortcut,
): shortcut is SnapShotModifierPairShortcut {
  return "kind" in shortcut;
}

export function snapShotShortcutModifierPair(
  shortcut: SnapShotModifierPairShortcut,
): SnapShotModifier {
  return shortcut.kind === "both-shift-keys" ? "shift" : shortcut.modifier;
}

const APPLE_MODIFIER_LABELS: Record<SnapShotModifier, string> = {
  shift: "Shift",
  meta: "Command",
  control: "Control",
  alt: "Option",
};
const OTHER_MODIFIER_LABELS: Record<SnapShotModifier, string> = {
  shift: "Shift",
  meta: "Super",
  control: "Ctrl",
  alt: "Alt",
};

export function snapShotModifierPairLabel(modifier: SnapShotModifier, apple: boolean): string {
  const label = (apple ? APPLE_MODIFIER_LABELS : OTHER_MODIFIER_LABELS)[modifier];
  return `${label} + ${label}`;
}
const DEFAULT_SNAP_SHOT_SHORTCUT: SnapShotShortcut = {
  kind: "both-shift-keys",
};

/** Quick ask: the pop-up a global shortcut opens over any app (1678). */
export const DEFAULT_QUICK_ASK_SHORTCUT: SnapShotKeyChord = {
  // A key is stored trimmed, so Space is spelled out.
  key: "space",
  metaKey: false,
  ctrlKey: false,
  shiftKey: true,
  altKey: true,
  modKey: false,
};
/** Where a pop-up message goes: the personal assistant, or a chat with no memory. */
export const QuickAskTarget = Schema.Literals(["assistant", "chat"]);
export type QuickAskTarget = typeof QuickAskTarget.Type;
export const QuickAskPosition = Schema.Literals(["upper-third", "center", "last"]);
export type QuickAskPosition = typeof QuickAskPosition.Type;
export const QuickAskSize = Schema.Literals(["compact", "regular", "large"]);
export type QuickAskSize = typeof QuickAskSize.Type;
/** The pop-up's top-left corner where it was last dragged, in screen points. */
export const QuickAskPoint = Schema.Struct({ x: Schema.Int, y: Schema.Int });
export type QuickAskPoint = typeof QuickAskPoint.Type;

export const NotificationMode = Schema.Literals([
  "off",
  "notifications",
  "sound",
  "notifications-and-sound",
]);
export type NotificationMode = typeof NotificationMode.Type;

export const QuitConfirmationMode = Schema.Literals(["direct", "hold", "double-click"]);
export type QuitConfirmationMode = typeof QuitConfirmationMode.Type;
const DEFAULT_QUIT_CONFIRMATION_MODE: QuitConfirmationMode = "hold";

const LegacyConfirmQuit = Schema.Boolean.pipe(
  Schema.decodeTo(
    QuitConfirmationMode,
    SchemaTransformation.transform({
      decode: (confirmQuit): QuitConfirmationMode => (confirmQuit ? "hold" : "direct"),
      encode: (mode) => mode === "hold",
    }),
  ),
);

const QuitConfirmationModeSetting = Schema.Union([QuitConfirmationMode, LegacyConfirmQuit]);

/**
 * A user-chosen font family (a single name or a comma-separated list). Empty
 * means "use the app default"; clients compose their own fallback stacks.
 */
export const FontFamilyPreference = Schema.String.check(Schema.isMaxLength(200));
export type FontFamilyPreference = typeof FontFamilyPreference.Type;

/**
 * The environment's theme, set with `specweave-studio theme set <id>`. Each client applies
 * it once per value — live when connected, on its next connect otherwise — so
 * setting it switches every client, while a theme a user picks in Settings
 * afterwards sticks until the next set. Empty means "no environment theme",
 * which is also how it is cleared.
 */
export const DefaultThemePreference = Schema.String.check(Schema.isMaxLength(64));
// Deliberately absent from ServerSettingsPatch: `specweave-studio theme set` checks that an
// id is syntactically valid and actually resolvable, and a generic RPC patch
// would let a client write a theme no client can resolve, bypassing both.
export type DefaultThemePreference = typeof DefaultThemePreference.Type;

/**
 * Defaults for the in-app preview browser, applied whenever a tab is opened
 * without an explicit viewport/zoom/appearance — by the user opening a browser
 * tab, or by an agent calling `preview_open` with no size. Recording quality is
 * client-local for the same reason: the Chromium guest being captured belongs
 * to the desktop app.
 */
export const DEFAULT_BROWSER_VIEWPORT: PreviewViewportSetting = FILL_PREVIEW_VIEWPORT;
export const DEFAULT_BROWSER_AUTO_SHOW_FLOATING_PREVIEW = true;
export const BROWSER_RECORDING_FRAME_RATES = [30, 60] as const;
export const BrowserRecordingFrameRate = Schema.Literals(BROWSER_RECORDING_FRAME_RATES);
export type BrowserRecordingFrameRate = typeof BrowserRecordingFrameRate.Type;
export const DEFAULT_BROWSER_RECORDING_FRAME_RATE: BrowserRecordingFrameRate = 30;
/**
 * Where a clicked link goes: the OS default browser, or a tab in the in-app
 * browser beside the thread. "system" is the default because that is what
 * every link did before the setting existed.
 */
export const BrowserLinkTarget = Schema.Literals(["system", "app"]);
export type BrowserLinkTarget = typeof BrowserLinkTarget.Type;
export const DEFAULT_BROWSER_LINK_TARGET: BrowserLinkTarget = "system";

export const MACHINE_NICKNAME_MAX_LENGTH = 16;
/** A machine's short label ("M4", "LM"), what a chip keeps when it runs out of room. */
export const MACHINE_SHORT_NAME_MAX_LENGTH = 3;

/**
 * The eight hues a machine can wear. An id, never a hex: each theme maps it to
 * tokens that pass contrast in light and dark.
 */
export const MACHINE_COLOR_IDS = [
  "violet",
  "teal",
  "amber",
  "rose",
  "blue",
  "green",
  "orange",
  "slate",
] as const;
export const MachineColorId = Schema.Literals(MACHINE_COLOR_IDS);
export type MachineColorId = typeof MachineColorId.Type;

/**
 * A machine's short name, with the color and icon it is told apart by. An
 * empty name means "use the default short name"; it still carries a stamp so
 * a reset wins over an older rename. `color` and `icon` are absent until
 * someone picks them (a default then follows from the machine's id and kind),
 * and a value a build does not know decodes as absent. `short` is the label a
 * chip keeps when it runs out of room; absent or empty means a fleet-unique
 * abbreviation of the name.
 */
export const MachineNickname = Schema.Struct({
  name: Schema.String.check(Schema.isMaxLength(MACHINE_NICKNAME_MAX_LENGTH)),
  updatedAt: Schema.String.check(Schema.isMaxLength(64)),
  color: ForwardCompatibleOptional(MachineColorId),
  icon: ForwardCompatibleOptional(EnvironmentMachineKind),
  short: ForwardCompatibleOptional(
    Schema.String.check(Schema.isMaxLength(MACHINE_SHORT_NAME_MAX_LENGTH)),
  ),
});
export type MachineNickname = typeof MachineNickname.Type;

/** environmentId to nickname, for every machine in the fleet, not only this one. */
export const MachineNicknames = Schema.Record(TrimmedNonEmptyString, MachineNickname);
export type MachineNicknames = typeof MachineNicknames.Type;

/**
 * The day of the month each subscription renews, keyed by the account key the
 * usage views use, for providers that report no renewal date. Set by the
 * person; this machine only.
 */
export const SubscriptionRenewalDays = Schema.Record(
  TrimmedNonEmptyString,
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 31 })),
);
export type SubscriptionRenewalDays = typeof SubscriptionRenewalDays.Type;

/**
 * The share of a subscription a person plans to use, by account key: 100
 * unless set. A spare kept at 30% that is used 30% meets its plan, so it does
 * not lower the efficiency score.
 */
export const SubscriptionTargets = Schema.Record(
  TrimmedNonEmptyString,
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
);
export type SubscriptionTargets = typeof SubscriptionTargets.Type;

/**
 * Dismissed use-it-or-lose-it alerts: per alert key, the end (epoch ms) of the
 * period that was dismissed. A later period alerts again. Each key holds one
 * value, so the map grows only with the accounts and windows ever warned
 * about, not with time.
 */
export const QuotaAlertDismissals = Schema.Record(
  TrimmedNonEmptyString,
  Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 8.64e15 })),
);
export type QuotaAlertDismissals = typeof QuotaAlertDismissals.Type;

/**
 * "Use it until it resets": for a while, new worker threads of the named
 * projects start on one subscription's model, because its quota is about to
 * reset unused. A time-boxed override: no saved default is rewritten, so
 * nothing has to be restored when it ends. See `quotaBoost` in shared.
 */
export const QuotaBoost = Schema.Struct({
  accountKey: TrimmedNonEmptyString,
  instanceId: ProviderInstanceId,
  model: TrimmedNonEmptyString,
  /** The projects it covers; empty means every project. */
  projectIds: Schema.Array(TrimmedNonEmptyString),
  /** How the banner names it, for example "Codex Pro". */
  label: TrimmedNonEmptyString,
  /** The window whose reset ends it. */
  windowId: Schema.optionalKey(TrimmedNonEmptyString),
  /** Epoch ms: the reset that ends it, and when it began. */
  until: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 8.64e15 })),
  /**
   * The window's reset as read at the start, when `until` is not that reset: a
   * boost started from an expected reset ends a day after the post, and the
   * window moving past this is the reset arriving.
   */
  resetsAtStart: Schema.optionalKey(
    Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 8.64e15 })),
  ),
  startedAt: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 8.64e15 })),
});
export type QuotaBoost = typeof QuotaBoost.Type;
/**
 * Boosts by account key, so two clients writing at once merge instead of one
 * erasing the other. Null marks one that ended: a patch can only add or
 * replace a key, so ending is written as null. One value per account keeps
 * the map bounded.
 */
export const QuotaBoosts = Schema.Record(TrimmedNonEmptyString, Schema.NullOr(QuotaBoost));
export type QuotaBoosts = typeof QuotaBoosts.Type;

/** What a subscription costs a month, by account key; only weighs the efficiency score. */
export const SubscriptionPrices = Schema.Record(
  TrimmedNonEmptyString,
  Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100_000 })),
);
export type SubscriptionPrices = typeof SubscriptionPrices.Type;

export const LoadBalancingWeights = Schema.Record(
  TrimmedNonEmptyString,
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
);

/** Logical project key to the chosen checkout, written as `environmentId:projectId`. */
export const ProjectCoordinatorMachines = Schema.Record(
  TrimmedNonEmptyString,
  TrimmedNonEmptyString,
);

/**
 * The person's order of the sidebar's Projects list on this host: pinned
 * projects first, then the rest. Entries are logical project keys; a project
 * in neither list is new and leads the unpinned group.
 */
export const SidebarProjectOrder = Schema.Struct({
  pinned: Schema.Array(TrimmedNonEmptyString),
  unpinned: Schema.Array(TrimmedNonEmptyString),
  /**
   * The `environmentId:projectId` members of each pinned project. A folder
   * moved or re-pointed gets a new key; its members find the pin again.
   */
  pinnedMembers: Schema.optionalKey(
    Schema.Record(TrimmedNonEmptyString, Schema.Array(TrimmedNonEmptyString)),
  ),
});
export type SidebarProjectOrder = typeof SidebarProjectOrder.Type;
export const EMPTY_SIDEBAR_PROJECT_ORDER: SidebarProjectOrder = { pinned: [], unpinned: [] };

export const DiffColorScheme = Schema.Literals(["red-green", "blue-orange"]);

/** Maximum width of the chat timeline and composer on wide screens. */
export const ChatWidth = Schema.Literals(["comfortable", "wide", "full"]);
export type ChatWidth = typeof ChatWidth.Type;

/**
 * How much of an agent's work the thread and coordinator timelines show:
 * concise hides thinking and in-between messages, verbose opens every fold.
 */
export const TimelineDetail = Schema.Literals(["concise", "normal", "verbose"]);
export type TimelineDetail = typeof TimelineDetail.Type;
export const ThreadTimelineDetail = Schema.Record(TrimmedNonEmptyString, TimelineDetail);
export type ThreadTimelineDetail = typeof ThreadTimelineDetail.Type;

export const MachinePhoneStepDismissed = Schema.Record(TrimmedNonEmptyString, Schema.Boolean);
export type MachinePhoneStepDismissed = typeof MachinePhoneStepDismissed.Type;

export const DictationLanguage = Schema.String.check(
  Schema.isMaxLength(35),
  Schema.isPattern(/^(?:[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*)?$/),
);
export const DictationMode = Schema.Literals(["auto", "toggle", "hold"]);
export type DictationMode = typeof DictationMode.Type;

/**
 * A "Replace a model" request still waiting for machines that were offline,
 * or not writable from this window, when it was applied (1564). Kept on the
 * device that asked; the plan is recomputed against each machine's own
 * settings when it next connects, so only the intent is stored.
 */
export const PendingModelReplacement = Schema.Struct({
  id: TrimmedNonEmptyString,
  from: Schema.Struct({ slug: TrimmedNonEmptyString, name: Schema.optionalKey(Schema.String) }),
  to: Schema.Struct({ slug: TrimmedNonEmptyString, name: Schema.optionalKey(Schema.String) }),
  /** Machines still waiting, with the label shown when the request was made. */
  waiting: Schema.Array(
    Schema.Struct({ environmentId: TrimmedNonEmptyString, label: Schema.String }),
  ),
  /** ISO time the request was made; waiting requests older than 30 days are dropped. */
  createdAt: TrimmedNonEmptyString,
});
export type PendingModelReplacement = typeof PendingModelReplacement.Type;

export const ClientSettingsSchema = Schema.Struct({
  notificationMode: NotificationMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("off" as const)),
  ),
  inAppNotificationsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Alert when a thread stops for the user's input or approval, whatever
   * `notificationMode` says. The desktop app shows a native notification that
   * opens the thread when clicked.
   */
  inputNeededAlertsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /** Desktop: hold off idle system sleep while a session on a connected host is working. */
  keepAwakeWhileWorking: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /** Desktop: whether that hold stays on battery (1457). Default: only on a power adapter. */
  keepAwakeOnBattery: KeepAwakeOnBattery.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_KEEP_AWAKE_ON_BATTERY)),
  ),
  /** Desktop: with `until-low`, the battery percent at or below which the hold lets go. */
  keepAwakeBatteryFloorPercent: KeepAwakeBatteryFloorPercent.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_KEEP_AWAKE_BATTERY_FLOOR_PERCENT)),
  ),
  /**
   * Desktop: voice calls with a project's coordinator. Off until the person
   * allows it, on their first call or here in Settings.
   */
  voiceCallsAllowed: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Desktop: the language dictation and calls listen for, as a BCP 47 tag. Empty
   * follows the computer's language. `und` asks the Linux engine to detect the
   * language from the speech. One value for the whole app, every project and thread.
   */
  dictationLanguage: DictationLanguage.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /**
   * Auto: a tap of the dictation shortcut keeps listening until the next tap,
   * and holding it dictates until it is let go. Toggle: every press starts or
   * stops. Hold: dictate only while it is held.
   */
  dictationMode: DictationMode.pipe(Schema.withDecodingDefault(Effect.succeed("auto" as const))),
  /** Pair this browser with reachable private machines from the server's fleet list on load. */
  autoConnectPrivateMachines: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /** Overview's "What you can do" checklist was dismissed. Settings > App > General brings it back. */
  whatYouCanDoDismissed: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * The answer to the one-time Full access recommendation (first-run Access
   * step or the composer's callout). `null` until answered: every install from
   * before the recommendation decodes to it. An accept also saved
   * `defaultRuntimeMode` on the machines; a decline changed nothing else.
   */
  fullAccessRecommendation: Schema.NullOr(FullAccessRecommendationAnswer).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /** The first-run screen's "Star on GitHub" link was dismissed. Settings > App > General keeps its own. */
  starOnGitHubDismissed: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Settings > Machines: machines whose "Add your phone" step was put off with
   * Not now, keyed by environment id.
   */
  machinePhoneStepDismissed: MachinePhoneStepDismissed.pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  diffColorScheme: DiffColorScheme.pipe(
    Schema.withDecodingDefault(Effect.succeed("red-green" as const)),
  ),
  chatWidth: ChatWidth.pipe(Schema.withDecodingDefault(Effect.succeed("comfortable" as const))),
  timelineDetail: TimelineDetail.pipe(
    Schema.withDecodingDefault(Effect.succeed("normal" as const)),
  ),
  /** A thread's own level, keyed by `environmentId:threadId`; others use `timelineDetail`. */
  threadTimelineDetail: ThreadTimelineDetail.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  loadBalancingEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  loadBalancingWeights: LoadBalancingWeights.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /**
   * Which machine's orchestrator this device last viewed, keyed by logical project.
   * Viewing never decides where a coordinator runs or moves one (0969).
   */
  projectCoordinatorMachines: ProjectCoordinatorMachines.pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  ambientGlow: AmbientGlow.pipe(Schema.withDecodingDefault(Effect.succeed("subtle" as const))),
  appearanceContrast: AppearanceContrast.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_APPEARANCE_CONTRAST)),
  ),
  // Panel motion defaults to zero because width and height transitions cause
  // layout work on every frame, which is noticeable on lower-power clients.
  panelAnimationDurationMs: PanelAnimationDurationMs.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PANEL_ANIMATION_DURATION_MS)),
  ),
  browserDefaultViewport: PreviewViewportSetting.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BROWSER_VIEWPORT)),
  ),
  browserDefaultZoomFactor: PreviewZoomFactor.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PREVIEW_ZOOM_FACTOR)),
  ),
  browserDefaultAppearance: PreviewAppearancePreference.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PREVIEW_APPEARANCE)),
  ),
  browserRecordingFrameRate: BrowserRecordingFrameRate.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BROWSER_RECORDING_FRAME_RATE)),
  ),
  browserRecordingShowKeyPresses: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  browserRecordingShowMousePresses: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  /**
   * Where links clicked in a thread (chat markdown, terminal output) open.
   * Only the desktop app has an in-app browser, so other clients ignore "app".
   */
  browserLinkTarget: BrowserLinkTarget.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BROWSER_LINK_TARGET)),
  ),
  /**
   * Desktop: with `browserLinkTarget` "system", the installed browser and
   * profile links go to instead of the OS default, e.g. the Chrome profile
   * signed in to a work account. Null means the OS default browser.
   */
  browserExternalTarget: Schema.NullOr(ExternalBrowserTarget).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /**
   * Whether an agent using a preview pops the floating mini player into
   * view. Only applies when the agent didn't ask either way — an explicit
   * `open`/`show` on `preview_open` still wins, since that is the agent
   * deliberately showing or hiding its work.
   */
  browserAutoShowFloatingPreview: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BROWSER_AUTO_SHOW_FLOATING_PREVIEW)),
  ),
  /**
   * User-created browser profiles. The built-in Default and Incognito profiles
   * are synthesized by `resolveBrowserProfiles`, not stored here, so they
   * cannot be renamed away or deleted.
   */
  browserProfiles: Schema.Array(BrowserProfile).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  /** Profile new tabs open under. Falls back to Default if it no longer exists. */
  browserDefaultProfileId: BrowserProfileId.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BROWSER_PROFILE_ID)),
  ),
  // Desktop-only. Boolean values from older settings files decode to their
  // equivalent mode and encode back as the canonical string value.
  confirmQuit: QuitConfirmationModeSetting.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_QUIT_CONFIRMATION_MODE)),
  ),
  confirmThreadArchive: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  confirmThreadDelete: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  confirmThreadUnpin: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  dismissedProviderUpdateNotificationKeys: Schema.Array(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  pendingModelReplacements: Schema.Array(PendingModelReplacement).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  machineSetupSnapshots: Schema.Array(MachineSetupSnapshot).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  diffFilesCollapsed: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  diffIgnoreWhitespace: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  diffLayout: DiffLayout.pipe(Schema.withDecodingDefault(Effect.succeed(DEFAULT_DIFF_LAYOUT))),
  environmentIdentificationMode: EnvironmentIdentificationMode.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_ENVIRONMENT_IDENTIFICATION_MODE)),
  ),
  glassOpacity: GlassOpacity.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_GLASS_OPACITY)),
  ),
  fontSizeInterface: InterfaceFontSize.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_INTERFACE_FONT_SIZE)),
  ),
  fontSizePrompt: PromptFontSize.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PROMPT_FONT_SIZE)),
  ),
  fontSizeCode: CodeFontSize.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_CODE_FONT_SIZE)),
  ),
  fontSizeTerminal: TerminalFontSize.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_TERMINAL_FONT_SIZE)),
  ),
  fontFamilyCode: FontFamilyPreference.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  fontFamilyComposer: FontFamilyPreference.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  fontFamilySans: FontFamilyPreference.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  fontFamilyTerminal: FontFamilyPreference.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  // Grayscale `-webkit-font-smoothing: antialiased` (thinner strokes);
  // disabling restores the platform's heavier default. No effect off macOS.
  fontSmoothing: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  // When the first-run welcome wizard finished (or was skipped), as an ISO
  // timestamp. `null` alone does not mean "show the wizard" — every install
  // that predates this field decodes to `null` — so the gate also requires an
  // empty workspace before it treats the client as a fresh install.
  onboardingCompletedAt: Schema.NullOr(Schema.String).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  // What the person chose this machine to be on first run. "joined" only
  // serves a main machine elsewhere and opens to its status instead of the
  // workspace; "main" is the full setup. `null` (every install from before the
  // choice) never forces the choice on anyone who already finished first run.
  onboardingMachineRole: Schema.NullOr(OnboardingMachineRole).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  persistComposerContextStrip: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  // Model favorites. Historically keyed by provider kind, now
  // widened to `ProviderInstanceId` so users can favorite a specific model
  // on a custom provider instance (e.g. "Codex Personal · gpt-5") without
  // the UI collapsing it into the same bucket as the default Codex. The
  // widening is backward-compatible by construction: prior provider-kind
  // strings satisfy the `ProviderInstanceId` slug schema, so previously
  // persisted favorites decode unchanged and continue to point at the
  // default instance for their kind (because `defaultInstanceIdForDriver(kind)`
  // uses the same slug). The field name is kept as `provider` for storage
  // stability; new call sites should treat the value as an instance id.
  favorites: Schema.Array(
    Schema.Struct({
      provider: ProviderInstanceId,
      model: TrimmedNonEmptyString,
    }),
  ).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  // Model families starred as a whole ("opus"), across providers: Favorites lists every
  // version of them, newest first. Family names come from the picker's model identity.
  favoriteModelFamilies: Schema.Array(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  // Per provider, the favorite family whose newest version new chats start on. Set when
  // the user picks a family's newest version; open chats never move.
  modelFollowLatest: Schema.Record(ProviderInstanceId, TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  providerModelPreferences: Schema.Record(
    ProviderInstanceId,
    Schema.Struct({
      hiddenModels: Schema.Array(Schema.String).pipe(
        Schema.withDecodingDefault(Effect.succeed([])),
      ),
      modelOrder: Schema.Array(Schema.String).pipe(Schema.withDecodingDefault(Effect.succeed([]))),
    }),
  ).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  pullRequestMergeMethodOverrides: Schema.Record(
    TrimmedNonEmptyString,
    PullRequestMergeMethod,
  ).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  // Legacy plan mode. The composer's Build/Plan toggle was removed from the
  // default UI; this beta flag restores it (plus the /plan and /default slash
  // commands) for users who still rely on the old workflow.
  planModeEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  // Context window meter in the composer. Studio shows it by default so a
  // thread's distance to auto-compaction and to the provider-limit handoff is
  // visible; it can be hidden from Settings.
  contextWindowMeterEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  // Desktop resting composer: scrolling an existing thread's conversation
  // settles the composer into its single-line layout. Losing focus never does.
  composerCollapseOnScroll: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  // Rich text is the default; users can opt out for literal Markdown editing.
  composerRichTextEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  sendShortcut: Schema.Literals(["enter", "mod-enter-multiline", "mod-enter"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("enter")),
  ),
  followUpBehavior: Schema.Literals(["queue", "steer"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("queue")),
  ),
  proactivePanelsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  showSkillsInSlashMenu: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  // Legacy sidebar (the original per-project tree). Deliberately a fresh key
  // (was `sidebarV2Enabled` + `sidebarV2ConfiguredByUser`): decoding drops the
  // old keys, so everyone, including prior beta opt-outs, resets to the new
  // default sidebar.
  legacySidebarEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  // The inbox sidebar (Projects/Recent tabs with pinning and snooze) that the
  // projects-and-chats sidebar replaced as the default. Legacy wins when both are on.
  inboxSidebarEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  // Beta: working and monitoring threads fold into a Working shelf and return
  // to the top of the inbox once they need the user. The inbox then orders by
  // time, so manual placement there is ignored (and kept) while it is on.
  sidebarWorkingShelfEnabled: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  sidebarProjectGroupingMode: SidebarProjectGroupingMode.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_PROJECT_GROUPING_MODE)),
  ),
  sidebarProjectGroupingOverrides: Schema.Record(
    TrimmedNonEmptyString,
    SidebarProjectGroupingMode,
  ).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  sidebarProjectSortOrder: SidebarProjectSortOrder.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_PROJECT_SORT_ORDER)),
  ),
  sidebarThreadSortOrder: SidebarThreadSortOrder.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_THREAD_SORT_ORDER)),
  ),
  sidebarThreadPreviewCount: SidebarThreadPreviewCount.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_THREAD_PREVIEW_COUNT)),
  ),
  timestampFormat: TimestampFormat.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_TIMESTAMP_FORMAT)),
  ),
  snapShotEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  snapShotIncludeAccessibility: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(true)),
  ),
  snapShotShortcut: SnapShotShortcut.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SNAP_SHOT_SHORTCUT)),
  ),
  snapShotPlaySound: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  snapShotSound: SnapShotSound.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SNAP_SHOT_SOUND)),
  ),
  snapShotFlash: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  snapShotAnimations: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  quickAskEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  quickAskShortcut: SnapShotKeyChord.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_QUICK_ASK_SHORTCUT)),
  ),
  quickAskTarget: QuickAskTarget.pipe(Schema.withDecodingDefault(Effect.succeed("assistant"))),
  /** The environment id of the machine a pop-up conversation starts on; null is this machine. */
  quickAskMachine: Schema.NullOr(TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  quickAskPosition: QuickAskPosition.pipe(
    Schema.withDecodingDefault(Effect.succeed("upper-third")),
  ),
  quickAskLastPosition: Schema.NullOr(QuickAskPoint).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  quickAskSize: QuickAskSize.pipe(Schema.withDecodingDefault(Effect.succeed("regular"))),
  quickAskGlass: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  wordWrap: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
});
export type ClientSettings = typeof ClientSettingsSchema.Type;

export const DEFAULT_CLIENT_SETTINGS: ClientSettings = Schema.decodeSync(ClientSettingsSchema)({});

// ── Server Settings (server-authoritative) ────────────────────

const UsageModelTokenPrice = Schema.Number.check(
  Schema.isFinite(),
  Schema.isGreaterThanOrEqualTo(0),
);

/** USD per million tokens. Omitted cache rates use the input rate. */
export const UsageModelPriceOverride = Schema.Struct({
  inputCostPerMillionTokens: UsageModelTokenPrice,
  outputCostPerMillionTokens: UsageModelTokenPrice,
  cacheReadCostPerMillionTokens: Schema.optionalKey(UsageModelTokenPrice),
  cacheWriteCostPerMillionTokens: Schema.optionalKey(UsageModelTokenPrice),
});
export type UsageModelPriceOverride = typeof UsageModelPriceOverride.Type;

const makeBinaryPathSetting = (fallback: string) =>
  TrimmedString.pipe(
    Schema.decodeTo(
      Schema.String,
      SchemaTransformation.transformEffect({
        decode: (value) => Effect.succeed(value || fallback),
        encode: (value) => Effect.succeed(value),
      }),
    ),
    Schema.withDecodingDefault(Effect.succeed(fallback)),
  );

export type ProviderSettingsFormControl = "text" | "password" | "textarea" | "switch" | "select";

export interface ProviderSettingsFormOption {
  readonly value: string;
  readonly label: string;
}

export interface ProviderSettingsFormAnnotation {
  readonly control?: ProviderSettingsFormControl | undefined;
  readonly placeholder?: string | undefined;
  readonly hidden?: boolean | undefined;
  readonly clearWhenEmpty?: "omit" | "persist" | undefined;
  /** Choices for a `select` control. The first entry is the default. */
  readonly options?: ReadonlyArray<ProviderSettingsFormOption> | undefined;
}

export interface ProviderSettingsFormSchemaAnnotation {
  readonly order?: readonly string[] | undefined;
}

declare module "effect/Schema" {
  namespace Annotations {
    interface Annotations {
      readonly providerSettingsForm?: ProviderSettingsFormAnnotation | undefined;
      readonly providerSettingsFormSchema?: ProviderSettingsFormSchemaAnnotation | undefined;
    }
  }
}

export type ProviderSettingsOrder<Fields extends Schema.Struct.Fields> = readonly Extract<
  keyof Fields,
  string
>[];

function makeProviderSettingsSchema<const Fields extends Schema.Struct.Fields>(
  fields: Fields,
  options?: {
    readonly order?: ProviderSettingsOrder<Fields> | undefined;
  },
): Schema.Struct<Fields> {
  return Schema.Struct(fields).pipe(
    Schema.annotate({
      providerSettingsFormSchema:
        options?.order === undefined ? undefined : { order: options.order },
    }),
  );
}

/**
 * Keys of a provider settings schema rendered as password inputs. Their values
 * are secrets, so the server redacts them before settings reach a client.
 */
export function providerSettingsPasswordKeys(schema: {
  readonly fields: Schema.Struct.Fields;
}): ReadonlyArray<string> {
  return Object.entries(schema.fields).flatMap(([key, field]) => {
    const annotations = Schema.resolveAnnotationsKey(field) ?? Schema.resolveAnnotations(field);
    return annotations?.providerSettingsForm?.control === "password" ? [key] : [];
  });
}

/**
 * Value a client receives in place of a stored secret. Sending it back means
 * "keep the stored value"; an empty string clears it.
 */
export const REDACTED_SECRET_MARKER = "••••••";

export const CodexSettings = makeProviderSettingsSchema(
  {
    setupMode: Schema.optionalKey(Schema.Literals(["managed", "existing"])).pipe(
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(true)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("codex").pipe(
      Schema.annotateKey({
        title: "Binary path",
        description: "Path to the Codex binary used by this instance.",
        providerSettingsForm: { placeholder: "codex", clearWhenEmpty: "omit" },
      }),
    ),
    homePath: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "CODEX_HOME path",
        description: "Custom Codex home and config directory.",
        providerSettingsForm: {
          placeholder: "~/.codex",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    shadowHomePath: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Shadow home path",
        description:
          "Account-specific Codex home. Keeps auth.json separate while sharing state from CODEX_HOME.",
        providerSettingsForm: {
          placeholder: "~/.codex-studio/personal",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    launchArgs: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Launch arguments",
        description: "Additional CLI arguments passed to codex app-server on session start.",
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["binaryPath", "homePath", "shadowHomePath", "launchArgs"],
  },
);
export type CodexSettings = typeof CodexSettings.Type;

// Empty (Studio's default), "auto" (Claude Code's own window), or an integer
// from 100,000 to 1,000,000. Shared by the full Claude settings schema and its
// patch so an out-of-range value fails at the update that introduced it.
const CLAUDE_AUTO_COMPACT_WINDOW_PATTERN = /^(?:|auto|[1-9]\d{5}|1000000)$/;

/**
 * Where Claude sessions compact when the setting is left empty. The app
 * passes the smaller of this and the selected context window, so it only
 * changes sessions with 1M selected. Claude Code 2.1.334 made near 400K its
 * own default on most current 1M models (rolling out); passing the number
 * keeps it the same on every version and account, and the meter can show it.
 */
export const DEFAULT_CLAUDE_AUTO_COMPACT_WINDOW = 400_000;

/** The window to pass to Claude Code, or undefined to leave Claude's own settings in charge. */
export function resolveClaudeAutoCompactWindow(value: string | undefined): number | undefined {
  const trimmed = (value ?? "").trim();
  if (trimmed === "auto") return undefined;
  return trimmed.length === 0 ? DEFAULT_CLAUDE_AUTO_COMPACT_WINDOW : Number(trimmed);
}

export const ClaudeSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(true)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("claude").pipe(
      Schema.annotateKey({
        title: "Binary path",
        description: "Path to the Claude binary used by this instance.",
        providerSettingsForm: { placeholder: "claude", clearWhenEmpty: "omit" },
      }),
    ),
    homePath: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "CLAUDE_CONFIG_DIR path",
        description:
          "Custom Claude home and config directory. Keeps .claude.json and .claude separate.",
        providerSettingsForm: { placeholder: "~/.claude", clearWhenEmpty: "omit" },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    launchArgs: Schema.String.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Launch arguments",
        description: "Additional CLI arguments passed on session start.",
        providerSettingsForm: {
          placeholder: "e.g. --chrome",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    autoCompactWindow: TrimmedString.check(
      Schema.isPattern(CLAUDE_AUTO_COMPACT_WINDOW_PATTERN),
    ).pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Auto-compact after",
        description:
          "Compact after 100,000 to 1,000,000 tokens, never past the context window chosen for the model. Empty means 400,000. Enter 1000000 to keep the full 1M window; /autocompact 1m does not change it here, because this setting outranks the command. Only CLAUDE_CODE_AUTO_COMPACT_WINDOW outranks the setting. Enter auto to leave Claude Code's own settings in charge: a window from its settings files or your /autocompact choice, else its default (near 400,000 on most current 1M models from Claude Code 2.1.334, about 967,000 before). Applies to Claude sessions started after the change; a running thread keeps its value.",
        providerSettingsForm: {
          placeholder: "400000",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    // Off by default: Claude asks whether to
    // compact when the person comes back to a large idle thread. A new key:
    // the settings panel saved the old idleCompaction default (true) into
    // instance configs, so reading that key would keep it on unchosen.
    compactBeforeCacheExpires: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({
        title: "Compact idle threads before the cache expires",
        description:
          "Off: when you return to a large idle thread, Claude asks whether to compact it. On: a top-level Claude thread holding 200,000 tokens or more is compacted about 55 minutes after its last turn, while its prompt cache is still warm. Subagents and delegated workers are never compacted this way. Set CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS in the environment to change the minimum (at least 100,000).",
        providerSettingsForm: { control: "switch" },
      }),
    ),
  },
  {
    order: [
      "binaryPath",
      "homePath",
      "autoCompactWindow",
      "compactBeforeCacheExpires",
      "launchArgs",
    ],
  },
);
export type ClaudeSettings = typeof ClaudeSettings.Type;

export const CursorSettings = makeProviderSettingsSchema(
  {
    // Off by default like Grok and OpenCode. Users opt in from Settings.
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    // Keep V1's CLI configuration when V2 rewrites the shared settings file.
    // V2's Cursor SDK does not use these fields.
    binaryPath: Schema.optionalKey(TrimmedString).pipe(
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    apiEndpoint: Schema.optionalKey(TrimmedString).pipe(
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: [],
  },
);
export type CursorSettings = typeof CursorSettings.Type;

export const GrokSettings = makeProviderSettingsSchema(
  {
    // Off by default (like Cursor and OpenCode): the binding is not yet
    // stable enough to probe on every install. Users opt in from Settings.
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("grok").pipe(
      Schema.annotateKey({
        title: "Binary path",
        description: "Path to the Grok CLI binary.",
        providerSettingsForm: { placeholder: "grok", clearWhenEmpty: "omit" },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["binaryPath"],
  },
);
export type GrokSettings = typeof GrokSettings.Type;

/**
 * Antigravity ACP auth methods. Personal and Enterprise open a Google sign-in
 * in the browser. The API key and Agent Platform methods take credentials from
 * the instance config and never open a browser.
 */
export const ANTIGRAVITY_AUTH_METHODS = [
  { value: "oauth-personal", label: "Google account" },
  { value: "oauth-business", label: "Gemini Enterprise" },
  { value: "gemini-api-key", label: "Gemini API key" },
  { value: "agent-platform", label: "Agent Platform (Vertex AI)" },
] as const satisfies ReadonlyArray<ProviderSettingsFormOption>;
export const AntigravityAuthMethod = Schema.Literals(
  ANTIGRAVITY_AUTH_METHODS.map((method) => method.value),
);
export type AntigravityAuthMethod = typeof AntigravityAuthMethod.Type;

export const AntigravitySettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    loadUserMcpServers: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(true)),
      Schema.annotateKey({
        title: "Load my Antigravity MCP servers",
        description:
          "Use the MCP servers configured for Antigravity on this machine in new sessions.",
        providerSettingsForm: { control: "switch" },
      }),
    ),
    authMethod: AntigravityAuthMethod.pipe(
      Schema.withDecodingDefault(Effect.succeed("oauth-personal" as const)),
      Schema.annotateKey({
        title: "Sign-in method",
        description:
          "Google accounts use your subscription; API keys and Agent Platform bill usage.",
        providerSettingsForm: {
          control: "select",
          options: ANTIGRAVITY_AUTH_METHODS,
          clearWhenEmpty: "omit",
        },
      }),
    ),
    apiKey: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "API key",
        description: "Gemini or Vertex AI express key. Stored in plain text.",
        providerSettingsForm: {
          control: "password",
          placeholder: "Optional",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    gcpProject: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "GCP project",
        description:
          "Required for Gemini Enterprise. Agent Platform uses it when no API key is set.",
        providerSettingsForm: { placeholder: "my-project-id", clearWhenEmpty: "omit" },
      }),
    ),
    gcpLocation: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "GCP location",
        description: "Region for Gemini Enterprise or Agent Platform.",
        providerSettingsForm: { placeholder: "us-central1", clearWhenEmpty: "omit" },
      }),
    ),
    binaryPath: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Binary path",
        description:
          "ACP executable, or agy for the Antigravity CLI. Leave empty to select automatically.",
        providerSettingsForm: { placeholder: "Automatic", clearWhenEmpty: "persist" },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: [
      "authMethod",
      "apiKey",
      "gcpProject",
      "gcpLocation",
      "binaryPath",
      "loadUserMcpServers",
    ],
  },
);
export type AntigravitySettings = typeof AntigravitySettings.Type;

export const PiSettings = makeProviderSettingsSchema(
  {
    // Off by default like Cursor and Grok. Users opt in from Settings.
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("pi").pipe(
      Schema.annotateKey({
        title: "Binary path",
        description: "Path to the Pi coding agent binary.",
        providerSettingsForm: { placeholder: "pi", clearWhenEmpty: "omit" },
      }),
    ),
    launchArgs: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Launch arguments",
        description: "Additional CLI arguments passed to pi --mode rpc on session start.",
        providerSettingsForm: { clearWhenEmpty: "omit" },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["binaryPath", "launchArgs"],
  },
);
export type PiSettings = typeof PiSettings.Type;

export const AcpRegistryDistributionPreference = Schema.Literals(["auto", "binary", "npx", "uvx"]);
export type AcpRegistryDistributionPreference = typeof AcpRegistryDistributionPreference.Type;

export const AcpRegistrySettings = makeProviderSettingsSchema(
  {
    source: Schema.Literals(["registry", "local"]).pipe(
      Schema.withDecodingDefault(Effect.succeed("registry")),
      Schema.annotateKey({
        title: "ACP source",
        providerSettingsForm: {
          control: "select",
          options: [
            { value: "registry", label: "ACP Registry" },
            { value: "local", label: "Local command" },
          ],
        },
      }),
    ),
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(true)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    agentId: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Registry agent ID",
        description: "Agent identifier from the official ACP Registry, for example 'devin'.",
        providerSettingsForm: { placeholder: "devin", clearWhenEmpty: "persist" },
      }),
    ),
    commandPath: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Executable override",
        description:
          "Executable on this environment. For registry agents, this overrides the distribution executable while keeping its arguments and environment.",
        providerSettingsForm: { placeholder: "Registry default", clearWhenEmpty: "omit" },
      }),
    ),
    commandArgs: Schema.Array(Schema.String).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    authMethodId: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Authentication method",
        description:
          "Optional ACP authentication method ID. By default, the first agent-managed method is selected.",
        providerSettingsForm: { placeholder: "auto", clearWhenEmpty: "omit" },
      }),
    ),
    distribution: AcpRegistryDistributionPreference.pipe(
      Schema.withDecodingDefault(Effect.succeed("auto")),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["source", "agentId", "commandPath", "authMethodId"],
  },
);
export type AcpRegistrySettings = typeof AcpRegistrySettings.Type;

export const OpenCodeSettings = makeProviderSettingsSchema(
  {
    // Off by default (like Cursor and Grok): the binding is not yet stable
    // enough to probe on every install. Users opt in from Settings.
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    binaryPath: makeBinaryPathSetting("opencode").pipe(
      Schema.annotateKey({
        title: "Binary path",
        description: "Path to the OpenCode binary.",
        providerSettingsForm: {
          placeholder: "opencode",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    serverUrl: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Server URL",
        description: "Leave blank to let Persi spawn the server when needed.",
        providerSettingsForm: {
          placeholder: "http://127.0.0.1:4096",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    serverPassword: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Server password",
        description: "Stored in plain text on disk.",
        providerSettingsForm: {
          control: "password",
          placeholder: "Optional",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    // Not named *Url: the stored server password belongs to `serverUrl` only,
    // so moving the local server must not drop it.
    localModelServer: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Local model server",
        description:
          "OpenAI-compatible server on this machine (Ollama, LM Studio, llama.cpp, MLX). Its models appear under Local model; no API key needed. Ignored when Server URL is set.",
        providerSettingsForm: {
          placeholder: "http://localhost:11434/v1",
          clearWhenEmpty: "omit",
        },
      }),
    ),
    customModels: Schema.Array(CustomModelSetting).pipe(
      Schema.withDecodingDefault(Effect.succeed([])),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
  },
  {
    order: ["binaryPath", "serverUrl", "serverPassword", "localModelServer"],
  },
);
export type OpenCodeSettings = typeof OpenCodeSettings.Type;

/**
 * A read-only quota source outside this environment's provider CLIs. The
 * only kind today is a CLIProxyAPI hub, whose management API reports the
 * windows of every pooled account. The key travels in settings for now, like
 * provider environment secrets; it is redacted before reaching a client.
 */
export const UsageLimitSourceConfig = Schema.Struct({
  kind: Schema.Literal("cliproxy"),
  label: Schema.optional(TrimmedNonEmptyString),
  url: TrimmedNonEmptyString,
  managementKey: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
});
export type UsageLimitSourceConfig = typeof UsageLimitSourceConfig.Type;

/**
 * How the coordinator's voice-call replies are spoken, for every project on
 * this environment. The ElevenLabs key lives in the server's secret store;
 * settings and clients only see a redaction marker when one is set, and the
 * server makes the ElevenLabs request itself.
 */
const ElevenLabsVoiceId = TrimmedString.check(
  Schema.isMaxLength(100),
  Schema.isPattern(/^[a-zA-Z0-9_-]*$/),
);
export const VoiceSettings = Schema.Struct({
  provider: Schema.Literals(["local", "elevenlabs"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("local" as const)),
  ),
  localVoiceId: Schema.String.check(Schema.isMaxLength(200)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  rate: Schema.Number.check(Schema.isBetween({ minimum: 0.35, maximum: 0.6 })).pipe(
    Schema.withDecodingDefault(Effect.succeed(0.47)),
  ),
  elevenLabsVoiceId: ElevenLabsVoiceId.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  elevenLabsApiKey: TrimmedString.check(Schema.isMaxLength(512)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
});
export type VoiceSettings = typeof VoiceSettings.Type;

/**
 * The decision model: a fast model that picks one of a fixed list of options
 * instead of writing text (TypeSafe's Jev, reached through OpenRouter or
 * TypeSafe directly, the same providers `specweave jev` uses). When it is on,
 * a worker whose lane the coordinator did not name gets its lane from it, and
 * the coordinator can ask it any multiple-choice question. Off by default. An
 * empty model is the provider's default. The API key lives in the server's
 * secret store; settings and clients only see a redaction marker when one is
 * set, and the server makes the request itself.
 */
export const DECISION_MODEL_PROVIDERS = ["off", "openrouter", "typesafe"] as const;
export const DecisionModelProvider = Schema.Literals(DECISION_MODEL_PROVIDERS);
export type DecisionModelProvider = typeof DecisionModelProvider.Type;
export const DecisionModelSettings = Schema.Struct({
  provider: DecisionModelProvider.pipe(Schema.withDecodingDefault(Effect.succeed("off" as const))),
  model: TrimmedString.check(Schema.isMaxLength(100)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  apiKey: TrimmedString.check(Schema.isMaxLength(512)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
});
export type DecisionModelSettings = typeof DecisionModelSettings.Type;

/**
 * Bitbucket API credentials for this environment, used before the
 * `STUDIO_BITBUCKET_*` environment variables. The tokens live in the server's
 * secret store; settings and clients only see a redaction marker when one is
 * set. The access token wins when both kinds are configured.
 */
export const BitbucketSettings = Schema.Struct({
  email: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  accessToken: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  apiToken: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
});
export type BitbucketSettings = typeof BitbucketSettings.Type;

/**
 * Per-host choices for the GitHub CLI's logins. `account` pins one of the logins
 * `gh` holds for the host instead of its active one; a disabled host gets no
 * credential at all. A token saved here wins over `GH_TOKEN` and friends, which win over `gh`.
 */
/** A GitHub host name, lowercased on decode so `GitHub.com` and `github.com` are one entry. */
export const GitHubHost = TrimmedNonEmptyString.pipe(
  Schema.decodeTo(Schema.String, SchemaTransformation.toLowerCase()),
);

/** A repository or owner-wide selection. Only the login is stored, never a token. */
const GitHubAccountTarget = TrimmedNonEmptyString.check(
  Schema.isPattern(/^[a-zA-Z0-9_-]+\/(?:[a-zA-Z0-9_.-]+|\*)$/),
).pipe(Schema.decodeTo(Schema.String, SchemaTransformation.toLowerCase()));

export const GitHubHostSettings = Schema.Struct({
  repositoryAccounts: Schema.optionalKey(Schema.Record(GitHubAccountTarget, TrimmedNonEmptyString)),
  account: Schema.optionalKey(TrimmedNonEmptyString),
  enabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
});
export type GitHubHostSettings = typeof GitHubHostSettings.Type;

export const GitHubCopiedToken = Schema.Struct({
  /** The label of the machine the sign-in was copied from. */
  from: TrimmedNonEmptyString,
  /** ISO time of the copy. */
  at: TrimmedNonEmptyString,
  login: Schema.optionalKey(TrimmedNonEmptyString),
  fingerprint: Schema.optionalKey(TrimmedNonEmptyString),
  /** The copy replaced a token saved by hand, kept in the secret store so Remove restores it. */
  replacedSaved: Schema.optionalKey(Schema.Boolean),
});
export type GitHubCopiedToken = typeof GitHubCopiedToken.Type;

export const GitHubSettings = Schema.Struct({
  /** Keyed by lowercased host, for example `github.com`. */
  hosts: Schema.Record(GitHubHost, GitHubHostSettings).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  /**
   * A token per host, used before `GH_TOKEN` and `gh`. The server keeps each one in its secret
   * store; settings and clients only ever see a redaction marker for a saved token.
   */
  tokens: Schema.Record(GitHubHost, TrimmedString).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  /**
   * Where a saved token came from when another machine copied its own sign-in here. Non-secret;
   * `fingerprint` (a SHA-256 of the token) ties the note to that token and never reaches clients.
   */
  copiedTokens: Schema.Record(GitHubHost, GitHubCopiedToken).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  /** Adding a machine offers to copy this machine's GitHub sign-in first, before a device code. */
  copyHostSignIn: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /** Ask before copying this machine's sign-in; "Don't ask again" turns it off. */
  confirmCopySignIn: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
});
export type GitHubSettings = typeof GitHubSettings.Type;

export const ObservabilitySettings = Schema.Struct({
  otlpTracesUrl: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  otlpMetricsUrl: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  otlpLogsUrl: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
});
export type ObservabilitySettings = typeof ObservabilitySettings.Type;

export const SourceControlWritingStyleMode = Schema.Literals([
  "repo_conventions",
  "conventional_commits",
  "custom",
]);
export type SourceControlWritingStyleMode = typeof SourceControlWritingStyleMode.Type;

export const SourceControlWritingStyleSettings = Schema.Struct({
  mode: SourceControlWritingStyleMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("repo_conventions" as const)),
  ),
  customInstructions: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  followChangeRequestTemplates: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(true)),
  ),
});
export type SourceControlWritingStyleSettings = typeof SourceControlWritingStyleSettings.Type;

export const BranchNamingMode = Schema.Literals(["static", "semantic", "custom"]);
export type BranchNamingMode = typeof BranchNamingMode.Type;

export interface BranchNamingOptions {
  mode: BranchNamingMode;
  prefix: string;
  instructions: string;
}

export const DEFAULT_AUTOMATIC_GIT_FETCH_INTERVAL = Duration.seconds(30);
export const DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL = Duration.minutes(5);

export const BackgroundActivityProfile = Schema.Literals([
  "balanced",
  "performance",
  "battery-saver",
]);
export type BackgroundActivityProfile = typeof BackgroundActivityProfile.Type;
export const DEFAULT_BACKGROUND_ACTIVITY_PROFILE: BackgroundActivityProfile = "balanced";

export const BackgroundActivityProfileSelection = Schema.Literals([
  "balanced",
  "performance",
  "battery-saver",
  "custom",
]);
export type BackgroundActivityProfileSelection = typeof BackgroundActivityProfileSelection.Type;

export const BackgroundActivityOverrides = Schema.Struct({
  automaticGitFetchInterval: Schema.optionalKey(Schema.DurationFromMillis),
  providerHealthRefreshInterval: Schema.optionalKey(Schema.DurationFromMillis),
  hostPowerMonitorActiveInterval: Schema.optionalKey(Schema.DurationFromMillis),
  hostPowerMonitorIdleInterval: Schema.optionalKey(Schema.DurationFromMillis),
  idleClientTtl: Schema.optionalKey(Schema.DurationFromMillis),
  pauseWhenHostLocked: Schema.optionalKey(Schema.Boolean),
  pauseWhenHostLowPower: Schema.optionalKey(Schema.Boolean),
  pauseWhenClientLowPower: Schema.optionalKey(Schema.Boolean),
  pauseWhenOnBattery: Schema.optionalKey(Schema.Boolean),
});
export type BackgroundActivityOverrides = typeof BackgroundActivityOverrides.Type;

export const BackgroundActivitySettings = Schema.Struct({
  schemaVersion: Schema.Literal(1).pipe(Schema.withDecodingDefault(Effect.succeed(1 as const))),
  profile: BackgroundActivityProfileSelection.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BACKGROUND_ACTIVITY_PROFILE)),
  ),
  baseProfile: Schema.optionalKey(BackgroundActivityProfile),
  overrides: BackgroundActivityOverrides.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
}).pipe(Schema.withDecodingDefault(Effect.succeed({})));
export type BackgroundActivitySettings = typeof BackgroundActivitySettings.Type;

/**
 * How assistant text reaches clients while a turn runs.
 * - `turn`: hold the whole message until the turn finishes or pauses.
 * - `paragraph`: deliver each finished paragraph or closed code block.
 */
export const ResponseStreamingMode = Schema.Literals(["turn", "paragraph"]);
export type ResponseStreamingMode = typeof ResponseStreamingMode.Type;

/**
 * What a thread does when its provider runs out. `ask` stops and offers the
 * fallback on the limit banner; `wait` keeps today's resume-at-reset choices;
 * `switch` continues the stopped turn on the fallback model by itself.
 */
export const ProviderLimitAction = Schema.Literals(["ask", "wait", "switch"]);
export type ProviderLimitAction = typeof ProviderLimitAction.Type;
export const DEFAULT_PROVIDER_LIMIT_SWITCH_AT_PERCENT = 99;
export const PROVIDER_LIMIT_SWITCH_AT_PERCENT_MIN = 50;
export const PROVIDER_LIMIT_SWITCH_AT_PERCENT_MAX = 100;
/** Usage at which `switch` moves the next turn to the fallback, before the provider refuses work. */
export const ProviderLimitSwitchAtPercent = Schema.Number.check(
  Schema.isBetween({
    minimum: PROVIDER_LIMIT_SWITCH_AT_PERCENT_MIN,
    maximum: PROVIDER_LIMIT_SWITCH_AT_PERCENT_MAX,
  }),
);
export type ProviderLimitSwitchAtPercent = typeof ProviderLimitSwitchAtPercent.Type;
export const DEFAULT_PROVIDER_LIMIT_WAIT_UNDER_MINUTES = 30;
/**
 * When every window at or past the threshold resets within this many
 * minutes, nothing switches, redeems or spends: the thread waits for the
 * reset and resumes on the same provider. `0` turns the wait off.
 */
export const ProviderLimitWaitUnderMinutes = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 240 }),
);
export type ProviderLimitWaitUnderMinutes = typeof ProviderLimitWaitUnderMinutes.Type;

export const DEFAULT_PROVIDER_SESSION_IDLE_MINUTES = 15;
/**
 * Minutes after its last activity at which this machine closes an agent
 * process whose thread has no turn running, no open request and nothing
 * queued. The thread resumes its native session on its next message. `0`
 * keeps idle agent processes open.
 */
export const ProviderSessionIdleMinutes = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 1440 }),
);
export type ProviderSessionIdleMinutes = typeof ProviderSessionIdleMinutes.Type;

/**
 * Server settings a project may override. Every other server setting is
 * environment-wide: providers, keybindings, observability, device hosts,
 * background activity, theme. UI, search and the write planner derive
 * eligibility from this list, so adding a key here is the whole opt-in.
 */

export const WorktreeCleanupRules = Schema.Struct({
  worktreeAfterDays: StorageRetentionDays,
  worktreeOnMerge: Schema.Boolean,
  worktreeOnDelete: Schema.Boolean,
  worktreeUnchanged: Schema.Boolean,
});
export type WorktreeCleanupRules = typeof WorktreeCleanupRules.Type;

export const WorktreeCleanup = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ mode: Schema.Literal("off") }),
    Schema.Struct({ mode: Schema.Literal("custom"), rules: WorktreeCleanupRules }),
  ]),
);
export type WorktreeCleanup = typeof WorktreeCleanup.Type;

/**
 * What happens to a thread's worktree branch when its work finishes: nothing,
 * a pull request into the repository's default branch, or that pull request
 * merged once the host's checks and branch protection allow it.
 */
export const ThreadFinishAction = Schema.Literals(["leave", "pull_request", "auto_merge"]);
export type ThreadFinishAction = typeof ThreadFinishAction.Type;

/** Provider instances that serve the default model, in the order to try them. */
export const DefaultModelProviders = Schema.Array(ProviderInstanceId).check(Schema.isMaxLength(16));
export type DefaultModelProviders = typeof DefaultModelProviders.Type;
/**
 * The models a limited thread continues on, best first. The thread's own
 * instance and limited instances are skipped, so one list serves every
 * direction (Claude to Codex and back).
 */
export const ProviderLimitFallbackModels = Schema.Array(ModelSelection).check(
  Schema.isMaxLength(8),
);
export type ProviderLimitFallbackModels = typeof ProviderLimitFallbackModels.Type;

/**
 * Models a limited thread never continues on automatically. `model` is
 * matched on its normalized slug (`grok-4.7` = `grok-4-7`); without
 * `instanceId` it applies on every provider. A manual pick is not blocked.
 */
export const ProviderLimitExcludedModel = Schema.Struct({
  model: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  instanceId: Schema.optionalKey(ProviderInstanceId),
});
export type ProviderLimitExcludedModel = typeof ProviderLimitExcludedModel.Type;
export const ProviderLimitExcludedModels = Schema.Array(ProviderLimitExcludedModel).check(
  Schema.isMaxLength(64),
);
export type ProviderLimitExcludedModels = typeof ProviderLimitExcludedModels.Type;

/**
 * A model on another paired machine a limited thread may hand off to:
 * "Minis · Claude · Opus 5.5". `label` is the machine's name when the
 * target was saved, shown while the machine is offline.
 */
export const ProviderLimitMachineTarget = Schema.Struct({
  environmentId: EnvironmentId,
  label: Schema.optionalKey(TrimmedNonEmptyString),
  modelSelection: ModelSelection,
  /** The model's display name when the target was saved ("Claude Opus 5.5"). */
  modelLabel: Schema.optionalKey(TrimmedNonEmptyString),
});
export type ProviderLimitMachineTarget = typeof ProviderLimitMachineTarget.Type;
export const ProviderLimitMachineTargets = Schema.Array(ProviderLimitMachineTarget).check(
  Schema.isMaxLength(8),
);
export type ProviderLimitMachineTargets = typeof ProviderLimitMachineTargets.Type;

/** Which list a limited thread tries first: this machine's models or other machines. */
export const ProviderLimitTargetOrder = Schema.Literals([
  "same-machine-first",
  "other-machine-first",
]);
export type ProviderLimitTargetOrder = typeof ProviderLimitTargetOrder.Type;

/**
 * What a project's new threads start on when no model is named: the first
 * available entry of the track for the task ("tracks"), or the one model the
 * project saved ("model"). Absent means "tracks", the recommended mode; the
 * 1653 migration wrote an explicit value to every project from before it.
 */
export const ThreadModelMode = Schema.Literals(["tracks", "model"]);
export type ThreadModelMode = typeof ThreadModelMode.Type;

export const PROJECT_SCOPED_SERVER_SETTING_KEYS = [
  "agentInstructions",
  "claudeWorkflowMode",
  "responseStyle",
  "worktreeCleanup",
  "worktreeLocationMode",
  "worktreesDirectory",
  "defaultModelSelection",
  "threadModelMode",
  "defaultModelProviders",
  "defaultRuntimeMode",
  "defaultThreadEnvMode",
  "newWorktreesStartFromOrigin",
  "worktreeSubmodules",
  "defaultAutoPull",
  "defaultProjectScripts",
  "enableAgentBrowserAccess",
  "agentBrowserProfileId",
  "enableAgentDeviceAccess",
  "textGenerationModelSelection",
  "sourceControlWriterModelSelection",
  "sourceControlWritingStyle",
  "removeAgentCreditsOnMerge",
  "branchNamingMode",
  "branchNamePrefix",
  "branchNameInstructions",
  "pullRequestMergeMethod",
  "threadFinishAction",
  "sidebarAutoSettleOnMerge",
  "sidebarAutoSettleAfterDays",
  "continueThreadsAfterServerUpdate",
  "responseStreamingMode",
  "providerLimitAction",
  "providerLimitFallbackModelSelection",
  "providerLimitFallbackModels",
  "providerLimitFallbackListOnly",
  "providerLimitExcludedModels",
  "providerLimitSwitchAtPercent",
  "providerLimitWaitUnderMinutes",
  "providerLimitRedeemResets",
  "autoApproveSubscriptionChange",
  "providerLimitSpendCredits",
  "providerLimitUseApiCredits",
  "providerLimitMachineTargets",
  "providerLimitTargetOrder",
  "providerLimitUnknownUsageEligible",
  "taskRouting",
  "modelLanes",
  "modelTiers",
  "adversarialReview",
  "advisor",
  "learnedModelPreferences",
  "keepActiveThreadsPerProject",
  "skillInstallScope",
] as const;
export type ProjectScopedServerSettingKey = (typeof PROJECT_SCOPED_SERVER_SETTING_KEYS)[number];

/**
 * One project's overrides. An absent key inherits the environment value;
 * `null` is a real value where the environment type is nullable (no default
 * model, no dedicated writer model, never auto-settle).
 */
export const ProjectSettingsOverrides = Schema.Struct({
  agentInstructions: Schema.optionalKey(AgentInstructions),
  claudeWorkflowMode: Schema.optionalKey(ClaudeWorkflowMode),
  responseStyle: Schema.optionalKey(ResponseStyle),
  worktreeCleanup: Schema.optionalKey(WorktreeCleanup),
  worktreeLocationMode: Schema.optionalKey(WorktreeLocationMode),
  worktreesDirectory: Schema.optionalKey(TrimmedString),
  defaultModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  threadModelMode: Schema.optionalKey(ThreadModelMode),
  defaultModelProviders: Schema.optionalKey(DefaultModelProviders),
  defaultRuntimeMode: Schema.optionalKey(RuntimeMode),
  defaultThreadEnvMode: Schema.optionalKey(ThreadEnvMode),
  newWorktreesStartFromOrigin: Schema.optionalKey(Schema.Boolean),
  worktreeSubmodules: ForwardCompatibleOptional(WorktreeSubmodules),
  defaultAutoPull: Schema.optionalKey(Schema.Boolean),
  defaultProjectScripts: Schema.optionalKey(Schema.Array(ProjectScript)),
  enableAgentBrowserAccess: Schema.optionalKey(Schema.Boolean),
  /** The incognito profile ID keeps a project's agents isolated when the environment shares logins. */
  agentBrowserProfileId: Schema.optionalKey(BrowserProfileId),
  enableAgentDeviceAccess: Schema.optionalKey(Schema.Boolean),
  textGenerationModelSelection: Schema.optionalKey(ModelSelection),
  sourceControlWriterModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  sourceControlWritingStyle: Schema.optionalKey(SourceControlWritingStyleSettings),
  removeAgentCreditsOnMerge: Schema.optionalKey(Schema.Boolean),
  branchNamingMode: Schema.optionalKey(BranchNamingMode),
  branchNamePrefix: Schema.optionalKey(TrimmedString),
  branchNameInstructions: Schema.optionalKey(TrimmedString),
  pullRequestMergeMethod: Schema.optionalKey(Schema.NullOr(PullRequestMergeMethod)),
  threadFinishAction: Schema.optionalKey(ThreadFinishAction),
  sidebarAutoSettleOnMerge: Schema.optionalKey(Schema.Boolean),
  sidebarAutoSettleAfterDays: Schema.optionalKey(Schema.NullOr(SidebarAutoSettleAfterDays)),
  continueThreadsAfterServerUpdate: Schema.optionalKey(Schema.Boolean),
  responseStreamingMode: Schema.optionalKey(ResponseStreamingMode),
  providerLimitAction: Schema.optionalKey(ProviderLimitAction),
  providerLimitFallbackModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  providerLimitFallbackModels: Schema.optionalKey(ProviderLimitFallbackModels),
  providerLimitFallbackListOnly: Schema.optionalKey(Schema.Boolean),
  providerLimitExcludedModels: Schema.optionalKey(ProviderLimitExcludedModels),
  providerLimitSwitchAtPercent: Schema.optionalKey(Schema.NullOr(ProviderLimitSwitchAtPercent)),
  providerLimitWaitUnderMinutes: Schema.optionalKey(ProviderLimitWaitUnderMinutes),
  providerLimitRedeemResets: Schema.optionalKey(Schema.Boolean),
  autoApproveSubscriptionChange: Schema.optionalKey(Schema.Boolean),
  providerLimitSpendCredits: Schema.optionalKey(Schema.Boolean),
  providerLimitUseApiCredits: Schema.optionalKey(Schema.Boolean),
  providerLimitMachineTargets: Schema.optionalKey(ProviderLimitMachineTargets),
  providerLimitTargetOrder: Schema.optionalKey(ProviderLimitTargetOrder),
  providerLimitUnknownUsageEligible: Schema.optionalKey(Schema.Boolean),
  taskRouting: Schema.optionalKey(TaskRoutingSettings),
  // Field by field: `complexEmpty` goes with the project's own `complex`;
  // `complexFallsBackToDaily` overrides the machine's switch when set.
  modelLanes: Schema.optionalKey(ModelLanesOverride),
  modelTiers: Schema.optionalKey(ProviderModelTiers),
  // Only the fields the project changed: the rest follow the machine. An
  // empty reviewer list is the built-in order.
  adversarialReview: Schema.optionalKey(AdversarialReviewSettingsPatch),
  // Only the fields the project changed, like `adversarialReview`.
  advisor: Schema.optionalKey(AdvisorSettingsPatch),
  learnedModelPreferences: Schema.optionalKey(LearnedModelPreferences),
  keepActiveThreadsPerProject: Schema.optionalKey(KeepActiveThreadsPerProject),
  skillInstallScope: Schema.optionalKey(SkillInstallScope),
} satisfies Record<ProjectScopedServerSettingKey, unknown>);
export type ProjectSettingsOverrides = typeof ProjectSettingsOverrides.Type;

/**
 * One project's override edit, applied key by key to the entry the server
 * holds when it saves: `clear` removes those overrides so the keys inherit
 * again, then `set` writes each listed value (a nullable key may be set to
 * `null`). Keys the edit does not name keep their saved value, so two edits
 * planned from the same snapshot cannot undo each other. `clear` ignores keys
 * the server does not know, so a newer client can still reset older ones.
 */
export const ProjectSettingsOverrideChange = Schema.Struct({
  set: Schema.optionalKey(ProjectSettingsOverrides),
  clear: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
});
export type ProjectSettingsOverrideChange = typeof ProjectSettingsOverrideChange.Type;

/**
 * Whether `null` is a stored override value for this key rather than "unset".
 * Clients writing a project override treat null for every other key as a
 * request to remove the override, so a picker's "Inherit" item and the row's
 * reset do the same thing.
 */
export function isNullableProjectSettingsOverride(key: ProjectScopedServerSettingKey): boolean {
  return NULLABLE_PROJECT_SETTINGS_OVERRIDES.has(key);
}
const NULLABLE_PROJECT_SETTINGS_OVERRIDES: ReadonlySet<ProjectScopedServerSettingKey> = new Set<
  {
    [K in ProjectScopedServerSettingKey]: null extends ProjectSettingsOverrides[K] ? K : never;
  }[ProjectScopedServerSettingKey]
>([
  "defaultModelSelection",
  "sourceControlWriterModelSelection",
  "pullRequestMergeMethod",
  "sidebarAutoSettleAfterDays",
  "providerLimitFallbackModelSelection",
  "providerLimitSwitchAtPercent",
  "keepActiveThreadsPerProject",
]);

export const PromptSuggestionsMode = Schema.Literals(["all", "native", "off"]);
export type PromptSuggestionsMode = typeof PromptSuggestionsMode.Type;

/** The most machines one machine's owner can confirm for the shared Persi. */
export const PERSONAL_ASSISTANT_SHARED_MAX_MACHINES = 32;

/**
 * This machine's switch for the Connect account's one personal assistant
 * (1448 D-12): whether it joins, the other machines its owner confirmed here,
 * and, on the machine the link starts from, that choice and the link's name
 * (D-15), and when the switch was last turned on. The machine's own id is
 * never listed.
 */
export const PersonalAssistantShared = Schema.Struct({
  enabled: Schema.Boolean,
  machines: Schema.Array(EnvironmentId).check(
    Schema.isMaxLength(PERSONAL_ASSISTANT_SHARED_MAX_MACHINES),
  ),
  start: Schema.optionalKey(Schema.Boolean),
  name: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(120))),
  /** When the owner last turned the switch on here: it clears an older removal of this machine. */
  enabledAt: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
});
export type PersonalAssistantShared = typeof PersonalAssistantShared.Type;

const DEFAULT_PERSONAL_ASSISTANT_SHARED: PersonalAssistantShared = {
  enabled: false,
  machines: [],
};

export const ServerSettings = Schema.Struct({
  shareWebLinks: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  agentInstructions: AgentInstructions.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_AGENT_INSTRUCTIONS)),
  ),
  claudeWorkflowMode: ClaudeWorkflowMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("on-request" as const)),
  ),
  /** Concise by default: agents lead with the result and keep reports short. */
  responseStyle: ResponseStyle.pipe(Schema.withDecodingDefault(Effect.succeed("concise" as const))),
  /**
   * Automatic crash and error reports to the Persi relay. On by default;
   * `STUDIO_CRASH_REPORTS=false` turns them off regardless of this setting.
   */
  crashReportsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /**
   * "Copy over the local network when both machines are on it" (1390 T-17). Off by
   * default on every machine. It takes effect only where the review gate is open
   * (`folderCopyLanGateOpen`), and both machines of a copy must have it on.
   */
  folderCopyOverLan: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  worktreeCleanup: WorktreeCleanup.pipe(Schema.withDecodingDefault(Effect.succeed(null))),
  storageCleanup: StorageCleanupSettings.pipe(
    Schema.withDecodingDefault(Effect.succeed(Schema.decodeSync(StorageCleanupSettings)({}))),
  ),
  /**
   * Absolute directory new worktrees are created under, e.g. `D:\worktrees`
   * or `~/worktrees`. Empty uses `<Studio home>/worktrees`.
   */
  worktreesDirectory: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /** Absent preserves legacy custom-directory behavior. Placement is machine-local. */
  worktreeLocationMode: Schema.optionalKey(WorktreeLocationMode),
  archiveInactiveThreadsAfterDays: ArchiveInactiveThreadsAfterDays.pipe(
    Schema.withDecodingDefault(Effect.succeed(30)),
  ),
  keepActiveThreadsPerProject: KeepActiveThreadsPerProject.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_KEEP_ACTIVE_THREADS_PER_PROJECT)),
  ),
  /**
   * Where a skill installed from a project view goes on this machine by
   * default (1440 D-06: the project). A project's own override wins, and the
   * personal assistant's project installs for the user unless it has one.
   */
  skillInstallScope: SkillInstallScope.pipe(
    Schema.withDecodingDefault(Effect.succeed("project" as const)),
  ),
  /**
   * Custom locations used before the current one. Server-maintained so
   * worktrees left there stay eligible for cleanup and review diffs.
   */
  previousWorktreesDirectories: Schema.Array(TrimmedString).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  responseStreamingMode: ResponseStreamingMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("paragraph" as const)),
  ),
  enableProviderUpdateChecks: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  // Retain the update-era key. On by default: a turn cut off by an app or
  // server restart continues on its own instead of waiting for a message.
  continueThreadsAfterServerUpdate: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(true)),
  ),
  /**
   * Whether an update may pause running work on this machine: the update
   * agent's automatic pause, a forced fleet request and a rollout's drain. Off
   * by default, so an update waits until the machine is quiet. A person's own
   * Update now is never gated. Per machine, never copied to another.
   */
  pauseWorkForUpdates: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * "Include pre-releases": this machine's app and service also take a build
   * that is published but not promoted to Latest yet, once the files for this
   * machine are attached (docs/studio/release-train.md). Off by default, so a
   * machine stays on promoted releases. Turning it off never installs an older
   * build. Per machine, never copied to another. The desktop app and the
   * service agent read this key from the settings file themselves.
   */
  includePrereleases: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * "Use these commands in Terminal": keep claude, codex, specweave and the tools the app
   * installs on a new Terminal's PATH through one marked block in the login shell's startup
   * file (macOS and Linux). On by default; off removes the block, and a block the person
   * deletes turns it off. Per machine, never copied to another.
   */
  terminalCommands: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /**
   * Whether agents may drive the in-app preview browser. Turning this off
   * withholds the MCP credential, so the `studio-code` server (and with it every
   * `preview_*` tool) is never attached to a provider session, and the prompt
   * text describing those tools is dropped along with them. The user's own
   * browser panel is unaffected — this gates agent access only.
   *
   * Server-authoritative rather than client-local: tool injection and prompt
   * construction both happen on the server, and the answer must not differ
   * between a desktop window and a phone attached to the same server.
   */
  enableAgentBrowserAccess: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /**
   * Browser profile whose cookies and logins agent tabs share. `null` keeps
   * every agent tab in its own throwaway storage, so nothing an agent signs in
   * to outlives the tab and no agent sees the user's logins.
   *
   * Server-side because agent tabs open on the server; the profile list itself
   * is client-local, so an id with no profile behind it simply gets an empty
   * persistent profile of that id.
   */
  agentBrowserProfileId: Schema.NullOr(BrowserProfileId).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  projectAgentBrowserAccessOverrides: Schema.Record(ProjectId, Schema.Boolean).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  defaultAutoPull: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  defaultProjectScripts: Schema.Array(ProjectScript).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  projectScriptOverrides: Schema.Record(ProjectId, Schema.NullOr(Schema.Array(ProjectScript))).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  projectAutoPullOverrides: Schema.Record(ProjectId, Schema.Boolean).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  defaultModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /** See `ThreadModelMode`. Tracks is the default and the recommendation (1653). */
  threadModelMode: ThreadModelMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("tracks" as const)),
  ),
  /**
   * The one-time 1653 migration ran: every project that existed then holds an
   * explicit `threadModelMode` override, so flipping the default above could
   * not silently change how their threads start.
   */
  threadModelModeMigrated: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Projects the 1653 migration kept on their pinned model, waiting on the
   * one-time "Move to Tracks (Recommended)" card. Either answer empties it.
   */
  threadModelModePrompt: Schema.Array(ProjectId).pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  /**
   * Other providers that serve the default model, in the order a thread
   * tries them when the default's own provider has no room. Empty tries
   * every provider that lists the same model.
   */
  defaultModelProviders: DefaultModelProviders.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  defaultRuntimeMode: RuntimeMode.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_RUNTIME_MODE)),
  ),
  /**
   * Per-project overrides of the keys in `PROJECT_SCOPED_SERVER_SETTING_KEYS`.
   * The source of truth for project settings; `projectAgentBrowserAccessOverrides`,
   * `projectAutoPullOverrides` and `projectScriptOverrides` are derived views
   * kept for one release so older clients keep reading them.
   */
  projectSettingsOverrides: Schema.Record(ProjectId, ProjectSettingsOverrides).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  /**
   * Whether the legacy per-project fields have been folded into
   * `projectSettingsOverrides`. The fold runs once so a later reset in the
   * settings UI is not undone by the next server start.
   */
  projectSettingsFolded: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Whether per-project overrides were simplified once settings became global:
   * overrides equal to the app value were dropped, and a value every project
   * shared became the app value. Disagreeing overrides stay as overrides.
   */
  projectSettingsSimplified: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Whether agents may drive simulators and emulators. Gates the `device_*`
   * MCP tools and the preconfigured `agent-device` CLI the same way
   * `enableAgentBrowserAccess` gates the browser: server-authoritative, applied
   * when the provider session is prepared. The user's own Device panel is
   * unaffected.
   */
  enableAgentDeviceAccess: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Whether this machine offers computer use: every agent it runs, in every
   * project and with every provider, gets the `computer_*` MCP tools
   * (screenshots, clicks, typing, opening apps). A machine-wide choice with no
   * project override. The actions run inside the desktop app, so they also
   * need the operating system's Screen Recording and Accessibility permissions.
   */
  enableAgentComputerAccess: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /**
   * While a Chrome profile is paired with this machine through the
   * Persi browser extension, Claude threads start without Claude
   * Code's built-in Claude in Chrome, so agents use the named profile instead
   * of asking the user to pick an unnamed browser. Off keeps Claude in Chrome.
   */
  preferSpecWithCodeBrowser: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /**
   * Developer switch: the Chrome relay also admits a copy of the Persi
   * Browser extension loaded by hand (any extension id). Off, only the Chrome
   * Web Store copy may connect. The pairing token is still required either way.
   */
  allowHandLoadedBrowserExtension: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  /** A machine-wide choice with no project override; see `ProviderSessionIdleMinutes`. */
  providerSessionIdleMinutes: ProviderSessionIdleMinutes.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PROVIDER_SESSION_IDLE_MINUTES)),
  ),
  /**
   * Whether this server may install and run Studio's device helper processes.
   * Kept separate from agent access so enabling the user's Device panel does
   * not also grant providers control of simulators and emulators.
   */
  enableDeviceSupport: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Whether the personal assistant (Persi) is shown. On by default. Off hides
   * every way into it on the desktop, web and iPhone, and stops new assistants
   * from being created. Existing assistants and their threads are kept.
   */
  aideEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /**
   * "Use my Persi on this machine" (1448 D-12). Off by default and never
   * turned on by an update. Deliberately absent from `ServerSettingsPatch`:
   * only `personalLink.setShared` and the local command line change it.
   */
  personalAssistantShared: PersonalAssistantShared.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PERSONAL_ASSISTANT_SHARED)),
  ),
  /**
   * Suggested next prompts after each reply: `all` takes the provider's own
   * (Claude) and writes one with the text-generation model for the rest,
   * `native` keeps only the provider's own, `off` shows none.
   */
  promptSuggestions: PromptSuggestionsMode.pipe(Schema.withDecodingDefault(Effect.succeed("all"))),
  /** Whether the server-local Device panel setup flow has been completed. */
  deviceOnboardingCompleted: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /** The Android SDK folder chosen for this machine in device setup; empty when none was chosen. */
  androidSdkPath: Schema.String.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /**
   * Most simulators and emulators Persi keeps booted at once on each
   * device host, so a small Mac does not run out of memory; `null` is no limit.
   */
  maxBootedDevices: Schema.NullOr(MaxBootedDevices).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  deviceHosts: SshDeviceHostConfigs.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
  sidebarAutoSettleAfterDays: Schema.NullOr(SidebarAutoSettleAfterDays).pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SIDEBAR_AUTO_SETTLE_AFTER_DAYS)),
  ),
  snoozeLimitedThreads: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  // On by default: a thread a usage limit stopped goes on at the reset by
  // itself when no other model takes it over.
  autoResumeLimitedThreads: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  providerLimitAction: ProviderLimitAction.pipe(
    Schema.withDecodingDefault(Effect.succeed("switch" as const)),
  ),
  /** The model a limited thread continues on; `null` offers any other ready provider. */
  providerLimitFallbackModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /** Tried in order before any other fallback; empty uses the single model above. */
  providerLimitFallbackModels: ProviderLimitFallbackModels.pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  /** Stop at the end of the fallback order instead of trying any other ready provider. */
  providerLimitFallbackListOnly: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  /** Never continued on automatically; see `ProviderLimitExcludedModel`. */
  providerLimitExcludedModels: ProviderLimitExcludedModels.pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  /** `null` never switches early; the stopped turn still continues under `switch`. */
  providerLimitSwitchAtPercent: Schema.NullOr(ProviderLimitSwitchAtPercent).pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PROVIDER_LIMIT_SWITCH_AT_PERCENT)),
  ),
  /** Wait for a reset this close instead of switching or spending; `0` never waits. */
  providerLimitWaitUnderMinutes: ProviderLimitWaitUnderMinutes.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_PROVIDER_LIMIT_WAIT_UNDER_MINUTES)),
  ),
  /**
   * Before falling back, redeem one of the account's banked resets (Claude
   * and Codex both grant them) and continue on the same provider.
   */
  providerLimitRedeemResets: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * When the CLI a limit-held thread runs on is signed in to another
   * subscription with room, continue the thread there without asking. Off
   * asks first. It never adds an API key or changes provider or model.
   */
  autoApproveSubscriptionChange: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(true)),
  ),
  /**
   * Before falling back, continue a limited Codex turn on the account's paid
   * credits. Spending consent, so it is off until a person turns it on.
   */
  providerLimitSpendCredits: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  /**
   * Before falling back, continue a limited Claude subscription turn on a
   * Claude instance that signs in with an API key. Spending consent, so it is
   * off until a person turns it on.
   */
  providerLimitUseApiCredits: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  /**
   * Models on other paired machines a limited thread may hand off to, best
   * first. A target counts only with a different account, usage below the
   * threshold, the machine online, signed in and allowed by its work grant.
   */
  providerLimitMachineTargets: ProviderLimitMachineTargets.pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  /**
   * Other machine first tries the machine targets before this machine's
   * fallback models. Nothing leaves the machine until a target is added.
   */
  providerLimitTargetOrder: ProviderLimitTargetOrder.pipe(
    Schema.withDecodingDefault(Effect.succeed("other-machine-first" as const)),
  ),
  /** A machine target whose usage is unknown counts as having room. Off by default. */
  providerLimitUnknownUsageEligible: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  /**
   * Task-aware Auto model routing for workers whose model the app picks
   * (see `@specweave-studio/shared/taskRouting`). Off until a person turns it on.
   */
  taskRouting: TaskRoutingSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /**
   * Ordered models for complex/creative work and for routine work. A worker
   * whose model nobody named starts on the first entry of its lane that can
   * run now (see `@specweave-studio/shared/modelLanes`). An empty list is the
   * built-in order, unless `complexEmpty` marks Complex as empty by choice.
   * `complexFallsBackToDaily: false` keeps complex work off Daily models. Only
   * those two non-default flags are stored.
   */
  modelLanes: ModelLanes.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /**
   * Each provider's regular and frontier model (see `@specweave-studio/shared/modelTiers`).
   * Empty uses the built-in tier models.
   */
  modelTiers: ProviderModelTiers.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /**
   * Review of finished work by a different model family (see
   * `@specweave-studio/shared/adversarialReview`). Automatic review is off by default.
   */
  adversarialReview: AdversarialReviewSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /**
   * A stronger model a running thread can consult and keep working (see
   * `@specweave-studio/shared/advisor`). Off by default.
   */
  advisor: AdvisorSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /**
   * The model setup shared with every paired machine (1711; see
   * `@specweave-studio/shared/sharedModelSetup`). Off until a person turns it on.
   */
  sharedModelSetup: SharedModelSetup.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_SHARED_MODEL_SETUP)),
  ),
  /** What a project learned from its user about which model suits which work. */
  learnedModelPreferences: LearnedModelPreferences.pipe(
    Schema.withDecodingDefault(Effect.succeed([])),
  ),
  sidebarAutoSettleOnMerge: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  backgroundActivity: BackgroundActivitySettings,
  // Legacy flat fields retained for old settings files and old clients. New
  // consumers should resolve `backgroundActivity` instead.
  automaticGitFetchInterval: Schema.DurationFromMillis.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(Duration.toMillis(DEFAULT_AUTOMATIC_GIT_FETCH_INTERVAL)),
    ),
  ),
  providerHealthRefreshInterval: Schema.DurationFromMillis.pipe(
    Schema.withDecodingDefault(
      Effect.succeed(Duration.toMillis(DEFAULT_PROVIDER_HEALTH_REFRESH_INTERVAL)),
    ),
  ),
  backgroundActivityProfile: BackgroundActivityProfile.pipe(
    Schema.withDecodingDefault(Effect.succeed(DEFAULT_BACKGROUND_ACTIVITY_PROFILE)),
  ),
  defaultTheme: DefaultThemePreference.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /**
   * When the environment's theme was last set, so clients can tell a re-set
   * of the same value from one they already applied: `specweave-studio theme set` must act
   * even when it names the theme it named before. Empty on environments
   * provisioned by builds that predate it, where clients fall back to
   * applying once per value.
   */
  defaultThemeSetAt: Schema.String.check(Schema.isMaxLength(64)).pipe(
    Schema.withDecodingDefault(Effect.succeed("")),
  ),
  /**
   * The icon clients draw for this environment. Null means "use what the
   * server detected" (`environment.platform.machine`), falling back to a
   * generic server. Lives on the server, not the client, so every device
   * sees the same machine. A kind picked on a newer server decodes as null
   * here rather than failing the whole settings snapshot for an older client.
   */
  environmentIcon: ForwardCompatibleNullable(EnvironmentMachineKind).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /**
   * Short names for the machines in this fleet, keyed by environmentId and
   * never by host name. Paired servers exchange the map and keep the newest
   * entry for each machine, so every device shows the same name.
   */
  machineNicknames: MachineNicknames.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /** Renewal day per account, where the provider reports none; see `SubscriptionRenewalDays`. */
  subscriptionRenewalDays: SubscriptionRenewalDays.pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  /** Planned share per account; see `SubscriptionTargets`. */
  subscriptionTargets: SubscriptionTargets.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /** Monthly price per account; see `SubscriptionPrices`. */
  subscriptionPrices: SubscriptionPrices.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /** Warn when subscription quota is about to reset unused; see `quotaAlerts` in shared. */
  quotaAlertsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  quotaAlertDismissals: QuotaAlertDismissals.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /** Read the public feed of reset announcements; off stops every request to it. */
  resetAnnouncementsEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /** Whole-machine CPU and memory by owner (top-bar meter and Overview leaderboard); off stops the machine sampling. */
  machineResourcesEnabled: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(true))),
  /** Running "use it until it resets" overrides; see `QuotaBoost`. */
  quotaBoosts: QuotaBoosts.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /**
   * Retired environment tier for the new-thread workspace, which is now each
   * project's own choice (its override, then its specweave-studio.json, then
   * "local"). The key still decodes so settings written by older versions
   * keep loading, but resolution ignores the value. Null stays off the wire
   * so older clients, which require a literal here, keep decoding.
   */
  defaultThreadEnvMode: OmittedWhenNull(ThreadEnvMode),
  /**
   * Use worktrees for projects created on this machine from now on: "worktree"
   * gives each new project its own switch turned on. Existing projects keep theirs.
   */
  newProjectThreadEnvMode: ThreadEnvMode.pipe(Schema.withDecodingDefault(Effect.succeed("local"))),
  newWorktreesStartFromOrigin: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(true)),
  ),
  /**
   * Null defers to the repository's specweave-studio.json, then to recursive. A value
   * picked on a newer server decodes as null here rather than failing the
   * whole settings snapshot for an older client.
   */
  worktreeSubmodules: ForwardCompatibleNullable(WorktreeSubmodules).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  addProjectBaseDirectory: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  /**
   * Server-side so the desktop app and every browser on this host list
   * projects in the same order.
   */
  sidebarProjectOrder: SidebarProjectOrder.pipe(
    Schema.withDecodingDefault(Effect.succeed(EMPTY_SIDEBAR_PROJECT_ORDER)),
  ),
  textGenerationModelSelection: ModelSelection.pipe(
    Schema.withDecodingDefault(
      Effect.succeed({
        instanceId: ProviderInstanceId.make("codex"),
        model: DEFAULT_TEXT_GENERATION_MODEL,
        options: [
          {
            id: "reasoningEffort",
            value: DEFAULT_TEXT_GENERATION_REASONING_EFFORT,
          },
        ],
      }),
    ),
  ),
  branchNamingMode: BranchNamingMode.pipe(
    Schema.withDecodingDefault(Effect.succeed("static" as const)),
  ),
  branchNamePrefix: TrimmedString.pipe(
    Schema.withDecodingDefault(Effect.succeed("specweave-studio")),
  ),
  branchNameInstructions: TrimmedString.pipe(Schema.withDecodingDefault(Effect.succeed(""))),
  removeAgentCreditsOnMerge: Schema.Boolean.pipe(Schema.withDecodingDefault(Effect.succeed(false))),
  sourceControlWritingStyle: SourceControlWritingStyleSettings.pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  sourceControlWriterModelSelection: Schema.NullOr(ModelSelection).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /**
   * The merge method pull requests start with; `null` reuses the method
   * last chosen on this device. Server-side so a project can override it
   * like any other project setting.
   */
  pullRequestMergeMethod: Schema.NullOr(PullRequestMergeMethod).pipe(
    Schema.withDecodingDefault(Effect.succeed(null)),
  ),
  /**
   * Applied when a thread with its own worktree finishes a turn and nothing is
   * queued. New projects start on `auto_merge`; the environment value covers
   * projects created before the setting existed.
   */
  threadFinishAction: ThreadFinishAction.pipe(
    Schema.withDecodingDefault(Effect.succeed("pull_request" as const)),
  ),

  // Legacy single-instance-per-driver settings. Continues to be the source
  // of truth until `providerInstances` (below) lands per-driver migration
  // shims and the server starts hydrating instances from it. Driver-specific
  // schemas live here for the duration of the migration; once each driver
  // owns its config in its own package, this struct shrinks to nothing and
  // is removed entirely.
  providers: Schema.Struct({
    codex: CodexSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
    claudeAgent: ClaudeSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
    cursor: CursorSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
    grok: GrokSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
    pi: PiSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
    opencode: OpenCodeSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
    antigravity: AntigravitySettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  // New driver-agnostic instance map. Keyed by `ProviderInstanceId`; values
  // are `ProviderInstanceConfig` envelopes. The driver-specific config blob
  // is `Schema.Unknown` at this layer so envelopes with unknown drivers
  // (forks, downgrades, in-flight PR branches) round-trip without loss.
  // See providerInstance.ts for the forward/backward compatibility invariant.
  providerInstances: Schema.Record(ProviderInstanceId, ProviderInstanceConfig).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  // Providers the server turned on at startup because their CLI was installed
  // and signed in, keyed by driver with the ISO time. Written only by the
  // server; a user change to that provider's switch drops its entry.
  providerDiscovery: Schema.Struct({
    autoEnabled: Schema.Record(Schema.String, Schema.String).pipe(
      Schema.withDecodingDefault(Effect.succeed({})),
    ),
  }).pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  observability: ObservabilitySettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  bitbucket: BitbucketSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  voice: VoiceSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  /** Reference my writing style (1903): per machine, never shared or project-scoped. */
  writingStyle: WritingStyleSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  decisionModel: DecisionModelSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  github: GitHubSettings.pipe(Schema.withDecodingDefault(Effect.succeed({}))),
  // Keyed by a user-chosen id so a source keeps its rows across edits. Entries
  // this build cannot decode round-trip untouched, as provider instances do.
  usageLimitSources: Schema.Record(UsageLimitSourceId, UsageLimitSourceConfig).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  /** Lets this server read its Cursor sign-in (Keychain, CLI file, desktop app) for account usage. */
  cursorKeychainUsageEnabled: Schema.Boolean.pipe(
    Schema.withDecodingDefault(Effect.succeed(false)),
  ),
  /** Exact model IDs, applied to past and future usage on this environment. */
  usagePriceOverrides: Schema.Record(TrimmedNonEmptyString, UsageModelPriceOverride).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
  /**
   * Exact model ID to the model its usage counts as, such as a preview slug to
   * its released name. The mapped model is priced and reported as its target.
   */
  usageModelAliases: Schema.Record(TrimmedNonEmptyString, TrimmedNonEmptyString).pipe(
    Schema.withDecodingDefault(Effect.succeed({})),
  ),
});
export type ServerSettings = typeof ServerSettings.Type;

export const DEFAULT_SERVER_SETTINGS: ServerSettings = Schema.decodeSync(ServerSettings)({});

/**
 * Read the legacy `enabled` flag embedded in a provider instance config
 * blob. The envelope-level `ProviderInstanceConfig.enabled` is the single
 * flag going forward; this reader exists for legacy `providers.<kind>`
 * blobs and old settings files that still carry the flag in-config.
 */
export const providerInstanceConfigEnabledFlag = (config: unknown): boolean | undefined => {
  if (config === null || typeof config !== "object" || Array.isArray(config)) {
    return undefined;
  }
  const enabled = (config as { readonly enabled?: unknown }).enabled;
  return typeof enabled === "boolean" ? enabled : undefined;
};

/**
 * Default enabled state for a built-in driver when neither the envelope nor
 * the config blob carries a flag. Derived from the driver's settings schema
 * through `DEFAULT_SERVER_SETTINGS`, so the schema's decoding default stays
 * the single source of truth. Unknown (fork) drivers default to enabled.
 */
const defaultEnabledForDriver = (driver: ProviderDriverKind): boolean => {
  const legacyDefaults = DEFAULT_SERVER_SETTINGS.providers as Record<
    string,
    { readonly enabled?: boolean } | undefined
  >;
  return legacyDefaults[driver]?.enabled ?? true;
};

/**
 * Resolve whether a configured provider instance is enabled. An explicit
 * false on either the envelope or the in-config flag wins (most
 * restrictive), so a user's disable is never silently undone by the other
 * flag. Otherwise: envelope, then config, then the driver's default.
 */
export const resolveProviderInstanceEnabled = (
  instance: Pick<ProviderInstanceConfig, "driver" | "enabled" | "config">,
): boolean => {
  const configEnabled = providerInstanceConfigEnabledFlag(instance.config);
  if (instance.enabled === false || configEnabled === false) {
    return false;
  }
  return instance.enabled ?? configEnabled ?? defaultEnabledForDriver(instance.driver);
};

export const ServerSettingsOperation = Schema.Literals([
  "normalize",
  "check-exists",
  "create-provider-instance",
  "read-file",
  "read-provider-history",
  "read-project-settings",
  "read-secret",
  "remove-secret",
  "remove-stale-secret",
  "write-secret",
  "write-file",
  "prepare-directory",
]);
export type ServerSettingsOperation = typeof ServerSettingsOperation.Type;

export class ServerSettingsError extends Schema.TaggedError<ServerSettingsError>()(
  "ServerSettingsError",
  {
    settingsPath: Schema.String,
    operation: ServerSettingsOperation,
    providerInstanceId: Schema.optional(Schema.String),
    environmentVariable: Schema.optional(Schema.String),
    /** Set when Team rules refused the write; its message is what the person reads. */
    teamRulesRefusal: Schema.optional(TeamRulesRefusal),
    /** Set when this machine refused the write for who sent it (1550); what the person reads. */
    refusal: Schema.optional(Schema.String),
    // Validation failures (e.g. a create colliding with an existing
    // instance) originate without an upstream defect.
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    if (this.teamRulesRefusal !== undefined) return this.teamRulesRefusal.message;
    if (this.refusal !== undefined) return this.refusal;
    const provider =
      this.providerInstanceId === undefined ? "" : ` for provider ${this.providerInstanceId}`;
    const variable =
      this.environmentVariable === undefined
        ? ""
        : ` and environment variable ${this.environmentVariable}`;
    return `Server settings ${this.operation} failed${provider}${variable} at ${this.settingsPath}.`;
  }
}

// ── Unified type ─────────────────────────────────────────────────────

export type UnifiedSettings = ServerSettings & ClientSettings;
export const DEFAULT_UNIFIED_SETTINGS: UnifiedSettings = {
  ...DEFAULT_SERVER_SETTINGS,
  ...DEFAULT_CLIENT_SETTINGS,
};

// ── Server Settings Patch (replace with a Schema.deepPartial if available) ──────────────────────────────────────────

const ModelSelectionPatch = Schema.Struct({
  instanceId: Schema.optionalKey(ProviderInstanceId),
  model: Schema.optionalKey(TrimmedNonEmptyString),
  options: Schema.optionalKey(ProviderOptionSelections),
});

const CodexSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  binaryPath: Schema.optionalKey(TrimmedString),
  homePath: Schema.optionalKey(TrimmedString),
  shadowHomePath: Schema.optionalKey(TrimmedString),
  launchArgs: Schema.optionalKey(TrimmedString),
  customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
});

const ClaudeSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  binaryPath: Schema.optionalKey(TrimmedString),
  homePath: Schema.optionalKey(TrimmedString),
  customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
  launchArgs: Schema.optionalKey(TrimmedString),
  // Validated at the patch boundary so a typo fails the one update with a
  // schema error instead of a generic whole-settings failure.
  autoCompactWindow: Schema.optionalKey(
    TrimmedString.check(Schema.isPattern(CLAUDE_AUTO_COMPACT_WINDOW_PATTERN)),
  ),
  compactBeforeCacheExpires: Schema.optionalKey(Schema.Boolean),
});

const CursorSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
});

const GrokSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  binaryPath: Schema.optionalKey(TrimmedString),
  customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
});

const AntigravitySettingsPatch = Schema.Struct({
  loadUserMcpServers: Schema.optionalKey(Schema.Boolean),
  enabled: Schema.optionalKey(Schema.Boolean),
  authMethod: Schema.optionalKey(AntigravityAuthMethod),
  apiKey: Schema.optionalKey(TrimmedString),
  gcpProject: Schema.optionalKey(TrimmedString),
  gcpLocation: Schema.optionalKey(TrimmedString),
  binaryPath: Schema.optionalKey(TrimmedString),
  customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
});

const PiSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  binaryPath: Schema.optionalKey(TrimmedString),
  launchArgs: Schema.optionalKey(TrimmedString),
  customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
});

const OpenCodeSettingsPatch = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  binaryPath: Schema.optionalKey(TrimmedString),
  serverUrl: Schema.optionalKey(TrimmedString),
  serverPassword: Schema.optionalKey(TrimmedString),
  localModelServer: Schema.optionalKey(TrimmedString),
  customModels: Schema.optionalKey(Schema.Array(CustomModelSetting)),
});

export const ServerSettingsPatch = Schema.Struct({
  shareWebLinks: Schema.optionalKey(Schema.Boolean),
  agentInstructions: Schema.optionalKey(AgentInstructions),
  crashReportsEnabled: Schema.optionalKey(Schema.Boolean),
  folderCopyOverLan: Schema.optionalKey(Schema.Boolean),
  claudeWorkflowMode: Schema.optionalKey(ClaudeWorkflowMode),
  responseStyle: Schema.optionalKey(ResponseStyle),
  worktreeCleanup: Schema.optionalKey(
    Schema.NullOr(
      Schema.Union([
        Schema.Struct({ mode: Schema.Literal("off") }),
        Schema.Struct({
          mode: Schema.Literal("custom"),
          rules: Schema.Struct({
            worktreeAfterDays: Schema.optionalKey(StorageRetentionDays),
            worktreeOnMerge: Schema.optionalKey(Schema.Boolean),
            worktreeOnDelete: Schema.optionalKey(Schema.Boolean),
            worktreeUnchanged: Schema.optionalKey(Schema.Boolean),
          }),
        }),
      ]),
    ),
  ),
  storageCleanup: Schema.optionalKey(StorageCleanupSettingsPatch),
  worktreesDirectory: Schema.optionalKey(TrimmedString),
  worktreeLocationMode: Schema.optionalKey(WorktreeLocationMode),
  archiveInactiveThreadsAfterDays: Schema.optionalKey(ArchiveInactiveThreadsAfterDays),
  keepActiveThreadsPerProject: Schema.optionalKey(KeepActiveThreadsPerProject),
  skillInstallScope: Schema.optionalKey(SkillInstallScope),
  // Server settings
  responseStreamingMode: Schema.optionalKey(ResponseStreamingMode),
  enableProviderUpdateChecks: Schema.optionalKey(Schema.Boolean),
  continueThreadsAfterServerUpdate: Schema.optionalKey(Schema.Boolean),
  pauseWorkForUpdates: Schema.optionalKey(Schema.Boolean),
  includePrereleases: Schema.optionalKey(Schema.Boolean),
  terminalCommands: Schema.optionalKey(Schema.Boolean),
  enableAgentBrowserAccess: Schema.optionalKey(Schema.Boolean),
  agentBrowserProfileId: Schema.optionalKey(Schema.NullOr(BrowserProfileId)),
  projectAgentBrowserAccessOverrides: Schema.optionalKey(
    Schema.Record(ProjectId, Schema.NullOr(Schema.Boolean)),
  ),
  defaultAutoPull: Schema.optionalKey(Schema.Boolean),
  defaultProjectScripts: Schema.optionalKey(Schema.Array(ProjectScript)),
  projectScriptOverrides: Schema.optionalKey(
    Schema.Record(ProjectId, Schema.NullOr(Schema.Array(ProjectScript))),
  ),
  projectAutoPullOverrides: Schema.optionalKey(
    Schema.Record(ProjectId, Schema.NullOr(Schema.Boolean)),
  ),
  defaultModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  threadModelMode: Schema.optionalKey(ThreadModelMode),
  threadModelModePrompt: Schema.optionalKey(Schema.Array(ProjectId)),
  defaultModelProviders: Schema.optionalKey(DefaultModelProviders),
  defaultRuntimeMode: Schema.optionalKey(RuntimeMode),
  /**
   * Per-project entry replacement: each entry replaces that project's whole
   * override set and `null` removes it. An entry built from a settings
   * snapshot undoes any other edit saved since, so edits to some keys use
   * `projectSettingsOverrideChanges`; this stays for seeding a whole entry and
   * for servers without that capability.
   */
  projectSettingsOverrides: Schema.optionalKey(
    Schema.Record(ProjectId, Schema.NullOr(ProjectSettingsOverrides)),
  ),
  /**
   * Per-key project override edits, applied after `projectSettingsOverrides`.
   * Send only to servers reporting the `projectSettingsOverrideChanges`
   * capability; older servers drop the key without saving anything.
   */
  projectSettingsOverrideChanges: Schema.optionalKey(
    Schema.Record(ProjectId, ProjectSettingsOverrideChange),
  ),
  enableAgentDeviceAccess: Schema.optionalKey(Schema.Boolean),
  enableAgentComputerAccess: Schema.optionalKey(Schema.Boolean),
  preferSpecWithCodeBrowser: Schema.optionalKey(Schema.Boolean),
  allowHandLoadedBrowserExtension: Schema.optionalKey(Schema.Boolean),
  providerSessionIdleMinutes: Schema.optionalKey(ProviderSessionIdleMinutes),
  enableDeviceSupport: Schema.optionalKey(Schema.Boolean),
  aideEnabled: Schema.optionalKey(Schema.Boolean),
  promptSuggestions: Schema.optionalKey(PromptSuggestionsMode),
  deviceOnboardingCompleted: Schema.optionalKey(Schema.Boolean),
  androidSdkPath: Schema.optionalKey(Schema.String),
  maxBootedDevices: Schema.optionalKey(Schema.NullOr(MaxBootedDevices)),
  deviceHosts: Schema.optionalKey(SshDeviceHostConfigs),
  sidebarAutoSettleAfterDays: Schema.optionalKey(Schema.NullOr(SidebarAutoSettleAfterDays)),
  sidebarAutoSettleOnMerge: Schema.optionalKey(Schema.Boolean),
  autoResumeLimitedThreads: Schema.optionalKey(Schema.Boolean),
  snoozeLimitedThreads: Schema.optionalKey(Schema.Boolean),
  providerLimitAction: Schema.optionalKey(ProviderLimitAction),
  providerLimitFallbackModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  providerLimitFallbackModels: Schema.optionalKey(ProviderLimitFallbackModels),
  providerLimitFallbackListOnly: Schema.optionalKey(Schema.Boolean),
  providerLimitExcludedModels: Schema.optionalKey(ProviderLimitExcludedModels),
  providerLimitSwitchAtPercent: Schema.optionalKey(Schema.NullOr(ProviderLimitSwitchAtPercent)),
  providerLimitWaitUnderMinutes: Schema.optionalKey(ProviderLimitWaitUnderMinutes),
  providerLimitRedeemResets: Schema.optionalKey(Schema.Boolean),
  autoApproveSubscriptionChange: Schema.optionalKey(Schema.Boolean),
  providerLimitSpendCredits: Schema.optionalKey(Schema.Boolean),
  providerLimitUseApiCredits: Schema.optionalKey(Schema.Boolean),
  providerLimitMachineTargets: Schema.optionalKey(ProviderLimitMachineTargets),
  providerLimitTargetOrder: Schema.optionalKey(ProviderLimitTargetOrder),
  providerLimitUnknownUsageEligible: Schema.optionalKey(Schema.Boolean),
  /** Replaces the whole policy; the panel always sends every field. */
  taskRouting: Schema.optionalKey(TaskRoutingSettings),
  /**
   * Replaces both lists. A flag the patch leaves out (`complexEmpty`,
   * `complexFallsBackToDaily`) keeps its saved value, so an older client's
   * write does not clear it; adding a Complex model clears `complexEmpty`.
   */
  modelLanes: Schema.optionalKey(ModelLanes),
  /** Replaces every provider's tier models. */
  modelTiers: Schema.optionalKey(ProviderModelTiers),
  /** Changes only the fields it names; a list replaces the whole list. */
  adversarialReview: Schema.optionalKey(AdversarialReviewSettingsPatch),
  /** Changes only the fields it names. */
  advisor: Schema.optionalKey(AdvisorSettingsPatch),
  // Merged per section by stamp (see `applySharedModelSetupPatch`).
  sharedModelSetup: Schema.optionalKey(SharedModelSetupPatch),
  /** Replaces the whole list. */
  learnedModelPreferences: Schema.optionalKey(LearnedModelPreferences),
  backgroundActivity: Schema.optionalKey(
    Schema.Struct({
      schemaVersion: Schema.optionalKey(Schema.Literal(1)),
      profile: Schema.optionalKey(BackgroundActivityProfileSelection),
      baseProfile: Schema.optionalKey(BackgroundActivityProfile),
      overrides: Schema.optionalKey(BackgroundActivityOverrides),
    }),
  ),
  automaticGitFetchInterval: Schema.optionalKey(Schema.DurationFromMillis),
  providerHealthRefreshInterval: Schema.optionalKey(Schema.DurationFromMillis),
  backgroundActivityProfile: Schema.optionalKey(BackgroundActivityProfile),
  environmentIcon: Schema.optionalKey(Schema.NullOr(EnvironmentMachineKind)),
  /** Merged per machine, newest stamp wins; never replaces the whole map. */
  machineNicknames: Schema.optionalKey(MachineNicknames),
  /** Merged by account key; an entry left out keeps its day. */
  subscriptionRenewalDays: Schema.optionalKey(SubscriptionRenewalDays),
  /** Merged by account key, like the renewal days. */
  subscriptionTargets: Schema.optionalKey(SubscriptionTargets),
  subscriptionPrices: Schema.optionalKey(SubscriptionPrices),
  quotaAlertsEnabled: Schema.optionalKey(Schema.Boolean),
  /** Merged by alert key. */
  quotaAlertDismissals: Schema.optionalKey(QuotaAlertDismissals),
  resetAnnouncementsEnabled: Schema.optionalKey(Schema.Boolean),
  machineResourcesEnabled: Schema.optionalKey(Schema.Boolean),
  /** Merged by account key; null ends one. */
  quotaBoosts: Schema.optionalKey(QuotaBoosts),
  defaultThreadEnvMode: Schema.optionalKey(Schema.NullOr(ThreadEnvMode)),
  newProjectThreadEnvMode: Schema.optionalKey(ThreadEnvMode),
  newWorktreesStartFromOrigin: Schema.optionalKey(Schema.Boolean),
  worktreeSubmodules: Schema.optionalKey(Schema.NullOr(WorktreeSubmodules)),
  addProjectBaseDirectory: Schema.optionalKey(TrimmedString),
  /** Replaces the whole order; both lists are always sent together. */
  sidebarProjectOrder: Schema.optionalKey(SidebarProjectOrder),
  textGenerationModelSelection: Schema.optionalKey(ModelSelectionPatch),
  branchNamingMode: Schema.optionalKey(BranchNamingMode),
  branchNamePrefix: Schema.optionalKey(TrimmedString),
  branchNameInstructions: Schema.optionalKey(TrimmedString),
  removeAgentCreditsOnMerge: Schema.optionalKey(Schema.Boolean),
  sourceControlWritingStyle: Schema.optionalKey(
    Schema.Struct({
      mode: Schema.optionalKey(SourceControlWritingStyleMode),
      customInstructions: Schema.optionalKey(TrimmedString),
      followChangeRequestTemplates: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  sourceControlWriterModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  pullRequestMergeMethod: Schema.optionalKey(Schema.NullOr(PullRequestMergeMethod)),
  threadFinishAction: Schema.optionalKey(ThreadFinishAction),
  observability: Schema.optionalKey(
    Schema.Struct({
      otlpTracesUrl: Schema.optionalKey(TrimmedString),
      otlpMetricsUrl: Schema.optionalKey(TrimmedString),
      otlpLogsUrl: Schema.optionalKey(TrimmedString),
    }),
  ),
  writingStyle: Schema.optionalKey(WritingStyleSettingsPatch),
  /** An empty key clears it; an omitted one or the redaction marker keeps what the server has. */
  voice: Schema.optionalKey(
    Schema.Struct({
      provider: Schema.optionalKey(Schema.Literals(["local", "elevenlabs"])),
      localVoiceId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
      rate: Schema.optionalKey(
        Schema.Number.check(Schema.isBetween({ minimum: 0.35, maximum: 0.6 })),
      ),
      elevenLabsVoiceId: Schema.optionalKey(ElevenLabsVoiceId),
      elevenLabsApiKey: Schema.optionalKey(TrimmedString.check(Schema.isMaxLength(512))),
    }),
  ),
  /** An empty key clears it; an omitted one or the redaction marker keeps what the server has. */
  decisionModel: Schema.optionalKey(
    Schema.Struct({
      provider: Schema.optionalKey(DecisionModelProvider),
      model: Schema.optionalKey(TrimmedString.check(Schema.isMaxLength(100))),
      apiKey: Schema.optionalKey(TrimmedString.check(Schema.isMaxLength(512))),
    }),
  ),
  /** An empty token clears it; an omitted one keeps what the server has. */
  bitbucket: Schema.optionalKey(
    Schema.Struct({
      email: Schema.optionalKey(TrimmedString),
      accessToken: Schema.optionalKey(TrimmedString),
      apiToken: Schema.optionalKey(TrimmedString),
    }),
  ),
  /**
   * `hosts` replaces the whole map, so an omitted host or account clears it. `tokens` merges per
   * host: an empty token removes that host's token, the redaction marker keeps it.
   */
  github: Schema.optionalKey(
    Schema.Struct({
      hosts: Schema.optionalKey(Schema.Record(GitHubHost, GitHubHostSettings)),
      tokens: Schema.optionalKey(Schema.Record(GitHubHost, TrimmedString)),
      /** Replaces the whole map, like `hosts`. */
      copiedTokens: Schema.optionalKey(Schema.Record(GitHubHost, GitHubCopiedToken)),
      copyHostSignIn: Schema.optionalKey(Schema.Boolean),
      confirmCopySignIn: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  providers: Schema.optionalKey(
    Schema.Struct({
      codex: Schema.optionalKey(CodexSettingsPatch),
      claudeAgent: Schema.optionalKey(ClaudeSettingsPatch),
      cursor: Schema.optionalKey(CursorSettingsPatch),
      grok: Schema.optionalKey(GrokSettingsPatch),
      pi: Schema.optionalKey(PiSettingsPatch),
      opencode: Schema.optionalKey(OpenCodeSettingsPatch),
      antigravity: Schema.optionalKey(AntigravitySettingsPatch),
    }),
  ),
  // Whole-map replacement for the new instance config. Patching individual
  // entries is intentionally out of scope: the map is small, and partial
  // patches risk leaving driver-specific config in a half-merged state.
  // The web UI sends a fully-formed map every time it edits this field.
  providerInstances: Schema.optionalKey(Schema.Record(ProviderInstanceId, ProviderInstanceConfig)),
  // Per-entry, unlike `providerInstances`: a client only ever adds or removes
  // one source, and sending the whole map races another edit that has not
  // echoed back yet. `null` removes; the server merges into its current map.
  usageLimitSources: Schema.optionalKey(
    Schema.Record(UsageLimitSourceId, Schema.NullOr(UsageLimitSourceConfig)),
  ),
  cursorKeychainUsageEnabled: Schema.optionalKey(Schema.Boolean),
  /** Each entry replaces one model's rates; `null` restores automatic pricing. */
  usagePriceOverrides: Schema.optionalKey(
    Schema.Record(TrimmedNonEmptyString, Schema.NullOr(UsageModelPriceOverride)),
  ),
  /** Each entry replaces one model's mapping; `null` removes it. */
  usageModelAliases: Schema.optionalKey(
    Schema.Record(TrimmedNonEmptyString, Schema.NullOr(TrimmedNonEmptyString)),
  ),
});
export type ServerSettingsPatch = typeof ServerSettingsPatch.Type;

/** A mixed settings patch must be authorized for every configuration domain it changes. */
export function requiredScopesForServerSettingsPatch(
  patch: ServerSettingsPatch,
): ReadonlyArray<AuthEnvironmentScope> {
  let changesProviders = false;
  let changesSettings = false;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (key === "providers" || key === "providerInstances" || key === "usageLimitSources") {
      changesProviders = true;
    } else {
      changesSettings = true;
    }
  }
  return [
    ...(changesSettings || !changesProviders ? [AuthSettingsWriteScope] : []),
    ...(changesProviders ? [AuthProvidersManageScope] : []),
    // The host runs saved scripts when a worktree is created: saving one operates the machine.
    ...(setsProjectScripts(patch) ? [AuthOrchestrationOperateScope] : []),
    // The device helpers run tools from this folder: choosing it operates the machine.
    ...(patch.androidSdkPath !== undefined ? [AuthTerminalOperateScope] : []),
  ];
}

const setsProjectScripts = (patch: ServerSettingsPatch): boolean =>
  patch.defaultProjectScripts !== undefined ||
  Object.values(patch.projectScriptOverrides ?? {}).some((scripts) => scripts !== null) ||
  Object.values(patch.projectSettingsOverrides ?? {}).some(
    (entry) => entry?.defaultProjectScripts !== undefined,
  ) ||
  Object.values(patch.projectSettingsOverrideChanges ?? {}).some(
    (change) => change.set?.defaultProjectScripts !== undefined,
  );

export const ClientSettingsPatch = Schema.Struct({
  pendingModelReplacements: Schema.optionalKey(Schema.Array(PendingModelReplacement)),
  machineSetupSnapshots: Schema.optionalKey(Schema.Array(MachineSetupSnapshot)),
  notificationMode: Schema.optionalKey(NotificationMode),
  inAppNotificationsEnabled: Schema.optionalKey(Schema.Boolean),
  inputNeededAlertsEnabled: Schema.optionalKey(Schema.Boolean),
  keepAwakeWhileWorking: Schema.optionalKey(Schema.Boolean),
  keepAwakeOnBattery: Schema.optionalKey(KeepAwakeOnBattery),
  keepAwakeBatteryFloorPercent: Schema.optionalKey(KeepAwakeBatteryFloorPercent),
  voiceCallsAllowed: Schema.optionalKey(Schema.Boolean),
  dictationLanguage: Schema.optionalKey(DictationLanguage),
  dictationMode: Schema.optionalKey(DictationMode),
  autoConnectPrivateMachines: Schema.optionalKey(Schema.Boolean),
  whatYouCanDoDismissed: Schema.optionalKey(Schema.Boolean),
  fullAccessRecommendation: Schema.optionalKey(Schema.NullOr(FullAccessRecommendationAnswer)),
  starOnGitHubDismissed: Schema.optionalKey(Schema.Boolean),
  machinePhoneStepDismissed: Schema.optionalKey(MachinePhoneStepDismissed),
  diffColorScheme: Schema.optionalKey(DiffColorScheme),
  chatWidth: Schema.optionalKey(ChatWidth),
  timelineDetail: Schema.optionalKey(TimelineDetail),
  threadTimelineDetail: Schema.optionalKey(ThreadTimelineDetail),
  loadBalancingEnabled: Schema.optionalKey(Schema.Boolean),
  loadBalancingWeights: Schema.optionalKey(LoadBalancingWeights),
  projectCoordinatorMachines: Schema.optionalKey(ProjectCoordinatorMachines),
  ambientGlow: Schema.optionalKey(AmbientGlow),
  appearanceContrast: Schema.optionalKey(AppearanceContrast),
  panelAnimationDurationMs: Schema.optionalKey(PanelAnimationDurationMs),
  browserDefaultViewport: Schema.optionalKey(PreviewViewportSetting),
  browserDefaultZoomFactor: Schema.optionalKey(PreviewZoomFactor),
  browserDefaultAppearance: Schema.optionalKey(PreviewAppearancePreference),
  browserRecordingFrameRate: Schema.optionalKey(BrowserRecordingFrameRate),
  browserRecordingShowKeyPresses: Schema.optionalKey(Schema.Boolean),
  browserRecordingShowMousePresses: Schema.optionalKey(Schema.Boolean),
  browserLinkTarget: Schema.optionalKey(BrowserLinkTarget),
  browserExternalTarget: Schema.optionalKey(Schema.NullOr(ExternalBrowserTarget)),
  browserAutoShowFloatingPreview: Schema.optionalKey(Schema.Boolean),
  browserProfiles: Schema.optionalKey(Schema.Array(BrowserProfile)),
  browserDefaultProfileId: Schema.optionalKey(BrowserProfileId),
  confirmQuit: Schema.optionalKey(QuitConfirmationMode),
  confirmThreadArchive: Schema.optionalKey(Schema.Boolean),
  confirmThreadDelete: Schema.optionalKey(Schema.Boolean),
  confirmThreadUnpin: Schema.optionalKey(Schema.Boolean),
  diffFilesCollapsed: Schema.optionalKey(Schema.Boolean),
  diffIgnoreWhitespace: Schema.optionalKey(Schema.Boolean),
  diffLayout: Schema.optionalKey(DiffLayout),
  environmentIdentificationMode: Schema.optionalKey(EnvironmentIdentificationMode),
  glassOpacity: Schema.optionalKey(GlassOpacity),
  onboardingCompletedAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  onboardingMachineRole: Schema.optionalKey(Schema.NullOr(OnboardingMachineRole)),
  fontSizeInterface: Schema.optionalKey(InterfaceFontSize),
  fontSizePrompt: Schema.optionalKey(PromptFontSize),
  fontSizeCode: Schema.optionalKey(CodeFontSize),
  fontSizeTerminal: Schema.optionalKey(TerminalFontSize),
  fontFamilyCode: Schema.optionalKey(FontFamilyPreference),
  fontFamilyComposer: Schema.optionalKey(FontFamilyPreference),
  fontFamilySans: Schema.optionalKey(FontFamilyPreference),
  fontFamilyTerminal: Schema.optionalKey(FontFamilyPreference),
  fontSmoothing: Schema.optionalKey(Schema.Boolean),
  persistComposerContextStrip: Schema.optionalKey(Schema.Boolean),
  favorites: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        provider: ProviderInstanceId,
        model: TrimmedNonEmptyString,
      }),
    ),
  ),
  favoriteModelFamilies: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  modelFollowLatest: Schema.optionalKey(Schema.Record(ProviderInstanceId, TrimmedNonEmptyString)),
  providerModelPreferences: Schema.optionalKey(
    Schema.Record(
      ProviderInstanceId,
      Schema.Struct({
        hiddenModels: Schema.Array(Schema.String).pipe(
          Schema.withDecodingDefault(Effect.succeed([])),
        ),
        modelOrder: Schema.Array(Schema.String).pipe(
          Schema.withDecodingDefault(Effect.succeed([])),
        ),
      }),
    ),
  ),
  pullRequestMergeMethodOverrides: Schema.optionalKey(
    Schema.Record(TrimmedNonEmptyString, PullRequestMergeMethod),
  ),
  planModeEnabled: Schema.optionalKey(Schema.Boolean),
  contextWindowMeterEnabled: Schema.optionalKey(Schema.Boolean),
  composerCollapseOnScroll: Schema.optionalKey(Schema.Boolean),
  composerRichTextEnabled: Schema.optionalKey(Schema.Boolean),
  sendShortcut: Schema.optionalKey(Schema.Literals(["enter", "mod-enter-multiline", "mod-enter"])),
  followUpBehavior: Schema.optionalKey(Schema.Literals(["queue", "steer"])),
  proactivePanelsEnabled: Schema.optionalKey(Schema.Boolean),
  showSkillsInSlashMenu: Schema.optionalKey(Schema.Boolean),
  legacySidebarEnabled: Schema.optionalKey(Schema.Boolean),
  inboxSidebarEnabled: Schema.optionalKey(Schema.Boolean),
  sidebarWorkingShelfEnabled: Schema.optionalKey(Schema.Boolean),
  sidebarProjectGroupingMode: Schema.optionalKey(SidebarProjectGroupingMode),
  sidebarProjectGroupingOverrides: Schema.optionalKey(
    Schema.Record(TrimmedNonEmptyString, SidebarProjectGroupingMode),
  ),
  sidebarProjectSortOrder: Schema.optionalKey(SidebarProjectSortOrder),
  sidebarThreadSortOrder: Schema.optionalKey(SidebarThreadSortOrder),
  sidebarThreadPreviewCount: Schema.optionalKey(SidebarThreadPreviewCount),
  timestampFormat: Schema.optionalKey(TimestampFormat),
  snapShotEnabled: Schema.optionalKey(Schema.Boolean),
  snapShotIncludeAccessibility: Schema.optionalKey(Schema.Boolean),
  snapShotShortcut: Schema.optionalKey(SnapShotShortcut),
  snapShotPlaySound: Schema.optionalKey(Schema.Boolean),
  snapShotSound: Schema.optionalKey(SnapShotSound),
  snapShotFlash: Schema.optionalKey(Schema.Boolean),
  snapShotAnimations: Schema.optionalKey(Schema.Boolean),
  quickAskEnabled: Schema.optionalKey(Schema.Boolean),
  quickAskShortcut: Schema.optionalKey(SnapShotKeyChord),
  quickAskTarget: Schema.optionalKey(QuickAskTarget),
  quickAskMachine: Schema.optionalKey(Schema.NullOr(TrimmedNonEmptyString)),
  quickAskPosition: Schema.optionalKey(QuickAskPosition),
  quickAskLastPosition: Schema.optionalKey(Schema.NullOr(QuickAskPoint)),
  quickAskSize: Schema.optionalKey(QuickAskSize),
  quickAskGlass: Schema.optionalKey(Schema.Boolean),
  wordWrap: Schema.optionalKey(Schema.Boolean),
});
export type ClientSettingsPatch = typeof ClientSettingsPatch.Type;
