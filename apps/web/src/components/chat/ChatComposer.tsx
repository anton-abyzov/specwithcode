import { ComposerModelIntent } from "./ComposerModelIntent";
import { VoiceConsentDialog } from "../studio/VoiceCall";
import { ComposerVoiceMenu } from "../studio/ComposerVoiceMenu";
import { useTx } from "../../i18n";
import { threadModelIdentity } from "@specweave-studio/shared/threadModelIdentity";
import {
  consumeExplicitCreditSendOffer,
  deriveExplicitCreditSendOffer,
  type CreditSendContext,
} from "./explicitCreditSend";
import { routesViaCoordinator, useProjectMessageRouting } from "../../studio/projectMessageRouting";
import { questionAskerLabel } from "../../studio/coordinatorQuestionAnswers";
import { DESKTOP_PASTE_AS_TEXT_EVENT } from "../../lib/desktopPasteAsText";
import { isThisMachineCatchingUp } from "../../lib/machineStatus";
import { runtimeModeConfig, runtimeModeOptions as runtimeModes } from "./runtimeModeConfig";
import {
  AccessRecommendationAnchor,
  composerAccessRecommendationFor,
  type ComposerAccessRecommendation,
} from "./AccessRecommendation";
import { composerNotice } from "./composerNotice.logic";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useMachineNickname } from "../../studio/machineNickname";
import { useRightPanelStore } from "~/rightPanelStore";
import { AttachmentFilePreview } from "../files/AttachmentFilePreview";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import { filterComposerPullRequestMatches } from "@specweave-studio/shared/composerPullRequestMatches";
import { importPastedComposerText, readPastedComposerContext } from "../composerInlineTokenPaste";
import { elementContextToPreviewAnnotation } from "../../lib/elementContext";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import {
  questionAttachmentDraftId,
  countQuestionAttachments,
  useQuestionAttachmentPreparation,
} from "../../questionAttachments";
import type {
  ApprovalRequestId,
  KeybindingCommand,
  AssistantCitation,
  ChatAttachment as ContractChatAttachment,
  ChatFileAttachment,
  EnvironmentId,
  ModelSelection,
  ManualCodexCreditIntent,
  ProjectId,
  PullRequestListInput,
  PreviewAnnotationPayload,
  ProviderApprovalDecision,
  ProviderUserInputAnswers,
  ThreadContextRecord,
  ProviderInteractionMode,
  ResolvedKeybindingsConfig,
  RuntimeMode,
  RuntimeRequestId,
  ScopedThreadRef,
  ServerProvider,
  ThreadId,
  SnapShotSource,
  TeamRulesSummary,
} from "@specweave-studio/contracts";
import {
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
  ProviderDriverKind,
  ProviderInstanceId,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGES,
  PROVIDER_SEND_TURN_MAX_TOTAL_IMAGE_BYTES,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
} from "@specweave-studio/contracts";
import type { EnvironmentConnectionPresentation } from "@specweave-studio/client-runtime/connection";
import {
  isPasteAsTextShortcut,
  nextPastedTextFileName,
  pastedTextDisposition,
  wouldTextPasteExceedLimit,
} from "@specweave-studio/client-runtime/text-paste";
import { serializeComposerFileLink } from "@specweave-studio/shared/composerTrigger";
import { folderDropTarget, resolveDroppedFolderPath } from "./folderDrop";
import { createModelSelection, normalizeModelSlug } from "@specweave-studio/shared/model";
import { USAGE_LIMITS_COMMAND } from "@specweave-studio/shared/usageLimits";
import {
  memo,
  type ComponentProps,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal, flushSync } from "react-dom";
import {
  clampCollapsedComposerCursor,
  type ComposerTrigger,
  type ComposerSubmissionIntent,
  collapseExpandedComposerCursor,
  composerSubmissionIntentForKey,
  shouldBlurComposerAfterSubmit,
  composerStateAtPromptEnd,
  detectComposerTrigger,
  expandCollapsedComposerCursor,
  formatAssistantCitationForComposer,
  replaceTextRange,
} from "../../composer-logic";
import { DISCONNECTED_COMPOSER_PLACEHOLDER } from "../../composerPlaceholder";
import {
  COMPOSER_APP_COMMANDS,
  composerAppCommandDescription,
  matchAwaySkillCommands,
  type ComposerAppCommand,
} from "../../studio/composerAppCommands";
import { listContinuationForEnter, listIndentForTab } from "../../composer-list-continuation";
import {
  deriveComposerSendState,
  getAntigravitySendBlockReason,
  readFileAsDataUrl,
  resolveComposerDraftProvider,
  resolveComposerInteractionMode,
  resolveComposerProviderSelection,
  threadShellHasStarted,
} from "../ChatView.logic";
import {
  dataTransferHasComposerMention,
  makeComposerMentionDragHandlers,
} from "./composerMentionDrag";
import {
  composerFloatingLayerProps,
  useComposerMenuProps,
  isInsideCollapsedComposerControls,
  isInsideRestingComposerControlScope,
} from "./composerEventScope";
import {
  type ComposerFileAttachment,
  type ComposerImageAttachment,
  type DraftId,
  type PersistedComposerFileAttachment,
  type PersistedComposerImageAttachment,
  composerFileDedupKey,
  composerFileMatchesReattachMarker,
  composerFileNeedsReattach,
  composerImageDedupKey,
  composerDraftHasUserContent,
  composerTargetKey,
  hydrateImagesFromPersisted,
  useComposerDraftStore,
  useComposerThreadDraft,
  useEffectiveComposerModelState,
} from "../../composerDraftStore";
import {
  MAX_STASH_ENTRIES,
  partitionStashAttachments,
  usePromptStashStore,
  type PromptStashEntry,
} from "../../promptStashStore";
import { ComposerStashBadge } from "./ComposerStashBadge";
import { ComposerStashMenu } from "./ComposerStashMenu";
import { useComposerMenuState } from "./useComposerMenuState";
import { useComposerTriggerState } from "./useComposerTriggerState";
import { useComposerFocusState } from "./useComposerFocusState";
import { useComposerMultilinePrompt } from "./useComposerMultilinePrompt";
import {
  ComposerTasksBadge,
  ComposerTasksContent,
  ComposerTasksDrawer,
  type ComposerTaskStep,
  type ComposerTasksProgress,
} from "./ComposerTasksBadge";
import { ComposerActivityRow } from "./ComposerActivityStatus";
import {
  reconcileAttachmentContextReferences,
  type RetainedAttachmentContextPayloads,
} from "./composerContextUndo";
import type { ThreadSyncPhase } from "../../threadSync";
import { ComposerBanner } from "./ComposerBanner";
import { ComposerSurface } from "./ComposerSurface";
import {
  ComposerBannerStack,
  type ComposerBannerStackContent,
  type ComposerBannerStackItem,
} from "./ComposerBannerStack";
import { compressImageForStash, prepareImageForAttachment } from "../../lib/imageCompression";
import { formatAttachmentSize } from "@specweave-studio/client-runtime/state/attachments";
import {
  attachmentsToReleaseOnUploadCapabilityLoss,
  composerAttachmentLimitMessage,
  composerAttachmentRejectionMessage,
  composerDraftImageUsage,
  composerImageLimitMessage,
  composerImageTotalLimitMessage,
  composerOtherFilesForPresentation,
  classifyComposerAttachmentFile,
  formatComposerAttachmentByteLimit,
  type ComposerAttachmentRejection,
  fileAttachmentCapabilityBlockReason,
  fileAttachmentStagingLimit,
  isPreviewableComposerVideo,
  normalizeComposerImageFileMimeType,
  shouldHandleComposerAttachmentPaste,
} from "./composerAttachmentFiles";
import {
  readAttachmentUpload,
  releaseAttachmentUpload,
  releaseDraftAttachment,
  releasePersistedAttachmentUpload,
  retryAttachmentUpload,
  startAttachmentUpload,
  useAttachmentUploadStore,
  verifyStashedAttachmentUpload,
} from "../../lib/attachmentUploadQueue";
import {
  attachmentUploadBlockReason,
  formatAttachmentUploadProgress,
} from "../../lib/attachmentUploadState";
import { isCommandPaletteOpen } from "../../commandPaletteBus";
import { getTerminalFocusOwner } from "../../lib/terminalFocus";
import type { AssistantCitationSourceAnchor } from "~/lib/assistantTextSelection";
import { resolveShortcutCommand, shortcutLabelForCommand } from "../../keybindings";
import {
  type TerminalContextDraft,
  type TerminalContextSelection,
} from "../../lib/terminalContext";
import { useComposerPathSearch } from "../../lib/composerPathSearchState";
import { replaceComposerContextReferences } from "@specweave-studio/shared/composerContextReferences";
import {
  getRestingComposerImagePreviewCounts,
  resolveRestingComposerControlsLayout,
  shouldAnimateComposerRestingTransition,
  shouldUseCompactComposerPrimaryActions,
  shouldUseCompactComposerFooter,
  shouldUseRestingComposerLayout,
} from "../composerFooterLayout";
import { measureRestingComposerControls } from "./restingComposerControlsMeasurement";
import { type ComposerPromptEditorHandle, ComposerPromptEditor } from "../ComposerPromptEditor";
import {
  ComposerContextActionsContext,
  composerContextRecordsFromDraft,
  uploadedContextRecordFromDraft,
} from "../composerContextPresentation";
import { useOpenPrLink } from "~/lib/openPullRequestLink";
import {
  collectInlineContextIds,
  stripInlineContextReferences,
  type ComposerContextReference,
  ensureInlineContextReferences,
  formatInlineContextReference,
  insertInlineContextReference,
  inlineContextReferenceReplacement,
  toKindScopedComposerContextId,
} from "~/lib/composerContextReferences";
import {
  asKnownContextRecord,
  composerContextImportLookupIds,
  isSameComposerContextPayload,
  uploadedAttachmentContextRecord,
  fileContextReference,
  imageContextReference,
  previewAnnotationContextId,
  previewAnnotationContextRecord,
  previewAnnotationFromRecord,
  reviewCommentContextId,
  reviewCommentContextReference,
  reviewCommentContextRecord,
  reviewCommentFromRecord,
  terminalContextDraftFromRecord,
  terminalContextReference,
  terminalContextRecord,
  threadContextRecord,
  threadContextReference,
} from "~/lib/composerContextRecords";
import { matchComposerThreadItems } from "@specweave-studio/client-runtime/composerThreadItems";
import { THREAD_CONTEXT_DROP_EVENT, threadContextDropTargetProps } from "./threadContextDrag";
import { readThreadShell, useThreadShells } from "~/state/entities";
import { useThreadAdvisorRowAvailable } from "./threadAdvisorAvailability";
import { requestConfirmDialog } from "~/confirmDialog";
import { encodeComposerContextFragment } from "@specweave-studio/shared/composerContextClipboard";
import type {
  ComposerContextClipboardFragment,
  ComposerContextRecord,
} from "@specweave-studio/contracts";
import { resolveAssetUrl } from "~/assets/assetUrls";
import { assetEnvironment } from "~/state/assets";
import { readPreparedConnection } from "~/state/session";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";
import {
  pullRequestEnvironment,
  usePullRequestList,
  type EnvironmentQueryTarget,
} from "~/state/pullRequests";
import { useEnvironmentQuery } from "~/state/query";
import {
  teamRulesThreadModeAllowed,
  workerPickerCeiling,
} from "@specweave-studio/shared/teamRules";
import { threadModeLimitLabel, teamRulesFromSummary } from "~/teamRules/teamRulesView";
import { useDebouncedValue } from "~/state/queries";
import { ProviderModelPicker } from "./ProviderModelPicker";
import { ModelChipFitContext, type ModelChipFit } from "./modelChipFit";
import type { ModelStateHeader } from "./ModelPickerContent";
import { fallbackModelState } from "./ModelStateTag";
import { modelLabel } from "../../studio/shellModel";
import { MachineLimitsPanel } from "../studio/shell/ProjectUsageIndicator";
import { useDictationShortcut } from "../studio/dictationShortcut";
import { insertDictatedText, useVoiceDictation, VoiceDictationBar } from "../studio/VoiceDictation";
import { resolveModelPickerSelectedModel } from "./modelPickerOptions";
import {
  type ComposerCommandItem,
  ComposerCommandMenu,
  composerSuggestionOptionId,
} from "./ComposerCommandMenu";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { CompactComposerControlsMenu } from "./CompactComposerControlsMenu";
import { ComposerImageThumbnail } from "./ComposerImageThumbnail";
import { ComposerPrimaryActions } from "./ComposerPrimaryActions";
import { foldedMachineSend } from "./machineSendLabel";
import { MachineSendTargetContext } from "~/studio/machineIdentity";
import { useActionMachine } from "~/studio/actionMachine";
import {
  ComposerPendingApprovalPanel,
  isMcpElicitationCardApproval,
} from "./ComposerPendingApprovalPanel";
import {
  ComposerPendingUserInputPanel,
  type QuestionTextRenderer,
} from "./ComposerPendingUserInputPanel";
import ChatMarkdown from "../ChatMarkdown";
import { blockedPreviewCard, linkifyQuestionPaths } from "./questionCard.logic";
import { ComposerPlanFollowUpBanner } from "./ComposerPlanFollowUpBanner";
import {
  ComposerControl,
  ComposerControlIcon,
  ComposerControlSeparator,
  ComposerSelectControl,
} from "./ComposerControl";
import { resolveComposerMenuActiveItemId } from "./composerMenuHighlight";
import {
  composerGhostSuggestionKeyAction,
  visibleComposerGhostSuggestion,
  type ComposerGhostSuggestion,
} from "./composerGhostSuggestion";
import { ThreadMachineComposerChip } from "./ThreadMachineComposerChip";
import type { ThreadMachine } from "./threadMachine";
import { buildPullRequestReferenceContext } from "../pullRequest/pullRequestDetail.logic";
import {
  matchesPullRequestQuery,
  rankPullRequestMatches,
} from "../pullRequest/pullRequestList.logic";
import {
  forkCommandItem,
  searchSlashCommandItems,
  slashCommandItemsForPromptPosition,
} from "./composerSlashCommandSearch";
import {
  getComposerPromptInjectionState,
  getComposerProviderState,
  renderProviderTraitsMenuContent,
  renderProviderTraitsPicker,
  useProviderEffortControl,
} from "./composerProviderState";
import { ContextWindowMeter, ContextWindowMeterPlaceholder } from "./ContextWindowMeter";
import { ComposerSkillsPopover } from "./ComposerSkillsPopover";
import type { SessionSkillUse } from "./ComposerSkillsPopover.logic";
import {
  providerSupportsManualCompaction,
  resolveContextWindowModelDisplayName,
  shouldReserveContextWindowMeter,
} from "./ContextWindowMeter.logic";
import {
  attachVideoThumbnail,
  buildAttachmentVideoPreview,
  buildExpandedImagePreview,
  type ExpandedImagePreview,
} from "./ExpandedImagePreview";
import {
  SNAP_SHOT_ATTACHMENT_FRAME_CLASS,
  SnapShotAttachmentDetails,
} from "./SnapShotAttachmentDetails";
import {
  getPendingSnapShotAnimations,
  pendingSnapShotAnimationIdsForTarget,
  scheduleSnapShotAnimationDestination,
  setSnapShotAnimationDestination,
  shouldAnimateSnapShotArrival,
  subscribeToPendingSnapShotAnimations,
} from "../../lib/snapShotAnimation";
import { resizeSnapShotSource } from "../../lib/snapShotSource";
import { basenameOfPath } from "../../pierre-icons";
import { cn, isMacPlatform, randomUUID } from "~/lib/utils";
import {
  getComposerPromptLengthValidationMessage,
  getComposerSubmissionValidationMessage,
  submitComposerDraft,
} from "./composerSubmission";
import { ComposerPromptLengthValidation } from "./ComposerPromptLengthValidation";
import { PierreEntryIcon } from "./PierreEntryIcon";
import { pendingDraftWork } from "./pendingDraftWork";
import { isTimelineScrollTarget } from "./timelineScrollTarget";
import {
  createComposerScrollGestureState,
  recordComposerScrollGestureEvent,
  shouldCollapseComposerForScrollKey,
  resetComposerScrollGesture,
  suppressActiveComposerScrollGesture,
} from "./composerScrollGesture";
import { prepareVideoFirstFrame } from "../../lib/videoFirstFrame";

function ComposerVideoThumbnail({ file }: { file: File }) {
  const setVideo = useCallback(
    (video: HTMLVideoElement | null) => {
      if (!video) return;
      return attachVideoThumbnail(video, file);
    },
    [file],
  );

  return (
    <video
      ref={setVideo}
      muted
      playsInline
      preload="metadata"
      aria-hidden="true"
      onLoadedMetadata={(event) => prepareVideoFirstFrame(event.currentTarget)}
      className="pointer-events-none absolute inset-0 size-full object-cover"
    />
  );
}

type ComposerCommandMenuPosition = {
  bottom: number;
  left: number;
  maxHeight: number;
  width: number;
};

function SnapShotAttachmentFrame({
  animationId,
  animationSource,
  arrival,
  animateArrival,
  className,
  ...props
}: ComponentProps<"div"> & {
  readonly animationId?: string | undefined;
  readonly animationSource?: SnapShotSource | undefined;
  readonly arrival?: boolean | undefined;
  readonly animateArrival?: boolean | undefined;
}) {
  const frameRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame || (!animationId && !arrival)) return;
    frame.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (!animationId) return;

    return scheduleSnapShotAnimationDestination(animationId, () =>
      setSnapShotAnimationDestination(animationId, frame, animationSource),
    );
  }, [animationId, animationSource, arrival]);

  return (
    <div
      ref={frameRef}
      className={cn(
        animateArrival &&
          !animationId &&
          "origin-center transition-[opacity,scale] duration-300 ease-drawer starting:scale-95 starting:opacity-0 motion-reduce:transition-none motion-reduce:starting:scale-100 motion-reduce:starting:opacity-100",
        className,
      )}
      {...props}
    />
  );
}

const COMPOSER_PULL_REQUEST_LIST_LIMIT = 99;
const COMPOSER_PULL_REQUEST_RESULT_LIMIT = 12;
const EMPTY_PULL_REQUEST_LIST_TARGETS: ReadonlyArray<EnvironmentQueryTarget<PullRequestListInput>> =
  [];
const EMPTY_LIMIT_FALLBACK_ORDER: ReadonlyArray<{
  readonly instanceId: string;
  readonly label: string;
}> = [];

const COMPOSER_SCROLL_COLLAPSE_THRESHOLD_PX = 24;
const COMPOSER_SCROLL_GESTURE_RESET_MS = 120;
const COMPOSER_RESTING_TRANSITION_CLEANUP_BUFFER_MS = 50;
const COMPOSER_RESTING_TRANSITION_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
const COMPOSER_RESTING_CONTROLS_ARRIVAL_DRIFT_PX = 4;

function useComposerRestingTransition(
  isCollapsed: boolean,
  isResting: boolean,
  restingControlsRef: React.RefObject<HTMLDivElement | null>,
  onOverlayHeightChange: (height: number) => void,
  animationsActive: boolean,
  animationDurationMs: number,
) {
  const elementRef = useRef<HTMLDivElement>(null);
  const isCollapsedRef = useRef(isCollapsed);
  const previousCollapsedRef = useRef(isCollapsed);
  const previousRestingRef = useRef(isResting);
  const previousHeightRef = useRef<number | null>(null);
  const previousModelStripHeightRef = useRef<number | null>(null);
  const previousContentOffsetsRef = useRef<{
    promptFromTop: number | null;
    promptHeight: number | null;
    actionFromBottom: number | null;
    controlsFromBottom: number | null;
    controlsFromLeft: number | null;
    surfaceBottomInset: number | null;
  }>({
    promptFromTop: null,
    promptHeight: null,
    actionFromBottom: null,
    controlsFromBottom: null,
    controlsFromLeft: null,
    surfaceBottomInset: null,
  });
  const animationRef = useRef<Animation | null>(null);
  const animationTargetHeightRef = useRef<number | null>(null);
  const contentAnimationsRef = useRef<Animation[]>([]);
  const stateChangeAnimationsRef = useRef<Animation[]>([]);
  const pinnedOverlayRef = useRef<HTMLElement | null>(null);
  const transitionCleanupTimeoutRef = useRef<number | null>(null);
  const transitionLayoutRequestRef = useRef(0);
  const hasCompletedInitialLayoutRef = useRef(false);

  const clearOverlayPin = useCallback(() => {
    // The overlay belongs to the chat view and outlives this composer, so it
    // is remembered from pin time rather than re-resolved through a ref that
    // React may already have detached during unmount.
    const overlay = pinnedOverlayRef.current;
    pinnedOverlayRef.current = null;
    overlay?.style.removeProperty("height");
    overlay?.style.removeProperty("display");
    overlay?.style.removeProperty("flex-direction");
    overlay?.style.removeProperty("justify-content");
  }, []);

  const clearTransitionStyles = useCallback(() => {
    const element = elementRef.current;
    const footer = element?.querySelector<HTMLElement>('[data-chat-composer-footer="true"]');
    element?.style.removeProperty("overflow");
    element?.style.removeProperty("clip-path");
    element?.style.removeProperty("overflow-clip-margin");
    element
      ?.querySelector<HTMLElement>('[data-chat-composer-surface="true"]')
      ?.style.removeProperty("height");
    footer?.style.removeProperty("position");
    footer?.style.removeProperty("top");
    footer?.style.removeProperty("bottom");
    footer?.style.removeProperty("left");
    footer?.style.removeProperty("right");
    footer?.style.removeProperty("height");
    const shell = element?.closest<HTMLElement>('[data-slot="composer-shell"]');
    shell?.removeAttribute("data-model-strip-transition");
    const modelStrip = shell?.querySelector<HTMLElement>('[data-composer-model-strip="true"]');
    for (const property of [
      "position",
      "top",
      "visibility",
      "height",
      "min-height",
      "padding-top",
      "align-items",
      "z-index",
      "pointer-events",
    ]) {
      modelStrip?.style.removeProperty(property);
    }
    clearOverlayPin();
  }, [clearOverlayPin]);

  isCollapsedRef.current = isCollapsed;

  const transitionToCurrentGeometry = useCallback(
    (stateChanged: boolean) => {
      const element = elementRef.current;
      const surface = element?.querySelector<HTMLElement>('[data-chat-composer-surface="true"]');
      if (!element || !surface) return;

      const nextIsCollapsed = isCollapsedRef.current;

      const visibleTransitionElement = (selector: string) =>
        Array.from(element.querySelectorAll<HTMLElement>(selector)).find(
          (candidate) => candidate.getClientRects().length > 0,
        ) ?? null;
      const prompt = visibleTransitionElement(
        '[data-composer-prompt-surface="true"], [data-chat-composer-transition-prompt="true"]',
      );
      const action = visibleTransitionElement('[data-chat-composer-transition-actions="true"]');
      const footer = element.querySelector<HTMLElement>('[data-chat-composer-footer="true"]');
      const continuousControls =
        element.dataset.inlineRestingControls === "true" ||
        element.dataset.modelOnlyStrip === "true";
      const controls = nextIsCollapsed
        ? restingControlsRef.current
        : element.querySelector<HTMLElement>('[data-chat-composer-controls="left"]');

      const shell = element.closest<HTMLElement>('[data-slot="composer-shell"]');
      const modelStrip = shell?.querySelector<HTMLElement>('[data-composer-model-strip="true"]');
      const interruptedStripHeight =
        animationRef.current && modelStrip ? modelStrip.getBoundingClientRect().height : null;
      const interruptedAnimation = animationRef.current;
      const interruptedPromptTop = interruptedAnimation
        ? (prompt?.getBoundingClientRect().top ?? null)
        : null;
      const interruptedActionTop = interruptedAnimation
        ? (action?.getBoundingClientRect().top ?? null)
        : null;
      const interruptedControlsLeft = interruptedAnimation
        ? (controls?.getBoundingClientRect().left ?? null)
        : null;
      const interruptedControlsTop = interruptedAnimation
        ? (controls?.getBoundingClientRect().top ?? null)
        : null;
      const interruptedHeight = interruptedAnimation
        ? element.getBoundingClientRect().height
        : null;
      const interruptedTargetHeight = animationTargetHeightRef.current;
      const interruptedCurrentTime =
        typeof interruptedAnimation?.currentTime === "number"
          ? interruptedAnimation.currentTime
          : null;
      const interruptedDuration = interruptedAnimation?.effect?.getComputedTiming().duration;
      if (transitionCleanupTimeoutRef.current !== null) {
        window.clearTimeout(transitionCleanupTimeoutRef.current);
        transitionCleanupTimeoutRef.current = null;
      }
      interruptedAnimation?.cancel();
      animationRef.current = null;
      for (const animation of contentAnimationsRef.current) animation.cancel();
      contentAnimationsRef.current = [];
      // The reveal and fade animations keep their own schedule across the
      // body-resize re-entries that retarget the geometry mid-flight (every
      // transition with a draft triggers one); cancelling them there would
      // pop their subjects to full visibility at the start of the tween.
      if (stateChanged) {
        for (const animation of stateChangeAnimationsRef.current) animation.cancel();
        stateChangeAnimationsRef.current = [];
      }
      clearTransitionStyles();

      const nextRect = element.getBoundingClientRect();
      const nextHeight = nextRect.height;
      const nextModelStripHeight = modelStrip?.getBoundingClientRect().height ?? null;
      // The chat view resize-observes the overlay to place the timeline
      // inset, the scroll-to-end pill, and the mini player. Publishing the
      // destination height here turns that feedback into one update instead
      // of a ChatView re-render on every animation frame.
      const overlay = element.closest<HTMLElement>('[data-chat-composer-overlay="true"]');
      const overlayRect = overlay?.getBoundingClientRect();
      const overlayHeight = overlayRect?.height ?? null;
      if (overlayHeight !== null) {
        onOverlayHeightChange(overlayHeight);
      }
      const nextPromptRect = prompt?.getBoundingClientRect() ?? null;
      const nextPromptTop = nextPromptRect?.top ?? null;
      const nextActionTop = action?.getBoundingClientRect().top ?? null;
      const nextControlsRect = controls?.getBoundingClientRect() ?? null;
      const nextControlsTop = nextControlsRect?.top ?? null;
      const footerBottom = footer ? nextRect.bottom - footer.getBoundingClientRect().bottom : 1;
      const previousHeight = interruptedHeight ?? previousHeightRef.current;
      const targetChanged =
        interruptedTargetHeight === null || Math.abs(interruptedTargetHeight - nextHeight) >= 0.5;
      const shouldAnimate = shouldAnimateComposerRestingTransition({
        hasCompletedInitialLayout: hasCompletedInitialLayoutRef.current,
        stateChanged,
        hasInterruptedAnimation: interruptedHeight !== null,
      });

      if (
        shouldAnimate &&
        animationsActive &&
        previousHeight !== null &&
        Math.abs(previousHeight - nextHeight) >= 0.5
      ) {
        const remainingDuration =
          typeof interruptedDuration === "number" && interruptedCurrentTime !== null
            ? Math.max(1, interruptedDuration - interruptedCurrentTime)
            : animationDurationMs;
        const duration =
          interruptedHeight !== null && !targetChanged ? remainingDuration : animationDurationMs;
        element.style.overflow = "clip";
        if (modelStrip) {
          // The model controls cross the input's lower edge on their way to the strip.
          const controlsClearance = Math.max(
            nextModelStripHeight ?? 0,
            previousModelStripHeightRef.current ?? 0,
          );
          element.style.overflowClipMargin = `${controlsClearance}px`;
          element.style.clipPath = `inset(0 0 -${controlsClearance}px 0)`;
        }
        surface.style.height = "100%";

        // Pinning the overlay at the destination height keeps the resize
        // observer quiet for the tween; bottom alignment keeps the animating
        // surface glued to the overlay's stable bottom edge. The pin lasts
        // only for the tween so later attachment, thread, font, and viewport
        // changes remain natural.
        if (overlay && overlayHeight !== null) {
          overlay.style.height = `${String(overlayHeight)}px`;
          overlay.style.display = "flex";
          overlay.style.flexDirection = "column";
          overlay.style.justifyContent = "flex-end";
          pinnedOverlayRef.current = overlay;
        }

        // Keep the footer attached to the stable bottom edge while the outer
        // height changes. Its resting absolute layout otherwise spans the old
        // height on collapse, while its expanded flow layout falls below the
        // clipped surface on expansion.
        if (footer) {
          footer.style.position = "absolute";
          footer.style.top = "auto";
          footer.style.bottom = `${String(footerBottom)}px`;
          footer.style.height = "3rem";
          if (nextIsCollapsed) {
            footer.style.left = "auto";
            footer.style.right = "1px";
          } else {
            footer.style.left = "1px";
            footer.style.right = "1px";
          }
        }

        let stripAnimation: Animation | null = null;
        if (modelStrip) {
          const stripHeight = modelStrip.getBoundingClientRect().height;
          const stripOverlap = -Number.parseFloat(getComputedStyle(modelStrip).marginTop);
          const fromHeight =
            interruptedStripHeight ??
            (previousCollapsedRef.current
              ? (previousModelStripHeightRef.current ?? stripHeight)
              : stripOverlap);
          const toHeight = nextIsCollapsed ? stripHeight : stripOverlap;
          modelStrip.style.position = "relative";
          modelStrip.style.top = "auto";
          modelStrip.style.visibility = "visible";
          modelStrip.style.minHeight = "0";
          // Padding must not impose a 24px minimum on the 16px overlap endpoint.
          // Keep the controls bottom-aligned while the strip retracts behind the input.
          modelStrip.style.paddingTop = "0";
          modelStrip.style.alignItems = "flex-end";
          modelStrip.style.pointerEvents = "none";
          modelStrip.style.zIndex = "20";
          shell?.setAttribute("data-model-strip-transition", "true");
          stripAnimation = modelStrip.animate(
            [{ height: `${fromHeight}px` }, { height: `${toHeight}px` }],
            { duration, easing: COMPOSER_RESTING_TRANSITION_EASING, fill: "both" },
          );
        }

        const animation = element.animate(
          [{ height: `${previousHeight}px` }, { height: `${nextHeight}px` }],
          {
            duration,
            easing: COMPOSER_RESTING_TRANSITION_EASING,
            fill: "both",
          },
        );
        animationRef.current = animation;
        animationTargetHeightRef.current = nextHeight;

        const animatedRect = element.getBoundingClientRect();
        const previousBottom =
          overlayRect && previousContentOffsetsRef.current.surfaceBottomInset !== null
            ? overlayRect.bottom - previousContentOffsetsRef.current.surfaceBottomInset
            : animatedRect.bottom;
        const bottomShift = previousBottom - animatedRect.bottom;
        const previousPromptTop =
          interruptedPromptTop ??
          (previousContentOffsetsRef.current.promptFromTop === null
            ? null
            : animatedRect.top + bottomShift + previousContentOffsetsRef.current.promptFromTop);
        const previousActionTop =
          interruptedActionTop ??
          (previousContentOffsetsRef.current.actionFromBottom === null
            ? null
            : previousBottom - previousContentOffsetsRef.current.actionFromBottom);
        const contentAnimations: Animation[] = stripAnimation ? [stripAnimation] : [];
        const animateContentPosition = (
          content: HTMLElement | null,
          previousTop: number | null,
          previousLeft: number | null = null,
        ) => {
          if (!content || previousTop === null) return;
          const rect = content.getBoundingClientRect();
          const offset = previousTop - rect.top;
          const offsetX = previousLeft === null ? 0 : previousLeft - rect.left;
          if (Math.abs(offset) < 0.5 && Math.abs(offsetX) < 0.5) return;
          contentAnimations.push(
            content.animate(
              [{ transform: `translate(${offsetX}px, ${offset}px)` }, { transform: "none" }],
              {
                duration,
                easing: COMPOSER_RESTING_TRANSITION_EASING,
              },
            ),
          );
        };
        animateContentPosition(prompt, previousPromptTop);
        animateContentPosition(action, previousActionTop);
        if (continuousControls) {
          const previousControlsTop =
            interruptedControlsTop ??
            (previousContentOffsetsRef.current.controlsFromBottom === null
              ? null
              : previousBottom - previousContentOffsetsRef.current.controlsFromBottom);
          const previousControlsLeft =
            interruptedControlsLeft ??
            (previousContentOffsetsRef.current.controlsFromLeft === null
              ? null
              : animatedRect.left + previousContentOffsetsRef.current.controlsFromLeft);
          animateContentPosition(controls, previousControlsTop, previousControlsLeft);
        }
        contentAnimationsRef.current = contentAnimations;

        if (stateChanged) {
          const stateChangeAnimations: Animation[] = [];

          // A prompt that gains lines on expansion would otherwise slide up
          // from under the footer band as one block. Opening a bottom clip in
          // step with the tween instead unfurls the extra lines beneath the
          // rising first line, so no text crosses the returning controls.
          const previousPromptHeight = previousContentOffsetsRef.current.promptHeight;
          if (
            !nextIsCollapsed &&
            prompt &&
            nextPromptRect &&
            previousPromptHeight !== null &&
            nextPromptRect.height - previousPromptHeight >= 0.5
          ) {
            const hiddenHeight = nextPromptRect.height - previousPromptHeight;
            stateChangeAnimations.push(
              prompt.animate(
                [
                  { clipPath: `inset(0 0 ${String(hiddenHeight)}px 0)` },
                  { clipPath: "inset(0 0 0 0)" },
                ],
                {
                  duration,
                  easing: COMPOSER_RESTING_TRANSITION_EASING,
                },
              ),
            );
          }

          // The footer controls teleport between the composer footer and the
          // context strip below it in a single commit. Fading the arriving
          // cluster in along its direction of travel reads as one continuous
          // move instead of a pop. Collapsing controls land in empty strip
          // space and can appear immediately, but expanding controls return
          // to the bottom row the prompt still occupies while the surface is
          // short, so they stay hidden through the first half of the tween
          // and fade in once the geometry has mostly settled.
          const arrivingControls = nextIsCollapsed
            ? restingControlsRef.current
            : element.querySelector<HTMLElement>('[data-chat-composer-controls="left"]');
          if (arrivingControls && !continuousControls) {
            const drift = nextIsCollapsed
              ? -COMPOSER_RESTING_CONTROLS_ARRIVAL_DRIFT_PX
              : COMPOSER_RESTING_CONTROLS_ARRIVAL_DRIFT_PX;
            stateChangeAnimations.push(
              arrivingControls.animate(
                [
                  { opacity: 0, transform: `translateY(${String(drift)}px)` },
                  { opacity: 1, transform: "none" },
                ],
                {
                  duration: nextIsCollapsed ? duration : duration / 2,
                  delay: nextIsCollapsed ? 0 : duration / 2,
                  fill: "backwards",
                  easing: COMPOSER_RESTING_TRANSITION_EASING,
                },
              ),
            );
          }

          const arrivingImagePreviews = nextIsCollapsed
            ? Array.from(
                element.querySelectorAll<HTMLElement>('[data-chat-composer-resting-images="true"]'),
              )
            : Array.from(
                element.querySelectorAll<HTMLElement>('[data-chat-composer-expanded-image="true"]'),
              );
          for (const imagePreview of arrivingImagePreviews) {
            stateChangeAnimations.push(
              imagePreview.animate([{ opacity: 0 }, { opacity: 1 }], {
                duration: nextIsCollapsed ? duration : duration / 2,
                delay: nextIsCollapsed ? 0 : duration / 2,
                fill: "backwards",
                easing: COMPOSER_RESTING_TRANSITION_EASING,
              }),
            );
          }
          stateChangeAnimationsRef.current = stateChangeAnimations;
        }

        const finishTransition = (cancelAnimations: boolean) => {
          if (animationRef.current !== animation) return;
          if (transitionCleanupTimeoutRef.current !== null) {
            window.clearTimeout(transitionCleanupTimeoutRef.current);
            transitionCleanupTimeoutRef.current = null;
          }
          if (cancelAnimations) {
            animation.cancel();
            for (const contentAnimation of contentAnimationsRef.current) {
              contentAnimation.cancel();
            }
            for (const stateChangeAnimation of stateChangeAnimationsRef.current) {
              stateChangeAnimation.cancel();
            }
          }
          animationRef.current = null;
          animationTargetHeightRef.current = null;
          contentAnimationsRef.current = [];
          stateChangeAnimationsRef.current = [];
          animation.cancel();
          stripAnimation?.cancel();
          clearTransitionStyles();
        };
        void animation.finished.catch(() => undefined).then(() => finishTransition(false));
        // A suspended document timeline can leave `finished` pending while
        // these measurement styles remain active. Wall-clock cleanup makes
        // the natural layout the eventual source of truth in that case.
        transitionCleanupTimeoutRef.current = window.setTimeout(
          () => finishTransition(true),
          duration + COMPOSER_RESTING_TRANSITION_CLEANUP_BUFFER_MS,
        );
      } else {
        animationTargetHeightRef.current = null;
      }

      previousCollapsedRef.current = nextIsCollapsed;
      previousHeightRef.current = nextHeight;
      previousModelStripHeightRef.current = nextModelStripHeight;
      previousContentOffsetsRef.current = {
        promptFromTop: nextPromptTop === null ? null : nextPromptTop - nextRect.top,
        promptHeight: nextPromptRect?.height ?? null,
        actionFromBottom: nextActionTop === null ? null : nextRect.bottom - nextActionTop,
        controlsFromBottom: nextControlsTop === null ? null : nextRect.bottom - nextControlsTop,
        controlsFromLeft: nextControlsRect === null ? null : nextControlsRect.left - nextRect.left,
        surfaceBottomInset: overlayRect ? overlayRect.bottom - nextRect.bottom : null,
      };
    },
    [
      animationDurationMs,
      animationsActive,
      clearTransitionStyles,
      onOverlayHeightChange,
      restingControlsRef,
    ],
  );

  useLayoutEffect(() => {
    const requestId = transitionLayoutRequestRef.current + 1;
    transitionLayoutRequestRef.current = requestId;
    const stateChanged = previousCollapsedRef.current !== isCollapsed;
    // A non-Git context strip enters or leaves flow through ChatView state in
    // an earlier layout effect. Let React flush that parent update before the
    // FLIP reads its destination geometry, while still running before paint.
    queueMicrotask(() => {
      if (transitionLayoutRequestRef.current !== requestId) return;
      transitionToCurrentGeometry(stateChanged);
    });
    return () => {
      if (transitionLayoutRequestRef.current === requestId) {
        transitionLayoutRequestRef.current += 1;
      }
    };
  }, [isCollapsed, transitionToCurrentGeometry]);

  // The resting flag can change while the collapsed layout stays the same,
  // for example when an unfocused thread crosses the phone breakpoint. The
  // chat view pairs overlay heights with that flag, so republish the natural
  // height for the new flag. A transition in flight publishes its own.
  useLayoutEffect(() => {
    if (previousRestingRef.current === isResting) return;
    previousRestingRef.current = isResting;
    if (animationRef.current) return;
    const overlay = elementRef.current?.closest<HTMLElement>('[data-chat-composer-overlay="true"]');
    if (overlay) onOverlayHeightChange(overlay.getBoundingClientRect().height);
  }, [isResting, onOverlayHeightChange]);

  useLayoutEffect(() => {
    const element = elementRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;

    const body = element.querySelector<HTMLElement>('[data-chat-composer-body="true"]');
    const observer = new ResizeObserver((entries) => {
      if (animationRef.current) {
        if (body && entries.some((entry) => entry.target === body)) {
          transitionToCurrentGeometry(false);
        }
        return;
      }
      const elementRect = element.getBoundingClientRect();
      const visibleTransitionElement = (selector: string) =>
        Array.from(element.querySelectorAll<HTMLElement>(selector)).find(
          (candidate) => candidate.getClientRects().length > 0,
        ) ?? null;
      const promptRect = visibleTransitionElement(
        '[data-composer-prompt-surface="true"], [data-chat-composer-transition-prompt="true"]',
      )?.getBoundingClientRect();
      const actionTop = visibleTransitionElement(
        '[data-chat-composer-transition-actions="true"]',
      )?.getBoundingClientRect().top;
      const controlsRect = (
        isCollapsedRef.current
          ? restingControlsRef.current
          : visibleTransitionElement('[data-chat-composer-controls="left"]')
      )?.getBoundingClientRect();
      previousHeightRef.current = elementRect.height;
      previousContentOffsetsRef.current = {
        promptFromTop: promptRect === undefined ? null : promptRect.top - elementRect.top,
        promptHeight: promptRect?.height ?? null,
        actionFromBottom: actionTop === undefined ? null : elementRect.bottom - actionTop,
        controlsFromBottom:
          controlsRect === undefined ? null : elementRect.bottom - controlsRect.top,
        controlsFromLeft: controlsRect === undefined ? null : controlsRect.left - elementRect.left,
        surfaceBottomInset:
          (element
            .closest<HTMLElement>('[data-chat-composer-overlay="true"]')
            ?.getBoundingClientRect().bottom ?? elementRect.bottom) - elementRect.bottom,
      };
    });
    observer.observe(element);
    if (body) observer.observe(body);
    return () => observer.disconnect();
  }, [restingControlsRef, transitionToCurrentGeometry]);

  useEffect(() => {
    // Host discovery and width measurement settle through layout updates on
    // mount. Treat that bootstrap as initial geometry so an existing thread
    // paints at rest instead of visibly collapsing from the expanded height.
    hasCompletedInitialLayoutRef.current = true;
    return () => {
      if (transitionCleanupTimeoutRef.current !== null) {
        window.clearTimeout(transitionCleanupTimeoutRef.current);
        transitionCleanupTimeoutRef.current = null;
      }
      animationRef.current?.cancel();
      animationRef.current = null;
      animationTargetHeightRef.current = null;
      for (const animation of contentAnimationsRef.current) animation.cancel();
      contentAnimationsRef.current = [];
      for (const animation of stateChangeAnimationsRef.current) animation.cancel();
      stateChangeAnimationsRef.current = [];
      clearTransitionStyles();
    };
  }, [clearTransitionStyles]);

  return elementRef;
}

function composerCommandMenuPositionsEqual(
  a: ComposerCommandMenuPosition,
  b: ComposerCommandMenuPosition,
): boolean {
  return (
    a.bottom === b.bottom && a.left === b.left && a.maxHeight === b.maxHeight && a.width === b.width
  );
}

function ComposerCommandMenuLayer(props: { anchor: HTMLElement | null; children: ReactNode }) {
  const [position, setPosition] = useState<ComposerCommandMenuPosition | null>(null);

  useLayoutEffect(() => {
    const anchor = props.anchor;
    if (!anchor) {
      setPosition(null);
      return;
    }

    const updatePosition = () => {
      const form = anchor.closest<HTMLElement>('[data-chat-composer-form="true"]');
      const mainSurface = form?.querySelector<HTMLElement>(
        '[data-chat-composer-main-surface="true"]',
      );
      const rect = (mainSurface ?? form ?? anchor).getBoundingClientRect();
      const rootFontSizePx =
        Number.parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16;
      const drawerInsetRem = Number.parseFloat(
        window.getComputedStyle(form ?? anchor).getPropertyValue("--chat-composer-drawer-inset"),
      );
      const drawerInset = drawerInsetRem * rootFontSizePx;
      // One extra pixel prevents fractional layout coordinates from exposing
      // the canvas between the drawer mask and the composer's foreground edge.
      // Mirrors --chat-composer-attachment-overlap: calc(1rem + 1px).
      const composerOverlap = rootFontSizePx + 1;
      const next = {
        bottom: window.innerHeight - rect.top - composerOverlap,
        left: rect.left + drawerInset,
        maxHeight: Math.max(96, rect.top - 24 + composerOverlap),
        width: Math.max(0, rect.width - drawerInset * 2),
      };
      setPosition((current) =>
        current && composerCommandMenuPositionsEqual(current, next) ? current : next,
      );
    };

    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updatePosition);
    if (observer) {
      // The composer is centered and capped at a max width, so opening a side
      // panel slides it sideways without ever resizing it. Watching the anchor
      // alone would leave the menu behind; the ancestors are what shrink, and
      // they resize on every frame of the panel animation.
      observer.observe(anchor);
      for (let element = anchor.parentElement; element; element = element.parentElement) {
        observer.observe(element);
      }
    }

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [props.anchor]);

  if (!position) return null;

  return createPortal(
    <div
      className="pointer-events-auto fixed z-40 flex flex-col"
      data-composer-drawer-layer="true"
      style={{
        bottom: position.bottom,
        left: position.left,
        maxHeight: position.maxHeight,
        width: position.width,
      }}
    >
      {props.children}
    </div>,
    document.body,
  );
}
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectValue } from "../ui/select";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { toastManager } from "../ui/toast";
import {
  FileIcon,
  BotIcon,
  CircleAlertIcon,
  PaperclipIcon,
  PencilRulerIcon,
  PlayIcon,
  ShieldIcon,
  XIcon,
} from "lucide-react";
import { proposedPlanTitle } from "../../proposedPlan";
import { hasProviderSetup } from "./ProviderStatusBanner";
import { composerChipModel, composerDisplayedThreadSelection } from "./composerModelDisplay";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  NO_PROVIDER_MODEL_SELECTION,
  sortProviderInstanceEntries,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { type AppModelOption, getAppModelOptionsForInstance } from "../../modelSelection";
import type { UnifiedSettings } from "@specweave-studio/contracts/settings";
import {
  isVideoAttachment,
  type ChatMessage,
  type SessionPhase,
  type Thread,
  type ThreadShell,
  videoMimeType,
} from "../../types";
import {
  buildComposerPromptHistoryEntries,
  stepComposerPromptHistory,
  type ComposerPromptHistoryPosition,
} from "./composerPromptHistory";
import type { PendingUserInputDraftAnswer } from "../../pendingUserInput";
import type {
  LatestProposedPlanState,
  PendingApproval,
  PendingUserInput,
} from "../../session-logic";
import {
  resolveComposerDispatchMode,
  type ComposerDispatchMode,
} from "@specweave-studio/client-runtime/state/composer-dispatch";
import type { ContextWindowSnapshot } from "../../lib/contextWindow";
import {
  getProviderSlashCommandsForSlashMenu,
  getProviderSkillsForSlashMenu,
  hasCompleteProviderWorkspaceSnapshot,
  providerSkillInvocation,
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
} from "@specweave-studio/client-runtime/providerSkills";
import { resolveLeadingSkillCommand, searchProviderSkills } from "../../providerSkillSearch";
import { useDelayedStatus } from "../../hooks/useDelayedStatus";
import { useProviderQuickSetup } from "../../hooks/useProviderQuickSetup";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { usePhoneKeyboard } from "../../hooks/usePhoneKeyboard";
import { usePanelAnimationSettings } from "../../panelAnimations";
import { useAtomCommand } from "../../state/use-atom-command";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { AddOpenModelDialog } from "../settings/AddOpenModelDialog";
import { serverEnvironment } from "../../state/server";
import type { ReviewCommentContext } from "../../reviewCommentContext";
import { isAppSheetOpen } from "../ui/appSheetState";
import { composerDraftStartOptions } from "./composerModelPick";
import {
  clearWorkspaceProviderRefresh,
  isWorkspaceProviderRefreshFresh,
  recordWorkspaceProviderRefresh,
} from "./workspaceProviderRefreshCache";

const WORKSPACE_SNAPSHOT_RETRY_COOLDOWN_MS = 10_000;

const extendReplacementRangeForTrailingSpace = (
  text: string,
  rangeEnd: number,
  replacement: string,
): number => {
  if (!replacement.endsWith(" ")) {
    return rangeEnd;
  }
  return text[rangeEnd] === " " ? rangeEnd + 1 : rangeEnd;
};

function useRestingComposerControlsLayout(host: HTMLDivElement | null, useControlsAsHost = false) {
  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const attachControls = useCallback((element: HTMLDivElement | null) => {
    controlsRef.current = element;
    setControls(element);
  }, []);
  const hostRef = useRef(host);
  hostRef.current = host;
  const [layout, setLayout] = useState<{
    hiddenCount: number;
    iconOnlyCount?: number;
    visible: boolean;
    pickerFit?: ModelChipFit;
  }>({ hiddenCount: 0, visible: true });

  const measure = useCallback(() => {
    const currentHost = useControlsAsHost ? controls : hostRef.current;
    if (currentHost === null || !controls) return;

    const measurement = measureRestingComposerControls(controls);
    if (!measurement) return;
    const style = getComputedStyle(currentHost);
    const hostWidth =
      currentHost.clientWidth -
      (Number.parseFloat(style.paddingInlineStart) || 0) -
      (Number.parseFloat(style.paddingInlineEnd) || 0);

    setLayout((current) => {
      const next = resolveRestingComposerControlsLayout({
        ...measurement,
        hostWidth,
        previous: current,
      });
      return next.hiddenCount === current.hiddenCount &&
        next.iconOnlyCount === current.iconOnlyCount &&
        next.visible === current.visible &&
        next.pickerFit === current.pickerFit
        ? current
        : next;
    });
  }, [controls, useControlsAsHost]);

  useLayoutEffect(measure, [measure, host]);
  useEffect(() => {
    const currentHost = useControlsAsHost ? controls : host;
    if (!currentHost || !controls) return;
    const observer = new ResizeObserver(measure);
    const observeControls = () => {
      observer.disconnect();
      observer.observe(currentHost);
      observer.observe(controls);
      // The picker's following siblings include controls in its own group, such as
      // the coordinator's effort, which the fit leaves room for.
      controls
        .querySelectorAll<HTMLElement>(
          "[data-resting-block], [data-composer-control-label], [data-chat-provider-model-picker-label], [data-model-chip-part], [data-chat-provider-model-picker] ~ *, [data-thread-machine-chip]",
        )
        .forEach((element) => observer.observe(element));
      measure();
    };
    observeControls();
    const mutations = new MutationObserver(observeControls);
    mutations.observe(controls, { childList: true, subtree: true, characterData: true });
    document.fonts.addEventListener("loadingdone", measure);
    return () => {
      observer.disconnect();
      mutations.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }, [host, controls, useControlsAsHost, measure]);

  return {
    controlsRef,
    attachControls,
    hiddenBlockCount: layout.hiddenCount,
    iconOnlyBlockCount: layout.iconOnlyCount ?? 0,
    controlsVisible: layout.visible,
    pickerFit: layout.pickerFit ?? null,
  };
}

type RuntimeModeOption = {
  mode: RuntimeMode;
  aboveTeamLimit?: boolean;
  limitLabel?: string | undefined;
} & (typeof runtimeModeConfig)[RuntimeMode];
const runtimeModeOptions = runtimeModes.map((mode) => ({ mode, ...runtimeModeConfig[mode] }));
const supervisedRuntimeModeOption = {
  mode: "approval-required" as const,
  ...runtimeModeConfig["approval-required"],
};
const ComposerFooterModeControls = memo(function ComposerFooterModeControls(props: {
  showInteractionModeToggle: boolean;
  interactionMode: ProviderInteractionMode;
  runtimeMode: RuntimeMode;
  runtimeModeOptions: ReadonlyArray<RuntimeModeOption>;
  size?: "sm" | "xs";
  hidden?: boolean;
  onToggleInteractionMode: () => void;
  onRuntimeModeChange: (mode: RuntimeMode) => void;
  /** Present while Full access is recommended: the chip is highlighted and the callout shows. */
  accessRecommendation?: Pick<ComposerAccessRecommendation, "accept" | "decline"> | null;
}) {
  const tx = useTx();
  const size = props.size ?? "sm";
  const composerFloatingLayerProps = useComposerMenuProps();
  const [open, setOpen] = useComposerMenuState(props.hidden);
  const runtimeModeOption =
    props.runtimeModeOptions.find((option) => option.mode === props.runtimeMode) ??
    supervisedRuntimeModeOption;
  const RuntimeModeIcon = runtimeModeOption.icon;
  const interactionModeTooltip =
    props.interactionMode === "plan"
      ? "Plan mode — click to return to normal build mode"
      : "Default mode — click to enter plan mode";

  const interactionModeToggle = props.showInteractionModeToggle ? (
    <>
      <ComposerControlSeparator size={size} />
      <Tooltip>
        <TooltipTrigger
          render={
            <ComposerControl
              size={size}
              className="shrink-0 whitespace-nowrap"
              aria-pressed={props.interactionMode === "plan"}
              type="button"
              onClick={props.onToggleInteractionMode}
              aria-label={interactionModeTooltip}
            />
          }
        >
          {props.interactionMode === "plan" ? (
            <ComposerControlIcon
              icon={PencilRulerIcon}
              size={size}
              className="text-current opacity-100"
            />
          ) : (
            <ComposerControlIcon
              icon={BotIcon}
              size={size}
              opticalSize={size === "xs" ? "default" : "large"}
            />
          )}
          <span data-composer-control-label className="sr-only sm:not-sr-only">
            {props.interactionMode === "plan" ? tx("Plan") : tx("Build")}
          </span>
        </TooltipTrigger>
        <TooltipPopup side="top">{interactionModeTooltip}</TooltipPopup>
      </Tooltip>
    </>
  ) : null;

  const runtimeModeControl = (
    <Tooltip>
      <Select
        open={open}
        onOpenChange={setOpen}
        value={props.runtimeMode}
        onValueChange={(value) => props.onRuntimeModeChange(value!)}
      >
        <TooltipTrigger
          render={
            <ComposerSelectControl
              data-composer-shortcut="composer.mode"
              data-runtime-mode={runtimeModeOption.mode}
              size={size}
              aria-label={`Access: ${runtimeModeOption.label}`}
              // Full access is the one mode that runs without asking, so it reads
              // at a glance; the stricter modes stay neutral.
              className={cn(
                "shrink-0 whitespace-nowrap",
                runtimeModeOption.mode === "full-access" &&
                  "text-warning-foreground hover:text-warning-foreground [&_[data-composer-control-icon]]:text-warning-foreground [&_[data-composer-control-icon]]:opacity-100",
              )}
            />
          }
        >
          <ComposerControlIcon icon={RuntimeModeIcon} size={size} />
          <SelectValue data-composer-control-label>{runtimeModeOption.label}</SelectValue>
        </TooltipTrigger>
        <SelectPopup alignItemWithTrigger={false} {...composerFloatingLayerProps}>
          {props.runtimeModeOptions.map((option) => {
            const OptionIcon = option.icon;
            return (
              <SelectItem
                key={option.mode}
                value={option.mode}
                hideIndicator
                disabled={option.aboveTeamLimit === true}
                className="min-w-64"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                      <OptionIcon className="size-3.5 shrink-0 text-muted-foreground" />
                      {option.label}
                    </span>
                    <span className="text-muted-foreground text-xs leading-4">
                      {option.limitLabel ?? option.description}
                    </span>
                  </div>
                </div>
              </SelectItem>
            );
          })}
        </SelectPopup>
      </Select>
      <TooltipPopup side="top">{runtimeModeOption.description}</TooltipPopup>
    </Tooltip>
  );

  return (
    <>
      <ComposerControlSeparator size={size} />

      {props.accessRecommendation ? (
        <AccessRecommendationAnchor
          mode={props.runtimeMode}
          hidden={props.hidden === true}
          recommendation={props.accessRecommendation}
        >
          {runtimeModeControl}
        </AccessRecommendationAnchor>
      ) : (
        runtimeModeControl
      )}

      {interactionModeToggle}
    </>
  );
});

const ComposerFooterPrimaryActions = memo(function ComposerFooterPrimaryActions(props: {
  compact: boolean;
  canOperateThread: boolean;
  activeContextWindow: ContextWindowSnapshot | null;
  reserveContextWindowMeter: boolean;
  activeThreadModelDisplayName: string | null;
  isPreparingWorktree: boolean;
  pendingAction: {
    questionIndex: number;
    isLastQuestion: boolean;
    canAdvance: boolean;
    isResponding: boolean;
    isComplete: boolean;
  } | null;
  isRunning: boolean;
  canInterrupt: boolean;
  followUpBehavior: "queue" | "steer";
  alternateShortcutLabel: string | null;
  showPlanFollowUpPrompt: boolean;
  promptHasText: boolean;
  isSendBusy: boolean;
  sendDisabledReason: string | null;
  isConnecting: boolean;
  isEnvironmentUnavailable: boolean;
  waitingFor: string | null;
  hasSendableContent: boolean;
  canResume: boolean;
  preserveComposerFocusOnPointerDown?: boolean;
  isEditingQueuedMessage: boolean;
  sendWithCredits: boolean;
  startsThreads: number | null;
  onSubmitMessage: React.MouseEventHandler<HTMLButtonElement>;
  onResume: () => void;
  onPreviousPendingQuestion: () => void;
  onInterrupt: () => void;
  onImplementPlanInNewThread: () => void;
  onCompactContext?: (() => void) | undefined;
  compactDisabled: boolean;
  compactDisabledReason: string | null;
}) {
  return (
    <>
      {props.activeContextWindow ? (
        <ContextWindowMeter
          usage={props.activeContextWindow}
          modelDisplayName={props.activeThreadModelDisplayName}
          onCompact={props.onCompactContext}
          compactDisabled={props.compactDisabled}
          compactDisabledReason={props.compactDisabledReason}
        />
      ) : props.reserveContextWindowMeter ? (
        <ContextWindowMeterPlaceholder />
      ) : null}
      <ComposerPrimaryActions
        compact={props.compact}
        canOperateThread={props.canOperateThread}
        pendingAction={props.pendingAction}
        isRunning={props.isRunning}
        canInterrupt={props.canInterrupt}
        followUpBehavior={props.followUpBehavior}
        alternateShortcutLabel={props.alternateShortcutLabel}
        showPlanFollowUpPrompt={props.showPlanFollowUpPrompt}
        promptHasText={props.promptHasText}
        isSendBusy={props.isSendBusy}
        sendDisabledReason={props.sendDisabledReason}
        isConnecting={props.isConnecting}
        isEnvironmentUnavailable={props.isEnvironmentUnavailable}
        waitingFor={props.waitingFor}
        isPreparingWorktree={props.isPreparingWorktree}
        hasSendableContent={props.hasSendableContent}
        canResume={props.canResume}
        preserveComposerFocusOnPointerDown={props.preserveComposerFocusOnPointerDown ?? false}
        isEditingQueuedMessage={props.isEditingQueuedMessage}
        sendWithCredits={props.sendWithCredits}
        startsThreads={props.startsThreads}
        onSubmitMessage={props.onSubmitMessage}
        onResume={props.onResume}
        onPreviousPendingQuestion={props.onPreviousPendingQuestion}
        onInterrupt={props.onInterrupt}
        onImplementPlanInNewThread={props.onImplementPlanInNewThread}
      />
    </>
  );
});

// --------------------------------------------------------------------------
// Handle exposed to ChatView
// --------------------------------------------------------------------------

export interface ChatComposerHandle {
  focusAtEnd: () => void;
  /**
   * Focuses the editor without moving its caret or writing the draft; true
   * once it holds focus, false (and nothing changed) while it cannot.
   */
  takeFocus: () => boolean;
  focusAt: (cursor: number) => void;
  /** Expand the desktop composer at the timeline end without taking focus. */
  restoreAfterTimelineReachedEnd: () => void;
  collapseForTimelineScrollKey: (key: string) => void;
  addDroppedFiles: (files: File[]) => void;
  addDroppedFolders: (folders: File[]) => void;
  hasPendingAttachments: () => boolean;
  insertTextAtEnd: (
    text: string,
    options?: { ensureLeadingBoundary?: boolean; clipboardData?: DataTransfer },
  ) => boolean;
  /** Apply large-paste folding for text redirected from a blurred composer. */
  pasteTextAtEnd: (text: string, options?: { bypassAutoAttachment?: boolean }) => boolean;
  citeAssistantText: (
    citation: AssistantCitation,
    sourceAnchor: AssistantCitationSourceAnchor,
  ) => boolean;
  openModelPicker: () => void;
  toggleModelPicker: () => void;
  openControl: (command: KeybindingCommand) => void;
  isModelPickerOpen: () => boolean;
  /** True when a collapsed caret sits before everything in the draft, including when it is empty. */
  isCaretAtStart: () => boolean;
  compactContext: () => void;
  readSnapshot: () => {
    value: string;
    cursor: number;
    expandedCursor: number;
    contextIds: string[];
  };
  /** Reset composer cursor/trigger/highlight after external prompt mutations (e.g. onSend). */
  resetCursorState: (options?: {
    cursor?: number;
    prompt?: string;
    detectTrigger?: boolean;
  }) => void;
  /** Insert a terminal context from the terminal drawer. */
  addTerminalContext: (selection: TerminalContextSelection) => void;
  /** Get the current prompt/effort/model state for use in send. */
  getSendContext: () => {
    prompt: string;
    images: ComposerImageAttachment[];
    files: ComposerFileAttachment[];
    terminalContexts: TerminalContextDraft[];
    previewAnnotations: PreviewAnnotationPayload[];
    reviewComments: ReviewCommentContext[];
    threadContexts: ThreadContextRecord[];
    selectedPromptEffort: string | null;
    selectedModelOptionsForDispatch: unknown;
    selectedModelSelection: ModelSelection;
    multipleModelSelections: ReadonlyArray<ModelSelection> | null;
    providerAvailable: boolean;
    selectedProvider: ProviderDriverKind;
    selectedModel: string;
    selectedProviderModels: ReadonlyArray<ServerProvider["models"][number]>;
    interactionMode: ProviderInteractionMode;
    interactionModeEnabled: boolean;
  };
  /** Validate the fully composed text immediately before a provider turn starts. */
  validateProviderInput: (providerInput: string) => boolean;
  /** The message with a hand-typed leading `/skill-name` sent as that skill's `$` mention. */
  resolveLeadingSkillCommand: (text: string) => string;
  rejectCreditSubmission: (message: string) => void;
  setMultipleModelSelections: (selections: ReadonlyArray<ModelSelection>) => void;
}

// --------------------------------------------------------------------------
// Props
// --------------------------------------------------------------------------

export interface ChatComposerProps {
  /** Renders only pending approval, access, or person-only question controls without the text input box. */
  pendingRequestOnly?: boolean;
  /** False when an outer coordinator may route this message to another thread/model. */
  allowManualCodexCredits?: boolean;
  composerDraftTarget: ScopedThreadRef | DraftId;
  environmentId: EnvironmentId;
  canOperateThread: boolean;
  attachmentUploadsCapabilityKnown: boolean;
  supportsAttachmentUploads: boolean;
  supportsQuestionAttachments: boolean;
  maxFileAttachmentBytes: number | null;
  routeKind: "server" | "draft";
  routeThreadRef: ScopedThreadRef;
  draftId: DraftId | null;
  multipleModelSelections: ReadonlyArray<ModelSelection> | null;
  supportsMultipleModels: boolean;
  onMultipleModelSelectionsChange: React.Dispatch<
    React.SetStateAction<ReadonlyArray<ModelSelection> | null>
  >;

  // Thread context
  activeThreadId: ThreadId | null;
  activeThreadEnvironmentId: EnvironmentId | undefined;
  /** The machine a sent chat runs on, or null when another control already names it. */
  machine?: ThreadMachine | null | undefined;
  activeThread: Thread | undefined;
  /** The routed server thread's shell, present before its detail loads. */
  activeThreadShell: ThreadShell | null;
  /** The rules for this thread's folder, not only the machine's. */
  teamRulesSummary: TeamRulesSummary | undefined;
  /** The one-time Full access recommendation for this chat; absent where it never applies. */
  accessRecommendation?: ComposerAccessRecommendation | undefined;
  /** Timeline messages including optimistic sends, for ArrowUp prompt recall. */
  promptHistoryMessages: ReadonlyArray<ChatMessage>;
  /** Skills this thread used, for the footer's Skills popover. */
  sessionSkillUses?: ReadonlyArray<SessionSkillUse> | undefined;
  isServerThread: boolean;
  isLocalDraftThread: boolean;
  forceExpandedOnMobile: boolean;
  projectSelectionRequired: boolean;

  // Session phase
  phase: SessionPhase;
  /** Stop is offered: a run is preparing, starting, or running. */
  canInterrupt: boolean;
  isConnecting: boolean;
  isSendBusy: boolean;
  canResume: boolean;
  isRevertingCheckpoint?: boolean;
  sendDisabledReason: string | null;
  isPreparingWorktree: boolean;
  bannerItems: readonly ComposerBannerStackItem[];
  /** Why the answer to the waiting question was not sent; shown against the box. */
  answerProblem?: string | null | undefined;
  onDismissAnswerProblem?: (() => void) | undefined;
  /** Picking /usage-limits from the menu is the action itself; the draft keeps nothing of it. */
  onUsageLimitsCommand?: (() => void) | undefined;
  /** Only a bare command in an operable thread can fork the latest answer. */
  canForkLatest?: (() => boolean) | undefined;
  onForkLatest?: ((prompt: string) => void) | undefined;
  /** Runs `/stop`, `/continue`, `/stop-all`, `/continue-all` and `/status` in the app; absent hides them. */
  onAppCommand?: ((command: ComposerAppCommand) => void) | undefined;
  environmentUnavailable: {
    readonly label: string;
    readonly connection: EnvironmentConnectionPresentation;
    /** The app's own machine: it catches up by itself, and a send meanwhile is held. */
    readonly isThisMachine?: boolean;
  } | null;

  // Pending approvals / inputs
  /** The pending access request card, shown above the composer in place of its approval row. */
  accessRequestCard?: ReactNode;
  /** The coordinator's SpecWeave line (1396); the Full access recommendation wins over it. */
  specweaveOffer?: ReactNode;
  activePendingApproval: PendingApproval | null;
  pendingApprovals: PendingApproval[];
  pendingUserInputs: PendingUserInput[];
  activePendingProgress: {
    questionIndex: number;
    isLastQuestion: boolean;
    canAdvance: boolean;
    customAnswer: string;
    activeQuestion: {
      id: string;
      multiSelect?: boolean | undefined;
      allowCustomAnswer?: boolean | undefined;
    } | null;
  } | null;
  activePendingResolvedAnswers: Record<string, unknown> | null;
  activePendingIsResponding: boolean;
  activePendingDraftAnswers: Record<string, PendingUserInputDraftAnswer>;
  activePendingQuestionIndex: number;
  respondingRequestIds: RuntimeRequestId[];
  respondingUserInputRequestIds?: RuntimeRequestId[];

  // Plan
  showPlanFollowUpPrompt: boolean;
  activeProposedPlan: LatestProposedPlanState | null;
  activeTasksProgress: ComposerTasksProgress | null;
  activeTaskSteps: readonly ComposerTaskStep[] | null;
  threadSyncPhase: ThreadSyncPhase | null;

  // Mode
  runtimeMode: RuntimeMode;
  interactionMode: ProviderInteractionMode;

  // Provider / model
  lockedProvider: ProviderDriverKind | null;
  providerStatuses: ServerProvider[];
  /** False until the environment's server config has arrived at least once. */
  providerCatalogKnown: boolean;
  activeProjectDefaultModelSelection: ModelSelection | null | undefined;
  activeThreadModelSelection: ModelSelection | null | undefined;
  reportedModelSelection?: ModelSelection | null;
  /** The picked model a usage-limit fallback runs instead of; null when none. */
  limitFallbackFrom?: { readonly instanceId: string; readonly model: string } | null;
  /**
   * Where the server moves the thread's next turn while its model is out of
   * room (the pre-turn fallback rule), and the model it moves from; null when
   * the turn stays.
   */
  limitNextTurn?: {
    readonly from: { readonly instanceId: string; readonly model: string };
    readonly label: string;
  } | null;
  /** The project's fallback models, best first, for the picker's limits view. */
  limitFallbackOrder?: ReadonlyArray<{ readonly instanceId: string; readonly label: string }>;
  modelStateHeader?: ModelStateHeader | null;
  /** Background work the thread's process still runs; the picker says a pick waits for it. */
  pickerBackgroundWork?: string | null;

  // Context window
  activeContextWindow: ContextWindowSnapshot | null;
  compactThreadUnavailable: boolean;
  compactDisabled: boolean;
  compactDisabledReason: string | null;

  /** Review, transcript or an overlay owns the keys: the dictation shortcut must not start here. */
  dictationSuspended?: boolean;

  // Misc
  resolvedTheme: "light" | "dark";
  settings: UnifiedSettings;
  keybindings: ResolvedKeybindingsConfig;
  terminalOpen: boolean;
  gitCwd: string | null;
  pullRequestProjectId: ProjectId | null;
  pullRequestRepository: string | null;
  restingControlsHost: HTMLDivElement | null;
  restingControlsHaveLeadingContext: boolean;
  onRestingControlsVisibilityChange: (visible: boolean) => void;
  getTimelineScrollableNode: () => HTMLElement | null;
  isTimelineAtLogicalEnd: () => boolean;
  /** Whether the timeline has more content than fits above the composer. */
  timelineOverflows: boolean;
  onComposerOverlayHeightChange: (height: number) => void;
  /**
   * Whether the desktop resting layout is active. Reported from a layout
   * effect, so it is current before the chat view measures the overlay.
   */
  onRestingChange: (resting: boolean) => void;

  // Refs the parent needs kept in sync
  promptRef: React.RefObject<string>;
  composerImagesRef: React.RefObject<ComposerImageAttachment[]>;
  composerFilesRef: React.RefObject<ComposerFileAttachment[]>;
  composerTerminalContextsRef: React.RefObject<TerminalContextDraft[]>;
  composerRef: React.RefObject<ChatComposerHandle | null>;
  onPageScrollKeyDown: (key: "PageUp" | "PageDown") => void;
  onPageScrollKeyUp: (key: string) => void;
  onPageScrollRelease: () => void;

  // Queued runs strip rendered above the composer (v2 queue/steer).
  queuedRunsControl?: ReactNode;
  // Queued-message edit mode: attachments already stored on the message being
  // edited. Rendered in the attachment strip with a remove control; removal is
  // client state in ChatView until the edit is saved.
  editingQueuedAttachments: ReadonlyArray<{
    readonly attachment: ContractChatAttachment;
    readonly url: string | null;
  }> | null;
  onRemoveEditingQueuedAttachment: (attachmentId: string) => void;
  /** The latest completed run's suggested next prompt, shown grey in an empty composer. */
  ghostSuggestion?: ComposerGhostSuggestion | null | undefined;

  // Callbacks
  onCompactContext: () => void;
  onSend: (
    e?: { preventDefault: () => void },
    dispatchMode?: ComposerDispatchMode,
    submissionIntent?: ComposerSubmissionIntent,
    manualCodexCreditIntent?: ManualCodexCreditIntent,
  ) => void;
  onResume: () => void;
  onInterrupt: () => void;
  onImplementPlanInNewThread: () => void;
  onRespondToApproval: (
    requestId: RuntimeRequestId,
    decision: ProviderApprovalDecision,
    content?: ProviderUserInputAnswers,
  ) => Promise<unknown>;
  onSelectActivePendingUserInputOption: (questionId: string, optionValue: string) => void;
  onAdvanceActivePendingUserInput: () => void;
  onDismissActivePendingUserInput: (requestId: RuntimeRequestId) => void;
  onPreviousActivePendingUserInputQuestion: () => void;

  onProviderModelSelect: (
    instanceId: ProviderInstanceId,
    model: string,
    options?: { focusComposer?: boolean; saveToThread?: boolean },
  ) => void;
  onOpenProviderSetup: (instanceId: ProviderInstanceId) => void;
  /** Opens the fallback order a limited thread continues on. */
  onEditFallbackOrder?: () => void;
  getModelDisabledReason: (instanceId: ProviderInstanceId, model: string) => string | null;
  toggleInteractionMode: () => void;
  handleRuntimeModeChange: (mode: RuntimeMode) => void;
  handleInteractionModeChange: (mode: ProviderInteractionMode) => void;

  focusComposer: () => void;
  scheduleComposerFocus: () => void;
  onExpandImage: (preview: ExpandedImagePreview) => void;
  onFileOpen: (attachment: ChatFileAttachment) => void;
}

// --------------------------------------------------------------------------
// Component
// --------------------------------------------------------------------------

export const ChatComposer = memo(function ChatComposer(props: ChatComposerProps) {
  const tx = useTx();
  const sendTarget = use(MachineSendTargetContext);
  // The thread's machine, named on its cards when it is not this window's (1427 AC-07).
  const actionMachine = useActionMachine();
  const {
    pendingRequestOnly = false,
    composerDraftTarget,
    environmentId,
    canOperateThread,
    attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads,
    supportsQuestionAttachments,
    maxFileAttachmentBytes,
    routeKind,
    routeThreadRef,
    draftId,
    multipleModelSelections,
    supportsMultipleModels,
    onMultipleModelSelectionsChange: setMultipleModelSelections,
    activeThreadId,
    activeThreadEnvironmentId: _activeThreadEnvironmentId,
    machine = null,
    activeThread,
    promptHistoryMessages,
    sessionSkillUses,
    isServerThread,
    isLocalDraftThread: _isLocalDraftThread,
    forceExpandedOnMobile,
    projectSelectionRequired,
    phase,
    canInterrupt,
    isConnecting,
    isSendBusy,
    canResume,
    isRevertingCheckpoint = false,
    sendDisabledReason: externalSendDisabledReason,
    isPreparingWorktree,
    environmentUnavailable,
    activePendingApproval,
    pendingApprovals,
    pendingUserInputs,
    activePendingProgress,
    activePendingResolvedAnswers,
    activePendingIsResponding,
    activePendingDraftAnswers,
    activePendingQuestionIndex,
    respondingRequestIds,
    respondingUserInputRequestIds = [],
    showPlanFollowUpPrompt,
    activeProposedPlan,
    runtimeMode,
    interactionMode: requestedInteractionMode,
    lockedProvider,
    providerStatuses,
    providerCatalogKnown,
    activeProjectDefaultModelSelection,
    activeThreadModelSelection,
    reportedModelSelection,
    limitFallbackFrom = null,
    limitNextTurn = null,
    limitFallbackOrder = EMPTY_LIMIT_FALLBACK_ORDER,
    activeContextWindow,
    compactThreadUnavailable,
    compactDisabled,
    compactDisabledReason,
    resolvedTheme,
    settings,
    keybindings,
    terminalOpen,
    gitCwd,
    pullRequestProjectId,
    pullRequestRepository,
    restingControlsHost,
    restingControlsHaveLeadingContext,
    onRestingControlsVisibilityChange,
    getTimelineScrollableNode,
    isTimelineAtLogicalEnd,
    timelineOverflows,
    onComposerOverlayHeightChange,
    onRestingChange,
    promptRef,
    composerRef,
    composerImagesRef,
    composerFilesRef,
    composerTerminalContextsRef,
    onPageScrollKeyDown,
    onPageScrollKeyUp,
    onPageScrollRelease,
    onCompactContext,
    onSend,
    onResume,
    onInterrupt,
    onImplementPlanInNewThread,
    onRespondToApproval,
    onSelectActivePendingUserInputOption,
    onAdvanceActivePendingUserInput,
    onDismissActivePendingUserInput,
    onPreviousActivePendingUserInputQuestion,
    onProviderModelSelect,
    onOpenProviderSetup,
    getModelDisabledReason,
    toggleInteractionMode,
    handleRuntimeModeChange,
    handleInteractionModeChange,
    focusComposer,
    scheduleComposerFocus,
    onExpandImage,
    onFileOpen,
    editingQueuedAttachments,
    onRemoveEditingQueuedAttachment,
    ghostSuggestion = null,
  } = props;
  const projectRouting = useProjectMessageRouting();
  const routesProjectMessage = routesViaCoordinator(projectRouting) && !activePendingProgress;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const composerDraftTargetKey = composerTargetKey(composerDraftTarget);
  // Opening a running thread resyncs for a few frames. Show the sync row, and
  // hide the tasks row for it, only when the sync lasts. Logic that depends on
  // the real phase keeps reading `props.threadSyncPhase`.
  const shownSyncPhase = useDelayedStatus(composerDraftTargetKey, props.threadSyncPhase);
  const activeTasksProgress = shownSyncPhase === null ? props.activeTasksProgress : null;
  const activeTaskSteps = shownSyncPhase === null ? props.activeTaskSteps : null;
  const isEditingQueuedMessage = editingQueuedAttachments !== null;
  const originalDraftKey = composerTargetKey(routeThreadRef);
  useEffect(() => {
    if (!isEditingQueuedMessage || !machine?.canContinuePersonal) return;
    pendingDraftWork.begin(originalDraftKey);
    return () => pendingDraftWork.end(originalDraftKey);
  }, [isEditingQueuedMessage, machine?.canContinuePersonal, originalDraftKey]);
  // ------------------------------------------------------------------
  // Store subscriptions (prompt / images / terminal contexts)
  // ------------------------------------------------------------------
  const composerDraft = useComposerThreadDraft(composerDraftTarget);
  // Live target key, for async flows that must notice a thread switch that
  // happened while they awaited.
  const composerDraftTargetKeyRef = useRef("");
  composerDraftTargetKeyRef.current = composerDraftTargetKey;
  const prompt = composerDraft.prompt;
  const composerImages = composerDraft.images;
  const composerFiles = composerDraft.files;
  const inlineFileIdSet = useMemo(() => {
    const contextIds = new Set(collectInlineContextIds(prompt));
    return new Set(
      composerFiles
        .filter((file) => contextIds.has(toKindScopedComposerContextId("file", file.id)))
        .map((file) => file.id),
    );
  }, [composerFiles, prompt]);
  const composerVideos = composerFiles.filter((file) =>
    isPreviewableComposerVideo(file, environmentId),
  );
  const composerOtherFiles = composerOtherFilesForPresentation(
    composerFiles,
    environmentId,
    inlineFileIdSet,
  );
  const composerTerminalContexts = composerDraft.terminalContexts;
  const composerPreviewAnnotations = composerDraft.previewAnnotations;
  const composerReviewComments = composerDraft.reviewComments;
  const composerThreadContexts = composerDraft.threadContexts;
  const pendingSnapShotAnimations = useSyncExternalStore(
    subscribeToPendingSnapShotAnimations,
    getPendingSnapShotAnimations,
    getPendingSnapShotAnimations,
  );
  const pendingSnapShotIds = useMemo(
    () => pendingSnapShotAnimationIdsForTarget(pendingSnapShotAnimations, composerDraftTarget),
    [composerDraftTarget, pendingSnapShotAnimations],
  );
  const pendingSnapShotIdSet = useMemo(() => new Set(pendingSnapShotIds), [pendingSnapShotIds]);
  const uncommittedSnapShotIds = pendingSnapShotIds.filter(
    (id) => !composerImages.some((image) => image.id === id),
  );
  const standaloneComposerImages = useMemo(() => {
    const previewAnnotationIds = new Set(
      composerPreviewAnnotations.map((annotation) => annotation.id),
    );
    return composerImages.filter((image) => !previewAnnotationIds.has(image.id));
  }, [composerImages, composerPreviewAnnotations]);
  const nonPersistedComposerImageIds = composerDraft.nonPersistedImageIds;
  const uploadsByImageId = useAttachmentUploadStore((state) => state.uploadsByImageId);
  const openPrLink = useOpenPrLink(routeThreadRef);
  const [previewFileId, setPreviewFileId] = useState<string | null>(null);
  const previewFile = composerFiles.find((file) => file.id === previewFileId);
  const composerContextActions = useMemo(
    () => ({
      environmentId,
      expandImage: (imageId: string) => {
        const preview = buildExpandedImagePreview(composerImages, imageId);
        if (preview) onExpandImage(preview);
      },
      openFile: setPreviewFileId,
      openMention: (path: string) => useRightPanelStore.getState().openFile(routeThreadRef, path),
      expandVideo: (fileId: string) => {
        const file = composerFiles.find((candidate) => candidate.id === fileId);
        if (!file || !isVideoAttachment(file)) return;
        const localPreview = buildExpandedImagePreview([file], file.id);
        if (localPreview) {
          onExpandImage(localPreview);
          return;
        }
        if (file.uploadedAttachmentId === undefined || file.uploadEnvironmentId !== environmentId) {
          return;
        }
        const persistedPreview = buildAttachmentVideoPreview(environmentId, {
          type: "file",
          id: file.uploadedAttachmentId,
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
        });
        if (persistedPreview) onExpandImage(persistedPreview);
      },
      openPullRequest: (event: React.MouseEvent<HTMLElement>, url: string) => {
        openPrLink(event, url);
      },
    }),
    [composerFiles, composerImages, environmentId, onExpandImage, openPrLink, routeThreadRef],
  );
  const composerContextRecords = useMemo(
    () =>
      composerContextRecordsFromDraft({
        terminalContexts: composerTerminalContexts,
        reviewComments: composerReviewComments,
        previewAnnotations: composerPreviewAnnotations,
        threadContexts: composerThreadContexts,
        images: composerImages,
        files: composerFiles,
        uploadsByImageId,
      }),
    [
      composerFiles,
      composerImages,
      composerPreviewAnnotations,
      composerReviewComments,
      composerTerminalContexts,
      composerThreadContexts,
      uploadsByImageId,
    ],
  );
  const needsReattachFileCount = composerFiles.filter(composerFileNeedsReattach).length;
  const fileStagingLimit = fileAttachmentStagingLimit({
    attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads,
    maxFileAttachmentBytes,
  });
  const fileCapabilityBlockReason = fileAttachmentCapabilityBlockReason({
    files: composerFiles,
    attachmentUploadsCapabilityKnown,
    supportsAttachmentUploads,
    maxFileAttachmentBytes,
  });
  const attachmentBlockReason =
    // While a question waits, a send answers it.
    (activePendingProgress &&
    !supportsQuestionAttachments &&
    (composerImages.length > 0 || composerFiles.length > 0)
      ? "Update this server to send files with question answers"
      : null) ??
    fileCapabilityBlockReason ??
    (supportsAttachmentUploads
      ? needsReattachFileCount > 0
        ? needsReattachFileCount === 1
          ? "Attach the interrupted file again or remove it"
          : "Attach the interrupted files again or remove them"
        : attachmentUploadBlockReason({
            imageIds: [...composerImages, ...composerFiles].map((attachment) => attachment.id),
            uploadsByImageId,
            environmentId,
          })
      : null);
  const setComposerDraftPrompt = useComposerDraftStore((store) => store.setPrompt);
  const addComposerDraftImages = useComposerDraftStore((store) => store.addImages);
  const removeComposerDraftImage = useComposerDraftStore((store) => store.removeImage);
  const addComposerDraftFiles = useComposerDraftStore((store) => store.addFiles);
  const removeComposerDraftFile = useComposerDraftStore((store) => store.removeFile);
  const setComposerDraftFileUpload = useComposerDraftStore((store) => store.setFileUpload);
  const insertComposerDraftTerminalContext = useComposerDraftStore(
    (store) => store.insertTerminalContext,
  );
  const setComposerDraftTerminalContexts = useComposerDraftStore(
    (store) => store.setTerminalContexts,
  );
  const removeComposerDraftPreviewAnnotation = useComposerDraftStore(
    (store) => store.removePreviewAnnotation,
  );
  const removeComposerDraftReviewComment = useComposerDraftStore(
    (store) => store.removeReviewComment,
  );
  const clearComposerDraftPersistedAttachments = useComposerDraftStore(
    (store) => store.clearPersistedAttachments,
  );
  const clearComposerDraftTerminalContexts = useComposerDraftStore(
    (store) => store.clearTerminalContexts,
  );
  const clearComposerDraftPromptAndImages = useComposerDraftStore(
    (store) => store.clearComposerPromptAndImages,
  );
  const syncComposerDraftPersistedAttachments = useComposerDraftStore(
    (store) => store.syncPersistedAttachments,
  );
  const getComposerDraft = useComposerDraftStore((store) => store.getComposerDraft);

  useEffect(() => {
    if (!attachmentUploadsCapabilityKnown) {
      return;
    }
    if (!supportsAttachmentUploads) {
      // The capability can flap on reconnect or version skew. Deleting a
      // persisted hydrated upload here would make the next send fail
      // verification while the file still sits in the draft.
      for (const attachment of attachmentsToReleaseOnUploadCapabilityLoss([
        ...composerImages,
        ...composerFiles,
      ])) {
        releaseAttachmentUpload(attachment.id);
      }
      return;
    }
    if (!canOperateThread) return;
    const invalidFiles =
      maxFileAttachmentBytes === null
        ? composerFiles
        : composerFiles.filter((file) => file.sizeBytes > maxFileAttachmentBytes);
    for (const attachment of attachmentsToReleaseOnUploadCapabilityLoss(invalidFiles)) {
      releaseAttachmentUpload(attachment.id);
    }
    const uploadableFiles =
      maxFileAttachmentBytes === null
        ? []
        : composerFiles.filter((file) => file.sizeBytes <= maxFileAttachmentBytes);
    const uploadableAttachments = [...composerImages, ...uploadableFiles];
    for (const attachment of uploadableAttachments) {
      // A needs-reattach file has no bytes to upload and no upload to verify.
      if (attachment.type === "file" && composerFileNeedsReattach(attachment)) {
        continue;
      }
      startAttachmentUpload({
        environmentId,
        image: attachment,
        draftTarget: composerDraftTarget,
      });
    }
  }, [
    attachmentUploadsCapabilityKnown,
    composerDraftTarget,
    canOperateThread,
    composerFiles,
    composerImages,
    environmentId,
    maxFileAttachmentBytes,
    supportsAttachmentUploads,
  ]);

  useEffect(() => {
    for (const file of composerFiles) {
      if (
        !attachmentUploadsCapabilityKnown ||
        !supportsAttachmentUploads ||
        maxFileAttachmentBytes === null ||
        file.sizeBytes > maxFileAttachmentBytes
      ) {
        continue;
      }
      const upload = uploadsByImageId[file.id];
      if (upload?.status === "ready" && upload.environmentId === environmentId) {
        setComposerDraftFileUpload(
          composerDraftTarget,
          file.id,
          environmentId,
          upload.attachmentId,
        );
      }
    }
  }, [
    attachmentUploadsCapabilityKnown,
    composerDraftTarget,
    composerFiles,
    environmentId,
    maxFileAttachmentBytes,
    setComposerDraftFileUpload,
    supportsAttachmentUploads,
    uploadsByImageId,
  ]);

  // ------------------------------------------------------------------
  // Model state
  // ------------------------------------------------------------------
  // Instance-aware projection of the wire provider list. One entry per
  // configured instance (default built-in + any custom `providerInstances.*`),
  // sorted default-first per driver kind for a stable picker order.
  const providerInstanceEntries = useMemo<ReadonlyArray<ProviderInstanceEntry>>(
    () =>
      sortProviderInstanceEntries(
        applyProviderInstanceSettings(deriveProviderInstanceEntries(providerStatuses), settings),
      ),
    [providerStatuses, settings],
  );
  const providerQuickSetup = useProviderQuickSetup({
    environmentId,
    entries: providerInstanceEntries,
    settings,
  });
  const selectedProviderByThreadId = resolveComposerDraftProvider({
    draftProvider: composerDraft.activeProvider ?? null,
    draftExplicit: composerDraft.modelSelectionExplicit === true,
    serverInstanceId: isServerThread ? (activeThreadModelSelection?.instanceId ?? null) : null,
  });
  const {
    selectedProviderEntry,
    requestedDriverKind,
    lockedContinuationGroupKey,
    unavailableProviderInstanceId,
  } = useMemo(
    () =>
      resolveComposerProviderSelection({
        entries: providerInstanceEntries,
        candidateInstanceIds: [
          selectedProviderByThreadId,
          activeThread?.runtime?.providerInstanceId,
          activeThreadModelSelection?.instanceId,
          activeProjectDefaultModelSelection?.instanceId,
        ],
        lockedProvider,
        lockedInstanceId:
          activeThread?.runtime?.providerInstanceId ?? activeThreadModelSelection?.instanceId,
      }),
    [
      activeProjectDefaultModelSelection?.instanceId,
      activeThread?.runtime?.providerInstanceId,
      activeThreadModelSelection?.instanceId,
      selectedProviderByThreadId,
      lockedProvider,
      providerInstanceEntries,
    ],
  );
  const selectedInstanceId =
    selectedProviderEntry?.instanceId ?? NO_PROVIDER_MODEL_SELECTION.instanceId;
  const selectedProviderUnavailable =
    selectedProviderEntry === undefined && multipleModelSelections === null;
  // Ordinary project replies target the coordinator. Native question answers and
  // compaction still belong to this worker's provider and retain their own gates.
  const noProviderAvailable = selectedProviderUnavailable && !routesProjectMessage;
  // Worker model chrome waits for its catalog independently of coordinator routing.
  const providerCatalogPending = selectedProviderUnavailable && !providerCatalogKnown;
  const showProviderUnavailable = selectedProviderUnavailable && !providerCatalogPending;
  const providerSetupInstanceId = selectedProviderUnavailable
    ? (unavailableProviderInstanceId ??
      (lockedProvider === null
        ? providerInstanceEntries.find((entry) => hasProviderSetup(entry.snapshot))?.instanceId
        : undefined))
    : undefined;
  const resolvedCompactDisabledReason =
    compactDisabledReason ??
    (selectedProviderUnavailable ? "Compacting is unavailable right now" : null);
  // The driver kind follows the instance that will actually run the turn,
  // which can differ from the persisted selection when that selection is
  // disabled.
  const selectedProvider: ProviderDriverKind =
    selectedProviderEntry?.driverKind ?? requestedDriverKind;
  const supportedRuntimeModes = selectedProviderEntry?.snapshot.supportedRuntimeModes;
  const compatibleRuntimeModeOptions =
    supportedRuntimeModes && supportedRuntimeModes.length > 0
      ? runtimeModeOptions.filter((option) => supportedRuntimeModes.includes(option.mode))
      : runtimeModeOptions;
  // Older threads can contain a mode their current provider no longer offers.
  // Display the provider's first supported mode, which is also its safe legacy
  // fallback, without mutating persisted state until the user makes a choice.
  const compatibleRuntimeMode = compatibleRuntimeModeOptions.some(
    (option) => option.mode === runtimeMode,
  )
    ? runtimeMode
    : (compatibleRuntimeModeOptions[0]?.mode ?? runtimeMode);
  const teamRules = useMemo(
    () => teamRulesFromSummary(props.teamRulesSummary),
    [props.teamRulesSummary],
  );
  // Work from another machine keeps that machine's ceiling, even with no rules here.
  const threadOrigin = props.activeThreadShell?.source?.origin;
  const carriedTeamRules = threadOrigin?.carried;
  // A menu click is an explicit request. Recommendations and automatic paths keep the launch cap.
  const parentThreadId = props.activeThreadShell?.lineage?.parentThreadId;
  const pickerCeiling = useMemo(
    () => workerPickerCeiling(threadOrigin, parentThreadId),
    [threadOrigin, parentThreadId],
  );
  const runtimeModeMenuOptions = useMemo(
    () =>
      compatibleRuntimeModeOptions.map((option) => {
        const limitLabel = threadModeLimitLabel(teamRules.state, pickerCeiling, option.mode);
        return { ...option, limitLabel, aboveTeamLimit: limitLabel !== undefined };
      }),
    [pickerCeiling, compatibleRuntimeModeOptions, teamRules.state],
  );
  const accessRecommendation = composerAccessRecommendationFor(
    teamRulesThreadModeAllowed(teamRules.state, carriedTeamRules, "full-access")
      ? props.accessRecommendation
      : undefined,
    compatibleRuntimeMode,
    runtimeModeMenuOptions,
  );

  const { modelOptions: composerModelOptions, selectedModel } = useEffectiveComposerModelState({
    threadRef: composerDraftTarget,
    providers: providerStatuses,
    selectedProvider,
    selectedInstanceId,
    threadModelSelection: activeThreadModelSelection,
    projectModelSelection: activeProjectDefaultModelSelection,
    settings,
  });
  // A new draft nobody picked a level for starts at Medium, not the provider's own default.
  const selectedModelOptions = useMemo(
    () =>
      composerDraftStartOptions({
        isDraft: routeKind === "draft",
        instanceId: selectedInstanceId,
        model: selectedModel,
        options: composerModelOptions?.[selectedInstanceId],
        providers: providerStatuses,
      }),
    [composerModelOptions, providerStatuses, routeKind, selectedInstanceId, selectedModel],
  );
  const providerSendBlockReason = routesProjectMessage
    ? null
    : getAntigravitySendBlockReason(selectedProviderEntry?.snapshot, selectedModel);
  const sendDisabledReason =
    externalSendDisabledReason ??
    (multipleModelSelections?.length === 0 ? "Select at least one model." : null) ??
    (activePendingProgress
      ? attachmentBlockReason
      : (attachmentBlockReason ??
        (multipleModelSelections === null ? providerSendBlockReason : null)));
  const isSendDisabled = sendDisabledReason !== null;
  const usageMachineLabel = useMachineNickname(environmentId, environmentUnavailable?.label);
  // While a turn runs it keeps its model; the picker says a new pick is for the next message.
  const runningModelSelection =
    phase === "running" ? (reportedModelSelection ?? activeThreadModelSelection ?? null) : null;
  const runningInstanceId = runningModelSelection?.instanceId ?? null;
  const runningModel = runningModelSelection?.model ?? null;
  // Same rule as the coordinator picker: only a machine known to be down is offline;
  // one still reconnecting keeps its last read, judged by its age.
  const environmentPhase = environmentUnavailable?.connection.phase;
  // Send stays available while this machine catches up: the thread view holds
  // the message and sends it once the connection is back.
  const sendHeldWhileBusy =
    environmentUnavailable?.isThisMachine === true &&
    isThisMachineCatchingUp(environmentUnavailable.connection.phase);
  const environmentConnected = environmentPhase !== "offline" && environmentPhase !== "error";
  const selectedProviderStatus = useMemo(
    () => selectedProviderEntry?.snapshot ?? null,
    [selectedProviderEntry],
  );
  const compactCommandAvailable = providerSupportsManualCompaction(selectedProviderEntry);
  // Memoized so the composer menu memo below can cache between renders.
  const selectedProviderSkills = useMemo(
    () =>
      selectedProviderStatus ? resolveProviderSkillsForCwd(selectedProviderStatus, gitCwd) : [],
    [gitCwd, selectedProviderStatus],
  );
  const selectedProviderSlashCommands = useMemo(
    () =>
      selectedProviderStatus
        ? resolveProviderSlashCommandsForCwd(selectedProviderStatus, gitCwd)
        : [],
    [gitCwd, selectedProviderStatus],
  );
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const workspaceRefreshKeyRef = useRef<string | null>(null);
  const [workspaceRefreshRetry, setWorkspaceRefreshRetry] = useState<{
    key: string;
    notBefore: number;
  } | null>(null);
  // Per workspace+provider: opening a thread checks for skills installed outside
  // the app at most once per minute (matching the server's snapshot freshness window).
  const workspaceRefreshTtlKey =
    gitCwd && selectedProviderEntry
      ? `${environmentId}:${selectedProviderEntry.instanceId}:${gitCwd}`
      : null;
  const workspaceRefreshScopeKey =
    workspaceRefreshTtlKey !== null ? `${workspaceRefreshTtlKey}:${activeThreadId ?? ""}` : null;
  const workspaceSlashCommandsPending =
    selectedProviderStatus?.workspaceSnapshots?.some(
      (snapshot) => snapshot.cwd === gitCwd && snapshot.slashCommandsPending === true,
    ) ?? false;
  useEffect(() => {
    if (
      !workspaceSlashCommandsPending ||
      !workspaceRefreshRetry ||
      workspaceRefreshRetry.key !== workspaceRefreshScopeKey
    )
      return;
    const timeout = setTimeout(
      () => {
        setWorkspaceRefreshRetry((current) => (current === workspaceRefreshRetry ? null : current));
      },
      Math.max(0, workspaceRefreshRetry.notBefore - Date.now()),
    );
    return () => clearTimeout(timeout);
  }, [workspaceRefreshRetry, workspaceRefreshScopeKey, workspaceSlashCommandsPending]);
  const hadWorkspaceSnapshotRef = useRef(false);
  useEffect(() => {
    const hasWorkspaceSnapshot = hasCompleteProviderWorkspaceSnapshot(
      selectedProviderStatus,
      gitCwd,
    );
    if (hadWorkspaceSnapshotRef.current && !hasWorkspaceSnapshot) {
      if (workspaceRefreshTtlKey !== null) {
        clearWorkspaceProviderRefresh(workspaceRefreshTtlKey);
      }
      workspaceRefreshKeyRef.current = null;
      setWorkspaceRefreshRetry(null);
    }
    hadWorkspaceSnapshotRef.current = hasWorkspaceSnapshot;
  }, [gitCwd, selectedProviderStatus, workspaceRefreshTtlKey]);
  useEffect(() => {
    const key = workspaceRefreshScopeKey;
    const ttlKey = workspaceRefreshTtlKey;
    if (!key || !ttlKey || !gitCwd || !selectedProviderEntry) return;
    const hasWorkspaceSnapshot = hasCompleteProviderWorkspaceSnapshot(
      selectedProviderStatus,
      gitCwd,
    );
    if (workspaceRefreshKeyRef.current === key) return;
    if (hasWorkspaceSnapshot) {
      workspaceRefreshKeyRef.current = key;
      setWorkspaceRefreshRetry(null);
      if (!isWorkspaceProviderRefreshFresh(ttlKey)) {
        const startedAt = Date.now();
        recordWorkspaceProviderRefresh(ttlKey, startedAt);
        void refreshProviders({
          environmentId,
          input: { instanceId: selectedProviderEntry.instanceId, cwd: gitCwd },
        }).then(
          (result) => {
            if (result._tag !== "Success") {
              clearWorkspaceProviderRefresh(ttlKey, startedAt);
            }
          },
          () => {
            clearWorkspaceProviderRefresh(ttlKey, startedAt);
          },
        );
      }
      return;
    }
    const retry = workspaceRefreshRetry;
    if (retry?.key === key && Date.now() < retry.notBefore) return;
    workspaceRefreshKeyRef.current = key;
    const retryLater = () => {
      if (workspaceRefreshKeyRef.current !== key) return;
      workspaceRefreshKeyRef.current = null;
      setWorkspaceRefreshRetry({
        key,
        notBefore: Date.now() + WORKSPACE_SNAPSHOT_RETRY_COOLDOWN_MS,
      });
    };
    void refreshProviders({
      environmentId,
      input: { instanceId: selectedProviderEntry.instanceId, cwd: gitCwd },
    }).then((result) => {
      const hasWorkspaceSnapshot =
        result._tag === "Success" &&
        hasCompleteProviderWorkspaceSnapshot(
          result.value.providers.find(
            (provider) => provider.instanceId === selectedProviderEntry.instanceId,
          ),
          gitCwd,
        );
      if (hasWorkspaceSnapshot) {
        recordWorkspaceProviderRefresh(ttlKey);
      } else if (workspaceRefreshKeyRef.current === key) {
        retryLater();
      }
    }, retryLater);
  }, [
    environmentId,
    gitCwd,
    prompt,
    refreshProviders,
    selectedProviderEntry,
    workspaceRefreshRetry,
    workspaceRefreshScopeKey,
    workspaceRefreshTtlKey,
  ]);
  const selectedProviderModels = useMemo<ReadonlyArray<ServerProvider["models"][number]>>(
    () => selectedProviderEntry?.models ?? [],
    [selectedProviderEntry],
  );

  const composerPromptInjectionState = useMemo(
    () => getComposerPromptInjectionState(prompt),
    [prompt],
  );
  const composerProviderState = useMemo(
    () =>
      getComposerProviderState({
        provider: selectedProvider,
        model: selectedModel,
        models: selectedProviderModels,
        promptInjectionState: composerPromptInjectionState,
        modelOptions: selectedModelOptions,
        planModeEnabled: settings.planModeEnabled,
      }),
    [
      selectedModelOptions,
      composerPromptInjectionState,
      selectedInstanceId,
      selectedModel,
      selectedProvider,
      selectedProviderModels,
      settings.planModeEnabled,
    ],
  );

  const selectedPromptEffort = composerProviderState.promptEffort;
  const selectedModelOptionsForDispatch = composerProviderState.modelOptionsForDispatch;
  const { enabled: planModeUiEnabled, interactionMode } = resolveComposerInteractionMode({
    planModeEnabled: settings.planModeEnabled,
    provider: selectedProviderStatus,
    interactionMode: requestedInteractionMode,
  });
  const selectedModelSelection = useMemo<ModelSelection>(
    () => createModelSelection(selectedInstanceId, selectedModel, selectedModelOptionsForDispatch),
    [selectedInstanceId, selectedModel, selectedModelOptionsForDispatch],
  );
  const creditSendContext = useMemo<CreditSendContext>(
    () => ({
      environmentId,
      projectId: activeThread?.projectId ?? props.activeThreadShell?.projectId ?? null,
      threadId: activeThreadId,
      draftId,
      runtimeMode,
      selection: selectedModelSelection,
      allowed:
        props.allowManualCodexCredits !== false &&
        canOperateThread &&
        multipleModelSelections === null &&
        !canInterrupt &&
        !canResume &&
        phase !== "running" &&
        phase !== "connecting" &&
        !isSendBusy &&
        !isConnecting &&
        !isRevertingCheckpoint &&
        !isPreparingWorktree &&
        environmentUnavailable === null &&
        !projectSelectionRequired &&
        !isEditingQueuedMessage &&
        activePendingApproval === null &&
        pendingUserInputs.length === 0 &&
        !showPlanFollowUpPrompt &&
        !props.activeThreadShell?.goal &&
        !/^\s*\/(?:goal|compact)(?:\s|$)/i.test(prompt),
    }),
    [
      props.allowManualCodexCredits,
      environmentId,
      activeThread?.projectId,
      props.activeThreadShell,
      activeThreadId,
      draftId,
      runtimeMode,
      selectedModelSelection,
      canOperateThread,
      multipleModelSelections,
      canInterrupt,
      canResume,
      phase,
      isSendBusy,
      isConnecting,
      isRevertingCheckpoint,
      isPreparingWorktree,
      environmentUnavailable,
      projectSelectionRequired,
      isEditingQueuedMessage,
      activePendingApproval,
      pendingUserInputs.length,
      showPlanFollowUpPrompt,
      prompt,
    ],
  );
  const [creditObservationTick, setCreditObservationTick] = useState(0);
  const explicitCreditOffer = useMemo(
    () => deriveExplicitCreditSendOffer(selectedProviderStatus, creditSendContext),
    [selectedProviderStatus, creditSendContext, creditObservationTick],
  );
  useEffect(() => {
    if (!explicitCreditOffer) return;
    const limits = selectedProviderStatus?.usageLimits;
    const earliestProof = Math.min(
      ...[
        selectedProviderStatus?.checkedAt,
        limits?.checkedAt,
        limits?.nativeAllowanceObservedAt,
        limits?.quotaPoolObservedAt,
        limits?.nativeRouteObservedAt,
      ].map((value) => Date.parse(value ?? "")),
    );
    const expiresIn = Math.max(0, earliestProof + 60_001 - Date.now());
    const timer = setTimeout(() => setCreditObservationTick((tick) => tick + 1), expiresIn);
    return () => clearTimeout(timer);
  }, [explicitCreditOffer, selectedProviderStatus]);
  const selectedModelForPicker = selectedModel;
  // Instance-keyed option list so the picker can show each configured
  // instance (built-in + custom) as a first-class sidebar entry. The
  // options are server-reported models plus that exact instance's
  // configured custom models. A missing OpenCode selection is included as
  // an unavailable row until the catalog reports it again.
  const modelOptionsByInstance = useMemo<
    ReadonlyMap<ProviderInstanceId, ReadonlyArray<AppModelOption>>
  >(() => {
    const out = new Map<ProviderInstanceId, ReadonlyArray<AppModelOption>>();
    for (const entry of providerInstanceEntries) {
      out.set(
        entry.instanceId,
        getAppModelOptionsForInstance(
          settings,
          entry,
          entry.instanceId === selectedInstanceId ? selectedModelForPicker : null,
        ),
      );
    }
    return out;
  }, [providerInstanceEntries, selectedInstanceId, selectedModelForPicker, settings]);
  const selectedModelForPickerWithCustomFallback = useMemo(() => {
    const currentOptions = modelOptionsByInstance.get(selectedInstanceId) ?? [];
    return currentOptions.some((option) => option.slug === selectedModelForPicker)
      ? selectedModelForPicker
      : (normalizeModelSlug(selectedModelForPicker, selectedProvider) ?? selectedModelForPicker);
  }, [modelOptionsByInstance, selectedInstanceId, selectedModelForPicker, selectedProvider]);

  // Persisted thread/run facts own display; local drafts still own the next send.
  const composerModelLabel = (selection: { readonly instanceId: string; readonly model: string }) =>
    modelLabel(
      providerInstanceEntries.find((entry) => entry.instanceId === selection.instanceId) ?? null,
      selection.instanceId,
      selection.model,
    );
  const composerInstanceName = (instanceId: string) =>
    providerInstanceEntries.find((entry) => entry.instanceId === instanceId)?.displayName ??
    instanceId;
  const displayedIdentity =
    props.activeThreadShell?.modelIdentity ??
    threadModelIdentity({
      thread: composerDisplayedThreadSelection({
        isServerThread,
        threadSelection: activeThreadModelSelection,
        sendTarget: {
          instanceId: selectedInstanceId,
          model: selectedModelForPickerWithCustomFallback,
        },
      }),
      running: runningModelSelection,
      fallbackFrom: limitFallbackFrom as ModelSelection | null,
    });
  // An explicit pick the thread has not taken: "next:" beside a running turn's
  // model, and the chip's own model as soon as nothing runs.
  const pickedModel = {
    instanceId: selectedInstanceId,
    model: selectedModelForPickerWithCustomFallback,
  };
  const chipModel = composerChipModel({
    current: {
      instanceId: displayedIdentity.current.instanceId,
      model: displayedIdentity.current.model,
    },
    pick: pickedModel,
    pickExplicit: composerDraft.modelSelectionExplicit === true,
    // A queued or starting turn ("connecting") is in flight too, on the thread's model.
    turnRunning: phase === "running" || phase === "connecting",
  });
  const displayedModel = chipModel.shown;
  // "next on <model>" belongs to the model the chip shows, never to another pick.
  const nextOnLimit =
    limitNextTurn &&
    limitNextTurn.from.instanceId === displayedModel.instanceId &&
    limitNextTurn.from.model === displayedModel.model
      ? limitNextTurn.label
      : null;
  const modelPickerUsage = useMemo(
    () => ({
      connected: environmentConnected,
      environmentId,
      machineLabel: usageMachineLabel || null,
      surface: "thread" as const,
      nextOnLimit,
      running:
        runningInstanceId && runningModel
          ? { instanceId: runningInstanceId, model: runningModel }
          : null,
    }),
    [
      environmentConnected,
      environmentId,
      nextOnLimit,
      runningInstanceId,
      runningModel,
      usageMachineLabel,
    ],
  );
  const preferredLabel = displayedIdentity.preferred
    ? composerModelLabel(displayedIdentity.preferred)
    : null;
  const pendingNextLabel = chipModel.state === "next" ? composerModelLabel(pickedModel) : null;
  // The saved-model and fallback suffixes describe the thread's model, which a
  // chip that names the pick no longer shows.
  const composerModelStateValue =
    preferredLabel === null || chipModel.state === "pick"
      ? null
      : displayedIdentity.kind === "fallback"
        ? fallbackModelState({
            pick: {
              ...preferredLabel,
              instance: composerInstanceName(displayedIdentity.preferred!.instanceId),
            },
            running: {
              ...composerModelLabel(displayedModel),
              instance: composerInstanceName(displayedModel.instanceId),
            },
            reason: "usage limit",
            launched: displayedIdentity.launched === true,
            preswitched: displayedIdentity.preswitched === true,
          })
        : { kind: "preferred" as const, pick: preferredLabel.full };

  const pickerTriggerState = providerCatalogPending
    ? null
    : pendingNextLabel
      ? { kind: "next" as const, pick: pendingNextLabel.full, pickModel: pendingNextLabel.model }
      : composerModelStateValue;

  // ------------------------------------------------------------------
  // Context window
  // ------------------------------------------------------------------

  const activeThreadModelDisplayName = useMemo(
    () => resolveContextWindowModelDisplayName(activeThreadModelSelection, modelOptionsByInstance),
    [activeThreadModelSelection, modelOptionsByInstance],
  );
  const reserveContextWindowMeter = shouldReserveContextWindowMeter({
    meterEnabled: settings.contextWindowMeterEnabled,
    detailLoading: props.threadSyncPhase === "loading",
    threadStarted: threadShellHasStarted(props.activeThreadShell),
    providerReportsContextWindow: selectedProviderStatus
      ? selectedProviderStatus.reportsContextWindow === true
      : null,
  });

  // ------------------------------------------------------------------
  // Composer-local state
  // ------------------------------------------------------------------
  const [composerCursor, setComposerCursor] = useState(() =>
    collapseExpandedComposerCursor(prompt, prompt.length),
  );
  const {
    trigger: composerTrigger,
    setTrigger: setComposerTrigger,
    resolveTrigger: resolveComposerTrigger,
    dismissTrigger: dismissComposerTrigger,
    resetTrigger: resetComposerTrigger,
  } = useComposerTriggerState(() => detectComposerTrigger(prompt, prompt.length));
  const [composerHighlightedItemId, setComposerHighlightedItemId] = useState<string | null>(null);
  const composerSuggestionId = useId();
  const composerSuggestionListId = `${composerSuggestionId}-${encodeURIComponent(draftId ?? activeThreadId ?? "new")}-suggestions`;
  // Active ArrowUp recall. Cleared on edit and on thread switch.
  const promptHistoryPositionRef = useRef<ComposerPromptHistoryPosition | null>(null);
  const [composerHighlightedSearchKey, setComposerHighlightedSearchKey] = useState<string | null>(
    null,
  );
  const [isDragOverComposer, setIsDragOverComposer] = useState(false);
  const [isComposerFooterCompact, setIsComposerFooterCompact] = useState(false);
  const [isComposerPrimaryActionsCompact, setIsComposerPrimaryActionsCompact] = useState(false);
  const [isComposerModelPickerOpen, setIsComposerModelPickerOpen] = useState(false);
  // The picker's "Add open model" action opens this dialog for the thread's machine (1775).
  const [addingOpenModel, setAddingOpenModel] = useState(false);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const isMobileViewport = useMediaQuery("max-sm");
  // Layout follows the width; whether Enter sends follows the keyboard.
  const isPhoneKeyboard = usePhoneKeyboard();
  const {
    isComposerFocused,
    setIsComposerFocused,
    isComposerScrollCollapsed,
    setIsComposerScrollCollapsed,
    restoreAfterTimelineReachedEnd,
  } = useComposerFocusState();
  const [composerSubmissionError, setComposerSubmissionError] = useState<string | null>(null);
  const [providerInputSubmissionError, setProviderInputSubmissionError] = useState<string | null>(
    null,
  );
  const [composerMenuAnchor, setComposerMenuAnchor] = useState<HTMLDivElement | null>(null);
  const hasWrappedPrompt = useComposerMultilinePrompt(composerMenuAnchor);
  const hasMultilinePrompt = prompt.includes("\n") || hasWrappedPrompt;
  const [isStashMenuOpen, setIsStashMenuOpen] = useState(false);
  const [isTasksDrawerOpen, setIsTasksDrawerOpen] = useState(false);
  const [stashPulse, setStashPulse] = useState<{ key: number; active: boolean }>({
    key: 0,
    active: false,
  });
  const isComposerCollapsedMobile =
    isMobileViewport && !forceExpandedOnMobile && !isComposerFocused && !hasMultilinePrompt;

  // ------------------------------------------------------------------
  // Refs
  // ------------------------------------------------------------------
  const composerEditorRef = useRef<ComposerPromptEditorHandle>(null);
  const pasteAsTextShortcutUntilRef = useRef(0);
  const pastedTextFileNamesRef = useRef<{ targetKey: string; names: Set<string> }>({
    targetKey: "",
    names: new Set(),
  });
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const composerSurfaceRef = useRef<HTMLDivElement>(null);
  const providerInputRejectedRef = useRef(false);
  const composerSelectLockRef = useRef(false);
  const composerMenuOpenRef = useRef(false);
  const composerMenuItemsRef = useRef<ComposerCommandItem[]>([]);
  const activeComposerMenuItemRef = useRef<ComposerCommandItem | null>(null);
  const composerBlurFrameRef = useRef<number | null>(null);
  const mobileComposerExpandFrameRef = useRef<number | null>(null);
  const mobileComposerExpandReleaseFrameRef = useRef<number | null>(null);
  const mobileComposerExpandInFlightRef = useRef(false);
  const composerScrollCollapseTimeoutRef = useRef<number | null>(null);
  const composerScrollCollapseEligibleRef = useRef(false);
  const windowRefocusInFlightRef = useRef(false);
  const composerScrollGestureRef = useRef(createComposerScrollGestureState());
  const stashPulseKeyRef = useRef(0);
  const stashPulseTimeoutRef = useRef<number | null>(null);
  /**
   * Snapshots currently being encoded, keyed by target+prompt+image ids.
   * Keyed rather than boolean so a genuinely different prompt (or a different
   * thread) can still be stashed while an earlier encode is running.
   */
  const stashInFlightRef = useRef<Set<string>>(new Set());
  /**
   * Count of pasted images still being compressed, per thread. Reserved
   * against the attachment limit so concurrent pastes can't overshoot it,
   * and checked before sending so an image cannot move into
   * the next draft.
   */
  const pendingImageCompressionsRef = useRef<Map<string, number>>(new Map());
  const isRevertingCheckpointRef = useRef(isRevertingCheckpoint);
  isRevertingCheckpointRef.current = isRevertingCheckpoint;

  useEffect(() => {
    const armPasteAsTextShortcut = () => {
      // Electron can deliver its native menu action just before the paste
      // event, while browsers normally deliver keydown first. A short deadline
      // bridges both event paths without leaving later pastes in bypass mode.
      pasteAsTextShortcutUntilRef.current = Date.now() + 1_000;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.target instanceof Node &&
        composerFormRef.current?.contains(event.target) &&
        isPasteAsTextShortcut(event, isMacPlatform(navigator.platform))
      ) {
        armPasteAsTextShortcut();
      }
    };
    const onBlur = () => {
      pasteAsTextShortcutUntilRef.current = 0;
    };
    const onDesktopPasteAsText = () => {
      const activeElement = document.activeElement;
      const blocksPasteToFocus =
        activeElement instanceof Element &&
        activeElement.closest(
          'input, textarea, select, button, a[href], summary, [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], [role="button"], [role="menuitem"], [role="option"]',
        ) !== null;
      if (
        (activeElement instanceof Node && composerFormRef.current?.contains(activeElement)) ||
        !blocksPasteToFocus
      ) {
        armPasteAsTextShortcut();
      }
    };
    window.addEventListener(DESKTOP_PASTE_AS_TEXT_EVENT, onDesktopPasteAsText);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener(DESKTOP_PASTE_AS_TEXT_EVENT, onDesktopPasteAsText);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  // ------------------------------------------------------------------
  // Derived: composer send state
  // ------------------------------------------------------------------
  const composerSendState = useMemo(
    () =>
      deriveComposerSendState({
        prompt,
        imageCount: composerImages.length + composerFiles.length,
        terminalContexts: composerTerminalContexts,
        elementContextCount: composerPreviewAnnotations.length + composerReviewComments.length,
      }),
    [
      composerFiles.length,
      composerImages.length,
      composerPreviewAnnotations.length,
      composerReviewComments.length,
      composerTerminalContexts,
      prompt,
    ],
  );
  // ------------------------------------------------------------------
  // Derived: composer trigger / menu
  // ------------------------------------------------------------------
  const composerTriggerKind = composerTrigger?.kind ?? null;
  const pathTriggerQuery = composerTrigger?.kind === "path" ? composerTrigger.query : "";
  const pullRequestTriggerQuery =
    composerTrigger?.kind === "pull-request" ? composerTrigger.query : "";
  const pullRequestTextQuery =
    composerTriggerKind === "pull-request" &&
    pullRequestTriggerQuery.length > 0 &&
    !/^\d+$/u.test(pullRequestTriggerQuery)
      ? pullRequestTriggerQuery
      : null;
  const debouncedPullRequestTextQuery = useDebouncedValue(pullRequestTextQuery, 180);
  const settledPullRequestTextQuery =
    pullRequestTextQuery === debouncedPullRequestTextQuery ? pullRequestTextQuery : null;
  const isPathTrigger = composerTriggerKind === "path";
  // Thread shells only feed `@` thread matches, so skip shell updates otherwise.
  const environmentThreadShells = useThreadShells(isPathTrigger);
  const workspaceEntries = useComposerPathSearch({
    environmentId,
    cwd: isPathTrigger ? gitCwd : null,
    query: isPathTrigger ? pathTriggerQuery : null,
  });
  const hasAppCommands = props.onAppCommand !== undefined;
  const forkOffered =
    props.onForkLatest !== undefined &&
    composerTrigger?.kind === "slash-command" &&
    composerTrigger.rangeStart === 0 &&
    prompt.slice(composerTrigger.rangeEnd).trim() === "" &&
    Boolean(props.canForkLatest?.());
  const compactSlashCommandAvailable =
    composerTrigger?.kind === "slash-command" &&
    prompt.slice(0, composerTrigger.rangeStart).trim() === "" &&
    !compactThreadUnavailable &&
    prompt.slice(composerTrigger.rangeEnd).trim() === "" &&
    composerImages.length + composerFiles.length === 0 &&
    composerDraft.persistedAttachments.length === 0 &&
    composerTerminalContexts.length === 0 &&
    composerPreviewAnnotations.length === 0 &&
    composerReviewComments.length === 0;

  const pullRequestListTargets = useMemo(
    () =>
      composerTriggerKind !== "pull-request" ||
      pullRequestProjectId === null ||
      (pullRequestTextQuery !== null && settledPullRequestTextQuery === null)
        ? EMPTY_PULL_REQUEST_LIST_TARGETS
        : [
            {
              environmentId,
              input: {
                state: "all" as const,
                projectId: pullRequestProjectId,
                limit: COMPOSER_PULL_REQUEST_LIST_LIMIT,
                ...(settledPullRequestTextQuery === null
                  ? {}
                  : { query: settledPullRequestTextQuery }),
              },
            },
          ],
    [
      composerTriggerKind,
      environmentId,
      pullRequestProjectId,
      pullRequestTextQuery,
      settledPullRequestTextQuery,
    ],
  );
  const pullRequestLookup = usePullRequestList(pullRequestListTargets);
  const pullRequestTriggerNumber = useMemo(() => {
    if (composerTrigger?.kind !== "pull-request" || composerTrigger.query.length === 0) {
      return null;
    }
    const number = Number(composerTrigger.query);
    return Number.isSafeInteger(number) && number > 0 ? number : null;
  }, [composerTrigger]);
  const debouncedPullRequestNumber = useDebouncedValue(pullRequestTriggerNumber, 180);
  const settledPullRequestNumber =
    pullRequestTriggerNumber === debouncedPullRequestNumber ? pullRequestTriggerNumber : null;
  const recentHasExactPullRequest =
    settledPullRequestNumber !== null &&
    pullRequestLookup.data?.entries.some(
      (entry) =>
        entry.projectId === pullRequestProjectId &&
        entry.repository.trim().toLowerCase() === pullRequestRepository?.trim().toLowerCase() &&
        entry.number === settledPullRequestNumber,
    ) === true;
  const exactPullRequestLookup = useEnvironmentQuery(
    settledPullRequestNumber === null ||
      pullRequestProjectId === null ||
      pullRequestRepository === null ||
      recentHasExactPullRequest
      ? null
      : pullRequestEnvironment.detail({
          environmentId,
          input: {
            projectId: pullRequestProjectId,
            repository: pullRequestRepository,
            number: settledPullRequestNumber,
          },
        }),
  );

  const composerMenuItems = useMemo<ComposerCommandItem[]>(() => {
    if (!composerTrigger) return [];
    if (composerTrigger.kind === "path") {
      // Threads only surface for a typed query so `@` alone stays a file picker. A title match
      // is far more specific than a fuzzy path hit, so the few threads lead the list.
      return [
        ...matchComposerThreadItems({
          shells: environmentThreadShells,
          environmentId,
          excludeThreadId: activeThreadId,
          query: composerTrigger.query,
        }),
        ...workspaceEntries.entries.map((entry) => ({
          id: `path:${entry.kind}:${entry.path}`,
          type: "path" as const,
          path: entry.path,
          pathKind: entry.kind,
          label: basenameOfPath(entry.path),
          description: entry.path.slice(0, Math.max(0, entry.path.lastIndexOf("/"))),
        })),
      ];
    }
    if (composerTrigger.kind === "slash-command") {
      const builtInSlashCommandItems = [
        {
          id: "slash:model",
          type: "slash-command",
          command: "model",
          label: "/model",
          description: "Switch response model for this thread",
        },
        ...(planModeUiEnabled
          ? ([
              {
                id: "slash:plan",
                type: "slash-command",
                command: "plan",
                label: "/plan",
                description: "Switch this thread into plan mode",
              },
              {
                id: "slash:default",
                type: "slash-command",
                command: "default",
                label: "/default",
                description: "Switch this thread back to normal build mode",
              },
            ] as const)
          : []),
      ] satisfies ReadonlyArray<Extract<ComposerCommandItem, { type: "slash-command" }>>;
      const slashMenuSkills = getProviderSkillsForSlashMenu(
        selectedProviderSkills,
        settings.showSkillsInSlashMenu,
      );
      const providerSlashCommandItems = getProviderSlashCommandsForSlashMenu(
        selectedProviderSlashCommands,
        slashMenuSkills,
      ).map((command) => ({
        id: `provider-slash-command:${selectedProvider}:${command.name}`,
        type: "provider-slash-command" as const,
        provider: selectedProvider,
        command,
        label: `/${command.name}`,
        description: command.description ?? command.input?.hint ?? "Run provider command",
      }));
      const query = composerTrigger.query.trim().toLowerCase();
      const skillItems = slashMenuSkills.map((skill) => ({
        id: `skill:${selectedProvider}:${skill.name}`,
        type: "skill" as const,
        provider: selectedProvider,
        skill,
        label: providerSkillInvocation(skill),
        description:
          skill.shortDescription ??
          skill.description ??
          (skill.scope ? `${skill.scope} skill` : ""),
      }));
      const visibleProviderSlashCommandItems = providerSlashCommandItems.filter(
        (item) => item.command.name !== "compact" || compactSlashCommandAvailable,
      );
      const appCommandItems = hasAppCommands
        ? COMPOSER_APP_COMMANDS.map((entry) => ({
            id: `app:${entry.command}`,
            type: "app-command" as const,
            command: entry.command,
            label: entry.label,
            description: composerAppCommandDescription(entry),
          }))
        : [];
      const forkItems = forkOffered ? [forkCommandItem(tx)] : [];
      // The app runs these itself; a provider command of the same name is shadowed.
      const appCommandNames = new Set<string>(appCommandItems.map((item) => item.command));
      const slashCommandItems = slashCommandItemsForPromptPosition(
        [
          ...builtInSlashCommandItems,
          ...forkItems,
          ...appCommandItems,
          ...visibleProviderSlashCommandItems.filter(
            (item) =>
              !appCommandNames.has(item.command.name) &&
              !(hasAppCommands && item.command.name === "fork"),
          ),
          ...skillItems,
        ],
        composerTrigger.rangeStart === 0,
      );
      return searchSlashCommandItems(slashCommandItems, query);
    }
    if (composerTrigger.kind === "skill") {
      // `$away` and `$back` at the start of a message are the app's Away commands in every harness.
      const awayItems =
        hasAppCommands && composerTrigger.rangeStart === 0
          ? matchAwaySkillCommands(composerTrigger.query).map((entry) => ({
              id: `app-skill:${entry.command}`,
              type: "app-command" as const,
              command: entry.command,
              label: `$${entry.command}`,
              description: composerAppCommandDescription(entry),
            }))
          : [];
      const awayNames = new Set<string>(awayItems.map((item) => item.command));
      const skillMenuItems = searchProviderSkills(selectedProviderSkills, composerTrigger.query)
        .filter((skill) => !awayNames.has(skill.name))
        .map((skill) => ({
          id: `skill:${selectedProvider}:${skill.name}`,
          type: "skill" as const,
          provider: selectedProvider,
          skill,
          label: providerSkillInvocation(skill),
          description:
            skill.shortDescription ??
            skill.description ??
            (skill.scope ? `${skill.scope} skill` : "Run provider skill"),
        }));
      return [...awayItems, ...skillMenuItems];
    }
    if (
      composerTrigger.kind === "pull-request" &&
      pullRequestProjectId !== null &&
      pullRequestRepository !== null
    ) {
      const exactPullRequest =
        exactPullRequestLookup.data?.number === pullRequestTriggerNumber
          ? [exactPullRequestLookup.data]
          : [];
      const matches = /^\d*$/u.test(composerTrigger.query)
        ? filterComposerPullRequestMatches({
            entries: [...exactPullRequest, ...(pullRequestLookup.data?.entries ?? [])],
            projectId: pullRequestProjectId,
            repository: pullRequestRepository,
            query: composerTrigger.query,
            limit: COMPOSER_PULL_REQUEST_RESULT_LIMIT,
          })
        : rankPullRequestMatches(
            (pullRequestLookup.data?.entries ?? []).filter((entry) => {
              if (
                entry.projectId !== pullRequestProjectId ||
                entry.repository.trim().toLowerCase() !== pullRequestRepository.trim().toLowerCase()
              ) {
                return false;
              }
              const provider = pullRequestLookup.data?.providers.find(
                (candidate) => candidate.host === entry.host,
              );
              return (
                provider?.searchesOnHost === true ||
                matchesPullRequestQuery(entry, composerTrigger.query)
              );
            }),
            composerTrigger.query,
          ).slice(0, COMPOSER_PULL_REQUEST_RESULT_LIMIT);
      return matches.map((pullRequest) => ({
        id: `pull-request:${pullRequest.projectId}:${pullRequest.repository}:${pullRequest.number}`,
        type: "pull-request",
        pullRequest: {
          number: pullRequest.number,
          title: pullRequest.title,
          url: pullRequest.url,
          headBranch: pullRequest.headBranch,
          baseBranch: pullRequest.baseBranch,
          state: pullRequest.state,
          isDraft: pullRequest.isDraft,
        },
        label: `#${pullRequest.number}`,
        description: pullRequest.title,
      }));
    }
    return [];
  }, [
    activeThreadId,
    compactSlashCommandAvailable,
    composerTrigger,
    hasAppCommands,
    forkOffered,
    tx,
    environmentId,
    environmentThreadShells,
    exactPullRequestLookup.data,
    planModeUiEnabled,
    pullRequestLookup.data,
    pullRequestProjectId,
    pullRequestRepository,
    pullRequestTriggerNumber,
    selectedProvider,
    selectedProviderSkills,
    selectedProviderSlashCommands,
    selectedProviderStatus,
    settings.showSkillsInSlashMenu,
    workspaceEntries.entries,
  ]);

  const composerMenuOpen = Boolean(composerTrigger);
  const composerMenuSearchKey = composerTrigger
    ? `${composerSuggestionListId}:${composerTrigger.kind}:${composerTrigger.query.trim().toLowerCase()}`
    : null;
  const activeComposerMenuItem = useMemo(() => {
    const activeItemId = resolveComposerMenuActiveItemId({
      items: composerMenuItems,
      highlightedItemId: composerHighlightedItemId,
      currentSearchKey: composerMenuSearchKey,
      highlightedSearchKey: composerHighlightedSearchKey,
    });
    return composerMenuItems.find((item) => item.id === activeItemId) ?? null;
  }, [
    composerHighlightedItemId,
    composerHighlightedSearchKey,
    composerMenuItems,
    composerMenuSearchKey,
  ]);

  composerMenuOpenRef.current = composerMenuOpen;
  composerMenuItemsRef.current = composerMenuItems;
  activeComposerMenuItemRef.current = activeComposerMenuItem;

  const nonPersistedComposerImageIdSet = useMemo(
    () => new Set(nonPersistedComposerImageIds),
    [nonPersistedComposerImageIds],
  );

  const isComposerApprovalState = activePendingApproval !== null;
  // Raising the chat to Full access answers this prompt and the ones after it,
  // on whichever machine the chat runs. Questions and forms still ask.
  const canSwitchApprovalToFullAccess =
    activePendingApproval !== null &&
    canOperateThread &&
    compatibleRuntimeMode !== "full-access" &&
    compatibleRuntimeModeOptions.some((option) => option.mode === "full-access") &&
    teamRulesThreadModeAllowed(teamRules.state, carriedTeamRules, "full-access") &&
    (activePendingApproval.requestKind !== "mcp-elicitation" ||
      (activePendingApproval.options ?? []).some((option) => option.decision === "accept"));
  const composerSuggestionsVisible = composerMenuOpen && !isComposerApprovalState;
  const composerSuggestionListVisible = composerSuggestionsVisible && composerMenuItems.length > 0;
  const activePendingUserInput = pendingUserInputs[0] ?? null;
  // The run whose suggestion the user waved off; a newer run offers its own.
  const [dismissedGhostRunId, setDismissedGhostRunId] = useState<string | null>(null);
  const visibleGhostSuggestion = visibleComposerGhostSuggestion({
    suggestion: canOperateThread ? ghostSuggestion : null,
    dismissedRunId: dismissedGhostRunId,
    phase,
    isSendBusy,
    isConnecting,
    isApprovalState: isComposerApprovalState,
    hasPendingUserInput: pendingUserInputs.length > 0 || activePendingProgress !== null,
    showPlanFollowUpPrompt,
    environmentUnavailable: environmentUnavailable !== null,
    projectSelectionRequired,
    isEditingQueuedMessage,
    draftHasUserContent: composerDraftHasUserContent(composerDraft),
    prompt,
  });
  // Question cards link file paths (opened in the app) and URLs (opened outside).
  const renderPendingQuestionText = useCallback<QuestionTextRenderer>(
    (text, variant) => (
      <ChatMarkdown
        text={linkifyQuestionPaths(text)}
        cwd={gitCwd ?? undefined}
        environmentId={environmentId}
        className={
          variant === "question"
            ? "text-sm leading-snug text-foreground"
            : "text-xs leading-snug text-muted-foreground"
        }
      />
    ),
    [environmentId, gitCwd],
  );
  const replyToPendingQuestionInChat = useCallback(() => {
    composerEditorRef.current?.focusAtEnd();
  }, []);
  // The card names the agent that asked, so the question never reads as the person's.
  const pendingQuestionAsker =
    activeThreadId === null
      ? undefined
      : questionAskerLabel({
          threadId: activeThreadId,
          title: activeThread?.title,
          isCoordinator: projectRouting?.coordinatorThreadId === activeThreadId,
        });
  // Folding the question card is remembered per thread.
  const pendingQuestionCollapseKey =
    activeThreadId === null ? undefined : `${environmentId}:${activeThreadId}`;
  const isChoiceOnlyPendingQuestion =
    activePendingProgress?.activeQuestion?.allowCustomAnswer === false;
  const respondingQuestions =
    activePendingIsResponding && activePendingUserInput
      ? [...respondingUserInputRequestIds, activePendingUserInput.requestId]
      : respondingUserInputRequestIds;
  // Wait for the host to remove the last card. A switch of thread, another
  // question or a user who moved focus elsewhere takes precedence.
  const dismissingPreviewIn = useRef<string | undefined>(undefined);
  const dismissQuestion = (id: RuntimeRequestId) => {
    if (activePendingUserInput && blockedPreviewCard(activePendingUserInput)) {
      dismissingPreviewIn.current = pendingQuestionCollapseKey;
    }
    onDismissActivePendingUserInput(id);
  };
  useEffect(() => {
    const target = dismissingPreviewIn.current;
    if (!target) return;
    if (
      target === pendingQuestionCollapseKey &&
      activePendingUserInput &&
      blockedPreviewCard(activePendingUserInput)
    )
      return;
    dismissingPreviewIn.current = undefined;
    if (
      target !== pendingQuestionCollapseKey ||
      activePendingUserInput ||
      isComposerApprovalState ||
      isPhoneKeyboard ||
      isConnecting ||
      projectSelectionRequired
    )
      return;
    const frame = requestAnimationFrame(() => {
      if (document.hasFocus() && document.activeElement === document.body)
        composerEditorRef.current?.focusAtEnd();
    });
    return () => cancelAnimationFrame(frame);
  }, [
    pendingQuestionCollapseKey,
    activePendingUserInput,
    isComposerApprovalState,
    isPhoneKeyboard,
    isConnecting,
    projectSelectionRequired,
  ]);
  const showComposerTopDrawer =
    isComposerApprovalState ||
    pendingUserInputs.length > 0 ||
    (!pendingRequestOnly &&
      !isComposerCollapsedMobile &&
      showPlanFollowUpPrompt &&
      activeProposedPlan !== null);
  const showCollapsedMobilePromptRow =
    isComposerCollapsedMobile && !isComposerApprovalState && pendingUserInputs.length === 0;
  const showComposerAttachAction =
    fileStagingLimit !== null &&
    (!activePendingProgress ||
      (supportsQuestionAttachments &&
        activePendingProgress.activeQuestion?.allowCustomAnswer !== false));
  const composerFooterHasWideActions = showPlanFollowUpPrompt || activePendingProgress !== null;
  const composerFooterActionLayoutKey = useMemo(() => {
    if (activePendingProgress) {
      return `pending:${activePendingProgress.questionIndex}:${activePendingProgress.isLastQuestion}:${activePendingIsResponding}`;
    }
    if (phase === "running") {
      return "running";
    }
    if (showPlanFollowUpPrompt) {
      return prompt.trim().length > 0 ? "plan:refine" : "plan:implement";
    }
    return `idle:${composerSendState.hasSendableContent}:${isSendBusy}:${isConnecting}:${isPreparingWorktree}`;
  }, [
    activePendingIsResponding,
    activePendingProgress,
    composerSendState.hasSendableContent,
    isConnecting,
    isPreparingWorktree,
    isSendBusy,
    phase,
    prompt,
    showPlanFollowUpPrompt,
  ]);

  const isComposerMenuLoading =
    (composerTriggerKind === "path" && pathTriggerQuery.length > 0 && workspaceEntries.isPending) ||
    (composerTriggerKind === "pull-request" &&
      pullRequestProjectId !== null &&
      pullRequestRepository !== null &&
      (pullRequestLookup.isPending ||
        pullRequestTextQuery !== debouncedPullRequestTextQuery ||
        pullRequestTriggerNumber !== debouncedPullRequestNumber ||
        exactPullRequestLookup.isPending));
  const composerMenuEmptyState = useMemo(() => {
    if (composerTriggerKind === "skill") {
      return "No skills found. Try / to browse provider commands.";
    }
    if (composerTriggerKind === "pull-request") {
      if (pullRequestProjectId === null || pullRequestRepository === null) {
        return "Pull requests are not available for this project.";
      }
      if (
        pullRequestLookup.error !== null ||
        pullRequestLookup.data?.errors.some((error) => error.projectId === pullRequestProjectId)
      ) {
        return "Pull requests could not be read for this project.";
      }
      return composerTrigger?.query
        ? `No pull request matches ${composerTrigger.query}.`
        : "No pull requests found in this repository.";
    }
    return composerTriggerKind === "path"
      ? "No matching files or folders."
      : "No matching command.";
  }, [
    composerTrigger,
    composerTriggerKind,
    pullRequestLookup.data?.errors,
    pullRequestLookup.error,
    pullRequestProjectId,
    pullRequestRepository,
  ]);

  // ------------------------------------------------------------------
  // Provider traits UI
  // ------------------------------------------------------------------
  const setPromptFromTraits = useCallback(
    (nextPrompt: string) => {
      if (nextPrompt === promptRef.current) {
        scheduleComposerFocus();
        return;
      }
      promptRef.current = nextPrompt;
      setComposerDraftPrompt(composerDraftTarget, nextPrompt);
      const nextCursor = collapseExpandedComposerCursor(nextPrompt, nextPrompt.length);
      setComposerCursor(nextCursor);
      setComposerTrigger(detectComposerTrigger(nextPrompt, nextPrompt.length));
      scheduleComposerFocus();
    },
    [
      composerDraftTarget,
      promptRef,
      scheduleComposerFocus,
      setComposerDraftPrompt,
      setComposerTrigger,
    ],
  );

  const advisorRowAvailable = useThreadAdvisorRowAvailable(
    routeKind === "server" ? routeThreadRef : null,
  );
  const providerTraitsMenuContent = renderProviderTraitsMenuContent({
    provider: selectedProvider,
    instanceId: selectedInstanceId,
    ...(routeKind === "server" ? { threadRef: routeThreadRef } : {}),
    ...(routeKind === "draft" && draftId ? { draftId } : {}),
    model: selectedModel,
    models: selectedProviderModels,
    modelOptions: selectedModelOptions,
    reportedModelSelection,
    prompt,
    onPromptChange: setPromptFromTraits,
    planModeEnabled: settings.planModeEnabled,
    advisorRowAvailable,
  });
  const providerTraitsPickerInput = {
    provider: selectedProvider,
    instanceId: selectedInstanceId,
    ...(routeKind === "server" ? { threadRef: routeThreadRef } : {}),
    ...(routeKind === "draft" && draftId ? { draftId } : {}),
    model: selectedModel,
    models: selectedProviderModels,
    modelOptions: selectedModelOptions,
    reportedModelSelection,
    prompt,
    onPromptChange: setPromptFromTraits,
    planModeEnabled: settings.planModeEnabled,
    isComposerOwned: true,
    advisorRowAvailable,
  } satisfies Parameters<typeof renderProviderTraitsPicker>[0];
  const providerTraitsPicker = renderProviderTraitsPicker(providerTraitsPickerInput);
  // The model picker sets the same effort from its strip, beside the model it belongs to.
  const providerEffortControl = useProviderEffortControl(providerTraitsPickerInput);
  const [inlineRestingControlsHost, setInlineRestingControlsHost] = useState<HTMLDivElement | null>(
    null,
  );
  const {
    controlsRef: restingComposerControlsRef,
    attachControls: attachRestingComposerControls,
    hiddenBlockCount: restingControlsHiddenBlockCount,
    iconOnlyBlockCount: restingControlsIconOnlyBlockCount,
    controlsVisible: restingControlsVisible,
    pickerFit: restingControlsPickerFit,
  } = useRestingComposerControlsLayout(restingControlsHost ?? inlineRestingControlsHost);
  const expandedControlsLayout = useRestingComposerControlsLayout(null, true);
  const pendingPrimaryAction = useMemo(
    () =>
      activePendingProgress
        ? {
            questionIndex: activePendingProgress.questionIndex,
            isLastQuestion: activePendingProgress.isLastQuestion,
            // Text or files in the composer answer the question in chat.
            canAdvance:
              (activePendingProgress.canAdvance ||
                (activePendingProgress.activeQuestion?.allowCustomAnswer !== false &&
                  composerDraftHasUserContent(composerDraft))) &&
              !attachmentBlockReason,
            isResponding: activePendingIsResponding,
            isComplete: Boolean(activePendingResolvedAnswers),
          }
        : null,
    [
      activePendingIsResponding,
      activePendingProgress,
      activePendingResolvedAnswers,
      attachmentBlockReason,
      composerDraft,
    ],
  );
  const showResumeAction =
    canResume && !composerDraftHasUserContent(composerDraft) && !isEditingQueuedMessage;
  const collapsedComposerPrimaryActionDisabled =
    phase === "running" ||
    isSendBusy ||
    isSendDisabled ||
    isConnecting ||
    noProviderAvailable ||
    projectSelectionRequired ||
    environmentUnavailable !== null ||
    (!composerSendState.hasSendableContent && !showResumeAction);
  // A new draft has no thread yet: its send starts one, or one per selected model.
  const startsThreads = routeKind === "draft" ? (multipleModelSelections?.length ?? 1) : null;
  // The folded phone box sends a saved draft without opening: a plain send to another
  // machine wears that machine's color and says where it goes, as the open box's Send does.
  const collapsedComposerPrimaryActionLabel = showResumeAction
    ? "Resume thread"
    : explicitCreditOffer !== null
      ? "Send with credits"
      : "Send message";
  const foldedSend = foldedMachineSend({
    label: collapsedComposerPrimaryActionLabel,
    plainSend: !showResumeAction && explicitCreditOffer === null && phase !== "running",
    target: sendTarget,
    startsThreads,
    tx,
  });
  const showMobilePendingAnswerActions =
    isMobileViewport && !isComposerCollapsedMobile && pendingPrimaryAction !== null;

  // ------------------------------------------------------------------
  // Prompt helpers
  // ------------------------------------------------------------------
  const setPrompt = useCallback(
    (nextPrompt: string) => {
      setComposerDraftPrompt(composerDraftTarget, nextPrompt);
    },
    [composerDraftTarget, setComposerDraftPrompt],
  );

  const addComposerImage = useCallback(
    (image: ComposerImageAttachment) => addComposerDraftImages(composerDraftTarget, [image]),
    [composerDraftTarget, addComposerDraftImages],
  );

  const addComposerImagesToDraft = useCallback(
    (images: ComposerImageAttachment[]) => addComposerDraftImages(composerDraftTarget, images),
    [composerDraftTarget, addComposerDraftImages],
  );

  const addComposerFilesToDraft = useCallback(
    (files: ComposerFileAttachment[]) =>
      addComposerDraftFiles(composerDraftTarget, files, { appendReference: true }),
    [addComposerDraftFiles, composerDraftTarget],
  );

  const removeComposerImageFromDraft = useCallback(
    (imageId: string) => {
      if (activePendingIsResponding) return;
      releaseAttachmentUpload(imageId);
      removeComposerDraftImage(composerDraftTarget, imageId);
    },
    [composerDraftTarget, activePendingIsResponding, removeComposerDraftImage],
  );

  const removeComposerFileFromDraft = useCallback(
    (fileId: string) => {
      if (activePendingIsResponding) return;
      // Release by the draft attachment, not the bare queue key: a hydrated
      // file's upload lives server-side under its persisted attachment id.
      const file = composerFilesRef.current.find((candidate) => candidate.id === fileId);
      if (file) {
        releaseDraftAttachment(file);
      } else {
        releaseAttachmentUpload(fileId);
      }
      removeComposerDraftFile(composerDraftTarget, fileId);
    },
    [composerDraftTarget, activePendingIsResponding, composerFilesRef, removeComposerDraftFile],
  );

  const addComposerDraftTerminalContexts = useComposerDraftStore(
    (store) => store.addTerminalContexts,
  );
  const addComposerDraftReviewComment = useComposerDraftStore((store) => store.addReviewComment);
  const addComposerDraftPreviewAnnotation = useComposerDraftStore(
    (store) => store.addPreviewAnnotation,
  );
  const addComposerDraftThreadContexts = useComposerDraftStore((store) => store.addThreadContexts);
  const setComposerDraftThreadContexts = useComposerDraftStore((store) => store.setThreadContexts);
  const buildContextClipboardFragment = useCallback(
    (contextIds: ReadonlyArray<string>): string | null => {
      const wanted = new Set(contextIds);
      // An annotation's screenshot is referenced by the annotation record, not by the copied
      // text. Pull it in so the round-trip keeps the image the annotation points at.
      for (const annotation of composerPreviewAnnotations) {
        if (
          wanted.has(previewAnnotationContextId(annotation.id)) &&
          composerImages.some((image) => image.id === annotation.id)
        ) {
          wanted.add(toKindScopedComposerContextId("image", annotation.id));
        }
      }
      const records: ComposerContextRecord[] = [
        ...composerTerminalContexts
          .filter((c) => wanted.has(terminalContextReference(c).contextId))
          .map(terminalContextRecord),
        ...composerReviewComments
          .filter((c) => wanted.has(reviewCommentContextId(c.id)))
          .map(reviewCommentContextRecord),
        ...composerPreviewAnnotations
          .filter((a) => wanted.has(previewAnnotationContextId(a.id)))
          .map((annotation) =>
            previewAnnotationContextRecord(annotation, {
              screenshotContextId: composerImages.some((image) => image.id === annotation.id)
                ? annotation.id
                : undefined,
            }),
          ),
        ...[...composerImages, ...composerFiles]
          .filter((attachment) =>
            wanted.has(toKindScopedComposerContextId(attachment.type, attachment.id)),
          )
          .flatMap((attachment) => {
            const record = uploadedAttachmentContextRecord(
              attachment,
              uploadsByImageId[attachment.id],
            );
            return record ? [record] : [];
          }),
      ];
      if (records.length === 0) return null;
      return encodeComposerContextFragment({
        version: 1,
        source: { environmentId, ...(activeThread ? { threadId: activeThread.id } : {}) },
        records,
      });
    },
    [
      activeThread,
      composerFiles,
      composerImages,
      composerPreviewAnnotations,
      composerReviewComments,
      composerTerminalContexts,
      environmentId,
      uploadsByImageId,
    ],
  );
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, { reportFailure: false });
  /**
   * Bytes for a pasted image or file come back through the source environment's asset URL
   * (the client is the only party that can reach both) and re-enter this draft as a normal
   * attachment under a fresh id. The pasted chip is rewritten to that id and reads as
   * unresolved until the bytes land; a failed transfer says so and leaves the chip to remove.
   */
  const runAttachmentImport = useCallback(
    async (
      record: Extract<ComposerContextRecord, { kind: "image" | "file" }>,
      localId: string,
      sourceEnvironmentId: EnvironmentId,
      importTargetKey: string,
    ) => {
      const fail = (reason: string) => {
        toastManager.add({
          type: "error",
          title: `Couldn't bring ${record.name} into this message`,
          description: `${reason} Remove the chip or attach the file again.`,
        });
      };
      const sourceConnection = readPreparedConnection(sourceEnvironmentId);
      if (!sourceConnection) {
        fail("The environment it came from is not connected.");
        return;
      }
      const result = await createAssetUrl({
        environmentId: sourceEnvironmentId,
        input: { resource: { _tag: "attachment", attachmentId: record.attachmentId } },
      });
      const url =
        result._tag === "Success"
          ? resolveAssetUrl(sourceConnection.httpBaseUrl, result.value.relativeUrl)
          : null;
      if (!url) {
        fail("The original attachment is no longer available.");
        return;
      }
      let blob: Blob;
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        blob = await response.blob();
      } catch {
        fail("Downloading it from the source failed.");
        return;
      }
      const file = new File([blob], record.name, { type: record.mimeType || blob.type });
      // The draft these bytes belong to may have been sent or switched away from while they
      // downloaded. Dropping them here keeps them out of whatever draft is open now.
      if (composerDraftTargetKeyRef.current !== importTargetKey) return;
      if (record.kind === "image") {
        const accepted = addComposerImage({
          type: "image",
          id: localId,
          name: record.name,
          mimeType: file.type,
          sizeBytes: file.size,
          previewUrl: URL.createObjectURL(file),
          file,
        });
        if (!accepted.includes(localId))
          fail(
            `The draft rejected this image (duplicate, or the ${PROVIDER_SEND_TURN_MAX_IMAGES}-image or ${PROVIDER_SEND_TURN_MAX_ATTACHMENTS}-attachment limit reached).`,
          );
      } else {
        const accepted = addComposerFilesToDraft([
          {
            type: "file",
            id: localId,
            name: record.name,
            mimeType: file.type,
            sizeBytes: file.size,
            file,
          },
        ]);
        if (!accepted.includes(localId))
          fail("The draft rejected this attachment (duplicate or attachment limit reached).");
      }
    },
    [addComposerFilesToDraft, addComposerImage, composerDraftTargetKey, createAssetUrl],
  );
  const importAttachmentRecord = useCallback(
    async (
      record: Extract<ComposerContextRecord, { kind: "image" | "file" }>,
      localId: string,
      sourceEnvironmentId: EnvironmentId,
    ) => {
      // The chip lands in the draft immediately while these bytes are still downloading. Count
      // the transfer against its own draft so a send cannot snapshot a message whose chip has no
      // attachment behind it, and so bytes for an abandoned draft never enter the next one.
      const importTargetKey = composerDraftTargetKey;
      pendingDraftWork.begin(importTargetKey);
      try {
        await runAttachmentImport(record, localId, sourceEnvironmentId, importTargetKey);
      } finally {
        pendingDraftWork.end(importTargetKey);
      }
    },
    [composerDraftTargetKey, runAttachmentImport],
  );
  /**
   * Brings records into this draft (paste, stash restore). Binaries are transferred only
   * when `sourceEnvironmentId` is given; the stash restores its own images and files.
   */
  const importContextRecords = useCallback(
    (
      records: ReadonlyArray<ComposerContextRecord>,
      sourceEnvironmentId: EnvironmentId | null,
    ): ReadonlyMap<string, string> => {
      const rewritten = new Map<string, string>();
      const dependentAttachmentLocalIds = new Map<string, string>();
      const skippedDependentAttachmentIds = new Set<string>();
      // Resolve annotations before their dependent screenshot records even if a foreign
      // clipboard producer emitted the records in a different order.
      const orderedRecords = records.toSorted((left, right) =>
        left.kind === "preview-annotation" && right.kind !== "preview-annotation"
          ? -1
          : right.kind === "preview-annotation" && left.kind !== "preview-annotation"
            ? 1
            : 0,
      );
      for (const candidate of orderedRecords) {
        // Producer ids fold into context ids, so two different excerpts can collide. Only skip
        // when the draft already holds the same payload; a colliding but different record is
        // re-minted under a fresh id so both survive the paste.
        const record = asKnownContextRecord(candidate);
        if (!record) continue;
        const existing = composerContextImportLookupIds(record).flatMap((contextId) => {
          const found = composerContextRecords.get(contextId);
          return found ? [found] : [];
        })[0];
        const existingRecord =
          existing?.kind === "terminal"
            ? terminalContextRecord(existing.record)
            : existing?.kind === "review-comment"
              ? reviewCommentContextRecord(existing.record)
              : existing?.kind === "preview-annotation"
                ? previewAnnotationContextRecord(existing.record)
                : existing?.kind === "thread"
                  ? existing.record
                  : existing
                    ? (uploadedContextRecordFromDraft(existing) ?? undefined)
                    : undefined;
        if (existingRecord && isSameComposerContextPayload(existingRecord, record)) {
          if (record.kind === "preview-annotation" && record.screenshotContextId) {
            skippedDependentAttachmentIds.add(record.screenshotContextId);
          }
          continue;
        }
        const conflicts = existing !== undefined;
        switch (record.kind) {
          case "terminal": {
            const threadId = activeThread?.id ?? activeThreadId;
            if (!threadId) break;
            const imported = terminalContextDraftFromRecord(record, threadId);
            const draft = conflicts ? { ...imported, id: randomUUID() } : imported;
            addComposerDraftTerminalContexts(composerDraftTarget, [draft], {
              appendReference: false,
            });
            rewritten.set(record.contextId, terminalContextReference(draft).contextId);
            break;
          }
          case "review-comment": {
            const imported = reviewCommentFromRecord(record);
            const comment = conflicts ? { ...imported, id: randomUUID() } : imported;
            addComposerDraftReviewComment(composerDraftTarget, comment, {
              appendReference: false,
            });
            rewritten.set(record.contextId, reviewCommentContextId(comment.id));
            break;
          }
          case "element":
          case "preview-annotation": {
            const imported =
              record.kind === "element"
                ? elementContextToPreviewAnnotation(record, randomUUID(), new Date().toISOString())
                : previewAnnotationFromRecord(record);
            const annotation = conflicts ? { ...imported, id: randomUUID() } : imported;
            if (record.kind === "preview-annotation" && record.screenshotContextId) {
              dependentAttachmentLocalIds.set(record.screenshotContextId, annotation.id);
            }
            addComposerDraftPreviewAnnotation(composerDraftTarget, annotation, {
              appendReference: false,
            });
            rewritten.set(record.contextId, previewAnnotationContextId(annotation.id));
            break;
          }
          case "thread": {
            // The agent can only read threads on its own server; a pasted foreign one is dropped.
            if (record.environmentId !== environmentId) break;
            addComposerDraftThreadContexts(composerDraftTarget, [record], {
              appendReference: false,
            });
            rewritten.set(record.contextId, record.contextId);
            break;
          }
          case "image":
          case "file": {
            if (skippedDependentAttachmentIds.has(record.contextId)) break;
            if (sourceEnvironmentId === null && !conflicts) {
              rewritten.set(record.contextId, record.contextId);
              break;
            }
            if (sourceEnvironmentId === null) break;
            const localId = dependentAttachmentLocalIds.get(record.contextId) ?? randomUUID();
            rewritten.set(record.contextId, toKindScopedComposerContextId(record.kind, localId));
            void importAttachmentRecord(record, localId, sourceEnvironmentId);
            break;
          }
          default:
            break;
        }
      }
      return rewritten;
    },
    [
      activeThread,
      activeThreadId,
      addComposerDraftPreviewAnnotation,
      addComposerDraftReviewComment,
      addComposerDraftTerminalContexts,
      addComposerDraftThreadContexts,
      composerContextRecords,
      composerDraftTarget,
      environmentId,
      importAttachmentRecord,
    ],
  );
  const importContextFragment = useCallback(
    (fragment: ComposerContextClipboardFragment): ReadonlyMap<string, string> =>
      importContextRecords(fragment.records, fragment.source.environmentId),
    [importContextRecords],
  );

  // ------------------------------------------------------------------
  // Sync refs back to parent
  // ------------------------------------------------------------------
  useEffect(() => {
    promptRef.current = prompt;
    setComposerCursor((existing) => clampCollapsedComposerCursor(prompt, existing));
  }, [prompt, promptRef]);

  useEffect(() => {
    if (composerSubmissionError === null) return;
    const nextError = getComposerPromptLengthValidationMessage(prompt);
    if (nextError !== composerSubmissionError) {
      setComposerSubmissionError(nextError);
    }
  }, [composerSubmissionError, prompt]);

  useEffect(() => {
    setProviderInputSubmissionError(null);
  }, [
    composerPreviewAnnotations,
    composerReviewComments,
    composerTerminalContexts,
    prompt,
    selectedModel,
    selectedPromptEffort,
    selectedProvider,
  ]);

  useEffect(() => {
    composerImagesRef.current = composerImages;
  }, [composerImages, composerImagesRef]);

  useEffect(() => {
    composerFilesRef.current = composerFiles;
  }, [composerFiles, composerFilesRef]);

  useEffect(() => {
    composerTerminalContextsRef.current = composerTerminalContexts;
  }, [composerTerminalContexts, composerTerminalContextsRef]);

  // ------------------------------------------------------------------
  // Composer menu highlight sync
  // ------------------------------------------------------------------
  useEffect(() => {
    if (!composerMenuOpen) {
      setComposerHighlightedItemId(null);
      setComposerHighlightedSearchKey(null);
      return;
    }
    const nextActiveItemId = resolveComposerMenuActiveItemId({
      items: composerMenuItems,
      highlightedItemId: composerHighlightedItemId,
      currentSearchKey: composerMenuSearchKey,
      highlightedSearchKey: composerHighlightedSearchKey,
    });
    setComposerHighlightedItemId((existing) =>
      existing === nextActiveItemId ? existing : nextActiveItemId,
    );
    setComposerHighlightedSearchKey((existing) =>
      existing === composerMenuSearchKey ? existing : composerMenuSearchKey,
    );
  }, [
    composerHighlightedItemId,
    composerHighlightedSearchKey,
    composerMenuItems,
    composerMenuOpen,
    composerMenuSearchKey,
  ]);

  // ------------------------------------------------------------------
  // Reset compositor state on thread/draft change
  // ------------------------------------------------------------------
  useEffect(() => {
    setComposerHighlightedItemId(null);
    setComposerHighlightedSearchKey(null);
    setComposerSubmissionError(null);
    setProviderInputSubmissionError(null);
    setComposerCursor(collapseExpandedComposerCursor(promptRef.current, promptRef.current.length));
    resetComposerTrigger(detectComposerTrigger(promptRef.current, promptRef.current.length));
    setIsDragOverComposer(false);
    setIsComposerScrollCollapsed(false);
  }, [draftId, activeThreadId, promptRef, resetComposerTrigger, setIsComposerScrollCollapsed]);

  // ------------------------------------------------------------------
  // Footer compact layout observation
  // ------------------------------------------------------------------
  useLayoutEffect(() => {
    const composerForm = composerFormRef.current;
    if (!composerForm) return;
    const measureComposerFormWidth = () => composerForm.clientWidth;
    const measureFooterCompactness = () => {
      const composerFormWidth = measureComposerFormWidth();
      const footerCompact = shouldUseCompactComposerFooter(composerFormWidth, {
        hasWideActions: composerFooterHasWideActions,
      });
      const primaryActionsCompact =
        footerCompact &&
        shouldUseCompactComposerPrimaryActions(composerFormWidth, {
          hasWideActions: composerFooterHasWideActions,
        });
      return {
        primaryActionsCompact,
        footerCompact,
      };
    };

    const initialCompactness = measureFooterCompactness();
    setIsComposerPrimaryActionsCompact(initialCompactness.primaryActionsCompact);
    setIsComposerFooterCompact(initialCompactness.footerCompact);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const nextCompactness = measureFooterCompactness();
      setIsComposerPrimaryActionsCompact((previous) =>
        previous === nextCompactness.primaryActionsCompact
          ? previous
          : nextCompactness.primaryActionsCompact,
      );
      setIsComposerFooterCompact((previous) =>
        previous === nextCompactness.footerCompact ? previous : nextCompactness.footerCompact,
      );
    });

    observer.observe(composerForm);
    return () => {
      observer.disconnect();
    };
  }, [
    activeThreadId,
    composerFooterActionLayoutKey,
    composerFooterHasWideActions,
    isComposerApprovalState,
    isComposerCollapsedMobile,
  ]);

  // ------------------------------------------------------------------
  // Image persist effect
  // ------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (composerImages.length === 0) {
        clearComposerDraftPersistedAttachments(composerDraftTarget);
        return;
      }
      const getPersistedAttachmentsForThread = () =>
        getComposerDraft(composerDraftTarget)?.persistedAttachments ?? [];
      try {
        const currentPersistedAttachments = getPersistedAttachmentsForThread();
        const existingPersistedById = new Map(
          currentPersistedAttachments.map((attachment) => [attachment.id, attachment]),
        );
        const stagedAttachmentById = new Map<string, PersistedComposerImageAttachment>();
        await Promise.all(
          composerImages.map(async (image) => {
            try {
              const dataUrl = await readFileAsDataUrl(image.file);
              stagedAttachmentById.set(image.id, {
                id: image.id,
                name: image.name,
                mimeType: image.mimeType,
                sizeBytes: image.sizeBytes,
                dataUrl,
                ...(image.source ? { source: image.source } : {}),
              });
            } catch {
              const existingPersisted = existingPersistedById.get(image.id);
              if (existingPersisted) {
                stagedAttachmentById.set(image.id, existingPersisted);
              }
            }
          }),
        );
        const serialized = Array.from(stagedAttachmentById.values());
        if (cancelled) return;
        syncComposerDraftPersistedAttachments(composerDraftTarget, serialized);
      } catch {
        const currentImageIds = new Set(composerImages.map((image) => image.id));
        const fallbackPersistedAttachments = getPersistedAttachmentsForThread();
        const fallbackPersistedIds: Array<string> = [];
        for (const attachment of fallbackPersistedAttachments) {
          if (currentImageIds.has(attachment.id)) {
            fallbackPersistedIds.push(attachment.id);
          }
        }
        const fallbackPersistedIdSet = new Set(fallbackPersistedIds);
        const fallbackAttachments = fallbackPersistedAttachments.filter((attachment) =>
          fallbackPersistedIdSet.has(attachment.id),
        );
        if (cancelled) return;
        syncComposerDraftPersistedAttachments(composerDraftTarget, fallbackAttachments);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    composerDraftTarget,
    clearComposerDraftPersistedAttachments,
    composerImages,
    getComposerDraft,
    syncComposerDraftPersistedAttachments,
  ]);

  // ------------------------------------------------------------------
  // Callbacks: prompt change
  // ------------------------------------------------------------------
  const expandComposerForEditorChange = useCallback(() => {
    // Editor changes win over the momentum tail of the active scroll gesture.
    suppressActiveComposerScrollGesture(
      composerScrollGestureRef.current,
      window.performance.now(),
      COMPOSER_SCROLL_GESTURE_RESET_MS,
    );
    setIsComposerScrollCollapsed(false);
  }, [setIsComposerScrollCollapsed]);

  /**
   * Payloads for chips the prompt no longer references. History undo restores the
   * reference text but knows nothing about the draft records behind it, so a delete keeps its
   * payload here and an undo puts it back rather than leaving a dangling chip.
   */
  const removedContextPayloadsRef = useRef<{
    terminals: Map<string, TerminalContextDraft>;
    reviewComments: Map<string, ReviewCommentContext>;
    threads: Map<string, ThreadContextRecord>;
  }>({ terminals: new Map(), reviewComments: new Map(), threads: new Map() });
  const removedAttachmentContextPayloadsRef = useRef<RetainedAttachmentContextPayloads>({
    files: new Map(),
    previewAnnotations: new Map(),
  });

  const onPromptChange = useCallback(
    (
      nextPrompt: string,
      nextCursor: number,
      expandedCursor: number,
      cursorAdjacentToMention: boolean,
      contextIds: string[],
    ) => {
      expandComposerForEditorChange();
      promptRef.current = nextPrompt;
      setPrompt(nextPrompt);
      // Any edit ends browsing, even one later undone by hand: typing a
      // character and deleting it leaves the text equal to the recall, and
      // ArrowDown must move the caret then, not clear the composer.
      if (promptHistoryPositionRef.current?.recalled !== nextPrompt) {
        promptHistoryPositionRef.current = null;
      }
      const referenced = new Set(contextIds);
      const retained = removedContextPayloadsRef.current;

      // An undone delete brings the reference back; restore the payload it points at.
      const liveTerminalIds = new Set<string>(
        composerTerminalContexts.map((context) => terminalContextReference(context).contextId),
      );
      const restoredTerminals = [...referenced].flatMap((contextId) => {
        if (liveTerminalIds.has(contextId)) return [];
        const context = retained.terminals.get(contextId);
        return context ? [context] : [];
      });
      const nextTerminals = [
        ...composerTerminalContexts.filter((context) =>
          referenced.has(terminalContextReference(context).contextId),
        ),
        ...restoredTerminals,
      ];
      for (const context of composerTerminalContexts) {
        const contextId = terminalContextReference(context).contextId;
        if (!referenced.has(contextId)) retained.terminals.set(contextId, context);
      }
      if (
        nextTerminals.length !== composerTerminalContexts.length ||
        restoredTerminals.length > 0
      ) {
        setComposerDraftTerminalContexts(composerDraftTarget, nextTerminals);
      }

      const liveThreadIds = new Set<string>(
        composerThreadContexts.map((record) => record.contextId),
      );
      const restoredThreads = [...referenced].flatMap((contextId) => {
        if (liveThreadIds.has(contextId)) return [];
        const record = retained.threads.get(contextId);
        return record ? [record] : [];
      });
      const nextThreads = [
        ...composerThreadContexts.filter((record) => referenced.has(record.contextId)),
        ...restoredThreads,
      ];
      for (const record of composerThreadContexts) {
        if (!referenced.has(record.contextId)) retained.threads.set(record.contextId, record);
      }
      if (nextThreads.length !== composerThreadContexts.length || restoredThreads.length > 0) {
        setComposerDraftThreadContexts(composerDraftTarget, nextThreads);
      }

      for (const comment of composerReviewComments) {
        const contextId = reviewCommentContextId(comment.id);
        if (!referenced.has(contextId)) {
          retained.reviewComments.set(contextId, comment);
          removeComposerDraftReviewComment(composerDraftTarget, comment.id);
        }
      }
      const liveReviewIds = new Set<string>(
        composerReviewComments.map((comment) => reviewCommentContextId(comment.id)),
      );
      for (const contextId of referenced) {
        if (liveReviewIds.has(contextId)) continue;
        const comment = retained.reviewComments.get(contextId);
        if (comment) {
          addComposerDraftReviewComment(composerDraftTarget, comment, { appendReference: false });
        }
      }

      const attachmentChanges = reconcileAttachmentContextReferences({
        referencedContextIds: referenced,
        files: composerFiles,
        images: composerImages,
        previewAnnotations: composerPreviewAnnotations,
        retained: removedAttachmentContextPayloadsRef.current,
      });
      for (const annotationId of attachmentChanges.annotationIdsToRemove) {
        // Keep the upload queue entry alive: undo restores the image that owns it.
        removeComposerDraftPreviewAnnotation(composerDraftTarget, annotationId);
      }
      for (const restored of attachmentChanges.annotationsToRestore) {
        if (restored.image) addComposerDraftImages(composerDraftTarget, [restored.image]);
        addComposerDraftPreviewAnnotation(composerDraftTarget, restored.annotation, {
          appendReference: false,
        });
      }
      for (const fileId of attachmentChanges.filesToRemove) {
        // The retained File and upload are still sendable if the editor restores the chip.
        removeComposerDraftFile(composerDraftTarget, fileId);
      }
      if (attachmentChanges.filesToRestore.length > 0) {
        addComposerDraftFiles(composerDraftTarget, attachmentChanges.filesToRestore);
      }
      setComposerCursor(nextCursor);
      setComposerTrigger(
        cursorAdjacentToMention ? null : detectComposerTrigger(nextPrompt, expandedCursor),
      );
    },
    [
      expandComposerForEditorChange,
      promptRef,
      setPrompt,
      setComposerTrigger,
      composerDraftTarget,
      composerTerminalContexts,
      setComposerDraftTerminalContexts,
      composerThreadContexts,
      setComposerDraftThreadContexts,
      composerReviewComments,
      composerPreviewAnnotations,
      composerImages,
      composerFiles,
      removeComposerDraftReviewComment,
      removeComposerDraftPreviewAnnotation,
      removeComposerDraftFile,
      addComposerDraftReviewComment,
      addComposerDraftPreviewAnnotation,
      addComposerDraftImages,
      addComposerDraftFiles,
      composerDraftTarget,
    ],
  );

  // ------------------------------------------------------------------
  // Callbacks: prompt replacement / menu
  // ------------------------------------------------------------------
  const applyPromptReplacement = useCallback(
    (
      rangeStart: number,
      rangeEnd: number,
      replacement: string,
      options?: {
        expectedText?: string;
        expandedCursorAfterReplace?: number;
        focusEditorAfterReplace?: boolean;
        citationComment?: { start: number; sourceAnchor: AssistantCitationSourceAnchor };
      },
    ): boolean => {
      if (
        activePendingUserInput &&
        activePendingProgress?.activeQuestion?.allowCustomAnswer === false
      ) {
        return false;
      }
      const currentText = promptRef.current;
      const safeStart = Math.max(0, Math.min(currentText.length, rangeStart));
      const safeEnd = Math.max(safeStart, Math.min(currentText.length, rangeEnd));
      if (
        options?.expectedText !== undefined &&
        currentText.slice(safeStart, safeEnd) !== options.expectedText
      ) {
        return false;
      }
      const next = replaceTextRange(promptRef.current, rangeStart, rangeEnd, replacement);
      const nextCursor = collapseExpandedComposerCursor(
        next.text,
        options?.expandedCursorAfterReplace ?? next.cursor,
      );
      const nextExpandedCursor = expandCollapsedComposerCursor(next.text, nextCursor);
      if (options?.citationComment) {
        composerEditorRef.current?.requestCitationComment({
          previousValue: currentText,
          value: next.text,
          citationStart: options.citationComment.start,
          sourceAnchor: options.citationComment.sourceAnchor,
        });
      }
      promptRef.current = next.text;
      setPrompt(next.text);
      setComposerCursor(nextCursor);
      setComposerTrigger(detectComposerTrigger(next.text, nextExpandedCursor));
      if (options?.focusEditorAfterReplace !== false) {
        window.requestAnimationFrame(() => {
          // Type-to-focus routes only the first key through here; once the
          // controlled update focuses the editor, later keys land natively.
          // Skip the deferred caret placement when the draft has moved on,
          // or it drags the caret back behind what was typed since.
          if (promptRef.current !== next.text) return;
          composerEditorRef.current?.focusAt(nextCursor);
        });
      }
      return true;
    },
    [
      activePendingProgress?.activeQuestion,
      activePendingUserInput,
      promptRef,
      setPrompt,
      setComposerTrigger,
    ],
  );

  const readComposerSnapshot = useCallback((): {
    value: string;
    cursor: number;
    expandedCursor: number;
    contextIds: string[];
  } => {
    const editorSnapshot = composerEditorRef.current?.readSnapshot();
    if (editorSnapshot) {
      return editorSnapshot;
    }
    return {
      value: promptRef.current,
      cursor: composerCursor,
      expandedCursor: expandCollapsedComposerCursor(promptRef.current, composerCursor),
      contextIds: collectInlineContextIds(promptRef.current),
    };
  }, [composerCursor, promptRef]);

  // ------------------------------------------------------------------
  // Dictation: the same microphone, shortcut and Settings as the coordinator's
  // ------------------------------------------------------------------
  const insertDictation = useCallback(
    (text: string) => {
      const form = composerFormRef.current;
      const active = document.activeElement;
      const focused = form !== null && active instanceof Node && form.contains(active);
      const current = promptRef.current;
      const snapshot = focused ? readComposerSnapshot() : null;
      const range =
        snapshot && snapshot.value === current
          ? composerEditorRef.current?.readSelectionRange()
          : undefined;
      // After the selection, never over it: dictation only adds.
      const at = range?.end ?? current.length;
      const next = insertDictatedText(current, text, at);
      applyPromptReplacement(at, at, next.value.slice(at, next.caret), {
        expandedCursorAfterReplace: next.caret,
        focusEditorAfterReplace: focused,
      });
    },
    [applyPromptReplacement, promptRef, readComposerSnapshot],
  );
  const dictation = useVoiceDictation(
    (update) => setPrompt(update(promptRef.current)),
    composerDraftTargetKey,
    { insert: insertDictation },
  );
  const dictationBlocked =
    isComposerApprovalState || projectSelectionRequired || isChoiceOnlyPendingQuestion;
  useDictationShortcut({
    dictation,
    root: composerFormRef,
    keybindings,
    disabled: dictationBlocked || props.dictationSuspended === true,
  });
  const dictationShortcutLabel = shortcutLabelForCommand(keybindings, "composer.dictation.toggle");

  const resolveActiveComposerTrigger = useCallback((): {
    snapshot: { value: string; cursor: number; expandedCursor: number };
    trigger: ComposerTrigger | null;
  } => {
    const snapshot = readComposerSnapshot();
    return {
      snapshot,
      trigger: resolveComposerTrigger(
        detectComposerTrigger(snapshot.value, snapshot.expandedCursor),
      ),
    };
  }, [readComposerSnapshot, resolveComposerTrigger]);

  const { onUsageLimitsCommand, onAppCommand, onForkLatest } = props;
  const onSelectComposerItem = useCallback(
    (item: ComposerCommandItem) => {
      if (composerSelectLockRef.current) return;
      composerSelectLockRef.current = true;
      window.requestAnimationFrame(() => {
        composerSelectLockRef.current = false;
      });
      const { snapshot, trigger } = resolveActiveComposerTrigger();
      if (!trigger) return;
      if (item.type === "path") {
        const replacement = `${serializeComposerFileLink(item.path)} `;
        const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
          snapshot.value,
          trigger.rangeEnd,
          replacement,
        );
        const applied = applyPromptReplacement(
          trigger.rangeStart,
          replacementRangeEnd,
          replacement,
          { expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd) },
        );
        if (applied) {
          setComposerHighlightedItemId(null);
        }
        return;
      }
      if (item.type === "slash-command") {
        if (item.command === "fork") {
          if (
            forkOffered &&
            trigger.kind === "slash-command" &&
            trigger.rangeStart === 0 &&
            !snapshot.value.slice(trigger.rangeEnd).trim()
          )
            onForkLatest?.(snapshot.value);
          return;
        }
        if (item.command === "model") {
          const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
            expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
            focusEditorAfterReplace: false,
          });
          if (applied) {
            setComposerHighlightedItemId(null);
            setIsComposerModelPickerOpen(true);
          }
          return;
        }
        if (!planModeUiEnabled) return;
        void handleInteractionModeChange(item.command === "plan" ? "plan" : "default");
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
        });
        if (applied) {
          setComposerHighlightedItemId(null);
        }
        return;
      }
      if (item.type === "app-command") {
        const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
          expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
        });
        if (applied) {
          setComposerHighlightedItemId(null);
          onAppCommand?.(item.command);
        }
        return;
      }
      if (item.type === "provider-slash-command") {
        if (item.command.name === USAGE_LIMITS_COMMAND.name && onUsageLimitsCommand) {
          const applied = applyPromptReplacement(trigger.rangeStart, trigger.rangeEnd, "", {
            expectedText: snapshot.value.slice(trigger.rangeStart, trigger.rangeEnd),
            focusEditorAfterReplace: false,
          });
          if (applied) {
            setComposerHighlightedItemId(null);
            onUsageLimitsCommand();
          }
          return;
        }
        const replacement = `/${item.command.name} `;
        const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
          snapshot.value,
          trigger.rangeEnd,
          replacement,
        );
        const applied = applyPromptReplacement(
          trigger.rangeStart,
          replacementRangeEnd,
          replacement,
          { expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd) },
        );
        if (applied) {
          setComposerHighlightedItemId(null);
        }
        return;
      }
      if (item.type === "skill") {
        const replacement = `${providerSkillInvocation(item.skill)} `;
        const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
          snapshot.value,
          trigger.rangeEnd,
          replacement,
        );
        const applied = applyPromptReplacement(
          trigger.rangeStart,
          replacementRangeEnd,
          replacement,
          { expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd) },
        );
        if (applied) {
          setComposerHighlightedItemId(null);
        }
        return;
      }
      if (item.type === "pull-request") {
        if (
          trigger.kind !== "pull-request" ||
          !composerMenuItemsRef.current.some((candidate) => candidate.id === item.id)
        ) {
          return;
        }
        const comment = buildPullRequestReferenceContext(item.pullRequest);
        const replacement = `${formatInlineContextReference(
          reviewCommentContextReference(comment),
        )} `;
        const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
          snapshot.value,
          trigger.rangeEnd,
          replacement,
        );
        const applied = applyPromptReplacement(
          trigger.rangeStart,
          replacementRangeEnd,
          replacement,
          { expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd) },
        );
        if (applied) {
          addComposerDraftReviewComment(composerDraftTarget, comment, {
            appendReference: false,
          });
          setComposerHighlightedItemId(null);
        }
        return;
      }
      if (item.type === "thread") {
        if (trigger.kind !== "path") return;
        const shell = readThreadShell(item.thread);
        if (!shell) return;
        const record = threadContextRecord(item.thread, shell.title);
        const replacement = `${formatInlineContextReference(threadContextReference(record))} `;
        const replacementRangeEnd = extendReplacementRangeForTrailingSpace(
          snapshot.value,
          trigger.rangeEnd,
          replacement,
        );
        const applied = applyPromptReplacement(
          trigger.rangeStart,
          replacementRangeEnd,
          replacement,
          { expectedText: snapshot.value.slice(trigger.rangeStart, replacementRangeEnd) },
        );
        if (applied) {
          addComposerDraftThreadContexts(composerDraftTarget, [record], {
            appendReference: false,
          });
          setComposerHighlightedItemId(null);
        }
        return;
      }
    },
    [
      addComposerDraftReviewComment,
      addComposerDraftThreadContexts,
      applyPromptReplacement,
      composerDraftTarget,
      handleInteractionModeChange,
      planModeUiEnabled,
      onUsageLimitsCommand,
      forkOffered,
      onForkLatest,
      onAppCommand,
      resolveActiveComposerTrigger,
    ],
  );

  const onComposerMenuItemHighlighted = useCallback(
    (itemId: string | null) => {
      setComposerHighlightedItemId(itemId);
      setComposerHighlightedSearchKey(composerMenuSearchKey);
    },
    [composerMenuSearchKey],
  );

  const nudgeComposerMenuHighlight = useCallback(
    (key: "ArrowDown" | "ArrowUp") => {
      if (composerMenuItems.length === 0) return;
      const highlightedIndex = composerMenuItems.findIndex(
        (item) => item.id === composerHighlightedItemId,
      );
      const normalizedIndex =
        highlightedIndex >= 0 ? highlightedIndex : key === "ArrowDown" ? -1 : 0;
      const offset = key === "ArrowDown" ? 1 : -1;
      const nextIndex =
        (normalizedIndex + offset + composerMenuItems.length) % composerMenuItems.length;
      const nextItem = composerMenuItems[nextIndex];
      setComposerHighlightedItemId(nextItem?.id ?? null);
    },
    [composerHighlightedItemId, composerMenuItems],
  );

  // Dropping focus after a send dismisses a soft keyboard; a hardware keyboard keeps typing.
  const blurMobileComposerAfterSend = useCallback(() => {
    if (!isPhoneKeyboard) return;
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
      composerBlurFrameRef.current = null;
    }
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement) {
      activeElement.blur();
    }
    setIsComposerFocused(false);
  }, [isPhoneKeyboard, setIsComposerFocused]);

  const shouldBlurMobileComposerOnSubmit = useCallback(
    () =>
      shouldBlurComposerAfterSubmit({
        isPhoneKeyboard,
        sendBlocked:
          isSendBusy ||
          isSendDisabled ||
          isConnecting ||
          noProviderAvailable ||
          environmentUnavailable !== null,
        isRunning: phase === "running",
        pendingQuestion: activePendingProgress
          ? {
              isLastQuestion: activePendingProgress.isLastQuestion,
              hasResolvedAnswers: Boolean(activePendingResolvedAnswers),
            }
          : null,
        showPlanFollowUpPrompt,
        hasSendableContent: composerSendState.hasSendableContent,
      }),
    [
      activePendingProgress,
      activePendingResolvedAnswers,
      composerSendState.hasSendableContent,
      environmentUnavailable,
      isConnecting,
      isPhoneKeyboard,
      isSendBusy,
      isSendDisabled,
      noProviderAvailable,
      phase,
      showPlanFollowUpPrompt,
    ],
  );

  const submitComposer = useCallback(
    (
      event?: { preventDefault: () => void },
      dispatchMode?: ComposerDispatchMode,
      submissionIntent?: ComposerSubmissionIntent,
      humanSubmit = false,
    ) => {
      if (
        noProviderAvailable ||
        isSendDisabled ||
        !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
      ) {
        event?.preventDefault();
        return;
      }
      // A send while a pasted image is still compressing would strand that
      // image: the turn snapshot wouldn't include it, and it would surface
      // in the *next* draft instead. Only oversized images hit this — small
      // files clear the pending counter within a microtask.
      if (
        activeThreadId &&
        (pendingImageCompressionsRef.current.get(composerDraftTargetKey) ?? 0) > 0
      ) {
        event?.preventDefault();
        toastManager.add({
          type: "info",
          title: "Still compressing a pasted image.",
          description: "Send again once its thumbnail appears.",
        });
        return;
      }
      // A pasted chip's bytes arrive over the network, so the same hazard applies for longer:
      // sending now would snapshot a chip with no attachment behind it.
      if (pendingDraftWork.has(composerDraftTargetKey)) {
        event?.preventDefault();
        toastManager.add({
          type: "info",
          title: "Still bringing a pasted attachment into this message.",
          description: "Send again once its chip resolves.",
        });
        return;
      }
      const submission = submitComposerDraft({
        prompt: promptRef.current,
        submissionTarget: activePendingProgress ? "pending-user-input" : "provider-turn",
        event,
        onSend: (sendEvent) => {
          // ChatView reports its final composed-input preflight through the
          // composer handle before its first asynchronous send step.
          providerInputRejectedRef.current = false;
          const resolvedDispatchMode =
            dispatchMode ??
            resolveComposerDispatchMode({
              running: phase === "running",
              alternateModifier: false,
              activeTurnDefault: settings.followUpBehavior,
            });
          const creditSubmission = consumeExplicitCreditSendOffer({
            offer: explicitCreditOffer,
            provider: selectedProviderStatus,
            context: creditSendContext,
            humanSubmit,
            dispatchMode: resolvedDispatchMode,
            submissionIntent,
            prompt: promptRef.current,
          });
          if (!creditSubmission.accepted) {
            toastManager.add({
              type: "warning",
              title: "Credit availability changed",
              description: "Check the selected machine and model, then send again.",
            });
            return false;
          }
          onSend(sendEvent, resolvedDispatchMode, submissionIntent, creditSubmission.intent);
          return !providerInputRejectedRef.current;
        },
      });
      setComposerSubmissionError(submission.validationMessage);
      if (!submission.didDispatch) return;
      if (shouldBlurMobileComposerOnSubmit()) {
        blurMobileComposerAfterSend();
      }
    },
    [
      activeThreadId,
      activePendingProgress,
      explicitCreditOffer,
      selectedProviderStatus,
      creditSendContext,
      composerDraftTargetKey,
      blurMobileComposerAfterSend,
      environmentId,
      isSendDisabled,
      noProviderAvailable,
      onSend,
      settings.followUpBehavior,
      phase,
      promptRef,
      shouldBlurMobileComposerOnSubmit,
    ],
  );
  const handleSubmitMessage = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      submitComposer(
        event,
        resolveComposerDispatchMode({
          running: phase === "running",
          alternateModifier: event.metaKey || event.ctrlKey,
          activeTurnDefault: settings.followUpBehavior,
        }),
        undefined,
        true,
      );
    },
    [phase, settings.followUpBehavior, submitComposer],
  );
  const submitCitationAndSend = useCallback(() => {
    submitComposer(
      undefined,
      resolveComposerDispatchMode({
        running: phase === "running",
        alternateModifier: false,
        activeTurnDefault: settings.followUpBehavior,
      }),
    );
  }, [phase, settings.followUpBehavior, submitComposer]);
  const compactThreadContext = useCallback(() => {
    if (
      !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) ||
      compactDisabled ||
      noProviderAvailable ||
      activePendingApproval !== null ||
      pendingUserInputs.length > 0 ||
      phase === "running" ||
      isSendBusy ||
      isConnecting ||
      !activeThreadId
    ) {
      return;
    }
    onCompactContext();
  }, [
    activePendingApproval,
    activeThreadId,
    compactDisabled,
    composerDraftTarget,
    environmentId,
    isConnecting,
    isSendBusy,
    noProviderAvailable,
    onCompactContext,
    pendingUserInputs.length,
    phase,
  ]);
  const expandMobileComposer = useCallback(() => {
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
      composerBlurFrameRef.current = null;
    }
    if (mobileComposerExpandFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileComposerExpandFrameRef.current);
    }
    if (mobileComposerExpandReleaseFrameRef.current !== null) {
      window.cancelAnimationFrame(mobileComposerExpandReleaseFrameRef.current);
    }
    mobileComposerExpandInFlightRef.current = true;
    setIsComposerFocused(true);
    mobileComposerExpandFrameRef.current = window.requestAnimationFrame(() => {
      mobileComposerExpandFrameRef.current = null;
      composerEditorRef.current?.focusAtEnd();
      mobileComposerExpandReleaseFrameRef.current = window.requestAnimationFrame(() => {
        mobileComposerExpandReleaseFrameRef.current = null;
        mobileComposerExpandInFlightRef.current = false;
      });
    });
  }, [setIsComposerFocused]);

  // ------------------------------------------------------------------
  // Prompt history (ArrowUp / ArrowDown)
  // ------------------------------------------------------------------
  // Entries are built on the keypress, not per render: the timeline changes
  // on every streamed delta and ArrowUp is rare.
  const promptHistoryMessagesRef = useRef(promptHistoryMessages);
  promptHistoryMessagesRef.current = promptHistoryMessages;

  // The composer persists across threads. A recall from thread A must not
  // be treated as active in thread B, where the text-match fallback could
  // otherwise turn B's own draft into a browsing position.
  const promptHistoryTargetKey = composerTargetKey(composerDraftTarget);
  useEffect(() => {
    promptHistoryPositionRef.current = null;
  }, [promptHistoryTargetKey]);

  const replacePromptFromHistory = useCallback(
    (nextPrompt: string) => {
      promptRef.current = nextPrompt;
      setComposerDraftPrompt(composerDraftTarget, nextPrompt);
      setComposerCursor(collapseExpandedComposerCursor(nextPrompt, nextPrompt.length));
      setComposerTrigger(null);
      setComposerHighlightedItemId(null);
    },
    [composerDraftTarget, promptRef, setComposerDraftPrompt, setComposerTrigger],
  );

  const navigatePromptHistory = useCallback(
    (direction: "backward" | "forward", event: KeyboardEvent): boolean => {
      if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey || event.isComposing) {
        return false;
      }
      if (isComposerApprovalState || pendingUserInputs.length > 0) return false;
      // A composer holding an image, file, picked element, preview
      // annotation, or review comment is not empty. Recalling text into it
      // would send the old prompt with the new context, which is never what
      // ArrowUp meant.
      if (
        composerImagesRef.current.length > 0 ||
        composerFilesRef.current.length > 0 ||
        composerTerminalContextsRef.current.length > 0 ||
        composerPreviewAnnotations.length > 0 ||
        composerReviewComments.length > 0
      ) {
        return false;
      }
      // A typed draft with no active recall can never step, so skip the
      // layout read and the entry build for that common case.
      if (promptHistoryPositionRef.current === null && promptRef.current.length > 0) {
        return false;
      }
      const editor = composerEditorRef.current;
      if (!editor?.isCaretOnVisualEdge(direction === "backward" ? "start" : "end")) {
        return false;
      }
      const step = stepComposerPromptHistory({
        direction,
        entries: buildComposerPromptHistoryEntries(promptHistoryMessagesRef.current),
        position: promptHistoryPositionRef.current,
        currentPrompt: promptRef.current,
      });
      if (!step) return false;
      promptHistoryPositionRef.current = step.position;
      replacePromptFromHistory(step.prompt);
      return true;
    },
    [
      composerTerminalContextsRef,
      composerFilesRef,
      composerImagesRef,
      composerPreviewAnnotations.length,
      composerReviewComments.length,
      isComposerApprovalState,
      pendingUserInputs.length,
      promptRef,
      replacePromptFromHistory,
    ],
  );

  // ------------------------------------------------------------------
  // Callbacks: command key
  // ------------------------------------------------------------------
  const onComposerCommandKey = (key: string, event: KeyboardEvent, isTaskItem = false) => {
    const submissionIntent = composerSubmissionIntentForKey({
      event,
      keybindings,
      isPhoneKeyboard,
      isDraftThread: routeKind === "draft",
      isRunning: phase === "running",
      sendShortcut: settings.sendShortcut,
      prompt: promptRef.current,
    });
    if (key === "Tab" && event.shiftKey && submissionIntent === null) {
      if (!planModeUiEnabled) return false;
      toggleInteractionMode();
      return true;
    }
    const { trigger } = resolveActiveComposerTrigger();
    const menuIsActive = composerMenuOpenRef.current || trigger !== null;
    const ghostAction = composerGhostSuggestionKeyAction(event, {
      ghostVisible: visibleGhostSuggestion !== null && promptRef.current === "",
      menuIsActive,
      hasSubmissionIntent: submissionIntent !== null,
    });
    if (ghostAction !== null && visibleGhostSuggestion !== null) {
      if (ghostAction === "dismiss") {
        setDismissedGhostRunId(visibleGhostSuggestion.runId);
        return true;
      }
      return applyPromptReplacement(0, promptRef.current.length, visibleGhostSuggestion.text);
    }
    if (key === "Escape") {
      if (!menuIsActive || event.isComposing || event.keyCode === 229) return false;
      dismissComposerTrigger(trigger);
      composerMenuOpenRef.current = false;
      return true;
    }
    if (menuIsActive && (submissionIntent === null || submissionIntent === "foreground")) {
      const currentItems = composerMenuItemsRef.current;
      const selectedItem = activeComposerMenuItemRef.current ?? currentItems[0];
      if (key === "ArrowDown" && currentItems.length > 0) {
        nudgeComposerMenuHighlight("ArrowDown");
        return true;
      }
      if (key === "ArrowUp" && currentItems.length > 0) {
        nudgeComposerMenuHighlight("ArrowUp");
        return true;
      }
      if ((key === "Enter" || key === "Tab") && selectedItem) {
        onSelectComposerItem(selectedItem);
        return true;
      }
    }
    if ((key === "ArrowUp" || key === "ArrowDown") && submissionIntent === null) {
      return navigatePromptHistory(key === "ArrowUp" ? "backward" : "forward", event);
    }
    if (submissionIntent) {
      submitComposer(
        undefined,
        resolveComposerDispatchMode({
          running: phase === "running",
          alternateModifier: submissionIntent === "alternate",
          activeTurnDefault: settings.followUpBehavior,
        }),
        submissionIntent,
        true,
      );
      return true;
    }
    // Native task splitting preserves marks and chips on both sides of the caret.
    if (key === "Enter" && isTaskItem) return false;
    if (!event.isComposing && (key === "Enter" || (key === "Tab" && !event.shiftKey))) {
      const selection = composerEditorRef.current?.readSelectionRange();
      const snapshot = readComposerSnapshot();
      if (selection && selection.start === selection.end && snapshot.value === promptRef.current) {
        const edit =
          key === "Enter"
            ? listContinuationForEnter(snapshot.value, selection.start)
            : listIndentForTab(snapshot.value, selection.start, selection.end);
        if (
          edit &&
          applyPromptReplacement(
            edit.start,
            edit.end,
            edit.replacement,
            key === "Tab"
              ? { expandedCursorAfterReplace: selection.start + edit.replacement.length }
              : undefined,
          )
        ) {
          return true;
        }
      }
    }
    return false;
  };

  // ------------------------------------------------------------------
  // Prompt stash (⌘S)
  // ------------------------------------------------------------------
  // Files remain tied to the environment that owns their uploaded bytes.
  const stashQueue = usePromptStashStore((state) => state.entries);
  const stashEntryToQueue = usePromptStashStore((state) => state.stashEntry);
  const takeStashEntry = usePromptStashStore((state) => state.takeEntry);
  const finalizeStashEntryImages = usePromptStashStore((state) => state.finalizeEntryImages);

  useEffect(() => {
    return () => {
      if (stashPulseTimeoutRef.current !== null) {
        window.clearTimeout(stashPulseTimeoutRef.current);
      }
    };
  }, []);

  /** Briefly highlight the badge so the save registers without a flourish. */
  const pulseStashBadge = useCallback(() => {
    stashPulseKeyRef.current += 1;
    setStashPulse({ key: stashPulseKeyRef.current, active: true });
    if (stashPulseTimeoutRef.current !== null) {
      window.clearTimeout(stashPulseTimeoutRef.current);
    }
    stashPulseTimeoutRef.current = window.setTimeout(() => {
      stashPulseTimeoutRef.current = null;
      setStashPulse((current) => ({ ...current, active: false }));
    }, 1200);
  }, []);

  const restoreStashEntry = useCallback(
    async (menuEntry: PromptStashEntry) => {
      const filesToVerify = menuEntry.files ?? [];
      if (filesToVerify.some((file) => file.environmentId !== environmentId)) {
        toastManager.add({
          type: "error",
          title: "Stashed files belong to another environment",
          description: "Restore this prompt in the environment that received its files.",
        });
        return;
      }
      setIsStashMenuOpen(false);

      // The server sweeps pending uploads after 24 hours, so ask before
      // reattaching. An expired upload restores as a needs-reattach row
      // instead of a reference the next send would fail to verify. Verify
      // BEFORE taking: the take removes the entry from durable storage, and a
      // tab closed during this await must still find it there after reload.
      const verifications = await Promise.all(
        filesToVerify.map((file) =>
          verifyStashedAttachmentUpload({ environmentId, attachmentId: file.attachmentId }),
        ),
      );
      const expiredAttachmentIds = new Set(
        filesToVerify
          .filter((_, index) => verifications[index]?.status === "missing")
          .map((file) => file.attachmentId),
      );

      // A thread switch during the verify await would mix the new thread's
      // prompt with this invocation's captured target. Nothing was taken yet,
      // so abort and leave the entry restorable where the user now is.
      if (
        isRevertingCheckpointRef.current ||
        composerTargetKey(composerDraftTarget) !== composerDraftTargetKeyRef.current
      ) {
        return;
      }

      // The take is also the double-activation guard (click + Enter): the
      // second caller finds the entry gone and stops here.
      const { entry, durable } = takeStashEntry(menuEntry.id);
      if (!entry) return;
      if (!durable) {
        toastManager.add({
          type: "warning",
          title: "Restored prompt may reappear in the stash",
          description:
            "Browser storage rejected the update, so this entry could still be there after a reload.",
          data: { hideCopyButton: true },
        });
      }

      const rewrittenContextIds = entry.records
        ? importContextRecords(entry.records, null)
        : new Map<string, string>();
      const restoredPrompt = replaceComposerContextReferences(entry.prompt, (reference) => {
        const contextId = rewrittenContextIds.get(reference.contextId);
        return contextId
          ? formatInlineContextReference({
              ...reference,
              contextId,
              kind: reference.kind === "element" ? "preview-annotation" : reference.kind,
            })
          : reference.source;
      });
      const currentPrompt = promptRef.current;
      // An image-only stash must not append blank lines to whatever is
      // already in the composer.
      const nextPrompt =
        restoredPrompt.length === 0
          ? currentPrompt
          : currentPrompt.trim().length
            ? `${currentPrompt.replace(/\s+$/, "")}\n\n${restoredPrompt}`
            : restoredPrompt;
      let promptChanged = nextPrompt !== currentPrompt;
      if (promptChanged) {
        promptRef.current = nextPrompt;
        setComposerDraftPrompt(composerDraftTarget, nextPrompt);
        setComposerCursor(collapseExpandedComposerCursor(nextPrompt, nextPrompt.length));
        setComposerTrigger(null);
      }

      let unrestoredFileNames: string[] = [];
      const expiredFileNames: string[] = [];
      let restoredFileCount = 0;
      const stashedFiles = entry.files ?? [];
      if (stashedFiles.length > 0) {
        const composerFilesNow = composerFilesRef.current;
        const existingFileIds = new Set(composerFilesNow.map((file) => file.id));
        const retainedUploadIds = new Set(
          composerFilesNow.flatMap((file) =>
            file.uploadedAttachmentId ? [file.uploadedAttachmentId] : [],
          ),
        );
        const existingFileKeys = new Set(composerFilesNow.map(composerFileDedupKey));
        const reattachMarkers = composerFilesNow.filter(composerFileNeedsReattach);
        const restoredMarkerIds = new Set<string>();
        const duplicateFiles: PersistedComposerFileAttachment[] = [];
        const markerReplacements: ComposerFileAttachment[] = [];
        const appendedFiles: ComposerFileAttachment[] = [];
        for (const file of stashedFiles) {
          const expired = expiredAttachmentIds.has(file.attachmentId);
          const key = composerFileDedupKey(file);
          const restored: ComposerFileAttachment = {
            type: "file",
            id: file.id,
            name: file.name,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            file: null,
            ...(file.source ? { source: file.source } : {}),
            // An expired upload carries no ids, so it hydrates as a
            // needs-reattach row and the "Attach again" flow takes over.
            ...(expired
              ? {}
              : { uploadedAttachmentId: file.attachmentId, uploadEnvironmentId: environmentId }),
          };
          if (existingFileIds.has(file.id)) {
            if (!expired && !retainedUploadIds.has(file.attachmentId)) {
              duplicateFiles.push(file);
            }
            continue;
          }
          const reattachMarker = reattachMarkers.find(
            (marker) =>
              !restoredMarkerIds.has(marker.id) && composerFileMatchesReattachMarker(marker, file),
          );
          if (reattachMarker) {
            restoredMarkerIds.add(reattachMarker.id);
            existingFileIds.add(file.id);
            existingFileKeys.add(key);
            if (expired) {
              expiredFileNames.push(file.name);
            } else {
              retainedUploadIds.add(file.attachmentId);
              markerReplacements.push(restored);
            }
            continue;
          }
          if (existingFileKeys.has(key)) {
            if (!expired && !retainedUploadIds.has(file.attachmentId)) {
              duplicateFiles.push(file);
            }
            continue;
          }
          existingFileIds.add(file.id);
          existingFileKeys.add(key);
          if (expired) {
            expiredFileNames.push(file.name);
          } else {
            retainedUploadIds.add(file.attachmentId);
          }
          appendedFiles.push(restored);
        }
        const capacity = Math.max(
          0,
          PROVIDER_SEND_TURN_MAX_ATTACHMENTS -
            composerImagesRef.current.length -
            composerFilesNow.length,
        );
        // Marker replacements reuse their marker's slot; only appended files
        // consume capacity.
        const filesToAppend = appendedFiles.slice(0, capacity);
        const skippedFiles = appendedFiles.slice(capacity);
        unrestoredFileNames = skippedFiles.map((file) => file.name);
        // A non-durable take can resurrect the stash entry after a reload;
        // deleting these uploads would leave it pointing at nothing.
        if (durable) {
          for (const file of duplicateFiles) {
            releasePersistedAttachmentUpload({
              id: file.id,
              environmentId,
              attachmentId: file.attachmentId,
            });
          }
          for (const file of skippedFiles) {
            if (file.uploadedAttachmentId) {
              releasePersistedAttachmentUpload({
                id: file.id,
                environmentId,
                attachmentId: file.uploadedAttachmentId,
              });
            }
          }
        }
        const restoredFiles = [...markerReplacements, ...filesToAppend];
        if (restoredFiles.length > 0) {
          addComposerDraftFiles(composerDraftTarget, restoredFiles, { appendReference: true });
          const restoredFilePrompt = getComposerDraft(composerDraftTarget)?.prompt;
          if (restoredFilePrompt !== undefined && restoredFilePrompt !== promptRef.current) {
            promptRef.current = restoredFilePrompt;
            setComposerCursor(
              collapseExpandedComposerCursor(restoredFilePrompt, restoredFilePrompt.length),
            );
            setComposerTrigger(null);
            promptChanged = true;
          }
          restoredFileCount = filesToAppend.length;
        }
      }

      let unrestoredImageNames: string[] = [];
      let unrestoredImageLimit = `${PROVIDER_SEND_TURN_MAX_ATTACHMENTS}-attachment`;
      if (entry.attachments.length > 0) {
        const existingIds = new Set(composerImagesRef.current.map((image) => image.id));
        // The draft store also dedupes by mimeType+sizeBytes+name, so filter
        // on the same key here. Counting a duplicate against capacity would
        // burn a slot the store then refuses to fill, pushing a genuinely
        // unique image into the overflow list for nothing.
        const existingDedupKeys = new Set(
          composerImagesRef.current.map(
            (image) => `${image.mimeType}\0${image.sizeBytes}\0${image.name}`,
          ),
        );
        const attachmentCapacity = Math.max(
          0,
          PROVIDER_SEND_TURN_MAX_ATTACHMENTS -
            composerImagesRef.current.length -
            composerFilesRef.current.length -
            restoredFileCount,
        );
        // The draft also caps images per message; past it the store would
        // refuse them without saying so.
        const imageCapacity = Math.max(
          0,
          PROVIDER_SEND_TURN_MAX_IMAGES - composerImagesRef.current.length,
        );
        const capacity = Math.min(attachmentCapacity, imageCapacity);
        if (imageCapacity < attachmentCapacity) {
          unrestoredImageLimit = `${PROVIDER_SEND_TURN_MAX_IMAGES}-image`;
        }
        const pending = entry.attachments.filter(
          (attachment) =>
            !existingIds.has(attachment.id) &&
            !existingDedupKeys.has(
              `${attachment.mimeType}\0${attachment.sizeBytes}\0${attachment.name}`,
            ),
        );
        // Anything past the attachment limit cannot be restored. The entry is
        // already out of the queue, so report the overflow by name instead of
        // discarding it silently.
        unrestoredImageNames = pending.slice(capacity).map((attachment) => attachment.name);
        const restoredImages = hydrateImagesFromPersisted(pending.slice(0, capacity));
        if (restoredImages.length > 0) {
          addComposerDraftImages(composerDraftTarget, restoredImages);
        }
      }

      // Deliberately no model/provider restore: the stash exists to carry a
      // prompt across threads and providers, so whatever the composer has
      // selected right now stays selected.

      // Each cause gets its own sentence so "too large" is never blamed for a
      // file that actually failed to decode, or for one the composer simply
      // had no room to take back.
      const missingImageReasons: string[] = [];
      if (entry.droppedImageNames.length > 0) {
        missingImageReasons.push(
          `${entry.droppedImageNames.join(", ")} exceeded the stash size limit when this prompt was saved.`,
        );
      }
      if (entry.unreadableImageNames && entry.unreadableImageNames.length > 0) {
        missingImageReasons.push(
          `${entry.unreadableImageNames.join(", ")} could not be read when this prompt was saved.`,
        );
      }
      if (unrestoredImageNames.length > 0) {
        missingImageReasons.push(
          `${unrestoredImageNames.join(", ")} could not be restored: the composer is at its ${unrestoredImageLimit} limit.`,
        );
      }
      if (unrestoredFileNames.length > 0) {
        missingImageReasons.push(
          `${unrestoredFileNames.join(", ")} could not be restored: the composer is at its ${PROVIDER_SEND_TURN_MAX_ATTACHMENTS}-attachment limit.`,
        );
      }
      if (expiredFileNames.length > 0) {
        missingImageReasons.push(
          `${expiredFileNames.join(", ")}: stashed files are kept for 24 hours and this upload expired. Attach the file again.`,
        );
      }
      if (missingImageReasons.length > 0) {
        toastManager.add({
          type: "warning",
          title: "Some attachments were not restored",
          description: missingImageReasons.join(" "),
        });
      }

      // Only yank the caret to the end when text was actually inserted;
      // restoring images alone should leave the user where they were typing.
      if (promptChanged) {
        window.requestAnimationFrame(() => {
          composerEditorRef.current?.focusAtEnd();
        });
      }
    },
    [
      addComposerDraftFiles,
      addComposerDraftImages,
      composerDraftTarget,
      composerFilesRef,
      composerImagesRef,
      environmentId,
      promptRef,
      setComposerDraftPrompt,
      setComposerTrigger,
      takeStashEntry,
      importContextRecords,
    ],
  );

  const deleteStashEntry = useCallback(
    (entry: PromptStashEntry) => {
      const { entry: removed, durable } = takeStashEntry(entry.id);
      if (!stashQueue.some((candidate) => candidate.id !== entry.id)) {
        setIsStashMenuOpen(false);
      }
      if (durable && removed) {
        for (const file of removed.files ?? []) {
          releasePersistedAttachmentUpload({
            id: file.id,
            environmentId: file.environmentId,
            attachmentId: file.attachmentId,
          });
        }
      }
      if (!durable) {
        toastManager.add({
          type: "warning",
          title: "Stash entry may come back",
          description:
            "Browser storage rejected the delete, so this prompt could reappear after a reload.",
          data: { hideCopyButton: true },
        });
      }
    },
    [stashQueue, takeStashEntry],
  );

  const stashCurrentPrompt = useCallback(async () => {
    // Stashing clears the draft. A pasted attachment still downloading would then land in the
    // emptied composer instead of travelling with the entry it belongs to.
    if (pendingDraftWork.has(composerDraftTargetKeyRef.current)) {
      toastManager.add({
        type: "info",
        title: "Still bringing a pasted attachment into this message.",
        description: "Stash again once its chip resolves.",
      });
      return;
    }
    const prompt = promptRef.current.trim();
    const images = [...composerImagesRef.current];
    const files = [...composerFilesRef.current];
    // Context chips keep their links in the prompt; the payloads behind them travel as
    // records so the restore can resolve every chip.
    const stashedRecords: ComposerContextRecord[] = [
      ...composerTerminalContextsRef.current.map(terminalContextRecord),
      ...composerReviewComments.map(reviewCommentContextRecord),
      ...composerPreviewAnnotations.map((annotation) =>
        previewAnnotationContextRecord(annotation, {
          screenshotContextId: images.some((image) => image.id === annotation.id)
            ? annotation.id
            : undefined,
        }),
      ),
    ];
    if (prompt.length === 0 && images.length === 0 && files.length === 0) {
      const entries = usePromptStashStore.getState().entries;
      const entry = entries.length === 1 ? entries[0] : undefined;
      if (entry && !entry.pendingImageCount) {
        await restoreStashEntry(entry);
      } else {
        setIsStashMenuOpen((open) => !open);
      }
      return;
    }
    const stashedFiles: PersistedComposerFileAttachment[] = [];
    for (const file of files) {
      if (composerFileNeedsReattach(file)) {
        toastManager.add({
          type: "error",
          title: "Attach dropped files again or remove them before stashing",
        });
        return;
      }
      const upload = readAttachmentUpload(file.id);
      if (upload?.status !== "ready" || upload.environmentId !== environmentId) {
        toastManager.add({
          type: "error",
          title: "Wait for file uploads before stashing this prompt",
        });
        return;
      }
      stashedFiles.push({
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        attachmentId: upload.attachmentId,
        environmentId,
        ...(file.source ? { source: file.source } : {}),
      });
    }
    // A repeat ⌘S on the *same* still-unencoded snapshot would stash it
    // twice. Guard on the snapshot itself rather than a bare boolean: once
    // the composer has been cleared the user can type something genuinely
    // new (or switch threads) while encoding continues, and that deserves its
    // own entry.
    const attachmentKey = images
      .map((image) => `image:${image.id}`)
      .concat(files.map((file) => `file:${file.id}`))
      .join(",");
    const snapshotKey = [String(composerDraftTarget), prompt, attachmentKey].join("\n");
    if (stashInFlightRef.current.has(snapshotKey)) return;
    stashInFlightRef.current.add(snapshotKey);

    const stashTarget = composerDraftTarget;
    const entryId = randomUUID();
    try {
      // Persist the text-only entry *first*, then clear. Ordering matters in
      // both directions: writing before clearing means a crash or closed tab
      // mid-encode still leaves the prompt recoverable, while clearing before
      // the async image work means edits typed during encoding are not wiped.
      // Images are appended to the stored entry as they finish encoding.
      const { evicted, written, durable } = stashEntryToQueue({
        id: entryId,
        createdAt: new Date().toISOString(),
        prompt,
        attachments: [],
        ...(stashedFiles.length > 0 ? { files: stashedFiles } : {}),
        droppedImageNames: [],
        unreadableImageNames: [],
        pendingImageCount: images.length,
        ...(stashedRecords.length > 0 ? { records: stashedRecords } : {}),
      });

      // Clearing the composer is only safe once the write actually landed.
      // If it was rejected (quota) the store has already rolled itself back,
      // so leave the composer untouched rather than making it the second
      // casualty of a reload.
      if (!written) {
        toastManager.add({
          type: "error",
          title: "Could not stash this prompt",
          description:
            "Browser storage rejected the write, so the composer was left as-is. Free up site data and try again.",
          data: { hideCopyButton: true },
        });
        return;
      }
      // Written but only into the in-memory fallback (localStorage blocked):
      // the entry is visible and restorable this session, so proceed with the
      // clear, but say it won't survive a reload.
      if (!durable) {
        toastManager.add({
          type: "warning",
          title: "Stashed prompt will not survive a reload",
          description:
            "Browser storage is unavailable, so this stash is kept in memory only for this session.",
          data: { hideCopyButton: true },
        });
      }

      // Everything the entry carries leaves the draft with it.
      promptRef.current = "";
      clearComposerDraftPromptAndImages(stashTarget);
      clearComposerDraftTerminalContexts(stashTarget);
      for (const comment of composerReviewComments) {
        removeComposerDraftReviewComment(stashTarget, comment.id);
      }
      for (const annotation of composerPreviewAnnotations) {
        releaseAttachmentUpload(annotation.id);
        removeComposerDraftPreviewAnnotation(stashTarget, annotation.id);
      }
      setComposerDraftPrompt(stashTarget, "");
      for (const image of images) {
        releaseAttachmentUpload(image.id);
      }
      setComposerCursor(0);
      setComposerTrigger(null);
      pulseStashBadge();

      if (evicted) {
        for (const file of evicted.files ?? []) {
          releasePersistedAttachmentUpload({
            id: file.id,
            environmentId: file.environmentId,
            attachmentId: file.attachmentId,
          });
        }
        toastManager.add({
          type: "warning",
          title: "Oldest stashed prompt discarded",
          description: `The stash holds ${MAX_STASH_ENTRIES} prompts; the oldest was removed to make room.`,
          data: { hideCopyButton: true },
        });
      }

      // Images are re-encoded for the stash rather than stored verbatim: the
      // composer allows up to 10MB per image, but localStorage gives the whole
      // origin ~5MB. Only the stashed copy shrinks; the live attachment (and
      // anything sent without stashing) keeps the original file.
      const candidateAttachments: PersistedComposerImageAttachment[] = [];
      const oversizedImageNames: string[] = [];
      const unreadableImageNames: string[] = [];
      for (const image of images) {
        const result = await compressImageForStash(image.file);
        if (!result.ok) {
          // "too large" and "could not be read" are distinct outcomes; the
          // menu and restore toast report them separately.
          (result.reason === "too-large" ? oversizedImageNames : unreadableImageNames).push(
            image.name,
          );
          continue;
        }
        candidateAttachments.push({
          id: image.id,
          name: image.name,
          mimeType: result.image.mimeType,
          sizeBytes: result.image.sizeBytes,
          dataUrl: result.image.dataUrl,
          ...(image.source
            ? { source: resizeSnapShotSource(image.source, result.image.imageSize) }
            : {}),
        });
      }
      const { kept, droppedNames } = partitionStashAttachments(candidateAttachments);

      const { attached, durable: imagesDurable } = finalizeStashEntryImages(entryId, {
        attachments: kept,
        droppedImageNames: [...oversizedImageNames, ...droppedNames],
        unreadableImageNames,
      });
      if (attached) {
        // The second phase can be rejected on its own: the text-only entry
        // fit, but adding image payloads pushed past the quota. Disk would
        // then still hold the phase-one entry with pendingImageCount set,
        // which reads as an orphan after reload — so say so now. Gated on the
        // entry write having been durable: on the in-memory fallback nothing
        // is ever durable, and the session-only warning already covered it.
        if (!imagesDurable && durable && images.length > 0) {
          toastManager.add({
            type: "warning",
            title: "Stashed images were not saved",
            description:
              "The prompt was stashed, but browser storage rejected its images. They will be missing if you reload.",
            data: { hideCopyButton: true },
          });
        }
      } else if (kept.length > 0) {
        // The entry was restored or deleted before its images finished
        // encoding, so they have nowhere to land. Say so rather than letting
        // them evaporate.
        toastManager.add({
          type: "warning",
          title: "Stashed images did not attach",
          description: `That prompt was restored or deleted before ${kept.length} image${kept.length === 1 ? "" : "s"} finished saving. Re-attach ${kept.length === 1 ? "it" : "them"} if you still need ${kept.length === 1 ? "it" : "them"}.`,
          data: { hideCopyButton: true },
        });
      }
    } finally {
      // Must clear on every path: a throw that left this set would wedge this
      // snapshot's ⌘S until the composer remounts.
      stashInFlightRef.current.delete(snapshotKey);
    }
  }, [
    clearComposerDraftPromptAndImages,
    clearComposerDraftTerminalContexts,
    setComposerDraftPrompt,
    setComposerTrigger,
    composerDraftTarget,
    composerFilesRef,
    composerImagesRef,
    composerTerminalContextsRef,
    composerReviewComments,
    composerPreviewAnnotations,
    removeComposerDraftReviewComment,
    removeComposerDraftPreviewAnnotation,
    environmentId,
    finalizeStashEntryImages,
    promptRef,
    pulseStashBadge,
    restoreStashEntry,
    stashEntryToQueue,
  ]);

  const toggleStashMenu = useCallback(() => {
    if (isComposerCollapsedMobile) {
      expandMobileComposer();
      setIsStashMenuOpen(true);
      return;
    }
    setIsStashMenuOpen((open) => !open);
  }, [expandMobileComposer, isComposerCollapsedMobile]);
  const toggleTasksDrawer = useCallback(() => {
    setIsTasksDrawerOpen((open) => !open);
  }, []);
  const hasBannerItems = props.bannerItems.length > 0;
  const hasBlockingComposerTopDrawer =
    activePendingApproval !== null || pendingUserInputs.length > 0;
  const showInlineTasksBadge =
    activeTasksProgress !== null &&
    activeTaskSteps !== null &&
    !isTasksDrawerOpen &&
    !hasBlockingComposerTopDrawer &&
    (hasBannerItems || showComposerTopDrawer || isComposerCollapsedMobile);
  const inlineTasksBadge = showInlineTasksBadge ? (
    <ComposerTasksBadge
      expanded={false}
      onToggle={toggleTasksDrawer}
      placement="inline"
      progress={activeTasksProgress}
      steps={activeTaskSteps}
    />
  ) : null;
  const hasImageAttachmentAttention = standaloneComposerImages.some((image) => {
    const upload = uploadsByImageId[image.id];
    const failedInCurrentEnvironment =
      supportsAttachmentUploads &&
      upload?.status === "failed" &&
      upload.environmentId === environmentId;
    // A failed upload remains actionable in the expanded attachment tray, but
    // its collapsed thumbnail is enough to signal that the draft has images.
    return nonPersistedComposerImageIdSet.has(image.id) && !failedInCurrentEnvironment;
  });
  // Banners and the tasks badge dock above the surface rather than inside
  // it, so they do not hold the composer open; only surface-internal chrome
  // does.
  const composerHasExpandedChrome =
    showComposerTopDrawer ||
    isTasksDrawerOpen ||
    composerMenuOpen ||
    isStashMenuOpen ||
    isDragOverComposer ||
    isPreparingWorktree ||
    showProviderUnavailable ||
    projectSelectionRequired ||
    environmentUnavailable !== null ||
    composerSubmissionError !== null ||
    providerInputSubmissionError !== null ||
    hasImageAttachmentAttention;
  const liveComposerResting = shouldUseRestingComposerLayout({
    isExistingThread: routeKind === "server" && activeThreadId !== null,
    isMobileViewport,
    isScrollCollapsed: isComposerScrollCollapsed,
    hasExpandedChrome: composerHasExpandedChrome,
    hasMultilinePrompt,
    timelineOverflows,
  });
  // The model picker renders in the resting strip or inline in the composer.
  // A live change (a banner, an error, the timeline growing, focus leaving the
  // editor on a phone) flipping the layout while it was open moved it to the
  // other parent, which remounted its list at the top. The layout holds while
  // the picker is open.
  const liveControlsCollapsed = liveComposerResting || isComposerCollapsedMobile;
  const [heldComposerLayout, setHeldComposerLayout] = useState<{
    readonly resting: boolean;
    readonly controlsCollapsed: boolean;
  } | null>(null);
  if (isComposerModelPickerOpen && heldComposerLayout === null) {
    setHeldComposerLayout({
      resting: liveComposerResting,
      controlsCollapsed: liveControlsCollapsed,
    });
  } else if (!isComposerModelPickerOpen && heldComposerLayout !== null) {
    setHeldComposerLayout(null);
  }
  const heldLayout = isComposerModelPickerOpen ? heldComposerLayout : null;
  const isComposerResting = heldLayout?.resting ?? liveComposerResting;
  const expandedComposerImages = isComposerResting
    ? standaloneComposerImages.filter((image) => pendingSnapShotIdSet.has(image.id))
    : standaloneComposerImages;
  // Keep collapsed controls inside the input when workspace context is hidden.
  const composerControlsCollapsed = heldLayout?.controlsCollapsed ?? liveControlsCollapsed;
  const showInlineRestingControls = composerControlsCollapsed && restingControlsHost === null;
  const composerControlsVisibleInStrip =
    composerControlsCollapsed && restingControlsHost !== null && restingControlsVisible;
  const composerControlsHidden = composerControlsCollapsed && !restingControlsVisible;
  if (composerControlsHidden && isComposerModelPickerOpen) {
    setIsComposerModelPickerOpen(false);
  }
  useLayoutEffect(() => {
    onRestingControlsVisibilityChange(composerControlsVisibleInStrip);
  }, [composerControlsVisibleInStrip, onRestingControlsVisibilityChange]);
  useLayoutEffect(() => {
    onRestingChange(isComposerResting);
  }, [isComposerResting, onRestingChange]);
  const restingImagePreviewCounts = getRestingComposerImagePreviewCounts(
    standaloneComposerImages.length,
  );
  const restingComposerImages = standaloneComposerImages.slice(
    0,
    restingImagePreviewCounts.visibleCount,
  );
  const collapsedComposerImagePreviews =
    restingComposerImages.length > 0 ? (
      <div
        data-chat-composer-resting-images="true"
        className="flex shrink-0 items-center gap-1 ps-1"
      >
        {restingComposerImages.map((image) => (
          <button
            key={image.id}
            type="button"
            className="relative size-7 shrink-0 cursor-zoom-in overflow-hidden rounded-md border border-border/70 bg-muted/60"
            aria-label={`Preview ${image.name}`}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              const preview = buildExpandedImagePreview(composerImages, image.id);
              if (preview) onExpandImage(preview);
            }}
          >
            {image.previewUrl ? (
              <ComposerImageThumbnail
                file={image.file}
                alt=""
                className="size-full object-cover"
                fallback={
                  <PierreEntryIcon
                    pathValue={image.name}
                    kind="file"
                    theme={resolvedTheme}
                    className="m-auto size-3.5"
                  />
                }
              />
            ) : (
              <PierreEntryIcon
                pathValue={image.name}
                kind="file"
                theme={resolvedTheme}
                className="m-auto size-3.5"
              />
            )}
          </button>
        ))}
        {restingImagePreviewCounts.overflowCount > 0 ? (
          <button
            type="button"
            className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border/70 bg-muted/60 font-medium text-secondary-label text-xs tabular-nums outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background"
            aria-label={`Show ${String(restingImagePreviewCounts.overflowCount)} more image attachments`}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => {
              if (isComposerCollapsedMobile) {
                expandMobileComposer();
                return;
              }
              setIsComposerScrollCollapsed(false);
              setIsComposerFocused(true);
              scheduleComposerFocus();
            }}
          >
            +{restingImagePreviewCounts.overflowCount}
          </button>
        ) : null}
      </div>
    ) : null;
  const { active: panelAnimationsActive, durationMs: panelAnimationDurationMs } =
    usePanelAnimationSettings();
  const composerMainSurfaceRef = useComposerRestingTransition(
    composerControlsCollapsed,
    isComposerResting,
    restingComposerControlsRef,
    onComposerOverlayHeightChange,
    panelAnimationsActive,
    panelAnimationDurationMs,
  );
  const canTrackComposerScrollGesture =
    routeKind === "server" && activeThreadId !== null && !isMobileViewport;
  const canScrollCollapseComposer =
    canTrackComposerScrollGesture &&
    settings.composerCollapseOnScroll &&
    !hasMultilinePrompt &&
    !composerHasExpandedChrome &&
    !showInlineTasksBadge;
  // Scrolling only has something to collapse while the composer is expanded,
  // focused or not, so the wheel handler keys off the resting state rather
  // than editor focus.
  composerScrollCollapseEligibleRef.current = canScrollCollapseComposer && !isComposerResting;

  useEffect(() => {
    if (!canScrollCollapseComposer) {
      setIsComposerScrollCollapsed(false);
    }
  }, [canScrollCollapseComposer, setIsComposerScrollCollapsed]);

  // Returning to the window re-fires focus on the element that already held
  // it. That focus arrives after the window's own event, so a window focus
  // marks the frame in which it should be ignored by the form's capture.
  useEffect(() => {
    if (!isComposerScrollCollapsed) return;
    let frame: number | null = null;
    const onWindowFocus = () => {
      windowRefocusInFlightRef.current = true;
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        frame = null;
        windowRefocusInFlightRef.current = false;
      });
    };
    window.addEventListener("focus", onWindowFocus);
    return () => {
      window.removeEventListener("focus", onWindowFocus);
      if (frame !== null) window.cancelAnimationFrame(frame);
      windowRefocusInFlightRef.current = false;
    };
  }, [isComposerScrollCollapsed]);

  useEffect(() => {
    if (!canTrackComposerScrollGesture) return;

    const finishScrollGesture = () => {
      if (composerScrollCollapseTimeoutRef.current !== null) {
        window.clearTimeout(composerScrollCollapseTimeoutRef.current);
      }
      composerScrollCollapseTimeoutRef.current = null;
      resetComposerScrollGesture(composerScrollGestureRef.current);
    };
    const handleTimelineWheel = (event: WheelEvent) => {
      if (event.ctrlKey || !(event.target instanceof Element)) {
        return;
      }

      const scrollNode = getTimelineScrollableNode();
      if (!scrollNode) return;
      const targetsTimeline = isTimelineScrollTarget(event.target, scrollNode, event.deltaY);
      if (
        !scrollNode.contains(event.target) &&
        !composerScrollGestureRef.current.collapseSuppressed
      )
        return;

      if (composerScrollCollapseTimeoutRef.current !== null) {
        window.clearTimeout(composerScrollCollapseTimeoutRef.current);
      }
      composerScrollCollapseTimeoutRef.current = window.setTimeout(
        finishScrollGesture,
        COMPOSER_SCROLL_GESTURE_RESET_MS,
      );

      const canScrollInGestureDirection =
        targetsTimeline &&
        (event.deltaY < 0
          ? scrollNode.scrollTop > 0
          : scrollNode.scrollTop < scrollNode.scrollHeight - scrollNode.clientHeight);
      const deltaPx =
        Math.abs(event.deltaY) *
        (event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? scrollNode.clientHeight
            : 1);
      const shouldCollapse = recordComposerScrollGestureEvent(composerScrollGestureRef.current, {
        now: window.performance.now(),
        deltaPx,
        collapseThresholdPx: COMPOSER_SCROLL_COLLAPSE_THRESHOLD_PX,
        collapseEligible: targetsTimeline && composerScrollCollapseEligibleRef.current,
        canScrollInGestureDirection,
        scrollsTowardLogicalEnd: event.deltaY > 0 && isTimelineAtLogicalEnd(),
      });
      if (!shouldCollapse) {
        return;
      }

      setIsComposerScrollCollapsed(true);
    };

    document.addEventListener("wheel", handleTimelineWheel, { capture: true, passive: true });
    return () => {
      document.removeEventListener("wheel", handleTimelineWheel, true);
      finishScrollGesture();
    };
  }, [
    activeThreadId,
    canTrackComposerScrollGesture,
    getTimelineScrollableNode,
    isTimelineAtLogicalEnd,
    setIsComposerScrollCollapsed,
  ]);

  const restingHiddenBlockCount = composerControlsCollapsed
    ? restingControlsHiddenBlockCount
    : expandedControlsLayout.hiddenBlockCount;
  const iconOnlyBlockCount = composerControlsCollapsed
    ? restingControlsIconOnlyBlockCount
    : expandedControlsLayout.iconOnlyBlockCount;
  // The model chip gives up room with the toolbar's other controls, in one decision.
  const modelChipFit = composerControlsCollapsed
    ? restingControlsPickerFit
    : expandedControlsLayout.pickerFit;
  const restingProviderTraitsPicker = renderProviderTraitsPicker({
    ...providerTraitsPickerInput,
    size: composerControlsCollapsed ? "xs" : "sm",
    hidden: composerControlsHidden || restingHiddenBlockCount > 0,
  });
  // The access mode is the last block to give up its label or hide: a chat
  // should always say whether it runs with Full access.
  const restingBlockDefs = [
    {
      id: "mode",
      content: (
        <ComposerFooterModeControls
          showInteractionModeToggle={planModeUiEnabled}
          interactionMode={interactionMode}
          runtimeMode={compatibleRuntimeMode}
          runtimeModeOptions={runtimeModeMenuOptions}
          size={composerControlsCollapsed ? "xs" : "sm"}
          hidden={
            composerControlsHidden || restingHiddenBlockCount > (providerTraitsPicker ? 1 : 0)
          }
          onToggleInteractionMode={toggleInteractionMode}
          onRuntimeModeChange={handleRuntimeModeChange}
          accessRecommendation={accessRecommendation}
        />
      ),
    },
    ...(providerTraitsPicker
      ? [
          {
            id: "traits",
            content: (
              <>
                <ComposerControlSeparator size={composerControlsCollapsed ? "xs" : "sm"} />
                {restingProviderTraitsPicker}
              </>
            ),
          },
        ]
      : []),
  ];
  const hiddenRestingBlockIds = restingBlockDefs
    .slice(restingBlockDefs.length - restingHiddenBlockCount)
    .map((def) => def.id);
  // Project coordinator details use the project model/options picker. A native
  // draft-only picker here would advertise a model the routed send never uses.
  const composerModelChip =
    !providerCatalogPending && Boolean(activeThreadModelSelection || composerModelStateValue);
  const nativeComposerControls = showProviderUnavailable ? (
    <ComposerControl
      type="button"
      disabled={!providerSetupInstanceId}
      onClick={() => {
        if (providerSetupInstanceId) {
          onOpenProviderSetup(providerSetupInstanceId);
        }
      }}
      data-chat-provider-unavailable="true"
      className="shrink-0"
    >
      <CircleAlertIcon className="size-4" />
      {providerSetupInstanceId ? tx("Open provider settings") : tx("No provider available")}
    </ComposerControl>
  ) : (
    <>
      {composerControlsCollapsed &&
      restingControlsHost !== null &&
      restingControlsHaveLeadingContext ? (
        <ComposerControlSeparator
          size="xs"
          className="@max-[400px]/composer-surface:hidden"
          data-resting-controls-separator="true"
        />
      ) : null}
      <ProviderModelPicker
        compact={false}
        isComposerOwned
        title="Model for this thread"
        disabled={providerCatalogPending || isSendBusy}
        {...(routeKind === "draft" && supportsMultipleModels
          ? {
              ...(multipleModelSelections !== null
                ? { selectedModels: multipleModelSelections }
                : {}),
              onToggleModel: (instanceId: ProviderInstanceId, model: string) => {
                const current = multipleModelSelections ?? [selectedModelSelection];
                const matchesModel = (selection: ModelSelection) => {
                  if (selection.instanceId !== instanceId) return false;
                  const entry = providerInstanceEntries.find(
                    (entry) => entry.instanceId === selection.instanceId,
                  );
                  const resolvedModel = resolveModelPickerSelectedModel({
                    driverKind: entry?.driverKind,
                    model: selection.model,
                    options: modelOptionsByInstance.get(selection.instanceId) ?? [],
                  });
                  return (resolvedModel?.slug ?? selection.model) === model;
                };
                const exists = current.some(matchesModel);
                const next = exists
                  ? current.filter((selection) => !matchesModel(selection))
                  : [...current, createModelSelection(instanceId, model)];
                if (next.length > 1) {
                  setMultipleModelSelections(next);
                } else {
                  setMultipleModelSelections(null);
                  const remaining = next[0] ?? selectedModelSelection;
                  onProviderModelSelect(remaining.instanceId, remaining.model, {
                    focusComposer: false,
                  });
                }
              },
            }
          : {})}
        activeInstanceId={selectedInstanceId}
        model={selectedModelForPickerWithCustomFallback}
        triggerInstanceId={displayedModel.instanceId}
        triggerModel={displayedModel.model}
        lockedProvider={lockedProvider}
        lockedContinuationGroupKey={lockedContinuationGroupKey}
        instanceEntries={providerInstanceEntries}
        keybindings={keybindings}
        modelOptionsByInstance={modelOptionsByInstance}
        size={composerControlsCollapsed ? "xs" : "sm"}
        triggerState={pickerTriggerState}
        triggerStateDetail={props.modelStateHeader?.detail ?? null}
        stateHeader={props.modelStateHeader ?? null}
        backgroundWork={props.pickerBackgroundWork ?? null}
        triggerClassName={cn(
          composerControlsCollapsed ? "shrink text-xs!" : "-ms-2.5",
          // A chip keeps its parts within the toolbar by its fit; a plain label, as
          // while the catalog loads, keeps the room it had.
          composerModelChip
            ? "min-w-13"
            : pickerTriggerState
              ? "min-w-[15rem] @max-[479px]/composer-surface:min-w-[11rem]"
              : "min-w-[11rem]",
        )}
        fit={modelChipFit}
        terminalOpen={terminalOpen}
        open={isComposerModelPickerOpen}
        instanceIndicatorBackground={
          composerControlsCollapsed
            ? "color-mix(in srgb, var(--chat-composer-glass-surface) var(--glass-opacity), transparent)"
            : "var(--contrast-input)"
        }
        {...(composerProviderState.modelPickerIconClassName || composerControlsCollapsed
          ? {
              activeProviderIconClassName: cn(
                composerProviderState.modelPickerIconClassName,
                composerControlsCollapsed &&
                  "fill-muted-foreground/70! text-muted-foreground! [&_path]:fill-muted-foreground/70! [&_rect]:fill-muted-foreground/70! [&_[data-opencode-hole]]:fill-transparent!",
              ),
            }
          : {})}
        onOpenChange={setIsComposerModelPickerOpen}
        {...(providerEffortControl && !multipleModelSelections
          ? { effort: providerEffortControl }
          : {})}
        {...(composerModelChip
          ? {
              triggerParts: {
                provider: composerModelLabel(displayedModel).provider,
                model: composerModelLabel(displayedModel).model,
              },
            }
          : {})}
        getModelDisabledReason={getModelDisabledReason}
        {...(routesProjectMessage
          ? {}
          : {
              usage: modelPickerUsage,
              secondaryView: {
                label: "Limits by account",
                render: ({ back, close }: { back: () => void; close: () => void }) => (
                  <MachineLimitsPanel
                    projectEnvironmentId={environmentId}
                    coordinatorInstanceId={displayedModel.instanceId as ProviderInstanceId}
                    fallbackOrder={limitFallbackOrder}
                    surface="thread"
                    onBack={back}
                    onClose={close}
                  />
                ),
              },
            })}
        usageValueHiddenClassName="@max-[520px]/composer-surface:hidden"
        onInstanceModelChange={(instanceId, model) => {
          setMultipleModelSelections(null);
          onProviderModelSelect(instanceId, model, { saveToThread: true });
        }}
        onOpenProviderSetup={onOpenProviderSetup}
        {...(canManageProviders ? { onAddOpenModel: () => setAddingOpenModel(true) } : {})}
        {...(props.onEditFallbackOrder && !routesProjectMessage
          ? { onEditFallbackOrder: props.onEditFallbackOrder }
          : {})}
        quickSetup={providerQuickSetup}
      />

      <>
        {restingBlockDefs.map((def, index) => {
          const hidden = index >= restingBlockDefs.length - restingHiddenBlockCount;
          return (
            <div
              key={def.id}
              data-resting-block={def.id}
              data-composer-block-icon-only={
                index >= restingBlockDefs.length - iconOnlyBlockCount ? "true" : "false"
              }
              aria-hidden={hidden || undefined}
              inert={hidden || undefined}
              className={cn(
                "flex w-max min-w-max shrink-0 items-center gap-1",
                hidden && "pointer-events-none invisible absolute",
                index >= restingBlockDefs.length - iconOnlyBlockCount &&
                  "[&_[data-composer-control-label]]:pointer-events-none [&_[data-composer-control-label]]:invisible [&_[data-composer-control-label]]:absolute [&_[data-composer-control-label]]:w-max [&_[data-composer-control-label]]:max-w-none [&_[data-composer-control-compact-icon]]:[visibility:inherit] [&_[data-composer-control-compact-icon]]:relative",
              )}
            >
              {def.content}
            </div>
          );
        })}
        <div
          data-resting-controls-overflow
          aria-hidden={hiddenRestingBlockIds.length === 0 || undefined}
          inert={hiddenRestingBlockIds.length === 0 || undefined}
          className={cn(
            "min-w-0 shrink-0",
            hiddenRestingBlockIds.length === 0 && "pointer-events-none invisible absolute",
          )}
        >
          <CompactComposerControlsMenu
            interactionMode={interactionMode}
            runtimeMode={compatibleRuntimeMode}
            runtimeModeOptions={runtimeModeMenuOptions}
            size={composerControlsCollapsed ? "xs" : "sm"}
            hidden={composerControlsHidden || hiddenRestingBlockIds.length === 0}
            showInteractionModeToggle={planModeUiEnabled && hiddenRestingBlockIds.includes("mode")}
            traitsMenuContent={
              hiddenRestingBlockIds.includes("traits") ? providerTraitsMenuContent : undefined
            }
            onToggleInteractionMode={toggleInteractionMode}
            onRuntimeModeChange={handleRuntimeModeChange}
          />
        </div>
      </>
    </>
  );
  const composerControls = (
    <ModelChipFitContext value={modelChipFit}>
      {machine && (!showProviderUnavailable || machine.canContinuePersonal) ? (
        <ThreadMachineComposerChip
          machine={machine}
          threadRef={canOperateThread && routeKind === "server" ? routeThreadRef : null}
          size={composerControlsCollapsed ? "xs" : "sm"}
        />
      ) : null}
      {projectRouting?.coordinatorModelControls ?? nativeComposerControls}
    </ModelChipFitContext>
  );
  const showTasksTab =
    !hasBannerItems &&
    !showComposerTopDrawer &&
    !isTasksDrawerOpen &&
    !isComposerCollapsedMobile &&
    activeTasksProgress !== null &&
    activeTaskSteps !== null &&
    activeTasksProgress.totalSteps > 0;
  const activityStackContent = hasBannerItems ? (
    shownSyncPhase ? (
      <ComposerActivityRow phase={shownSyncPhase} />
    ) : !hasBlockingComposerTopDrawer && activeTasksProgress && activeTaskSteps ? (
      <ComposerTasksContent
        expanded={isTasksDrawerOpen}
        onToggle={toggleTasksDrawer}
        progress={activeTasksProgress}
        steps={activeTaskSteps}
      />
    ) : null
  ) : null;
  const activityStackItem: ComposerBannerStackContent | null = activityStackContent
    ? {
        id: "composer-activity",
        variant: "default",
        priority: "activity",
        content: activityStackContent,
      }
    : null;
  const bannerStackItems = activityStackItem
    ? [activityStackItem, ...props.bannerItems]
    : props.bannerItems;
  useEffect(() => {
    if (activeTasksProgress === null || activeTaskSteps === null) {
      setIsTasksDrawerOpen(false);
    }
  }, [activeTaskSteps, activeTasksProgress]);

  useEffect(() => {
    if (hasBlockingComposerTopDrawer) {
      setIsTasksDrawerOpen(false);
    }
  }, [hasBlockingComposerTopDrawer]);

  useEffect(() => {
    setIsTasksDrawerOpen(false);
  }, [activeThreadId]);

  // Close the stash menu whenever the trigger-driven command menu opens so
  // the two popovers never stack in the same layer, and when the user
  // resumes typing (the menu is a transient picker, not a panel).
  useEffect(() => {
    if (composerMenuOpen) {
      setIsStashMenuOpen(false);
    }
  }, [composerMenuOpen]);
  useEffect(() => {
    setIsStashMenuOpen(false);
  }, [prompt]);

  useEffect(() => {
    const handler = (event: globalThis.KeyboardEvent) => {
      const command = resolveShortcutCommand(event, keybindings, {
        context: {
          terminalFocus: getTerminalFocusOwner() !== null,
          terminalOpen,
          modelPickerOpen: isComposerModelPickerOpen,
        },
      });
      if (command !== "composer.stash") return;
      // Always claim the shortcut so the browser save dialog never opens,
      // even when the composer is in a state that can't stash.
      event.preventDefault();
      event.stopPropagation();
      // A sheet over the app hides this composer; never stash a draft out of sight.
      if (isCommandPaletteOpen() || isRevertingCheckpoint || isAppSheetOpen()) {
        return;
      }
      if (pendingUserInputs.length > 0 && !isComposerApprovalState) {
        setIsStashMenuOpen((open) => !open);
        return;
      }
      if (isComposerApprovalState || projectSelectionRequired || activePendingProgress !== null) {
        return;
      }
      void stashCurrentPrompt();
    };
    window.addEventListener("keydown", handler, true);
    return () => window.removeEventListener("keydown", handler, true);
  }, [
    activePendingProgress,
    isComposerApprovalState,
    isComposerModelPickerOpen,
    keybindings,
    pendingUserInputs.length,
    projectSelectionRequired,
    stashCurrentPrompt,
    isRevertingCheckpoint,
    terminalOpen,
  ]);

  // ------------------------------------------------------------------
  // Callbacks: attachments
  // ------------------------------------------------------------------
  /** Files already answering the pending request's questions send in the same response. */
  const otherQuestionAttachmentKeys = () => {
    const questionRequest = pendingUserInputs[0];
    return questionRequest && activeThreadId
      ? questionRequest.questions.map((question) =>
          questionAttachmentDraftId(
            environmentId,
            activeThreadId,
            questionRequest.requestId,
            question.id,
          ),
        )
      : [];
  };
  const countReservedAttachments = () =>
    composerImagesRef.current.length +
    composerFilesRef.current.length +
    (pendingImageCompressionsRef.current.get(composerDraftTargetKey) ?? 0) +
    countQuestionAttachments(otherQuestionAttachmentKeys());
  /**
   * Counts images and their bytes the way the send path does. Images still
   * being prepared count toward the number; their bytes are not known yet.
   */
  const countReservedImages = () => {
    const store = useComposerDraftStore.getState();
    const { counts } = useQuestionAttachmentPreparation.getState();
    const usage = composerDraftImageUsage({
      images: composerImagesRef.current,
      files: composerFilesRef.current,
    });
    let count =
      usage.count + (pendingImageCompressionsRef.current.get(composerDraftTargetKey) ?? 0);
    let { bytes } = usage;
    for (const key of otherQuestionAttachmentKeys()) {
      const draft = store.getComposerDraft(key);
      const other = draft ? composerDraftImageUsage(draft) : { count: 0, bytes: 0 };
      count += other.count + (counts[key] ?? 0);
      bytes += other.bytes;
    }
    return { count, bytes };
  };
  /** Resolves true when at least one chip was inserted for the accepted attachments. */
  const addComposerAttachments = async (
    files: File[],
    options?: {
      readonly source?: ChatFileAttachment["source"];
      readonly selection?: { start: number; end: number };
      readonly skipImageInlineChip?: boolean;
    },
  ): Promise<boolean> => {
    if (!activeThreadId || files.length === 0 || isRevertingCheckpointRef.current) return false;
    if (
      pendingUserInputs.length > 0 &&
      (activePendingProgress?.activeQuestion?.allowCustomAnswer === false ||
        activePendingIsResponding)
    ) {
      toastManager.add({
        type: "error",
        title: "This question cannot accept attachments.",
      });
      return false;
    }
    // Captured before the awaits below: the user may switch threads while a
    // large image is being compressed, and the attachments and errors belong
    // to the thread the paste happened in.
    const threadId = activeThreadId;
    // Images landing with no prose live on the shelf with no chip. Read before
    // the awaits below: compression is async and the prompt may change while it
    // runs. An explicit selection replace and states where the editor refuses
    // input (connecting, approval, project selection) still get chips so the
    // image is never invisible, unless paste-as-text explicitly requests no
    // inline image chip.
    const imageAttachmentsGetChips =
      !options?.skipImageInlineChip &&
      (options?.selection !== undefined ||
        isConnecting ||
        isComposerApprovalState ||
        projectSelectionRequired ||
        stripInlineContextReferences(promptRef.current).trim().length > 0);

    // Validation happens synchronously so concurrent pastes see each other:
    // accepted files reserve their attachment slots (via the pending counter)
    // before the first await, keeping the total under the limit.
    const pendingCount = pendingImageCompressionsRef.current.get(composerDraftTargetKey) ?? 0;
    let reservedCount = countReservedAttachments();
    const reservedImages = countReservedImages();
    let reservedImageCount = reservedImages.count;
    // Raw image bytes this message can still take. Images another batch is
    // still preparing are not in it yet; the send check catches that race.
    let remainingImageBytes = PROVIDER_SEND_TURN_MAX_TOTAL_IMAGE_BYTES - reservedImages.bytes;
    // A pick that matches a needs-reattach marker replaces it in the draft, so
    // it must not consume a slot; a draft full of markers would otherwise hit
    // the capacity error before the replacement path could run.
    const reattachMarkers = composerFilesRef.current.filter(composerFileNeedsReattach);
    const replacedReattachMarkerIds = new Set<string>();
    const acceptedImages: File[] = [];
    const acceptedFiles: ComposerFileAttachment[] = [];
    // The store swaps these in for their markers instead of returning their ids.
    const reattachFileIds = new Set<string>();
    // Every problem in the batch is collected and reported together, so a
    // later file can never hide why an earlier one was turned away.
    const rejections: ComposerAttachmentRejection[] = [];
    let overAttachmentLimit = 0;
    let overImageLimit = 0;
    let overImageBytes = 0;
    let unsupportedFileCount = 0;
    const attachmentProblems = () => {
      const limits: string[] = [];
      if (overImageLimit > 0) limits.push(composerImageLimitMessage(overImageLimit));
      if (overImageBytes > 0) limits.push(composerImageTotalLimitMessage(overImageBytes));
      if (overAttachmentLimit > 0) limits.push(composerAttachmentLimitMessage(overAttachmentLimit));
      if (unsupportedFileCount > 0) {
        limits.push(
          `This server does not support file attachments. ${unsupportedFileCount} ${
            unsupportedFileCount === 1 ? "file was" : "files were"
          } not added.`,
        );
      }
      return composerAttachmentRejectionMessage({ limits, rejections });
    };
    for (const file of files) {
      const attachmentKind = classifyComposerAttachmentFile(file);
      const fileMimeType =
        attachmentKind === "file"
          ? (videoMimeType({ name: file.name, mimeType: file.type }) ??
            (file.type || "application/octet-stream"))
          : file.type;
      const matchingReattachMarker =
        attachmentKind === "file"
          ? reattachMarkers.find(
              (marker) =>
                !replacedReattachMarkerIds.has(marker.id) &&
                composerFileMatchesReattachMarker(marker, {
                  name: file.name || "file",
                  mimeType: fileMimeType,
                  sizeBytes: file.size,
                }),
            )
          : undefined;
      if (matchingReattachMarker) {
        replacedReattachMarkerIds.add(matchingReattachMarker.id);
      }
      if (!matchingReattachMarker && reservedCount >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
        overAttachmentLimit += 1;
        // Keep scanning: a later file in this batch can still replace a
        // needs-reattach marker without needing a free slot.
        continue;
      }
      if (attachmentKind === "image") {
        if (reservedImageCount >= PROVIDER_SEND_TURN_MAX_IMAGES) {
          overImageLimit += 1;
          continue;
        }
        acceptedImages.push(normalizeComposerImageFileMimeType(file));
        reservedImageCount += 1;
      } else {
        if (fileStagingLimit === null) {
          unsupportedFileCount += 1;
          continue;
        }
        if (file.size <= 0) {
          rejections.push({ name: file.name || "file", reason: "is empty or could not be read" });
          continue;
        }
        if (file.size > fileStagingLimit) {
          rejections.push({
            name: file.name || "file",
            reason: `is larger than the ${formatComposerAttachmentByteLimit(fileStagingLimit)} attachment limit`,
          });
          continue;
        }
        const attachmentFile =
          file.type === fileMimeType
            ? file
            : new File([file], file.name, { type: fileMimeType, lastModified: file.lastModified });
        const attachment: ComposerFileAttachment = {
          type: "file",
          id: randomUUID(),
          name: attachmentFile.name || "file",
          mimeType: fileMimeType,
          sizeBytes: attachmentFile.size,
          file: attachmentFile,
          ...(options?.source ? { source: options.source } : {}),
        };
        acceptedFiles.push(attachment);
        if (matchingReattachMarker) reattachFileIds.add(attachment.id);
      }
      if (!matchingReattachMarker) {
        reservedCount += 1;
      }
    }
    let insertedAny = false;
    if (acceptedFiles.length > 0) {
      const existingFileKeys = new Set(composerFilesRef.current.map(composerFileDedupKey));
      // Only files the draft actually took get a chip; a duplicate is deduped by the store
      // and a chip for it would point at nothing.
      const storedIds = new Set(addComposerFilesToDraft(acceptedFiles));
      const storedFiles = acceptedFiles.filter((file) => storedIds.has(file.id));
      const storedFileKeys = new Set(storedFiles.map(composerFileDedupKey));
      for (const file of acceptedFiles) {
        if (storedIds.has(file.id) || reattachFileIds.has(file.id)) continue;
        const key = composerFileDedupKey(file);
        if (existingFileKeys.has(key) || storedFileKeys.has(key)) {
          rejections.push({ name: file.name, reason: "is already attached" });
        } else {
          overAttachmentLimit += 1;
        }
      }
      if (storedFiles.length > 0) {
        insertedAny = insertAttachmentReferences(
          storedFiles.map(fileContextReference),
          options?.selection,
        );
      }
      if (options?.source?._tag === "pasted-text" && storedFiles.length > 0) {
        const attached = storedFiles[0]!;
        toastManager.add({
          type: "info",
          title: `Large paste attached as ${attached.name}`,
          description: `${formatAttachmentSize(attached.sizeBytes)} · Use ${
            isMacPlatform(navigator.platform) ? "⌘⇧V" : "Ctrl+Shift+V"
          } to keep a large paste inline.`,
          data: { hideCopyButton: true },
        });
      }
    }
    // A file the composer did not take is a note about this draft, not a failure of the
    // thread's provider: it goes in a toast, so the thread's error banner (titled
    // "Provider error", with Switch model) stays for real provider failures.
    const reportAttachmentProblems = (message: string) => {
      toastManager.add({ type: "warning", title: "Not attached", description: message });
    };
    const reportedProblems = attachmentProblems();
    if (reportedProblems !== null) {
      reportAttachmentProblems(reportedProblems);
    }
    if (acceptedImages.length === 0) return insertedAny;

    pendingDraftWork.begin(composerDraftTargetKey);
    pendingImageCompressionsRef.current.set(
      composerDraftTargetKey,
      pendingCount + acceptedImages.length,
    );
    try {
      const nextImages: ComposerImageAttachment[] = [];
      for (const file of acceptedImages) {
        // Images over the provider size or dimension limits are downscaled
        // to fit rather than refused; images already within them pass
        // through byte-for-byte.
        const compressed = await prepareImageForAttachment(file);
        if (!compressed.ok) {
          rejections.push({
            name: file.name || "image",
            reason:
              compressed.reason === "unreadable"
                ? "could not be read as an image"
                : "is too large to attach, even after compression",
          });
          continue;
        }
        // Its final size is known only now, so the message total is checked here.
        if (compressed.file.size > remainingImageBytes) {
          overImageBytes += 1;
          continue;
        }
        remainingImageBytes -= compressed.file.size;
        const attachmentFile = compressed.file;
        const previewUrl = URL.createObjectURL(attachmentFile);
        nextImages.push({
          type: "image",
          id: randomUUID(),
          name: attachmentFile.name || "image",
          mimeType: attachmentFile.type,
          sizeBytes: attachmentFile.size,
          previewUrl,
          file: attachmentFile,
        });
      }
      const existingImageKeys = new Set(composerImagesRef.current.map(composerImageDedupKey));
      const storedImageIds = new Set(
        nextImages.length === 1 && nextImages[0]
          ? addComposerImage(nextImages[0])
          : nextImages.length > 1
            ? addComposerImagesToDraft(nextImages)
            : [],
      );
      const storedImages = nextImages.filter((image) => storedImageIds.has(image.id));
      const storedImageKeys = new Set(storedImages.map(composerImageDedupKey));
      for (const image of nextImages) {
        if (storedImageIds.has(image.id)) continue;
        const key = composerImageDedupKey(image);
        if (existingImageKeys.has(key) || storedImageKeys.has(key)) {
          rejections.push({ name: image.name, reason: "is already attached" });
        } else {
          // The store refuses past either limit when two adds race.
          overImageLimit += 1;
        }
      }
      if (storedImages.length > 0 && imageAttachmentsGetChips) {
        insertedAny =
          insertAttachmentReferences(storedImages.map(imageContextReference)) || insertedAny;
      }
      // Re-report only when preparing the images found something new, and
      // then with the whole batch so the earlier problems stay visible.
      const problems = attachmentProblems();
      if (problems !== null && problems !== reportedProblems) {
        reportAttachmentProblems(problems);
      }
    } finally {
      pendingDraftWork.end(composerDraftTargetKey);
      const remaining =
        (pendingImageCompressionsRef.current.get(composerDraftTargetKey) ?? 0) -
        acceptedImages.length;
      if (remaining > 0) {
        pendingImageCompressionsRef.current.set(composerDraftTargetKey, remaining);
      } else {
        pendingImageCompressionsRef.current.delete(composerDraftTargetKey);
      }
    }
    return insertedAny;
  };

  /**
   * Chips for freshly attached files land at the caret; when the editor cannot take
   * input (approval, pending questions) they are appended so the file is never invisible.
   * Images skip this when they land with no prose and the editor takes input:
   * the shelf thumbnail is enough.
   */
  const insertAttachmentReferences = (
    references: ReadonlyArray<ComposerContextReference>,
    selection?: { start: number; end: number },
  ): boolean => {
    if (references.length === 0) return false;
    if (selection) {
      const edit = inlineContextReferenceReplacement(promptRef.current, selection, references);
      return applyPromptReplacement(edit.start, edit.end, edit.text);
    }
    const text = references.map(formatInlineContextReference).join(" ");
    const inserted = insertComposerText(`${text} `, "cursor", { ensureLeadingBoundary: true });
    if (!inserted) {
      setPrompt(ensureInlineContextReferences(promptRef.current, references));
    }
    return true;
  };

  const removeComposerImage = (imageId: string) => {
    const image = composerImagesRef.current.find((candidate) => candidate.id === imageId);
    const referenced = collectInlineContextIds(promptRef.current).includes(
      image ? imageContextReference(image).contextId : "",
    );
    if (!referenced) {
      removeComposerImageFromDraft(imageId);
      return;
    }
    const confirmation = requestConfirmDialog(
      `Remove ${image?.name ?? "this image"} from the message?\nIt is referenced in your text; removing it also removes every reference.`,
      { variant: "destructive" },
    );
    if (!confirmation) {
      removeComposerImageFromDraft(imageId);
      return;
    }
    void confirmation.then((confirmed) => {
      if (confirmed) removeComposerImageFromDraft(imageId);
    });
  };

  // ------------------------------------------------------------------
  // Callbacks: paste / drag
  // ------------------------------------------------------------------
  const foldPastedText = (
    plainText: string,
    bypassAutoAttachment: boolean,
    selectionOverride?: { start: number; end: number },
  ): boolean => {
    const questionCanAttach =
      pendingUserInputs.length === 0 ||
      (activePendingProgress?.activeQuestion?.allowCustomAnswer !== false &&
        !activePendingIsResponding);
    const hasAttachmentSlot = countReservedAttachments() < PROVIDER_SEND_TURN_MAX_ATTACHMENTS;
    const selection = selectionOverride ?? composerEditorRef.current?.readSelectionRange();
    const wouldExceedInputLimit = wouldTextPasteExceedLimit({
      valueLength: promptRef.current.length,
      selection: selection ?? { start: 0, end: 0 },
      textLength: plainText.length,
      maxLength: PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
    });
    const shouldFold =
      pastedTextDisposition({
        text: plainText,
        bypassAutoAttachment,
        wouldExceedInputLimit,
        canAttach: true,
      }) === "attachment";
    if (!shouldFold) {
      return false;
    }

    const canStageAttachment =
      Boolean(activeThreadId) &&
      !isRevertingCheckpointRef.current &&
      questionCanAttach &&
      hasAttachmentSlot;
    if (!canStageAttachment || fileStagingLimit === null) {
      if (!wouldExceedInputLimit) {
        return false;
      }
      toastManager.add({
        type: "error",
        title: "Pasted text is too large for this message",
        description: "Remove some text or an attachment, then paste again.",
        data: { hideCopyButton: true },
      });
      return true;
    }

    if (pastedTextFileNamesRef.current.targetKey !== composerDraftTargetKey) {
      pastedTextFileNamesRef.current = { targetKey: composerDraftTargetKey, names: new Set() };
    }
    const reservedNames = pastedTextFileNamesRef.current.names;
    for (const file of composerFilesRef.current) reservedNames.add(file.name);
    const foldedFileName = nextPastedTextFileName([...reservedNames]);
    reservedNames.add(foldedFileName);
    const foldedFile = new File([plainText], foldedFileName, {
      type: "text/plain;charset=utf-8",
    });
    if (foldedFile.size > fileStagingLimit) {
      reservedNames.delete(foldedFileName);
      if (!wouldExceedInputLimit) return false;
      toastManager.add({
        type: "error",
        title: "Pasted text is too large to attach",
        description: "Reduce the clipboard contents or save a smaller excerpt as a file.",
        data: { hideCopyButton: true },
      });
      return true;
    }

    void addComposerAttachments([foldedFile], {
      source: { _tag: "pasted-text" },
      ...(selection ? { selection } : {}),
    });
    return true;
  };

  const onComposerPaste = (event: React.ClipboardEvent<HTMLElement>) => {
    const files = Array.from(event.clipboardData.files);
    const plainText = event.clipboardData.getData("text/plain");
    const bypassAutoAttachment = Date.now() <= pasteAsTextShortcutUntilRef.current;
    pasteAsTextShortcutUntilRef.current = 0;
    // Claimable pastes go through even when agent questions are pending or the
    // composer is at its attachment limit: `addComposerAttachments` surfaces
    // those as a toast and a thread error. An early return here would swallow
    // the paste with no feedback.
    if (
      files.length > 0 &&
      activeThreadId &&
      shouldHandleComposerAttachmentPaste({ files, plainText })
    ) {
      event.preventDefault();
      event.stopPropagation();
      void addComposerAttachments(files, { skipImageInlineChip: bypassAutoAttachment });
      return;
    }

    // Copied Studio chips need the structured importer to bring their records and files along.
    if ((readPastedComposerContext(event.clipboardData)?.records.length ?? 0) > 0) return;
    if (!foldPastedText(plainText, bypassAutoAttachment)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
  };

  const insertComposerText = useCallback(
    (
      text: string,
      position: "cursor" | "end",
      options?: {
        ensureLeadingBoundary?: boolean;
        citationCommentAnchor?: AssistantCitationSourceAnchor;
        clipboardData?: DataTransfer;
      },
    ): boolean => {
      if (
        text.length === 0 ||
        isConnecting ||
        isComposerApprovalState ||
        projectSelectionRequired ||
        (options?.citationCommentAnchor && !composerEditorRef.current)
      ) {
        return false;
      }
      if (options?.clipboardData) {
        text = importPastedComposerText(options.clipboardData, importContextFragment);
      }
      const prompt = promptRef.current;
      const cursor = position === "cursor" ? readComposerSnapshot().expandedCursor : prompt.length;
      const needsLeadingSpace =
        (options?.ensureLeadingBoundary ?? false) &&
        cursor > 0 &&
        !/\s/.test(prompt[cursor - 1] ?? "");
      const rangeEnd = extendReplacementRangeForTrailingSpace(prompt, cursor, text);
      return applyPromptReplacement(
        cursor,
        rangeEnd,
        needsLeadingSpace ? ` ${text}` : text,
        options?.citationCommentAnchor
          ? {
              citationComment: {
                start: cursor + (needsLeadingSpace ? 1 : 0),
                sourceAnchor: options.citationCommentAnchor,
              },
              focusEditorAfterReplace: false,
            }
          : undefined,
      );
    },
    [
      applyPromptReplacement,
      isComposerApprovalState,
      isConnecting,
      projectSelectionRequired,
      promptRef,
      readComposerSnapshot,
      importContextFragment,
    ],
  );

  const insertComposerTextAtEnd = useCallback<ChatComposerHandle["insertTextAtEnd"]>(
    (text, options) => {
      const inserted = insertComposerText(text, "end", options);
      if (inserted && isComposerCollapsedMobile) {
        // The expanded editor is hidden at phone widths, so its scheduled
        // focus cannot expand the composer by itself. Reveal it before the
        // focus frame runs to preserve type-to-focus and external inserts.
        expandMobileComposer();
      }
      return inserted;
    },
    [expandMobileComposer, insertComposerText, isComposerCollapsedMobile],
  );

  // Context produced by other panels (diff comments, preview picks) asks the store to place
  // its chip; while this composer is mounted for the draft, that means the caret.
  const insertContextReferencesAtCaret = useCallback(
    (references: ReadonlyArray<ComposerContextReference>): boolean =>
      insertComposerText(`${references.map(formatInlineContextReference).join(" ")} `, "cursor", {
        ensureLeadingBoundary: true,
      }),
    [insertComposerText],
  );
  const setContextInsertionHandler = useComposerDraftStore(
    (store) => store.setContextInsertionHandler,
  );
  useEffect(() => {
    return setContextInsertionHandler(composerDraftTarget, insertContextReferencesAtCaret);
  }, [composerDraftTarget, insertContextReferencesAtCaret, setContextInsertionHandler]);

  // File-tree drags land as mentions. Handled in the capture phase so the
  // editor never sees the drop; the load-bearing rules (native stop, "move"
  // effect, no eager focus) live in makeComposerMentionDragHandlers.
  const composerMentionDragHandlers = makeComposerMentionDragHandlers({
    insertMentionAtEnd: (text) => insertComposerTextAtEnd(text, { ensureLeadingBoundary: true }),
    setDragActive: setIsDragOverComposer,
    onInsertRejected: () => {
      toastManager.add({
        type: "error",
        title: "Unable to add to chat",
        description: "The composer is busy; try again once it is ready.",
      });
    },
  });

  // Sidebar thread drops arrive as a DOM event on the form (see threadContextDrag.ts).
  useEffect(() => {
    const form = composerFormRef.current;
    if (!form) return;
    const onThreadDrop = (event: Event) => {
      const refs = (event as CustomEvent<ReadonlyArray<ScopedThreadRef>>).detail;
      if (refs.some((ref) => ref.environmentId !== environmentId)) {
        toastManager.add({
          type: "error",
          title: "Use threads from this environment",
          description: "The agent can only read threads on its own server.",
        });
        return;
      }
      const records = refs.flatMap((ref) => {
        const shell = readThreadShell(ref);
        return shell ? [threadContextRecord(ref, shell.title)] : [];
      });
      if (records.length > 0) addComposerDraftThreadContexts(composerDraftTarget, records);
    };
    form.addEventListener(THREAD_CONTEXT_DROP_EVENT, onThreadDrop);
    return () => form.removeEventListener(THREAD_CONTEXT_DROP_EVENT, onThreadDrop);
  }, [addComposerDraftThreadContexts, composerDraftTarget, environmentId]);

  const onComposerMentionDragLeaveCapture = (event: React.DragEvent<HTMLFormElement>) => {
    if (!dataTransferHasComposerMention(event.dataTransfer.types)) return;
    event.stopPropagation();
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
    setIsDragOverComposer(false);
  };

  // A cancelled drag (Escape) can end without a dragleave on the hovered
  // target, which would leave the drop highlight stuck. dragend always fires
  // on the in-page drag source and bubbles to window, so it is the reset of
  // last resort while the highlight is up.
  useEffect(() => {
    if (!isDragOverComposer) return;
    const onWindowDragEnd = () => {
      setIsDragOverComposer(false);
    };
    window.addEventListener("dragend", onWindowDragEnd);
    return () => window.removeEventListener("dragend", onWindowDragEnd);
  }, [isDragOverComposer]);
  const handleInterruptPrimaryAction = useCallback(() => {
    void onInterrupt();
  }, [onInterrupt]);
  const handleImplementPlanInNewThreadPrimaryAction = useCallback(() => {
    void onImplementPlanInNewThread();
  }, [onImplementPlanInNewThread]);
  // The phone composer collapses when the editor loses focus. Desktop only
  // rests on a timeline scroll, so losing focus there changes nothing.
  const scheduleComposerCollapseCheck = useCallback(() => {
    if (!isMobileViewport || mobileComposerExpandInFlightRef.current) {
      return;
    }
    if (composerBlurFrameRef.current !== null) {
      window.cancelAnimationFrame(composerBlurFrameRef.current);
    }
    composerBlurFrameRef.current = window.requestAnimationFrame(() => {
      composerBlurFrameRef.current = null;
      if (mobileComposerExpandInFlightRef.current) {
        return;
      }
      const composerSurface = composerSurfaceRef.current;
      const composerForm = composerFormRef.current;
      const activeElement = document.activeElement;
      if (isInsideRestingComposerControlScope(activeElement)) {
        return;
      }
      if (
        activeElement instanceof Node &&
        ((composerSurface && composerSurface.contains(activeElement)) ||
          (composerForm && composerForm.contains(activeElement)))
      ) {
        return;
      }
      setIsComposerFocused(false);
    });
  }, [isMobileViewport, setIsComposerFocused]);

  useEffect(() => {
    return () => {
      if (composerBlurFrameRef.current !== null) {
        window.cancelAnimationFrame(composerBlurFrameRef.current);
      }
      if (mobileComposerExpandFrameRef.current !== null) {
        window.cancelAnimationFrame(mobileComposerExpandFrameRef.current);
      }
      if (mobileComposerExpandReleaseFrameRef.current !== null) {
        window.cancelAnimationFrame(mobileComposerExpandReleaseFrameRef.current);
      }
    };
  }, []);

  // ------------------------------------------------------------------
  // Imperative handle
  // ------------------------------------------------------------------
  const openModelPicker = useCallback(() => {
    if (composerControlsHidden) {
      if (composerBlurFrameRef.current !== null) {
        window.cancelAnimationFrame(composerBlurFrameRef.current);
        composerBlurFrameRef.current = null;
      }
      setIsComposerScrollCollapsed(false);
      setIsComposerFocused(true);
    }
    setIsComposerModelPickerOpen(true);
  }, [composerControlsHidden, setIsComposerFocused, setIsComposerScrollCollapsed]);

  useImperativeHandle(
    composerRef,
    () => ({
      focusAtEnd: () => {
        composerEditorRef.current?.focusAtEnd();
      },
      takeFocus: () => composerEditorRef.current?.takeFocus() === true,
      focusAt: (cursor: number) => {
        composerEditorRef.current?.focusAt(cursor);
      },
      restoreAfterTimelineReachedEnd,
      collapseForTimelineScrollKey: (key) => {
        const scrollNode = getTimelineScrollableNode();
        if (
          composerScrollCollapseEligibleRef.current &&
          scrollNode &&
          shouldCollapseComposerForScrollKey({
            key,
            scrollTop: scrollNode.scrollTop,
            scrollHeight: scrollNode.scrollHeight,
            clientHeight: scrollNode.clientHeight,
            isAtLogicalEnd: isTimelineAtLogicalEnd(),
          })
        ) {
          setIsComposerScrollCollapsed(true);
        }
      },
      addDroppedFiles: (files: File[]) => {
        void addComposerAttachments(files).then((inserted) => {
          if (!inserted) focusComposer();
        });
      },
      addDroppedFolders: (folders: File[]) => {
        const target = folderDropTarget({
          localEnvironmentDisabled: isLocalEnvironmentDisabled(),
          environmentId,
          primaryEnvironmentId,
        });
        if (target === "remote") {
          toastManager.add({
            type: "error",
            title: "Folders can't be dropped into remote environments",
          });
          return;
        }
        for (const folder of folders) {
          const path = resolveDroppedFolderPath(folder, window.desktopBridge?.getPathForFile);
          if (path === null) {
            toastManager.add({
              type: "error",
              title: `Couldn't get the path of "${folder.name}"`,
              description: "Type the folder path with @ instead.",
            });
            continue;
          }
          insertComposerTextAtEnd(`${serializeComposerFileLink(path)} `, {
            ensureLeadingBoundary: true,
          });
        }
        focusComposer();
      },
      hasPendingAttachments: () =>
        (pendingImageCompressionsRef.current.get(composerDraftTargetKey) ?? 0) > 0,
      insertTextAtEnd: insertComposerTextAtEnd,
      pasteTextAtEnd: (text: string, options) => {
        const bypassAutoAttachment =
          options?.bypassAutoAttachment === true ||
          Date.now() <= pasteAsTextShortcutUntilRef.current;
        pasteAsTextShortcutUntilRef.current = 0;
        const promptLength = promptRef.current.length;
        if (
          !foldPastedText(text, bypassAutoAttachment, {
            start: promptLength,
            end: promptLength,
          })
        ) {
          return false;
        }
        focusComposer();
        return true;
      },
      citeAssistantText: (citation, sourceAnchor) =>
        insertComposerText(
          formatAssistantCitationForComposer(citation, citation.comment),
          "cursor",
          { ensureLeadingBoundary: true, citationCommentAnchor: sourceAnchor },
        ),
      openModelPicker,
      toggleModelPicker: () => {
        if (isComposerModelPickerOpen) {
          setIsComposerModelPickerOpen(false);
        } else {
          openModelPicker();
        }
      },
      openControl: (command) => {
        if (composerBlurFrameRef.current !== null) {
          window.cancelAnimationFrame(composerBlurFrameRef.current);
          composerBlurFrameRef.current = null;
        }
        flushSync(() => {
          setIsComposerScrollCollapsed(false);
          setIsComposerFocused(true);
        });
        const shell = composerFormRef.current?.closest('[data-slot="composer-shell"]');
        const trigger = Array.from(
          shell?.querySelectorAll<HTMLButtonElement>(
            `button[data-composer-shortcut~="${command}"]:not(:disabled)`,
          ) ?? [],
        ).find(
          (element) =>
            !element.closest("[inert]") && element.checkVisibility({ visibilityProperty: true }),
        );
        if (!trigger) return;
        trigger.focus({ preventScroll: true });
        trigger.click();
      },
      compactContext: compactThreadContext,
      isModelPickerOpen: () => isComposerModelPickerOpen,
      isCaretAtStart: () => {
        const range = composerEditorRef.current?.readSelectionRange();
        return range !== undefined && range.start === 0 && range.end === 0;
      },
      readSnapshot: () => {
        return readComposerSnapshot();
      },
      resetCursorState: (options?: {
        cursor?: number;
        prompt?: string;
        detectTrigger?: boolean;
      }) => {
        const promptForState = options?.prompt ?? promptRef.current;
        const cursor = clampCollapsedComposerCursor(promptForState, options?.cursor ?? 0);
        setComposerHighlightedItemId(null);
        setComposerCursor(cursor);
        resetComposerTrigger(
          options?.detectTrigger
            ? detectComposerTrigger(
                promptForState,
                expandCollapsedComposerCursor(promptForState, cursor),
              )
            : null,
        );
      },
      addTerminalContext: (selection: TerminalContextSelection) => {
        if (!activeThread || isChoiceOnlyPendingQuestion) return;
        const snapshot = readComposerSnapshot();
        const context = {
          id: randomUUID(),
          threadId: activeThread.id,
          createdAt: new Date().toISOString(),
          ...selection,
        };
        const insertion = insertInlineContextReference(
          snapshot.value,
          snapshot.expandedCursor,
          terminalContextReference(context),
        );
        const nextCollapsedCursor = collapseExpandedComposerCursor(
          insertion.prompt,
          insertion.cursor,
        );
        const inserted = insertComposerDraftTerminalContext(
          composerDraftTarget,
          insertion.prompt,
          context,
          composerTerminalContexts.length,
        );
        if (!inserted) return;
        promptRef.current = insertion.prompt;
        setComposerCursor(nextCollapsedCursor);
        setComposerTrigger(detectComposerTrigger(insertion.prompt, insertion.cursor));
        window.requestAnimationFrame(() => {
          composerEditorRef.current?.focusAt(nextCollapsedCursor);
        });
      },
      getSendContext: () => ({
        prompt: promptRef.current,
        images: composerImagesRef.current,
        files: composerFilesRef.current,
        terminalContexts: composerTerminalContextsRef.current,
        previewAnnotations: composerPreviewAnnotations,
        reviewComments: composerReviewComments,
        threadContexts: composerThreadContexts,
        selectedPromptEffort,
        selectedModelOptionsForDispatch,
        selectedModelSelection,
        multipleModelSelections:
          routeKind === "draft" && multipleModelSelections !== null
            ? multipleModelSelections.map((selection) =>
                selection.instanceId === selectedModelSelection.instanceId &&
                selection.model === selectedModelSelection.model
                  ? selectedModelSelection
                  : selection,
              )
            : null,
        providerAvailable:
          multipleModelSelections !== null ||
          (!noProviderAvailable && providerSendBlockReason === null),
        selectedProvider,
        selectedModel,
        selectedProviderModels,
        interactionMode,
        interactionModeEnabled: planModeUiEnabled,
      }),
      setMultipleModelSelections,
      rejectCreditSubmission: (message: string) => {
        providerInputRejectedRef.current = true;
        setProviderInputSubmissionError(message);
      },
      validateProviderInput: (providerInput: string) => {
        const validationMessage = getComposerSubmissionValidationMessage({
          prompt: promptRef.current,
          providerInput,
          submissionTarget: "provider-turn",
        });
        providerInputRejectedRef.current = validationMessage !== null;
        setProviderInputSubmissionError(validationMessage);
        return validationMessage === null;
      },
      resolveLeadingSkillCommand: (text: string) =>
        resolveLeadingSkillCommand(text, selectedProviderStatus, gitCwd),
    }),
    [
      activeThread,
      addComposerAttachments,
      foldPastedText,
      composerDraftTarget,
      composerCursor,
      composerTerminalContexts,
      insertComposerDraftTerminalContext,
      insertComposerText,
      insertComposerTextAtEnd,
      promptRef,
      composerImagesRef,
      composerFilesRef,
      composerTerminalContextsRef,
      composerPreviewAnnotations,
      composerReviewComments,
      focusComposer,
      environmentId,
      primaryEnvironmentId,
      isConnecting,
      isComposerApprovalState,
      isChoiceOnlyPendingQuestion,
      pendingUserInputs.length,
      projectSelectionRequired,
      applyPromptReplacement,
      isComposerModelPickerOpen,
      openModelPicker,
      readComposerSnapshot,
      resetComposerTrigger,
      setComposerTrigger,
      selectedModel,
      selectedModelOptionsForDispatch,
      selectedModelSelection,
      multipleModelSelections,
      setMultipleModelSelections,
      routeKind,
      noProviderAvailable,
      providerSendBlockReason,
      selectedPromptEffort,
      selectedProvider,
      selectedProviderModels,
      selectedProviderStatus,
      gitCwd,
      interactionMode,
      planModeUiEnabled,
      compactThreadContext,
      restoreAfterTimelineReachedEnd,
      getTimelineScrollableNode,
      isTimelineAtLogicalEnd,
      setIsComposerScrollCollapsed,
    ],
  );

  // Render
  // ------------------------------------------------------------------
  return (
    <form
      ref={composerFormRef}
      onSubmit={(event) => submitComposer(event, undefined, undefined, true)}
      onPointerDownCapture={(event) => {
        const target = event.target;
        if (isInsideRestingComposerControlScope(target)) return;
        if (isInsideCollapsedComposerControls(target)) return;
        if (!(target instanceof Element)) return;
        const isInteractive = Boolean(
          target.closest('button, a, input, select, [role="button"], [role="menuitem"]'),
        );
        if (isInteractive) return;

        setIsComposerScrollCollapsed(false);
        if (isComposerResting && !target.closest('[data-testid="composer-editor"]')) {
          // Clicking resting-surface padding would otherwise blur the editor.
          // Treat that padding like the editor without stealing native caret
          // placement from text.
          event.preventDefault();
          setIsComposerFocused(true);
          scheduleComposerFocus();
        }
      }}
      onFocusCapture={(event) => {
        const activeElement = event.target;
        if (composerControlsCollapsed && isInsideRestingComposerControlScope(activeElement)) {
          return;
        }
        if (isInsideCollapsedComposerControls(activeElement)) {
          return;
        }
        // Focus returning from another window or tab lands on the element
        // that already held it, which is not a request to expand a
        // scroll-collapsed composer.
        if (!windowRefocusInFlightRef.current) {
          setIsComposerScrollCollapsed(false);
        }
        if (composerBlurFrameRef.current !== null) {
          window.cancelAnimationFrame(composerBlurFrameRef.current);
          composerBlurFrameRef.current = null;
        }
        setIsComposerFocused(true);
      }}
      onBlurCapture={() => {
        scheduleComposerCollapseCheck();
      }}
      onDragEnterCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        composerMentionDragHandlers.onDragEnter(event);
      }}
      onDragOverCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        composerMentionDragHandlers.onDragOver(event);
      }}
      onDragLeaveCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        onComposerMentionDragLeaveCapture(event);
      }}
      onDropCapture={(event) => {
        if (isInsideRestingComposerControlScope(event.target)) return;
        composerMentionDragHandlers.onDrop(event);
      }}
      className="mx-auto w-full min-w-0 max-w-(--chat-content-max-width)"
      data-chat-composer-form="true"
      {...threadContextDropTargetProps()}
    >
      {!pendingRequestOnly && composerControlsCollapsed && restingControlsHost
        ? createPortal(
            <div
              ref={attachRestingComposerControls}
              data-chat-composer-resting-controls="true"
              aria-hidden={restingControlsVisible ? undefined : true}
              inert={restingControlsVisible ? undefined : true}
              className={cn(
                "relative flex w-max min-w-0 max-w-full items-center gap-1 font-normal text-muted-foreground [&_button]:text-xs!",
                !restingControlsVisible && "invisible",
              )}
            >
              {composerControls}
            </div>,
            restingControlsHost,
          )
        : null}
      {!pendingRequestOnly &&
      composerNotice({
        accessRecommended: accessRecommendation !== null,
        specweaveOffered: props.specweaveOffer != null,
      }) === "specweave"
        ? props.specweaveOffer
        : null}
      {props.accessRequestCard ? (
        <div data-chat-composer-access-request="true" className="mb-3 min-w-0">
          {props.accessRequestCard}
        </div>
      ) : null}
      {!pendingRequestOnly ? <VoiceDictationBar dictation={dictation} /> : null}
      {!pendingRequestOnly && addingOpenModel ? (
        <AddOpenModelDialog open environmentId={environmentId} onOpenChange={setAddingOpenModel} />
      ) : null}
      {/* Outside the resting toolbar: the shortcut can ask for consent while it rests. */}
      {!pendingRequestOnly && dictation.available ? (
        <VoiceConsentDialog
          open={dictation.consentOpen}
          setupBytes={dictation.setupBytes}
          onCancel={dictation.cancelConsent}
          onAllow={dictation.allow}
          allowLabel={tx("Allow and dictate")}
        />
      ) : null}
      <ComposerBanner.Dock>
        <ComposerBanner.Column>
          {!pendingRequestOnly ? (
            <ComposerBannerStack
              key={activeThreadId}
              className="relative z-0"
              items={bannerStackItems}
              attachedAbove={props.queuedRunsControl}
            />
          ) : null}
          {!pendingRequestOnly && !activityStackItem && (shownSyncPhase || inlineTasksBadge) ? (
            <ComposerBanner.Attachment>
              <ComposerBanner.Root data-chat-composer-activity-strip="true">
                {shownSyncPhase ? <ComposerActivityRow phase={shownSyncPhase} /> : inlineTasksBadge}
              </ComposerBanner.Root>
            </ComposerBanner.Attachment>
          ) : null}
          {showComposerTopDrawer && (!isTasksDrawerOpen || hasBlockingComposerTopDrawer) ? (
            <ComposerBanner.Attachment>
              <ComposerBanner.Root
                data-chat-composer-top-drawer="true"
                variant={activePendingApproval ? "warning" : "info"}
                density={activePendingApproval ? "spacious" : "default"}
              >
                {activePendingApproval ? (
                  <ComposerBanner.Row
                    layout="approval"
                    data-chat-composer-collapsed-controls="true"
                  >
                    <ComposerBanner.Icon>
                      <ShieldIcon />
                    </ComposerBanner.Icon>
                    <ComposerBanner.Content>
                      <ComposerPendingApprovalPanel
                        approval={activePendingApproval}
                        pendingCount={pendingApprovals.length}
                        machine={actionMachine}
                        onRespond={onRespondToApproval}
                        disabled={!canOperateThread}
                        isResponding={respondingRequestIds.includes(
                          activePendingApproval.requestId,
                        )}
                      />
                    </ComposerBanner.Content>
                    <ComposerBanner.Actions
                      hidden={isMcpElicitationCardApproval(activePendingApproval)}
                    >
                      <ComposerPendingApprovalActions
                        requestId={activePendingApproval.requestId}
                        disabled={!canOperateThread}
                        isResponding={respondingRequestIds.includes(
                          activePendingApproval.requestId,
                        )}
                        options={activePendingApproval.options}
                        canRespond={activePendingApproval.responseCapability === "live"}
                        onRespondToApproval={onRespondToApproval}
                        {...(canSwitchApprovalToFullAccess
                          ? { onSwitchToFullAccess: () => handleRuntimeModeChange("full-access") }
                          : {})}
                      />
                    </ComposerBanner.Actions>
                  </ComposerBanner.Row>
                ) : (pendingRequestOnly || !isComposerCollapsedMobile) &&
                  pendingUserInputs.length > 0 ? (
                  <ComposerPendingUserInputPanel
                    pendingUserInputs={pendingUserInputs}
                    disabled={!canOperateThread}
                    respondingRequestIds={respondingQuestions}
                    answers={activePendingDraftAnswers}
                    questionIndex={activePendingQuestionIndex}
                    onToggleOption={onSelectActivePendingUserInputOption}
                    onAdvance={onAdvanceActivePendingUserInput}
                    onPrevious={onPreviousActivePendingUserInputQuestion}
                    onDismiss={dismissQuestion}
                    onReplyInChat={pendingRequestOnly ? undefined : replyToPendingQuestionInChat}
                    askedBy={pendingQuestionAsker}
                    machine={actionMachine}
                    renderText={renderPendingQuestionText}
                    collapseKey={pendingQuestionCollapseKey}
                  />
                ) : !pendingRequestOnly &&
                  !isComposerCollapsedMobile &&
                  showPlanFollowUpPrompt &&
                  activeProposedPlan ? (
                  <ComposerPlanFollowUpBanner
                    key={activeProposedPlan.id}
                    planTitle={proposedPlanTitle(activeProposedPlan.planMarkdown) ?? null}
                  />
                ) : !pendingRequestOnly &&
                  isComposerCollapsedMobile &&
                  pendingUserInputs.length > 0 ? (
                  <div data-chat-composer-collapsed-controls="true">
                    <ComposerPendingUserInputPanel
                      pendingUserInputs={pendingUserInputs}
                      disabled={!canOperateThread}
                      respondingRequestIds={respondingQuestions}
                      answers={activePendingDraftAnswers}
                      questionIndex={activePendingQuestionIndex}
                      onToggleOption={onSelectActivePendingUserInputOption}
                      onAdvance={onAdvanceActivePendingUserInput}
                      onPrevious={onPreviousActivePendingUserInputQuestion}
                      onDismiss={dismissQuestion}
                      onReplyInChat={replyToPendingQuestionInChat}
                      askedBy={pendingQuestionAsker}
                      machine={actionMachine}
                      renderText={renderPendingQuestionText}
                      collapseKey={pendingQuestionCollapseKey}
                    />
                    {!isChoiceOnlyPendingQuestion ? (
                      // Multi-select steps live in the card's own footer above.
                      <ComposerBanner.Body>
                        <div
                          data-chat-composer-mobile-pending-compact="true"
                          className="flex min-w-0 items-center gap-2 rounded-lg border border-border/55 bg-background/55 transition-colors hover:bg-background/80"
                        >
                          <button
                            type="button"
                            className={cn(
                              "min-w-0 flex-1 truncate bg-transparent px-3 py-2 text-left text-sm",
                              activePendingProgress?.customAnswer
                                ? "text-foreground"
                                : "text-placeholder",
                            )}
                            onPointerDown={(event) => event.preventDefault()}
                            onClick={expandMobileComposer}
                            aria-label={tx("Write custom answer")}
                          >
                            {activePendingProgress?.customAnswer || tx("Write custom answer")}
                          </button>
                        </div>
                      </ComposerBanner.Body>
                    ) : null}
                  </div>
                ) : null}
              </ComposerBanner.Root>
            </ComposerBanner.Attachment>
          ) : null}
          {props.answerProblem ? (
            // Why the answer was not sent, against the box that still holds it.
            <ComposerBanner.Attachment>
              <ComposerBanner.Root variant="error" data-chat-composer-answer-problem="true">
                <ComposerBanner.Row>
                  <ComposerBanner.Icon>
                    <CircleAlertIcon />
                  </ComposerBanner.Icon>
                  <ComposerBanner.Content role="alert">
                    {props.answerProblem}
                  </ComposerBanner.Content>
                  {props.onDismissAnswerProblem ? (
                    <ComposerBanner.Actions>
                      <ComposerBanner.Dismiss
                        aria-label={tx("Dismiss this error")}
                        onClick={() => {
                          props.onDismissAnswerProblem?.();
                          // The button goes with the banner: keep focus on the kept draft.
                          focusComposer();
                        }}
                      />
                    </ComposerBanner.Actions>
                  ) : null}
                </ComposerBanner.Row>
              </ComposerBanner.Root>
            </ComposerBanner.Attachment>
          ) : null}
          {!pendingRequestOnly &&
          !activityStackItem &&
          isTasksDrawerOpen &&
          !hasBlockingComposerTopDrawer &&
          activeTasksProgress &&
          activeTaskSteps ? (
            <ComposerTasksDrawer
              onCollapse={toggleTasksDrawer}
              progress={activeTasksProgress}
              steps={activeTaskSteps}
            />
          ) : null}
          {!pendingRequestOnly && showTasksTab ? (
            <ComposerBanner.Attachment>
              <ComposerTasksBadge
                expanded={false}
                onToggle={toggleTasksDrawer}
                progress={activeTasksProgress}
                steps={activeTaskSteps}
              />
            </ComposerBanner.Attachment>
          ) : null}
        </ComposerBanner.Column>
        {!pendingRequestOnly && !isComposerApprovalState ? (
          <ComposerStashBadge
            count={stashQueue.length}
            menuOpen={isStashMenuOpen}
            pulseKey={stashPulse.key}
            pulsing={stashPulse.active}
            onToggleMenu={toggleStashMenu}
          />
        ) : null}
      </ComposerBanner.Dock>
      {!pendingRequestOnly ? (
        <div className="relative">
          <ComposerSurface.Main
            ref={composerMainSurfaceRef}
            data-inline-resting-controls={restingControlsHost === null ? "true" : undefined}
            data-model-only-strip={
              restingControlsHost?.closest("[data-composer-model-strip]") ? "true" : undefined
            }
            className={composerProviderState.composerFrameClassName}
          >
            <div
              ref={composerSurfaceRef}
              data-chat-composer-surface="true"
              data-chat-composer-mobile-collapsed={isComposerCollapsedMobile ? "true" : "false"}
              className={cn(
                "rounded-3xl transition-[background-color] duration-200",
                "in-data-[thread-context-over]:bg-accent/45 in-data-[thread-context-over]:ring-1 in-data-[thread-context-over]:ring-primary/70",
                isDragOverComposer ? "bg-accent/45 ring-1 ring-primary/70" : null,
                projectSelectionRequired ? "opacity-75" : null,
                composerProviderState.composerSurfaceClassName,
              )}
            >
              <ComposerModelIntent
                state={chipModel.state}
                routed={
                  routesProjectMessage ||
                  !isServerThread ||
                  multipleModelSelections !== null ||
                  selectedProviderUnavailable ||
                  isComposerApprovalState ||
                  isComposerCollapsedMobile ||
                  activePendingProgress !== null
                }
              />
              {showCollapsedMobilePromptRow ? (
                <div className="flex items-center justify-between gap-2 px-3 py-2">
                  <button
                    type="button"
                    data-chat-composer-transition-prompt="true"
                    className={cn(
                      "min-w-0 flex-1 truncate bg-transparent p-0 text-left text-sm focus:outline-none",
                      (activePendingProgress ? activePendingProgress.customAnswer : prompt.trim())
                        ? "text-foreground"
                        : "text-placeholder",
                    )}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={isChoiceOnlyPendingQuestion ? undefined : expandMobileComposer}
                    disabled={isChoiceOnlyPendingQuestion}
                    aria-label={tx("Expand composer")}
                  >
                    {activePendingProgress
                      ? isChoiceOnlyPendingQuestion
                        ? tx("Choose an option above")
                        : activePendingProgress.customAnswer ||
                          tx("Type your own answer, or leave this blank to use the selected option")
                      : prompt.trim() ||
                        (routesProjectMessage
                          ? tx("Message the project coordinator…")
                          : showProviderUnavailable
                            ? tx("Enable a provider in Settings")
                            : tx("Ask anything..."))}
                  </button>
                  {collapsedComposerImagePreviews}
                  <button
                    type="button"
                    data-chat-composer-transition-actions="true"
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-full bg-message-action text-message-action-foreground hover:bg-message-action-hover disabled:opacity-(--disabled-opacity)",
                      explicitCreditOffer !== null && "w-auto gap-1.5 px-3 text-xs",
                      foldedSend.className,
                    )}
                    disabled={collapsedComposerPrimaryActionDisabled}
                    aria-label={foldedSend.label}
                    {...foldedSend.attributes}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (showResumeAction) onResume();
                      else submitComposer(event, undefined, undefined, true);
                    }}
                  >
                    {showResumeAction ? (
                      <PlayIcon className="size-4 fill-current" aria-hidden="true" />
                    ) : (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M8 3L8 13M8 3L4 7M8 3L12 7"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}
                    {explicitCreditOffer !== null ? <span>{tx("Send with credits")}</span> : null}
                  </button>
                </div>
              ) : null}

              <div
                ref={setComposerMenuAnchor}
                data-chat-composer-body="true"
                className={cn(
                  "relative px-3 pb-2 sm:px-4",
                  "pt-3.5 sm:pt-4",
                  isComposerApprovalState && "pb-3 sm:pb-4",
                  isComposerCollapsedMobile && "hidden",
                  isComposerResting && "py-2 sm:py-2",
                )}
              >
                {isStashMenuOpen && !composerMenuOpen && !isComposerApprovalState && (
                  <ComposerCommandMenuLayer anchor={composerMenuAnchor}>
                    <ComposerStashMenu
                      entries={stashQueue}
                      stashShortcutLabel={shortcutLabelForCommand(keybindings, "composer.stash", {
                        context: {
                          terminalFocus: false,
                          terminalOpen,
                          modelPickerOpen: false,
                        },
                      })}
                      onRestore={restoreStashEntry}
                      onDelete={deleteStashEntry}
                      onClose={() => setIsStashMenuOpen(false)}
                    />
                  </ComposerCommandMenuLayer>
                )}

                <div role="status" aria-atomic="true" className="sr-only">
                  {composerSuggestionsVisible && composerMenuItems.length === 0
                    ? isComposerMenuLoading
                      ? composerTriggerKind === "pull-request"
                        ? tx("Finding pull request...")
                        : tx("Searching workspace files...")
                      : composerMenuEmptyState
                    : ""}
                </div>
                {composerSuggestionsVisible && (
                  <ComposerCommandMenuLayer anchor={composerMenuAnchor}>
                    <ComposerCommandMenu
                      listId={composerSuggestionListId}
                      items={composerMenuItems}
                      resolvedTheme={resolvedTheme}
                      isLoading={isComposerMenuLoading}
                      triggerKind={composerTriggerKind}
                      emptyStateText={composerMenuEmptyState}
                      activeItemId={activeComposerMenuItem?.id ?? null}
                      onHighlightedItemChange={onComposerMenuItemHighlighted}
                      onSelect={onSelectComposerItem}
                    />
                  </ComposerCommandMenuLayer>
                )}

                {!isComposerCollapsedMobile &&
                  !isComposerApprovalState &&
                  pendingUserInputs.length === 0 &&
                  editingQueuedAttachments !== null &&
                  editingQueuedAttachments.length > 0 && (
                    <div className="mb-3 flex flex-wrap gap-2">
                      {editingQueuedAttachments.map(({ attachment, url }) => (
                        <div
                          key={attachment.id}
                          className="relative h-16 w-16 overflow-hidden rounded-lg border border-border/80 bg-background"
                        >
                          {attachment.type === "image" && url ? (
                            <img
                              src={url}
                              alt={attachment.name}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center px-1 text-center text-3xs text-secondary-label">
                              {attachment.name}
                            </div>
                          )}
                          <Button
                            variant="media-close"
                            size="icon-xs"
                            className="absolute right-1 top-1"
                            onClick={() => onRemoveEditingQueuedAttachment(attachment.id)}
                            aria-label={`Remove ${attachment.name}`}
                          >
                            <XIcon />
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}

                {!isComposerCollapsedMobile &&
                  !isComposerApprovalState &&
                  (uncommittedSnapShotIds.length > 0 ||
                    composerVideos.length > 0 ||
                    expandedComposerImages.length > 0) && (
                    <div
                      className={cn(
                        "mb-3 flex max-w-full gap-2",
                        pendingSnapShotIds.length > 0 ||
                          expandedComposerImages.some((image) => image.source?.kind === "snap-shot")
                          ? "snap-x snap-proximity overflow-x-auto overscroll-x-contain pb-1 scrollbar-thumb-foreground/18 scrollbar-track-transparent [scrollbar-width:thin] [&::-webkit-scrollbar]:h-2.5 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:border-3 [&::-webkit-scrollbar-thumb]:border-transparent [&::-webkit-scrollbar-thumb]:bg-foreground/18 [&::-webkit-scrollbar-thumb]:bg-clip-content [&::-webkit-scrollbar-thumb:hover]:bg-foreground/28 [&::-webkit-scrollbar-track]:mx-1 [&::-webkit-scrollbar-track]:bg-transparent"
                          : "flex-wrap",
                      )}
                    >
                      {expandedComposerImages
                        .map((image) => {
                          const upload = supportsAttachmentUploads
                            ? uploadsByImageId[image.id]
                            : undefined;
                          const snapShotAnimationPending =
                            image.source?.kind === "snap-shot" &&
                            pendingSnapShotIdSet.has(image.id);
                          const snapShotArrival =
                            image.source?.kind === "snap-shot" &&
                            shouldAnimateSnapShotArrival(image.source.capturedAt);
                          return (
                            <SnapShotAttachmentFrame
                              key={image.id}
                              data-chat-composer-expanded-image="true"
                              aria-hidden={snapShotAnimationPending || undefined}
                              inert={snapShotAnimationPending || undefined}
                              arrival={snapShotArrival}
                              animateArrival={
                                settings.snapShotAnimations &&
                                !snapShotAnimationPending &&
                                snapShotArrival
                              }
                              animationId={snapShotAnimationPending ? image.id : undefined}
                              animationSource={snapShotAnimationPending ? image.source : undefined}
                              className={cn(
                                "group/attachment shrink-0 snap-start bg-background",
                                image.source?.kind === "snap-shot"
                                  ? SNAP_SHOT_ATTACHMENT_FRAME_CLASS
                                  : "relative h-16 w-16 overflow-hidden rounded-lg border border-border/80",
                                snapShotAnimationPending && "invisible",
                              )}
                            >
                              {image.previewUrl ? (
                                <button
                                  type="button"
                                  className="h-full w-full cursor-zoom-in"
                                  aria-label={`Preview ${image.name}`}
                                  onClick={() => {
                                    const preview = buildExpandedImagePreview(
                                      composerImages,
                                      image.id,
                                    );
                                    if (!preview) return;
                                    onExpandImage(preview);
                                  }}
                                >
                                  <ComposerImageThumbnail
                                    file={image.file}
                                    alt={image.name}
                                    className="h-full w-full object-cover"
                                    fallback={
                                      <span className="flex h-full items-center justify-center px-1 text-3xs text-secondary-label">
                                        {image.name}
                                      </span>
                                    }
                                  />
                                </button>
                              ) : (
                                <div className="flex h-full w-full items-center justify-center px-1 text-center text-3xs text-secondary-label">
                                  {image.name}
                                </div>
                              )}
                              {image.source?.kind === "snap-shot" ? (
                                <SnapShotAttachmentDetails
                                  source={image.source}
                                  className={cn(
                                    upload?.status === "uploading" && "bottom-4",
                                    upload?.status === "failed" && "bottom-8",
                                  )}
                                />
                              ) : null}
                              {nonPersistedComposerImageIdSet.has(image.id) && (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <span
                                        role="img"
                                        aria-label={tx("Draft attachment may not persist")}
                                        className="absolute left-1 top-1 inline-flex items-center justify-center rounded bg-background/85 p-0.5 text-warning-foreground"
                                      >
                                        <CircleAlertIcon className="size-3" />
                                      </span>
                                    }
                                  />
                                  <TooltipPopup side="top">
                                    {tx(
                                      "Draft attachment could not be saved locally and may be lost on navigation.",
                                    )}
                                  </TooltipPopup>
                                </Tooltip>
                              )}
                              {upload?.status === "uploading" && (
                                <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 px-1 text-center text-3xs text-foreground">
                                  {formatAttachmentUploadProgress(upload.progress)}
                                </span>
                              )}
                              {upload?.status === "failed" && (
                                <Tooltip>
                                  <TooltipTrigger
                                    render={
                                      <Button
                                        variant="overlay"
                                        size="icon-xs"
                                        className="absolute bottom-1 left-1"
                                        onClick={() =>
                                          retryAttachmentUpload({
                                            environmentId,
                                            image,
                                            draftTarget: composerDraftTarget,
                                          })
                                        }
                                        disabled={!canOperateThread}
                                        aria-label={`Retry upload for ${image.name}`}
                                      />
                                    }
                                  >
                                    <RefreshIcon />
                                  </TooltipTrigger>
                                  <TooltipPopup side="top">{upload.reason}</TooltipPopup>
                                </Tooltip>
                              )}
                              {/* Snap-shot frames reveal their remove button on hover or focus. */}
                              <span
                                className={cn(
                                  "absolute right-1 top-1 flex",
                                  image.source?.kind === "snap-shot" &&
                                    "opacity-0 transition-opacity pointer-coarse:opacity-100 group-hover/attachment:opacity-100 group-focus-within/attachment:opacity-100",
                                )}
                              >
                                <Button
                                  variant="media-close"
                                  size="icon-xs"
                                  onClick={() => removeComposerImage(image.id)}
                                  aria-label={`Remove ${image.name}`}
                                >
                                  <XIcon />
                                </Button>
                              </span>
                            </SnapShotAttachmentFrame>
                          );
                        })
                        .concat(
                          uncommittedSnapShotIds.map((captureId) => (
                            <SnapShotAttachmentFrame
                              key={captureId}
                              aria-hidden="true"
                              animationId={captureId}
                              animationSource={
                                pendingSnapShotAnimations.find(
                                  (capture) => capture.id === captureId,
                                )?.source
                              }
                              className={cn(
                                SNAP_SHOT_ATTACHMENT_FRAME_CLASS,
                                "invisible shrink-0 snap-start bg-background",
                              )}
                            />
                          )),
                        )}
                      {composerVideos.map((file) => {
                        const fileCanUpload =
                          supportsAttachmentUploads &&
                          maxFileAttachmentBytes !== null &&
                          file.sizeBytes <= maxFileAttachmentBytes;
                        const upload = fileCanUpload ? uploadsByImageId[file.id] : undefined;
                        return (
                          <div
                            key={file.id}
                            className="relative h-16 w-16 shrink-0 snap-start overflow-hidden rounded-lg border border-border/80 bg-black"
                          >
                            <button
                              type="button"
                              className="flex h-full w-full cursor-zoom-in flex-col items-center justify-center gap-1 px-1 text-white"
                              aria-label={`Play ${file.name}`}
                              onClick={() => {
                                if (file.file !== null) {
                                  const preview = buildExpandedImagePreview([file], file.id);
                                  if (preview) onExpandImage(preview);
                                  return;
                                }
                                if (!file.uploadedAttachmentId) return;
                                onFileOpen({ ...file, id: file.uploadedAttachmentId });
                              }}
                            >
                              {file.file && (
                                <>
                                  <ComposerVideoThumbnail file={file.file} />
                                  <span className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-black/10" />
                                </>
                              )}
                              <PlayIcon className="relative z-10 size-4 fill-current drop-shadow-md" />
                            </button>
                            {upload?.status === "uploading" && (
                              <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-background/85 px-1 text-center text-3xs text-foreground">
                                {formatAttachmentUploadProgress(upload.progress)}
                              </span>
                            )}
                            {upload?.status === "failed" && (
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <Button
                                      variant="overlay"
                                      size="icon-xs"
                                      className="absolute bottom-1 left-1"
                                      onClick={() =>
                                        retryAttachmentUpload({
                                          environmentId,
                                          image: file,
                                          draftTarget: composerDraftTarget,
                                        })
                                      }
                                      disabled={!canOperateThread}
                                      aria-label={`Retry upload for ${file.name}`}
                                    />
                                  }
                                >
                                  <RefreshIcon />
                                </TooltipTrigger>
                                <TooltipPopup side="top">{upload.reason}</TooltipPopup>
                              </Tooltip>
                            )}
                            <Button
                              variant="media-close"
                              size="icon-xs"
                              className="absolute right-1 top-1"
                              onClick={() => removeComposerFileFromDraft(file.id)}
                              aria-label={`Remove ${file.name}`}
                            >
                              <XIcon />
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                {!isComposerCollapsedMobile &&
                  !isComposerApprovalState &&
                  composerOtherFiles.length > 0 && (
                    <div className="mb-3 flex flex-col gap-1">
                      {composerOtherFiles.map((file) => {
                        const fileCanUpload =
                          supportsAttachmentUploads &&
                          maxFileAttachmentBytes !== null &&
                          file.sizeBytes <= maxFileAttachmentBytes;
                        const upload = fileCanUpload ? uploadsByImageId[file.id] : undefined;
                        const needsReattach = composerFileNeedsReattach(file);
                        const canReattachFile =
                          fileStagingLimit !== null && file.sizeBytes <= fileStagingLimit;
                        return (
                          <div
                            key={file.id}
                            className="flex min-w-0 items-center gap-2 py-1 text-sm text-foreground"
                          >
                            <PierreEntryIcon
                              pathValue={file.name}
                              kind="file"
                              theme={resolvedTheme}
                            />
                            <button
                              type="button"
                              disabled={needsReattach}
                              className="min-w-0 flex-1 truncate text-left hover:underline focus-visible:outline-2"
                              onClick={() => setPreviewFileId(file.id)}
                            >
                              {file.name}
                            </button>
                            <span className="shrink-0 text-xs text-secondary-label">
                              {needsReattach
                                ? canReattachFile
                                  ? tx("Attach again")
                                  : tx("Remove to send")
                                : upload?.status === "uploading"
                                  ? formatAttachmentUploadProgress(upload.progress)
                                  : formatAttachmentSize(file.sizeBytes)}
                            </span>
                            {!needsReattach && upload?.status === "failed" ? (
                              <Tooltip>
                                <TooltipTrigger
                                  render={
                                    <Button
                                      variant="ghost"
                                      size="icon-xs"
                                      onClick={() =>
                                        retryAttachmentUpload({
                                          environmentId,
                                          image: file,
                                          draftTarget: composerDraftTarget,
                                        })
                                      }
                                      disabled={!canOperateThread}
                                      aria-label={`Retry upload for ${file.name}`}
                                    />
                                  }
                                >
                                  <RefreshIcon />
                                </TooltipTrigger>
                                <TooltipPopup side="top">{upload.reason}</TooltipPopup>
                              </Tooltip>
                            ) : null}
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => removeComposerFileFromDraft(file.id)}
                              aria-label={`Remove ${file.name}`}
                            >
                              <XIcon />
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                <div
                  className={cn(
                    "relative",
                    isComposerResting && "flex min-w-0 items-center gap-1",
                    isComposerResting &&
                      ((settings.contextWindowMeterEnabled && activeContextWindow) ||
                      reserveContextWindowMeter
                        ? "pr-28"
                        : showComposerAttachAction
                          ? "pr-20"
                          : "pr-12"),
                  )}
                >
                  {previewFile ? (
                    <Dialog
                      open
                      onOpenChange={(open) => {
                        if (!open) setPreviewFileId(null);
                      }}
                    >
                      <DialogPopup
                        {...composerFloatingLayerProps}
                        className="h-[min(85vh,52rem)] max-w-4xl overflow-hidden"
                        showCloseButton={false}
                      >
                        <DialogTitle className="sr-only">{previewFile.name}</DialogTitle>
                        <AttachmentFilePreview
                          key={previewFile.id}
                          name={previewFile.name}
                          mimeType={previewFile.mimeType}
                          sizeBytes={previewFile.sizeBytes}
                          file={previewFile.file}
                          origin="Draft"
                          {...(previewFile.uploadedAttachmentId && previewFile.uploadEnvironmentId
                            ? {
                                asset: {
                                  environmentId: previewFile.uploadEnvironmentId,
                                  attachmentId: previewFile.uploadedAttachmentId,
                                },
                              }
                            : {})}
                          onRemove={() => {
                            removeComposerFileFromDraft(previewFile.id);
                            setPreviewFileId(null);
                          }}
                          onClose={() => setPreviewFileId(null)}
                        />
                      </DialogPopup>
                    </Dialog>
                  ) : null}
                  <ComposerContextActionsContext value={composerContextActions}>
                    <ComposerPromptEditor
                      ariaLabel="Message"
                      suggestionListId={composerSuggestionListId}
                      activeSuggestionId={
                        composerSuggestionListVisible && activeComposerMenuItem
                          ? composerSuggestionOptionId(
                              composerSuggestionListId,
                              activeComposerMenuItem.id,
                            )
                          : undefined
                      }
                      editorRef={composerEditorRef}
                      richTextEnabled={settings.composerRichTextEnabled}
                      value={isComposerApprovalState ? "" : prompt}
                      cursor={composerCursor}
                      contextRecords={composerContextRecords}
                      buildContextClipboardFragment={buildContextClipboardFragment}
                      importContextFragment={importContextFragment}
                      skills={selectedProviderSkills}
                      containerClassName={cn(isComposerResting && "min-w-0 flex-1")}
                      className={cn(
                        showMobilePendingAnswerActions && "max-sm:pb-12",
                        isComposerResting &&
                          "my-0 max-h-8 min-h-8 overflow-hidden py-0 whitespace-pre! leading-8",
                        (isComposerApprovalState || isChoiceOnlyPendingQuestion) && "min-h-10",
                      )}
                      placeholderClassName={cn(
                        isComposerResting &&
                          "flex items-center overflow-hidden whitespace-nowrap leading-8",
                      )}
                      onChange={onPromptChange}
                      onVisibleSelectionChange={expandComposerForEditorChange}
                      onCommandKeyDown={onComposerCommandKey}
                      onPageScrollKeyDown={onPageScrollKeyDown}
                      onPageScrollKeyUp={onPageScrollKeyUp}
                      onPageScrollRelease={onPageScrollRelease}
                      onCitationSubmitAndSend={submitCitationAndSend}
                      onPaste={onComposerPaste}
                      ghostSuggestion={visibleGhostSuggestion?.text ?? null}
                      placeholder={
                        isComposerApprovalState
                          ? tx("Resolve this approval request to continue")
                          : activePendingProgress
                            ? isChoiceOnlyPendingQuestion
                              ? tx("Choose an option above")
                              : tx("Reply in chat, or pick an option above")
                            : showPlanFollowUpPrompt && activeProposedPlan
                              ? tx(
                                  "Add feedback to refine the plan, or leave this blank to implement it",
                                )
                              : environmentUnavailable !== null
                                ? `Waiting for ${environmentUnavailable.label}. What you type stays here until it is back`
                                : projectSelectionRequired
                                  ? tx("Choose a project above to start a thread")
                                  : routesProjectMessage
                                    ? tx("Message the project coordinator…")
                                    : showProviderUnavailable
                                      ? tx("Enable a provider in Settings to send a message")
                                      : phase === "disconnected"
                                        ? DISCONNECTED_COMPOSER_PLACEHOLDER
                                        : tx(
                                            "Ask anything, @tag files/folders, $use skills, or / for commands",
                                          )
                      }
                      disabled={
                        isConnecting ||
                        isComposerApprovalState ||
                        projectSelectionRequired ||
                        isChoiceOnlyPendingQuestion ||
                        activePendingIsResponding
                      }
                    />
                  </ComposerContextActionsContext>
                  {isComposerResting ? collapsedComposerImagePreviews : null}
                  {showMobilePendingAnswerActions ? (
                    <div
                      data-chat-composer-mobile-pending-actions="true"
                      className="absolute bottom-0 right-0 flex items-center justify-end gap-1"
                    >
                      <ComposerPrimaryActions
                        compact
                        canOperateThread={canOperateThread}
                        pendingAction={pendingPrimaryAction}
                        isRunning={false}
                        canInterrupt={false}
                        showPlanFollowUpPrompt={false}
                        promptHasText={false}
                        isSendBusy={isSendBusy}
                        sendDisabledReason={sendDisabledReason}
                        isConnecting={isConnecting}
                        isEnvironmentUnavailable={
                          environmentUnavailable !== null ||
                          noProviderAvailable ||
                          projectSelectionRequired
                        }
                        isPreparingWorktree={false}
                        hasSendableContent={false}
                        preserveComposerFocusOnPointerDown
                        onPreviousPendingQuestion={onPreviousActivePendingUserInputQuestion}
                        onInterrupt={handleInterruptPrimaryAction}
                        onImplementPlanInNewThread={handleImplementPlanInNewThreadPrimaryAction}
                      />
                    </div>
                  ) : null}
                </div>
              </div>

              <ComposerPromptLengthValidation
                message={providerInputSubmissionError ?? composerSubmissionError}
                prompt={prompt}
              />

              {/* Bottom toolbar */}
              {isComposerCollapsedMobile || isComposerApprovalState ? null : (
                <div
                  data-chat-composer-footer="true"
                  data-chat-composer-footer-compact={isComposerFooterCompact ? "true" : "false"}
                  className={cn(
                    "flex min-w-0 flex-nowrap items-center justify-between gap-2 overflow-visible px-3 pb-3 sm:px-4 sm:pb-4",
                    // Narrow, the machine and the model get the first row to themselves and
                    // voice, attach, skills and Send move under them, so neither is cut.
                    "@max-[560px]/composer-surface:flex-wrap @max-[560px]/composer-surface:gap-y-1",
                    pendingUserInputs.length > 0 && "pt-2",
                    isComposerFooterCompact ? "gap-1.5" : "gap-2 sm:gap-0",
                    showMobilePendingAnswerActions && "hidden sm:flex",
                    isComposerResting &&
                      "absolute right-px z-10 h-12 w-auto gap-0 py-0 sm:gap-0 sm:py-0",
                    isComposerResting &&
                      (showInlineRestingControls ? "bottom-[calc(2rem+1px)]" : "bottom-px"),
                  )}
                >
                  <div
                    ref={expandedControlsLayout.attachControls}
                    data-chat-composer-controls="left"
                    data-chat-composer-footer-controls="true"
                    className={cn(
                      "relative -m-1 -ms-3.5 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto p-1 ps-3.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
                      "@max-[560px]/composer-surface:basis-full",
                      isComposerResting && "hidden",
                    )}
                  >
                    {composerControlsCollapsed ? null : composerControls}
                  </div>

                  {/* Right side: send / stop button */}
                  <div
                    data-chat-composer-actions="right"
                    data-chat-composer-transition-actions="true"
                    data-chat-composer-primary-actions-compact={
                      isComposerPrimaryActionsCompact ? "true" : "false"
                    }
                    className="flex shrink-0 flex-nowrap items-center justify-end gap-2 @max-[560px]/composer-surface:ms-auto"
                  >
                    {!isComposerResting ? (
                      <ComposerVoiceMenu
                        renderConsent={false}
                        dictation={dictation}
                        disabled={dictationBlocked}
                        shortcut={dictationShortcutLabel}
                      />
                    ) : null}
                    {showComposerAttachAction ? (
                      <>
                        <input
                          ref={attachmentInputRef}
                          type="file"
                          multiple
                          className="hidden"
                          onChange={(event) => {
                            const files = Array.from(event.currentTarget.files ?? []);
                            event.currentTarget.value = "";
                            // Inserting a chip refocuses the editor after the draft renders;
                            // focusing synchronously here would report the editor's stale text
                            // over the prompt that was just written.
                            void addComposerAttachments(files).then((inserted) => {
                              if (!inserted) focusComposer();
                            });
                          }}
                        />
                        <Tooltip>
                          <TooltipTrigger
                            render={
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                onPointerDown={(event) => event.preventDefault()}
                                onClick={() => attachmentInputRef.current?.click()}
                                aria-label={tx("Attach files")}
                              />
                            }
                          >
                            <PaperclipIcon />
                          </TooltipTrigger>
                          <TooltipPopup>{tx("Attach files")}</TooltipPopup>
                        </Tooltip>
                      </>
                    ) : null}
                    {isComposerResting || !selectedProviderEntry ? null : (
                      <ComposerSkillsPopover
                        environmentId={environmentId}
                        projectId={
                          activeThread?.projectId ?? props.activeThreadShell?.projectId ?? null
                        }
                        cwd={gitCwd}
                        threadId={isServerThread ? activeThreadId : null}
                        provider={selectedProviderEntry}
                        model={selectedModel}
                        machineLabel={usageMachineLabel}
                        skills={selectedProviderSkills}
                        uses={sessionSkillUses}
                      />
                    )}
                    <ComposerFooterPrimaryActions
                      compact={isComposerResting || isComposerPrimaryActionsCompact}
                      canOperateThread={canOperateThread}
                      activeContextWindow={
                        settings.contextWindowMeterEnabled ? activeContextWindow : null
                      }
                      reserveContextWindowMeter={reserveContextWindowMeter}
                      activeThreadModelDisplayName={activeThreadModelDisplayName}
                      pendingAction={pendingPrimaryAction}
                      isRunning={phase === "running"}
                      canInterrupt={canInterrupt}
                      followUpBehavior={settings.followUpBehavior}
                      alternateShortcutLabel={shortcutLabelForCommand(
                        keybindings,
                        "composer.sendAlternate",
                        {
                          context: {
                            composerFocus: true,
                            draftThreadRoute: routeKind === "draft",
                            turnRunning: true,
                          },
                        },
                      )}
                      showPlanFollowUpPrompt={
                        pendingUserInputs.length === 0 && showPlanFollowUpPrompt
                      }
                      promptHasText={prompt.trim().length > 0}
                      isSendBusy={isSendBusy}
                      sendDisabledReason={sendDisabledReason}
                      isConnecting={isConnecting}
                      isEnvironmentUnavailable={
                        (environmentUnavailable !== null && !sendHeldWhileBusy) ||
                        noProviderAvailable ||
                        projectSelectionRequired
                      }
                      waitingFor={
                        sendHeldWhileBusy ? null : (environmentUnavailable?.label ?? null)
                      }
                      isPreparingWorktree={isPreparingWorktree}
                      hasSendableContent={composerSendState.hasSendableContent}
                      canResume={showResumeAction}
                      preserveComposerFocusOnPointerDown={isMobileViewport || isComposerResting}
                      isEditingQueuedMessage={isEditingQueuedMessage}
                      sendWithCredits={explicitCreditOffer !== null}
                      startsThreads={startsThreads}
                      onSubmitMessage={handleSubmitMessage}
                      onResume={onResume}
                      onPreviousPendingQuestion={onPreviousActivePendingUserInputQuestion}
                      onInterrupt={handleInterruptPrimaryAction}
                      onImplementPlanInNewThread={handleImplementPlanInNewThreadPrimaryAction}
                      compactDisabled={
                        compactDisabled || selectedProviderUnavailable || isSendBusy || isConnecting
                      }
                      compactDisabledReason={resolvedCompactDisabledReason}
                      {...(compactCommandAvailable
                        ? { onCompactContext: compactThreadContext }
                        : {})}
                    />
                  </div>
                </div>
              )}
              {showInlineRestingControls ? (
                <div className="h-8">
                  <div
                    ref={setInlineRestingControlsHost}
                    className="absolute bottom-2 inset-x-4 min-w-0"
                  >
                    <div
                      ref={attachRestingComposerControls}
                      data-chat-composer-resting-controls="true"
                      aria-hidden={restingControlsVisible ? undefined : true}
                      inert={restingControlsVisible ? undefined : true}
                      className={cn(
                        "relative flex w-max min-w-0 max-w-full items-center gap-1 text-muted-foreground [&_button]:text-xs!",
                        !restingControlsVisible && "invisible",
                      )}
                    >
                      {composerControls}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </ComposerSurface.Main>
        </div>
      ) : null}
    </form>
  );
});
