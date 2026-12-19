import { compatibleRouteId, visionCheckFor } from "@specweave-studio/shared/liveAgent/modelRoutes";
import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_CAP_USD,
  sameLiveAgentShare,
  LIVE_AGENT_CONSENT_VERSION,
  FASTEST_VISION_MODEL,
  LIVE_AGENT_VISION_MODELS,
  consentCovers,
  speechAudioRecipients,
  speechBackendOf,
  parseConfigPatch,
  practicePhase,
  practiceSaid,
  STEP_TIME_PHRASE,
  stepSeconds,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentDecider,
  type LiveAgentPermissionReport,
  type LiveAgentPermissionName,
  type LiveAgentStatus,
  type LiveAgentStatusReason,
} from "@specweave-studio/shared/liveAgent/protocol";
import type { EnvironmentId } from "@specweave-studio/contracts";
import {
  AlertCircleIcon,
  AudioLinesIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  ChevronLeftIcon,
  KeyboardIcon,
  MicIcon,
  MonitorIcon,
  MousePointer2Icon,
  ServerIcon,
} from "lucide-react";
import { AccessCount, AccessRow, Tick, type AccessGroup } from "./AskPersiAccess";
import { KeyConnectSteps, PlanConnectSteps, usePlanWatch } from "./AskPersiConnect";
import {
  SERVER_ROUTES,
  RouteBadge,
  RoutePanel,
  isServerRoute,
  useServerRoutes,
} from "./AskPersiRoutes";
import { ClaudePlanner } from "./ClaudePlanner";
import { ProviderLogo } from "../ProviderLogo";
import { InfoTip } from "./AskPersiInfoTip";
import { ReadinessNote } from "./AskPersiReadinessNote";
import { canStart, mergeVoiceGrants, setupReadiness } from "./askPersiReadiness";
import { modelShareText, setupSummary } from "./askPersiSummary";
import { SharePicker } from "./SharePicker";
import { LIVE_AGENT_STARTED, nothingConnected, planWalk } from "./liveAgentGuide";
import {
  PlanChoicePanel,
  PlanStatusPanel,
  initialPlanModel,
  planBadge,
  planChoosable,
  planSummary,
  planUsable,
  planUsageLine,
  resetLabel,
  savePlanChoice,
  usePlanStatus,
} from "./AskPersiPlan";
import {
  LIVE_AGENT_PLAN_TIER_TEXT,
  planRecommendedTier,
  planTierRuns,
  type LiveAgentPlanTier,
} from "@specweave-studio/shared/liveAgent/planStatus";
import { JarvisSpeechSetup } from "./JarvisSpeechSetup";
import { choosesLocalSpeech, useLocalSpeechFlag, WithLocalSpeech } from "./LocalSpeechModel";
import { appleSpeechRole, speechGrantMet, voiceGrantMet } from "./speechAccess";
import { hasSpeechKey } from "./jarvisSpeech";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { isThisMachineTarget } from "../../connection/desktopLocal";
import { usePrimarySettings } from "../../hooks/useSettings";
import { useTx } from "../../i18n";
import { renderRich } from "../../i18n/rich";
import { cn } from "../../lib/utils";
import { canHostVoiceCall } from "../../studio/voiceCallSupport";
import { usePrimaryEnvironment } from "../../state/environments";
import { StarOnGitHubButton } from "../github/StarOnGitHub";
import { VoiceSettings } from "../studio/VoiceSettings";
import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Switch } from "../ui/switch";
import { JevConnection } from "./DecisionModelSettings";
import { HearingCheckWords, hearingCheckCopy, hearingOutcome } from "./AskPersiHearingCheck";
import { AskPersiHero, type FlightOrigin, type Listening } from "./AskPersiHero";
import { reducedMotion, springCurve } from "./askPersiMotion";
import { macShortcut } from "./HandsArtwork";
import { holdAppShortcuts } from "./appShortcutHold";
import { ShortcutWorks, TalkKeys, useShortcutTest } from "./TalkShortcut";
import { statusReasonText } from "./LiveAgentSettings";
import {
  DECIDER_MEASURED,
  JEV_SUGGESTED,
  MISSING_DECISIONS_KEY_SHORT,
  MODEL_ROLE,
  SAFETY_CHECK_PAGE_LINE,
  SAFETY_CHECK_ROLE,
  deciderNote,
  deciderOrder,
  deciderTitle,
  decisionsNeedsOwnKey,
  friendlyModel,
  missingKeyAlternatives,
  suggestsJev,
} from "./liveAgentDeciderText";
import {
  HANDS_WELCOME_CLOSED,
  readLiveAgentBridge,
  keyRejected,
  rememberLiveAgentShortcut,
  liveAgentErrorText,
  type HandsBridge,
  takeHandsFlight,
  takeHandsResume,
  useVoicePractice,
} from "./liveAgentBridge";

/**
 * The setup in order: welcome, model, access, voice, review. `sample` is an inner page of the
 * review's More options, where a spoken reply can be tried.
 */
type Page = "welcome" | "model" | "access" | "voice" | "review" | "sample";
/** The last page shows the summary, or one of its choices in its place. */
type View = "summary" | "check" | "more";
/**
 * A screen the person came from, and the control that opened the next one, so Back goes to the
 * screen actually seen before and puts focus back on that control.
 */
type Spot = { readonly page: Page; readonly view: View; readonly opener?: string | undefined };
/**
 * Leaves an inner screen for the one that opened it and answers true, or answers false on a main
 * page. On "close", true means the page will close the window after saving the limit.
 */
type StepBack = (how?: "close") => boolean;
type Setup = { config: LiveAgentConfig; status: LiveAgentStatus };
type Tx = ReturnType<typeof useTx>;
const descriptions = {
  accessibility: [
    "Device Control and Data Access",
    "Let Persi click and type when you ask.",
    MousePointer2Icon,
  ],
  screen: ["Screen Recording", "Let Persi see the screen while helping you.", MonitorIcon],
  inputMonitoring: [
    "Input Monitoring",
    "Pause when you take over and stop on double Esc.",
    KeyboardIcon,
  ],
  microphone: ["Microphone", "Listen once after setup or when you press your shortcut.", MicIcon],
  speech: [
    "Speech Recognition",
    "Use Apple speech recognition for local requests and backup.",
    AudioLinesIcon,
  ],
} as const;

const MODEL_NOTES: Readonly<Record<string, string>> = {
  "gpt-6.1-terra": "Best for most tasks.",
  "gpt-6.3-astra": "For complex visual tasks. About 8 times the price.",
};
type Preset = (typeof LIVE_AGENT_VISION_MODELS)[number];
/** Presets a new setup is offered, the recommended one first. */
const OFFERED: readonly Preset[] = LIVE_AGENT_VISION_MODELS.filter((p) => !p.retired).sort(
  (a, b) => Number(b.recommended) - Number(a.recommended),
);
const PLAN = "codex-plan";
const OPENAI_KEYS_URL = "https://platform.openai.com/api-keys";
const FIRST_SHORTCUTS = ["Control+Alt+H", "Control+Alt+K", "Control+Alt+J"];
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const wholeDollars = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
/** `$8`, `$0.75`: no cents on a whole amount. */
const usd = { format: (n: number) => (Number.isInteger(n) ? wholeDollars : dollars).format(n) };

export { friendlyModel };

/**
 * What each safety check does, in one line, and whether it needs a key. `planner` is the
 * planner's name for people (the plan's own label on the ChatGPT plan).
 */
function deciderLine(
  decider: LiveAgentDecider,
  config: LiveAgentConfig,
  tx: Tx,
  planner: string = friendlyModel(config.model),
): string {
  return deciderNote(
    decider,
    {
      provider: config.provider,
      model: planner || tx("Your model"),
      needsOwnKey: decisionsNeedsOwnKey(config),
    },
    tx,
  );
}
/** What a model change fixes: a window resumed for one of these opens on the model page. */
const MODEL_REASONS: readonly (LiveAgentStatusReason | undefined)[] = [
  "no_model",
  "no_key",
  "no_base_url",
  "no_price",
  "vision_failed",
  "codex_unavailable",
];
/** What the last page fixes, with the model saved: agreeing, or the safety check's key or price. */
const REVIEW_REASONS: readonly (LiveAgentStatusReason | undefined)[] = [
  undefined,
  "consent_required",
  "no_decision_key",
  "no_decision_price",
];

export default function HandsWelcome({ onClose }: { onClose: () => void }) {
  const primary = usePrimaryEnvironment();
  const bridge = readLiveAgentBridge();
  const tx = useTx();
  const local =
    primary?.entry.target._tag === "PrimaryConnectionTarget" && isThisMachineTarget(primary.entry);
  // The chevron left the sidebar button to open this window; it goes home when the window closes.
  const [flight] = useState(takeHandsFlight);
  // Opened by a start that was refused: only the step still needed, not the whole welcome.
  const [resume] = useState(takeHandsResume);
  // Escape and a click outside leave an inner page for the screen that opened it; on a main page
  // they end the setup. The close button always ends it, after saving a limit still being typed.
  const stepBack = useRef<StepBack | null>(null);
  const popup = useRef<HTMLDivElement>(null);
  useEffect(
    () => () => {
      window.dispatchEvent?.(new Event(HANDS_WELCOME_CLOSED));
    },
    [],
  );
  return (
    <Dialog
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (!stepBack.current?.(details.reason === "close-press" ? "close" : undefined)) onClose();
      }}
    >
      <DialogPopup
        ref={popup}
        // The window itself, so no button looks chosen while the first page is still loading.
        initialFocus={popup}
        bottomStickOnMobile={false}
        // Above the toast stack, so an update notice never covers this window.
        viewportClassName="z-[101]"
        // Opaque, so its glass blur would show nothing; without it the hero's motion stays cheap.
        // Only the page body scrolls (inside the steps), so Back and the way forward always show.
        className="flex max-h-[calc(100dvh-2rem)] max-w-2xl flex-col overflow-hidden bg-popover p-0 [-webkit-backdrop-filter:none]! [backdrop-filter:none]! [&_[data-slot=dialog-close]]:bg-popover/90"
      >
        {bridge && local ? (
          <HandsSteps
            bridge={bridge}
            onClose={onClose}
            stepBack={stepBack}
            environmentId={primary.environmentId}
            flight={flight}
            resume={resume}
          />
        ) : (
          <div className="space-y-2 overflow-y-auto p-7">
            <DialogTitle>{LIVE_AGENT_NAME}</DialogTitle>
            <DialogDescription>{tx("Open Persi on the Mac you want to use.")}</DialogDescription>
          </div>
        )}
        {/* After the page in tab order, beside the close button. Hidden on a narrow window, where
            it would sit on the hero. */}
        <div className="absolute end-14 top-4 z-10 max-sm:hidden sm:top-4.5">
          <StarOnGitHubButton />
        </div>
      </DialogPopup>
    </Dialog>
  );
}

/** One line of the last page: a plain label, the value, and what it means. */
function SummaryRow({
  label,
  value,
  detail,
  action,
  children,
}: {
  label: ReactNode;
  value?: ReactNode;
  detail?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[9.5rem_1fr_auto] items-start gap-x-4 gap-y-2 py-1.5 max-sm:grid-cols-[1fr_auto] max-sm:py-2">
      <dt className="flex items-start gap-1 pt-0.5 text-sm text-muted-foreground max-sm:col-span-2">
        {label}
      </dt>
      <dd className="min-w-0">
        {value && <p className="text-base font-medium leading-snug">{value}</p>}
        {detail && <p className="mt-0.5 text-sm leading-snug text-muted-foreground">{detail}</p>}
      </dd>
      <div className="flex justify-end">{action}</div>
      {children && <div className="col-span-full sm:col-start-2">{children}</div>}
    </div>
  );
}

/** A choice drawn as a card; one of a radio group. */
function ChoiceCard({
  checked,
  disabled,
  onSelect,
  title,
  note,
  badge,
  meta,
  quiet = false,
  logo,
}: {
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  title: string;
  note: string;
  badge?: ReactNode;
  meta?: ReactNode;
  /** Title only, while another choice shows its own fields below the list. */
  quiet?: boolean;
  logo?: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      disabled={disabled}
      onClick={onSelect}
      className={cn(
        "flex w-full items-start gap-3 rounded-lg border px-4 py-2.5 text-left outline-hidden motion-safe:transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
        logo && "gap-2 px-3 py-2",
        checked ? "border-primary bg-primary/8" : "border-border hover:bg-accent/60",
      )}
    >
      {logo ?? (
        <span
          aria-hidden
          className={cn(
            "mt-1 grid size-4 shrink-0 place-items-center rounded-full border",
            checked ? "border-primary bg-primary" : "border-muted-foreground/50",
          )}
        >
          {checked && <span className="size-1.5 rounded-full bg-primary-foreground" />}
        </span>
      )}
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span
          className={cn(
            "flex flex-wrap items-center gap-2 text-base font-medium",
            logo && "text-sm",
          )}
        >
          {title}
          {badge}
        </span>
        {!quiet && (
          <span className={cn("text-sm text-muted-foreground", logo && "text-xs")}>{note}</span>
        )}
        {meta && !quiet && (
          <span className="text-xs text-muted-foreground tabular-nums">{meta}</span>
        )}
      </span>
    </button>
  );
}

function Badge({ tone, children }: { tone: "gold" | "success" | "warning"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-2xs font-medium",
        tone === "gold"
          ? "bg-gold-fill text-gold-fill-foreground"
          : tone === "warning"
            ? "bg-warning/12 text-warning-foreground"
            : "bg-success/12 text-success-foreground",
      )}
    >
      {children}
    </span>
  );
}

function Field({
  label,
  hint,
  children,
  hideLabel = false,
}: {
  label: string;
  hint?: ReactNode | undefined;
  children: (id: string) => ReactNode;
  /** Read by screen readers only, when the steps above already point at the field. */
  hideLabel?: boolean;
}) {
  const id = useId();
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className={cn("text-sm font-medium", hideLabel && "sr-only")}>
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function HandsSteps({
  bridge,
  onClose,
  stepBack,
  environmentId,
  flight = null,
  resume = false,
}: {
  bridge: HandsBridge;
  onClose: () => void;
  /** Set to this window's way back while it is open; it answers whether there was one. */
  stepBack?: RefObject<StepBack | null>;
  /** Where Jev's provider and key are saved; without it the window cannot set up Jev. */
  environmentId?: EnvironmentId;
  /** Where the chevron was on screen when the sidebar button opened this window. */
  flight?: FlightOrigin | null;
  /**
   * The sidebar button, the talk shortcut or the File menu was refused for something setup fixes:
   * open on that step with one line on why, not on Welcome. A first run keeps Welcome.
   */
  resume?: boolean;
}) {
  const tx = useTx();
  const startHint = useId();
  const continueHint = useId();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [lastReport, setLastReport] = useState<LiveAgentPermissionReport | null>(null);
  // How the newest read of macOS went. A failed read never turns a held report into "missing".
  const [probe, setProbe] = useState<"idle" | "checking" | { error: string }>("idle");
  const accessCheck = typeof probe === "string" ? probe : "failed";
  // A recheck asked for while another task held the lock; it runs when that task ends.
  const recheckQueued = useRef(false);
  const recheckVersion = useRef(0);
  const [page, setPage] = useState<Page>("welcome");
  // While a resumed window finds its step, Welcome is not shown, not even for a frame.
  const [resuming, setResuming] = useState(resume);
  const resumed = useRef(false);
  // A resumed window that skipped Welcome also skips the steps already done: a saved model and
  // allowed access go on to the last page, not to access and the voice step again.
  const shortened = useRef(false);
  // Why a resumed window opened, while the setup still says so.
  const [why, setWhy] = useState<LiveAgentStatusReason | null>(null);
  const pageMotion = usePageMotion(page);
  // A page change removes the button that had focus. Put focus on the window at once: left on
  // the page body, the dialog moves it there a frame later, after a quick Tab may have reached
  // the next control, and the Enter meant for that control is lost.
  // Back to a screen puts focus on the control that opened the one just left, such as More
  // options. It waits until that control is drawn and enabled, and never takes focus from a
  // control the person moved to meanwhile.
  const returnFocus = useRef<Spot | null>(null);
  useLayoutEffect(() => {
    const want = returnFocus.current;
    const root = pageMotion.current;
    if (!want?.opener || !root || typeof root.querySelector !== "function") return;
    if (want.page !== spot.current.page || want.view !== spot.current.view) return;
    const control = root.querySelector<HTMLElement>(`[data-return="${want.opener}"]`);
    if (!control || control.matches(":disabled")) return;
    const popup = root.closest<HTMLElement>("[data-slot=dialog-popup]");
    const now = document.activeElement;
    returnFocus.current = null;
    if (now === document.body || now === popup || now === null || !root.contains(now))
      control.focus({ preventScroll: false });
  });
  useLayoutEffect(() => {
    if (document.activeElement !== document.body) return;
    const popup = pageMotion.current?.closest<HTMLElement>("[data-slot=dialog-popup]");
    popup?.focus({ preventScroll: true });
  });
  const [phase, setPhase] = useState<Listening>(null);
  // The words the voice check recognized, for this window only: shown, never saved or sent on.
  const [said, setSaid] = useState("");
  useEffect(() => setSaid(""), [page]);
  const level = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [showVoiceAccess, setShowVoiceAccess] = useState(false);
  const practiceTask = useRef<Promise<void> | null>(null);
  const [practicing, setPracticing] = useState(false);
  const practiceTicket = useRef(0);
  // The task holding the lock, set with it: a Try the mic click during a passive read waits for it.
  const holder = useRef<{ kind: "working" | "recheck"; done: Promise<void> } | null>(null);
  // A voice check that is waiting for that read and has not opened the microphone.
  const waitingForRead = useRef(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const voicePractice = useVoicePractice(bridge);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const conflict = conflicts.at(-1);
  const canEditVoice = !!window.desktopBridge?.synthesizeVoice && canHostVoiceCall();
  // Rows the user had to act on stay listed, so a grant reads as "Allowed".
  const [asked, setAsked] = useState<readonly LiveAgentPermissionName[]>([]);
  const [pendingPane, setPendingPane] = useState<LiveAgentPermissionName | null>(null);
  const [error, setError] = useState("");
  const [lostVoice, setLostVoice] = useState(false);
  const [activity, setActivity] = useState<"idle" | "working" | "recheck">("idle");
  const busy = activity !== "idle";
  // Model page.
  const [choice, setChoice] = useState("");
  const [listed, setListed] = useState<readonly string[] | null>(null);
  const [key, setKey] = useState("");
  const [replaceKey, setReplaceKey] = useState(false);
  const routes = useServerRoutes(choice, setup?.config);
  const [claudeDraft, setClaudeDraft] = useState<LiveAgentConfigPatch | null>(null);
  const claude = claudeDraft?.expectedVersion === setup?.config.version ? claudeDraft : null;
  // Last page.
  // The last page shows the summary, or one of its choices in its place.
  const [view, setView] = useState<View>("summary");
  const editing = view !== "summary";
  // Where the person is now, read by navigation that finishes after an await.
  const spot = useRef<Spot>({ page, view });
  spot.current = { page, view: page === "review" ? view : "summary" };
  // The screens that led here, newest last: Back walks them in reverse.
  const trail = useRef<Spot[]>([]);
  /**
   * Notes a move forward to `next`. Going on to the screen just left (Allow Hear on the voice step,
   * then Continue on access; Continue after a Change) counts as going back to it, so Back never
   * loops between two screens.
   */
  function record(next: Spot, opener?: string) {
    // While resuming, the person saw only the progress message. Welcome was never shown.
    if (resuming) return;
    const here = spot.current;
    if (here.page === next.page && here.view === next.view) return;
    const last = trail.current.at(-1);
    returnFocus.current = null;
    // An explicit opener starts a new visit even when the same page is just behind us.
    if (!opener && last && last.page === next.page && last.view === next.view) {
      trail.current = trail.current.slice(0, -1);
      returnFocus.current = last;
      return;
    }
    trail.current = [...trail.current, { ...here, opener }];
  }
  /** Opens a choice of the last page in its place: More options or the safety check. */
  function openView(next: View, opener: string) {
    if (next === "more") cancelRecheck();
    setLostVoice(false);
    record({ page: "review", view: next }, opener);
    setView(next);
  }
  // The model page opened from the last page's Change, so leaving it goes back there.
  const [changing, setChanging] = useState(false);
  const [checkKey, setCheckKey] = useState("");
  const [cap, setCap] = useState("");
  const afterOptionsSave = useRef<(() => void | Promise<void>) | null>(null);
  // Voice step: spoken replies are saved on Continue, the one way on from this page.
  const [speakDraft, setSpeakDraft] = useState(false);
  const voice = usePrimarySettings((settings) => settings.voice);
  // Jev's provider and key, saved in the generic settings on this Mac: they decide whether Jev is
  // suggested. Nothing here changes a saved check.
  const jevSettings = usePrimarySettings((settings) => settings.decisionModel);
  const paid =
    voice.provider === "elevenlabs" && !!voice.elevenLabsApiKey && !!voice.elevenLabsVoiceId;
  const lock = useRef(false);
  const active = useRef(true);
  const host = window.desktopBridge?.getAppBranding?.()?.displayName ?? "Persi";
  const config = setup?.config;
  const tested = useShortcutTest(
    bridge,
    config?.shortcut,
    page === "review" ? view : page,
    (chord) => setConflicts(chord ? [chord] : []),
  );
  const status = setup?.status;
  const audio = speechAudioRecipients(config ?? null);
  const consent = !!setup && consentCovers(setup.config, setup.status.recipients, audio);
  // The ChatGPT plan is offered once this Mac can check it; a saved plan the server still lets
  // run is shown too. A build without the check never names it.
  const planWorks = config?.provider === "codex-plan" && status?.reason !== "codex_unavailable";
  const planOffered = !!bridge.planStatus || planWorks;
  // The plan is checked on the model page, and on the summary for a saved plan, so a returning
  // person with a reached limit is told when steps can run instead of "Ready when you are".
  const plan = usePlanStatus(
    bridge,
    ((page === "model" && choice === PLAN) ||
      (page === "review" && config?.provider === "codex-plan")) &&
      !!bridge.planStatus,
  );
  // The plan's steps stay listed once they were needed on this visit, so they can tick to done.
  const planLast =
    plan.check.kind === "read"
      ? plan.check.status
      : plan.check.kind === "checking"
        ? plan.check.last
        : null;
  const planSteps = planWalk(planLast);
  const [planWalked, setPlanWalked] = useState(false);
  useEffect(() => {
    if (planSteps?.waiting) setPlanWalked(true);
  }, [planSteps?.waiting]);
  // The plan's model and speed as picked on this page; saved with Continue.
  const [planDraft, setPlanDraft] = useState<{
    readonly model?: string;
    readonly tier?: LiveAgentPlanTier;
  }>({});
  // The plan's model and speed open as an inner view of the model page, so the list fits.
  const [planOptions, setPlanOptions] = useState(false);
  usePlanWatch(plan, page === "model" && choice === PLAN && !planOptions);
  // The pick from before the inner view opened: Back restores it, Done keeps the new one.
  const planDraftBefore = useRef<typeof planDraft>({});
  const openPlanOptions = () => {
    planDraftBefore.current = planDraft;
    setPlanOptions(true);
  };
  function closePlanOptions() {
    returnFocus.current = { page: "model", view: "summary", opener: "plan-options" };
    setPlanOptions(false);
  }
  const planShown = plan.check.kind === "read" ? plan.check.status : null;
  const planModelPick = planShown
    ? (planDraft.model ?? initialPlanModel(planShown, planShown.model))
    : null;
  // The plan chosen for the first time, with no speed ever saved, starts on the recommended speed
  // (Faster where the model offers it) and saves it on Continue. A saved speed, or a plan already
  // in use without one, keeps what it has.
  const planFirstChoice = !!planShown && config?.provider !== PLAN && !planShown.tierSaved;
  const planPick =
    planShown && planModelPick !== null
      ? {
          model: planModelPick,
          tier:
            planDraft.tier ??
            (planFirstChoice
              ? planRecommendedTier(planShown.models.find((entry) => entry.id === planModelPick))
              : planShown.tier),
        }
      : null;
  const planOffersChoice =
    !!bridge.planChoose && !!planShown && planShown.models.length > 0 && planChoosable(plan.check);
  const showPlanOptions = planOptions && page === "model" && choice === PLAN && planOffersChoice;
  /** The plan is chosen but cannot be saved yet: Continue stays off and says why. */
  const planBlocked = choice === PLAN && plan.supported && !planChoosable(plan.check);
  // OpenAI hears with Apple speech only as its backup, so Speech Recognition never holds it back,
  // with a helper that says so (`speechBackup`). An older helper still needs it.
  // Without a saved OpenAI key nothing but Apple speech can hear, so it is required again.
  const localSpeechFlag = useLocalSpeechFlag();
  const speechRole = appleSpeechRole(
    speechBackendOf(config ?? null, undefined, localSpeechFlag),
    lastReport?.speechBackup === true && !!config && hasSpeechKey(config),
  );
  const readiness = setupReadiness({
    report: lastReport,
    check: accessCheck,
    status,
    consent,
    speechRole,
  });
  const { access } = readiness;
  const hearAllowed = access.groups.find((g) => g.spec.id === "hear")?.granted ?? false;
  // Restored voice access ends the hold, so a later loss is named only at the next Agree.
  useEffect(() => {
    if (hearAllowed) setLostVoice(false);
  }, [hearAllowed]);
  const report = access.read ? lastReport : null;
  const missingVoice = (["microphone", "speech"] as const).filter(
    (name) => !voiceGrantMet(report?.permissions[name]),
  );
  // With the local speech model, Speech Recognition is not needed and never asked for.
  const voiceRows = (["microphone", "speech"] as const).filter(
    (name) =>
      (asked.includes(name) || missingVoice.includes(name)) &&
      report?.permissions[name] !== "notRequired",
  );
  const ready = !!status && (status.ready || status.reason === "consent_required");
  const canReview =
    ready || status?.reason === "no_decision_key" || status?.reason === "no_decision_price";
  // Keep a known screen owner in the same retry row as a failed access check.
  const screenBlocker =
    typeof probe !== "string" &&
    ["live_control_on", "project_call_on", "computer_action_on"].includes(probe.error)
      ? liveAgentErrorText(probe.error, tx)
      : undefined;
  // A queued read may finish on another page. Access and review have their own retry messages.
  // Voice access lost at Agree belongs to the summary only, with the one action that restores it.
  const lostVoiceName: "microphone" | "speech" | null =
    lostVoice && page === "review" && !editing && report && !hearAllowed
      ? report.permissions.microphone !== "granted"
        ? "microphone"
        : "speech"
      : null;
  const lostVoiceState = lostVoiceName ? report?.permissions[lostVoiceName] : undefined;
  const lostVoiceText = !lostVoiceName
    ? ""
    : lostVoiceState === "restricted"
      ? lostVoiceName === "microphone"
        ? tx(
            "Microphone access changed. This Mac’s administrator restricts it, so start with typing.",
          )
        : tx(
            "Speech Recognition access changed. This Mac’s administrator restricts it, so start with typing.",
          )
      : lostVoiceName === "microphone"
        ? tx("Microphone access changed. Allow Microphone in System Settings or start with typing.")
        : tx(
            "Speech Recognition access changed. Allow it in System Settings or start with typing.",
          );
  const visibleError =
    error ||
    lostVoiceText ||
    (typeof probe !== "string" &&
    (page === "sample" || page === "voice" || (page === "welcome" && showVoiceAccess))
      ? liveAgentErrorText(probe.error, tx)
      : "");
  const fail = (code: string) => setError(liveAgentErrorText(code, tx));
  // A single owner for probes and practice. A focus change while a mic or a
  // permission sheet is up must never launch a second helper.
  async function run(task: () => Promise<unknown>, kind: "working" | "recheck" = "working") {
    if (lock.current || practiceTask.current) return;
    lock.current = true;
    let release!: () => void;
    holder.current = { kind, done: new Promise<void>((resolve) => (release = resolve)) };
    setActivity(kind);
    if (kind === "working") setError("");
    try {
      await task();
    } catch {
      if (active.current) fail("unavailable");
    } finally {
      lock.current = false;
      holder.current = null;
      release();
      if (active.current) setActivity("idle");
    }
    if (recheckQueued.current && active.current) recheckSoon();
  }
  /** Reads macOS again now, or as soon as the task or practice in progress has ended. */
  function recheckSoon() {
    if (lock.current || practiceTask.current) {
      recheckQueued.current = true;
      return;
    }
    recheckQueued.current = false;
    void run(() => refresh(recheckVersion.current), "recheck");
  }
  // Discard the old screen's answer and queued focus events. The helper remains reserved
  // until it finishes. The summary and sample each request a fresh reading on entry.
  function cancelRecheck() {
    recheckVersion.current++;
    recheckQueued.current = false;
  }
  function savedPreset(saved: LiveAgentConfig | undefined) {
    return saved?.provider === "openai"
      ? LIVE_AGENT_VISION_MODELS.find(
          (p) =>
            p.value === saved.model &&
            p.prices.inputPerM === saved.prices?.inputPerM &&
            p.prices.outputPerM === saved.prices.outputPerM,
        )
      : undefined;
  }
  /** A new model choice drops the previous choice's error. */
  function pick(next: string) {
    if (next !== choice) setClaudeDraft(null);
    setChoice(next);
    setError("");
    // Another provider: the OpenAI key's model list does not apply.
    if (isServerRoute(next) || next === PLAN) setListed(null);
  }
  /**
   * Shows `next`. A move forward is noted for Back, with the control that opened it; `back` is a
   * move Back already took off the trail.
   */
  function go(next: Page, options: { readonly back?: boolean; readonly opener?: string } = {}) {
    if (!options.back) record({ page: next, view: "summary" }, options.opener);
    // A rejected replacement belongs to its editor. Only a lost saved binding follows us.
    setConflicts((previous) => previous.filter((chord) => chord === config?.shortcut));
    setVoiceOpen(false);
    setPhase(null);
    setShowVoiceAccess(false);
    setError("");
    setKey("");
    setCheckKey("");
    setReplaceKey(false);
    setView("summary");
    setLostVoice(false);
    setChanging(false);
    setPendingPane(null);
    // A model list belongs to the key it was read with; every visit reads it again.
    routes.reset();
    setClaudeDraft(null);
    if (next === "model") setListed(null);
    if (next === "model" && config) {
      // A saved choice comes back selected, even when only its key is missing. Never pick a
      // metered model for someone.
      const preset = savedPreset(config);
      setChoice(
        config.provider === "anthropic"
          ? "anthropic"
          : config.provider === "openai-compatible"
            ? compatibleRouteId(config.baseUrl)
            : (config.provider === "codex-plan" || (!preset && nothingConnected(config, false))) &&
                planOffered
              ? PLAN
              : (preset?.value ?? ""),
      );
    }
    if (next === "review" && config && !options.back) setCap(String(config.capUsd));
    // Returning from Allow Hear keeps the spoken reply choice until Voice's Continue saves it.
    if (next === "voice" && returnFocus.current?.opener !== "allow-hear")
      setSpeakDraft(!!config?.speak);
    setPage(next);
  }
  async function read(patch?: LiveAgentConfigPatch) {
    // A new key or provider makes the last model list stale.
    if (patch?.apiKey !== undefined || patch?.provider !== undefined) setListed(null);
    const saved = patch ? await bridge.saveConfig(patch) : await bridge.getConfig();
    if (!active.current) return;
    if (!saved.ok) {
      if (patch?.provider === "anthropic" && saved.error === "bad_request") {
        setClaudeDraft(null);
        if (await read())
          setError(tx("Couldn’t save Claude. Check the key and list models again."));
        return;
      }
      if (patch?.requireVision && saved.error === "bad_request") {
        setError(tx("Couldn’t save this model. Check the connection and picture again."));
        return;
      }
      if (patch?.consent && patch.expectedVersion !== undefined && saved.error === "bad_request") {
        // The settings changed after this page read them: show what is saved now, agree to nothing.
        if (await read()) setError(tx("Setup changed. Review the new choices before starting."));
        return;
      }
      if (saved.error === "shortcut_taken" && patch) {
        const chord = patch.shortcut ?? config?.shortcut ?? "";
        setConflicts((previous) => [...previous.filter((item) => item !== chord), chord]);
        return;
      }
      fail(saved.error);
      return;
    }
    const result = await bridge.status();
    if (!active.current) return;
    if (!result.ok) {
      // A successful share change is already in force even if the status check failed.
      if (patch?.share) setSetup((previous) => previous && { ...previous, config: saved.value });
      fail(result.error);
      return;
    }
    const next = { config: saved.value, status: result.value };
    rememberLiveAgentShortcut(saved.value);
    setSetup(next);
    setConflicts(
      "shortcutTaken" in saved.value && saved.value.shortcutTaken ? [saved.value.shortcut] : [],
    );
    return next;
  }
  function recordReport(value: LiveAgentPermissionReport) {
    setLastReport(value);
    setProbe("idle");
  }
  async function refresh(version?: number) {
    setProbe("checking");
    const result = await bridge
      .permissions()
      .catch(() => ({ ok: false as const, error: "unavailable" }));
    if (!active.current || (version !== undefined && version !== recheckVersion.current)) return;
    if (result.ok) {
      recordReport(result.value);
      return result.value;
    }
    setProbe({ error: result.error });
  }
  useLayoutEffect(() => {
    active.current = true;
    void run(async () => {
      await read();
    });
    return () => {
      active.current = false;
      practiceTicket.current++;
    };
  }, [bridge]);
  useEffect(() => {
    if (
      page !== "access" &&
      page !== "voice" &&
      page !== "sample" &&
      page !== "review" &&
      !showVoiceAccess
    )
      return;
    // More options uses no permissions. The sample and summary both check on entry.
    if (voiceOpen || (page === "review" && view === "more")) return;
    // A focus event during a probe or practice must wait for the helper to be free.
    const check = () => recheckSoon();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [bridge, page, view, voiceOpen, showVoiceAccess]);
  useEffect(() => {
    if (!report) return;
    const missing = report.required.filter((name) => report.permissions[name] !== "granted");
    setAsked((previous) =>
      missing.every((name) => previous.includes(name))
        ? previous
        : [...new Set([...previous, ...missing])],
    );
  }, [report]);
  // Back from Terminal or System Settings with the plan chosen: check the plan again, unless it
  // already works. Nothing about the screen is sent by a check.
  useEffect(() => {
    if (page !== "model" || choice !== PLAN || !plan.supported) return;
    const check = () => {
      if (plan.check.kind === "read" && plan.check.status.state === "ready") return;
      if (plan.check.kind === "checking") return;
      void plan.recheck();
    };
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [page, choice, plan.check, plan.supported, plan.recheck]);

  /**
   * Leaves the first page. A first setup goes on to the model; a setup with its model saved goes
   * to the summary, or to access when macOS took some away.
   */
  async function begin(shortcut?: string) {
    let current: Setup | undefined = setup ?? undefined;
    if (!config?.enabled || shortcut || conflict === config.shortcut) {
      current = await read({ enabled: true, ...(shortcut ? { shortcut } : {}) });
      if (!current) return;
    }
    if (!active.current || !current) return;
    const reason = current.status.reason;
    const modelSaved =
      current.status.ready ||
      reason === "consent_required" ||
      reason === "no_decision_key" ||
      reason === "no_decision_price";
    if (!modelSaved) return go("model");
    await openAccess(true);
  }
  /**
   * Shows the access page with a fresh reading; never a checklist from a previous one, even for
   * one frame. `orReview` goes on to the summary when everything needed is already allowed.
   */
  async function openAccess(orReview = false, back = false) {
    const opener = page === "voice" ? "allow-hear" : undefined;
    setLostVoice(false);
    const current = await refresh();
    if (!active.current) return;
    if (!current) {
      if (!back) record({ page: "access", view: "summary" }, opener);
      return setPage("access");
    }
    go(orReview && current.ready ? "review" : "access", opener ? { back, opener } : { back });
  }
  /**
   * A resumed window goes to the step still needed once the first read is in: the model page, or
   * access and then the last page, where agreeing and a check's key are. A first run, or the
   * feature turned off, keeps Welcome, which turns it on; so does a read that failed. Nothing is
   * saved or started here: only the last page's button agrees and starts.
   */
  useEffect(() => {
    if (!resuming || resumed.current) return;
    if (!setup) {
      if (error) setResuming(false);
      return;
    }
    if (busy) return;
    resumed.current = true;
    const reason = setup.status.ready ? undefined : setup.status.reason;
    const toModel = MODEL_REASONS.includes(reason);
    if (!setup.config.enabled || (!toModel && !REVIEW_REASONS.includes(reason))) {
      setResuming(false);
      return;
    }
    setWhy(reason ?? null);
    shortened.current = true;
    void run(async () => {
      if (toModel) go("model");
      else await openAccess(true);
    }).finally(() => {
      if (active.current) setResuming(false);
    });
  }, [resuming, setup, busy, error]);
  /** The last page, with macOS read again: it never judges access from an earlier page's reading. */
  async function openReview() {
    go("review");
    await refresh();
  }
  /** The voice sample under More options, with a fresh reading of Microphone and Speech. */
  async function openSample() {
    const current = await refresh();
    if (!active.current) return;
    if (!current) {
      record({ page: "sample", view: "summary" }, "voice-options");
      return setPage("sample");
    }
    go("sample", { opener: "voice-options" });
  }
  /** The voice step's Change shortcut: saved at once, with the same conflict choices. */
  async function changeShortcut(shortcut: string) {
    await read({ enabled: true, shortcut });
  }
  async function allow(name: LiveAgentPermissionName, reveal = false) {
    if (!bridge.permissionAction) return fail("unavailable");
    const mic = name === "speech" || name === "microphone";
    const action = reveal
      ? "reveal"
      : mic && report?.permissions[name] === "missing"
        ? "request"
        : "openPane";
    setPendingPane(null);
    const result = await bridge.permissionAction(name, action);
    if (!active.current) return;
    if (!result.ok) return fail(result.error);
    if (action === "openPane" || reveal) setPendingPane(name);
    recordReport(result.value);
    if (action === "openPane" && document.hasFocus()) await refresh();
  }
  async function leavePractice(then?: () => void) {
    // A check still waiting for a read has opened nothing: cancel it without taking the lock.
    if (waitingForRead.current && practiceTask.current) {
      const task = practiceTask.current;
      waitingForRead.current = false;
      const ticket = ++practiceTicket.current;
      setPhase("stopping");
      setSaid("");
      await task;
      if (!active.current) return;
      if (practiceTicket.current === ticket) setPhase(null);
      then?.();
      return;
    }
    if (lock.current) return;
    const task = practiceTask.current;
    if (!task) {
      if (active.current) then?.();
      return;
    }
    // Reserve a single continuation synchronously, before React updates the footer.
    lock.current = true;
    setActivity("working");
    const ticket = ++practiceTicket.current;
    voicePractice.stop();
    setPhase("stopping");
    setSaid("");
    setPlaying(false);
    try {
      await task;
    } finally {
      lock.current = false;
      if (active.current) {
        if (practiceTicket.current === ticket) setPhase(null);
        setActivity("idle");
      }
    }
    if (active.current) then?.();
    if (active.current && recheckQueued.current) recheckSoon();
  }
  const backTo = trail.current.at(-1);
  // A return to an opener needs no helper and can proceed during a passive access check.
  const backDuringCheck =
    activity === "recheck" &&
    (backTo?.page === "review" || backTo?.opener === "allow-hear") &&
    (view !== "more" || cap === String(config?.capUsd));
  const backDisabled = busy && !backDuringCheck;
  /**
   * Goes back to the screen seen before this one, puts focus on the control that opened this one,
   * and keeps every choice made. False when there is no earlier screen on record.
   */
  function goBack(): boolean {
    if (showPlanOptions) {
      // Back restores the pick from before the inner view opened; Done keeps the new one.
      setPlanDraft(planDraftBefore.current);
      closePlanOptions();
      return true;
    }
    const to = trail.current.at(-1);
    if (!to) return false;
    const from = spot.current;
    if (lock.current && !backDuringCheck && !(to.page === from.page && from.view !== "more"))
      return true;
    const arrive = () => {
      trail.current = trail.current.slice(0, -1);
      returnFocus.current = to;
      if (to.page === from.page) setView(to.view);
      // Access is shown from a fresh reading, as when it was first reached.
      else if (to.page === "access") void run(() => openAccess(false, true));
      else {
        go(to.page, { back: true });
        if (to.page === "review") setView(to.view);
      }
      if (
        (to.page === "review" && to.view !== "more") ||
        (backDuringCheck && to.opener === "allow-hear")
      )
        recheckSoon();
    };
    if (backDuringCheck) {
      cancelRecheck();
      arrive();
    } else if (from.view === "more") saveOptions(arrive);
    else if (from.page === "sample" || practiceTask.current) void leavePractice(arrive);
    else arrive();
    return true;
  }
  /**
   * Escape and a click outside: an inner screen (a choice of the last page, Voice options, the
   * model or the voice step opened from the summary's Change, the plan's model and speed) goes
   * back; a main page answers false and the window closes. With "close" only a typed limit is
   * saved.
   */
  function back(how?: "close"): boolean {
    if (how === "close") {
      if (page !== "review" || view !== "more") return false;
      // If the write is underway, Close supersedes its destination without a second write.
      if (afterOptionsSave.current) afterOptionsSave.current = onClose;
      else if (!lock.current) saveOptions(onClose);
      else return false;
      return true;
    }
    const opened = trail.current.at(-1);
    const fromChange =
      page !== "review" && opened?.page === "review" && opened.opener?.startsWith("change-");
    const inner =
      showPlanOptions ||
      (page === "review" && editing) ||
      (page === "access" && opened?.opener === "allow-hear") ||
      page === "sample" ||
      (page === "model" && changing) ||
      fromChange === true;
    if (!inner) return false;
    if (goBack()) return true;
    // Nothing on record (an inner screen reached some other way): the summary is its parent.
    void leavePractice(() => {
      go("review", { back: true });
      recheckSoon();
    });
    return true;
  }
  useEffect(() => {
    if (!stepBack) return;
    stepBack.current = back;
    return () => {
      stepBack.current = null;
    };
  });
  // A blur fires before the click that caused it. Commit the limit with that action so the
  // write cannot disable its own button or race a second write on the way out.
  function saveOptions(then: () => void | Promise<void>, speak?: boolean) {
    if (!config) return;
    const value = cap.trim() === "" ? config.capUsd : Number(cap.trim());
    if (parseConfigPatch({ capUsd: value }) === null) {
      setCap(String(config.capUsd));
      return setError(
        tx("Enter a limit from {min} to {max}.", {
          min: usd.format(LIVE_AGENT_CAP_USD.min),
          max: usd.format(LIVE_AGENT_CAP_USD.max),
        }),
      );
    }
    const patch: LiveAgentConfigPatch = {
      ...(value !== config.capUsd ? { capUsd: value } : {}),
      ...(speak !== undefined ? { speak } : {}),
    };
    void run(async () => {
      if (value === config.capUsd && speak === undefined) {
        setCap(String(value));
        return then();
      }
      afterOptionsSave.current = then;
      try {
        if (!(await read(patch))) return;
        setCap(String(value));
        return afterOptionsSave.current();
      } finally {
        afterOptionsSave.current = null;
      }
    });
  }
  function rehearse(
    action: "voiceCheck" | "elevenLabsCheck" | "rehearsalCheck" = "voiceCheck",
    reply = false,
  ) {
    if (action === "elevenLabsCheck" && !paid) return;
    if (practiceTask.current) return;
    // A passive read of macOS is never a reason to drop the click: the check starts once it ends.
    const read = lock.current ? holder.current : null;
    if (lock.current && (action !== "voiceCheck" || read?.kind !== "recheck")) return;
    const ticket = ++practiceTicket.current;
    const current = () => active.current && practiceTicket.current === ticket;
    setPracticing(true);
    setError("");
    setPhase("preparing");
    setSaid("");
    level.current = 0;
    async function listen() {
      if (page === "welcome") {
        const fresh = await bridge.permissions();
        if (!current()) return;
        if (!fresh.ok) {
          fail(fresh.error);
          setPhase(null);
          return;
        }
        recordReport(fresh.value);
        if (
          fresh.value.permissions.microphone !== "granted" ||
          !voiceGrantMet(fresh.value.permissions.speech)
        ) {
          // The try ends on its own result, with the rows that fix it below.
          setPhase("noPermission");
          setShowVoiceAccess(true);
          return;
        }
        setShowVoiceAccess(false);
      }
      let heard = false;
      let failed = false;
      // Sound reached the helper: the level moved or words began to arrive.
      let sound = false;
      const result = await voicePractice.start(action, () => {}, {
        mode: reply ? "reply" : "silent",
        onSignal: (signal) => {
          if (!current()) return;
          if (typeof signal === "number") {
            level.current = signal / 100;
            if (signal >= 15) sound = true;
            return;
          }
          const words = practiceSaid(signal);
          if (words !== null) {
            // Only shown. Nothing here reads the words to decide anything.
            if (!heard) setSaid(words);
            return;
          }
          const next = practicePhase(signal);
          if (next === null) return;
          if (next === "playbackFailed") {
            failed = true;
            setPlaying(false);
            setError(tx("I heard you, but couldn’t play the reply. Check your audio output."));
            return;
          }
          if (heard) return;
          const outcome = hearingOutcome(next);
          heard = outcome === "words";
          if (heard && reply) setPlaying(true);
          if (next === "recognizing") sound = true;
          // An ending without words keeps its own text: it is never restated as "no words".
          if (outcome !== null && !heard) {
            failed = true;
            setSaid("");
          }
          setPhase(next);
        },
      });
      if (!current() || !result) return;
      if (!result.ok) {
        setSaid("");
        if (result.error === "unavailable") {
          // Still checking while macOS is read again: never the resting screen in between, and
          // never "Listening…" once the microphone is off.
          setPhase("preparing");
          const latest = await bridge.permissions();
          if (!current()) return;
          if (latest.ok) {
            recordReport(latest.value);
            if (
              latest.value.permissions.microphone !== "granted" ||
              !voiceGrantMet(latest.value.permissions.speech)
            ) {
              setPhase("noPermission");
              setShowVoiceAccess(true);
              return;
            }
          }
        }
        setPhase(null);
        if (result.error === "unavailable") {
          if (action === "elevenLabsCheck") {
            setError(tx("ElevenLabs couldn’t prepare the reply. Check your voice, key and usage."));
            return;
          }
        }
        fail(result.error);
        return;
      }
      if (!heard && !failed) {
        setSaid("");
        setPhase(sound ? "missed" : "silence");
      }
      // A practice report is only for this exercise. Never use it to authorize a live session.
      setLastReport((current) => mergeVoiceGrants(current, result.value));
      if (
        result.value.permissions.microphone !== "granted" ||
        !voiceGrantMet(result.value.permissions.speech)
      ) {
        setPhase("noPermission");
        setSaid("");
        setShowVoiceAccess(true);
      }
    }
    async function begin() {
      if (read) {
        waitingForRead.current = true;
        await read.done;
        if (!current()) return;
        waitingForRead.current = false;
      }
      await listen();
    }
    practiceTask.current = begin()
      .catch(() => {
        if (current()) {
          setPhase(null);
          setSaid("");
          fail("unavailable");
        }
      })
      .finally(() => {
        practiceTask.current = null;
        waitingForRead.current = false;
        // A try that ended with nothing to show says so, and Try again works.
        if (current())
          setPhase((now) =>
            now === "preparing" || now === "listening" || now === "recognizing"
              ? "unavailable"
              : now,
          );
        if (active.current) {
          setPlaying(false);
          setPracticing(false);
          if (recheckQueued.current) recheckSoon();
        }
      });
  }
  /** A saved model goes on to access, or back to the summary when it was opened from there. */
  async function afterSave(next: Setup | undefined) {
    if (!next || !active.current) return;
    if (
      next.status.ready ||
      ["consent_required", "no_decision_key", "no_decision_price"].includes(
        next.status.reason ?? "",
      )
    ) {
      if (changing) return openReview();
      await openAccess(shortened.current);
    } else if (next.status.reason)
      setError(statusReasonText(next.status.reason, next.config.decider, tx, next.config.provider));
  }
  async function choosePlan() {
    if (!setup) return;
    // Only a plan that answered may be saved; the panel says what to do otherwise.
    // A plan whose saved model is gone may be saved with another model it offers.
    if (plan.supported && !planChoosable(plan.check)) return;
    // The server needs the provider first. Keep the exact choice across a partial save,
    // including Standard selected explicitly when no tier has ever been saved.
    if (planFirstChoice && planPick && planOffersChoice) setPlanDraft(planPick);
    const saved =
      setup.config.provider === "codex-plan" ? setup : await read({ provider: "codex-plan" });
    if (!saved) return;
    // The model and speed picked here. A model change clears consent on the server, so the last
    // page asks to agree again.
    if (planShown && planPick && bridge.planChoose) {
      const choice = {
        ...(planPick.model !== planShown.model ? { model: planPick.model } : {}),
        // A first plan setup with the speeds shown saves its speed even when it is the default, so
        // Standard picked on purpose is never replaced by the recommended speed later. Without the
        // speeds on screen nothing was chosen, so nothing is marked as saved.
        ...(planPick.tier !== planShown.tier ||
        (planOffersChoice &&
          !planShown.tierSaved &&
          (planFirstChoice || planDraft.tier !== undefined))
          ? { tier: planPick.tier }
          : {}),
      };
      if (choice.model !== undefined || choice.tier !== undefined) {
        const result = await savePlanChoice(bridge, choice);
        if (!active.current) return;
        if (!result.ok) return fail(result.error);
        if (!plan.accept(result.value)) return fail("unavailable");
        setPlanDraft({});
      }
    }
    return afterSave(await read());
  }
  async function chooseModel() {
    if (!setup) return;
    if (choice === PLAN) return choosePlan();
    if (choice === "anthropic") {
      if (!claude) return;
      const saved = await read(claude);
      if (!saved) return;
      setClaudeDraft(null);
      if (
        saved.config.provider !== "anthropic" ||
        saved.config.model !== claude.model ||
        !saved.config.hasKey
      ) {
        setError(tx("Setup changed. Check your choice again."));
        return;
      }
      return afterSave(saved);
    }
    const preset = LIVE_AGENT_VISION_MODELS.find((p) => p.value === choice);
    if (!preset) return;
    let current: Setup | undefined = setup;
    const typed = key.trim();
    // One key for everything: a key typed here is the model's, and the checks reuse it.
    if (current.config.provider !== "openai" || typed) {
      current = await read({
        ...(current.config.provider !== "openai" ? { provider: "openai" as const } : {}),
        ...(typed ? { apiKey: typed } : {}),
      });
      if (!current) return;
      setKey("");
      setReplaceKey(false);
    }
    if (!current.config.hasKey) {
      setError(tx("Paste your OpenAI API key to continue."));
      return;
    }
    if (savedPreset(current.config) === preset && !typed) return afterSave(current);
    if (bridge.visionModels) {
      const result = await bridge.visionModels(current.config.version);
      if (!active.current) return;
      if (!result.ok) {
        if (result.error === "busy" || result.error === "not_configured") {
          setListed(null);
          if (await read()) setError(tx("Setup changed. Check your choice again."));
          return;
        }
        if (keyRejected(result.error)) {
          // The saved key does not work: ask for another one right here.
          setListed(null);
          setKey("");
          setReplaceKey(true);
        }
        fail(result.error);
        return;
      }
      setListed(result.value);
      if (!result.value.includes(preset.value)) {
        setError(
          tx("Your OpenAI account can’t use {model}. Choose another model.", {
            model: preset.label,
          }),
        );
        return;
      }
    }
    const fresh = await bridge.getConfig();
    if (!active.current) return;
    if (!fresh.ok) return fail(fresh.error);
    if (fresh.value.version !== current.config.version) {
      setListed(null);
      if (await read()) setError(tx("Setup changed. Check your choice again."));
      return;
    }
    await afterSave(
      // No check is sent: until someone picks one, the server gives an OpenAI planner OpenAI
      // Decisions where the team rules allow it, and Same model otherwise.
      await read({ model: preset.value, prices: preset.prices }),
    );
  }
  async function chooseServer() {
    if (routes.keep) {
      const current = await read();
      if (!current) return;
      if (current.config.version !== config?.version || !visionCheckFor(current.config)?.ok) {
        go("model");
        setError(tx("Setup changed. Check your choice again."));
        return;
      }
      return afterSave(current);
    }
    if (!routes.patch) return;
    const next = await read(routes.patch);
    if (!next) return;
    routes.reset();
    if (!visionCheckFor(next.config)?.ok) {
      setError(tx("The picture check wasn’t saved for this model. Check again."));
      return;
    }
    await afterSave(next);
  }
  async function launch() {
    setLostVoice(false);
    if (!setup || !status || !canStart(readiness)) return;
    // Keep the choice on the button. Losing voice access must not turn an agreement
    // to listen into a typing-only session without telling the person.
    const fresh = await refresh();
    if (!active.current || !fresh?.ready) return;
    if (
      hearAllowed &&
      (fresh.permissions.microphone !== "granted" ||
        !speechGrantMet(speechRole, fresh.permissions.speech))
    ) {
      setLostVoice(true);
      return;
    }
    const current = await bridge.getConfig();
    if (!active.current) return;
    if (!current.ok) return fail(current.error);
    if (
      current.value.version !== setup.config.version ||
      !sameLiveAgentShare(current.value.share, setup.config.share)
    ) {
      setListed(null);
      // Everything is read again from the first page, so nothing earlier is offered as Back.
      trail.current = [];
      shortened.current = false;
      go("welcome", { back: true });
      if (await read()) setError(tx("Setup changed. Review the new choices before starting."));
      return;
    }
    let reviewedVersion = setup.config.version;
    if (!consent) {
      // The agreement names the choice this page showed. A save in between (another window, the
      // picker) makes the server refuse it, so it never binds to a choice nobody reviewed.
      const saved = await read({
        expectedVersion: setup.config.version,
        consent: {
          recipients: [...status.recipients],
          version: LIVE_AGENT_CONSENT_VERSION,
          share: setup.config.share,
          ...(audio.length > 0 ? { audio: [...audio] } : {}),
        },
      });
      if (!saved?.status.ready) {
        if (saved?.status.reason)
          setError(
            statusReasonText(saved.status.reason, saved.config.decider, tx, saved.config.provider),
          );
        else if (saved) fail("unavailable");
        return;
      }
      if (!sameLiveAgentShare(saved.config.share, setup.config.share)) {
        setError(tx("Setup changed. Review the new choices before starting."));
        return;
      }
      reviewedVersion = saved.config.version;
    }
    if (!active.current) return;
    // A new grant must never upgrade the typing button the person actually pressed.
    const result = await bridge.start({
      ...(bridge.shareableApps ? { reviewedVersion } : {}),
      listen: hearAllowed,
    });
    if (!active.current) return;
    if (result.ok) {
      // The launcher shows the first-call steps, once, now that a session runs.
      window.dispatchEvent?.(new Event(LIVE_AGENT_STARTED));
      onClose();
    } else fail(result.error);
  }
  function row(name: LiveAgentPermissionName) {
    const [title, hint, Icon] = descriptions[name];
    const state = report?.permissions[name];
    const granted = state === "granted";
    const canDrag = name === "accessibility" || name === "screen";
    const pane = pendingPane === name && (state === "missing" || state === "denied");
    return (
      <div
        key={name}
        data-granted={granted || undefined}
        className={cn(
          "rounded-xl border bg-background/80 px-3.5 py-3 text-left shadow-xs motion-safe:transition-colors motion-safe:duration-300",
          granted && "border-success/30 bg-success/5",
        )}
      >
        <div className="flex items-center gap-3">
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-lg motion-safe:transition-colors motion-safe:duration-300",
              granted ? "bg-success/12 text-success-foreground" : "bg-primary/10 text-primary",
            )}
          >
            <Icon aria-hidden className="size-4.5" strokeWidth={1.9} />
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">{tx(title)}</div>
            <p className="mt-0.5 text-compact text-muted-foreground">
              {state === "relaunch"
                ? tx("Quit and reopen {host} to apply this change.", { host })
                : state === "restricted"
                  ? tx("Restricted by this Mac’s administrator.")
                  : tx(hint)}
            </p>
          </div>
          {granted ? (
            <span
              role="status"
              className="flex items-center gap-1.5 text-sm font-medium text-success-foreground"
            >
              <Tick />
              {tx("Allowed")}
            </span>
          ) : state === "relaunch" ? (
            window.desktopBridge?.relaunchForComputerUse && (
              <Button
                size="sm"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await window.desktopBridge?.relaunchForComputerUse?.();
                  })
                }
              >
                {tx("Quit and reopen")}
              </Button>
            )
          ) : (
            <Button
              size="sm"
              variant="default"
              disabled={busy || !state || state === "restricted"}
              onClick={() => void run(() => allow(name))}
            >
              {tx("Allow")}
            </Button>
          )}
        </div>
        {state === "relaunch" && canDrag && (
          <div className="flex flex-wrap gap-1">
            <Button
              variant="link"
              size="sm"
              disabled={busy}
              onClick={() => void run(() => allow(name))}
            >
              {tx("Open System Settings")}
            </Button>
            <Button
              variant="link"
              size="sm"
              disabled={busy}
              onClick={() => void run(() => allow(name, true))}
            >
              {tx("Show in Finder")}
            </Button>
          </div>
        )}
        {pane && (
          <div className="mt-3 border-t pt-3 text-sm text-muted-foreground">
            {canDrag
              ? tx("Drag {host} from the card into the macOS list, then switch it on.", { host })
              : tx("Turn on {host} in System Settings.", { host })}
            {(canDrag || name === "inputMonitoring") && (
              <Button
                size="sm"
                variant="link"
                disabled={busy}
                onClick={() => void run(() => allow(name, true))}
              >
                {tx("Show in Finder")}
              </Button>
            )}
          </div>
        )}
      </div>
    );
  }
  /** Act, See, Hear and, when needed, the stop keys: one row each, allowed rows stay listed. */
  const accessRow = (group: AccessGroup) => (
    <AccessRow
      key={group.spec.id}
      group={group}
      busy={busy}
      host={host}
      paneOpened={
        !!group.pending &&
        pendingPane === group.pending.name &&
        (group.pending.state === "missing" || group.pending.state === "denied")
      }
      canRelaunch={!!window.desktopBridge?.relaunchForComputerUse}
      onAllow={(name) => void run(() => allow(name))}
      onReveal={(name) => void run(() => allow(name, true))}
      onRelaunch={() =>
        void run(async () => {
          await window.desktopBridge?.relaunchForComputerUse?.();
        })
      }
    />
  );
  const checkAgain = (
    <Button
      disabled={busy}
      variant="outline"
      onClick={() =>
        void run(async () => {
          await refresh();
        })
      }
    >
      {busy ? tx("Checking…") : tx("Check again")}
    </Button>
  );
  const voiceReady = !!report && !missingVoice.length;
  // A check still waiting for a read never opens the microphone once the window is left.
  useEffect(() => {
    // Switching apps or hiding the window blurs it.
    const away = () => {
      if (waitingForRead.current) void leavePractice();
    };
    window.addEventListener("blur", away);
    return () => window.removeEventListener("blur", away);
  }, [bridge]);
  // "Voice is not allowed yet" goes when the missing grants arrive, so the title never goes stale.
  const voiceWasReady = useRef(voiceReady);
  useEffect(() => {
    const granted = voiceReady && !voiceWasReady.current;
    voiceWasReady.current = voiceReady;
    if (granted) setPhase((now) => (now === "noPermission" ? null : now));
  }, [voiceReady]);
  // Any words will do. A plain test phrase, so it never reads as a wake word: only the shortcut
  // starts listening. The words recognized are shown under "You said", apart from this phrase.
  const phrase = tx("Can you hear me?");
  const speechBackupOnly =
    speechRole === "backup" &&
    !!report &&
    report.permissions.microphone === "granted" &&
    !voiceGrantMet(report.permissions.speech);
  const { title, hint } = hearingCheckCopy(
    {
      phase,
      page: page === "sample" ? "sample" : "welcome",
      playing,
      needsAccess: showVoiceAccess && !voiceReady,
      localSpeech: localSpeechFlag && choosesLocalSpeech(config ?? null),
      speechBackupOnly,
      keys: config?.shortcut ? macShortcut(config.shortcut) : "",
      enabled: !!config?.enabled,
      phrase,
    },
    tx,
  );
  const shortcutKeys = macShortcut(config?.shortcut ?? "");
  // A saved plan whose limit is reached: the last page says when steps can run, not "ready".
  const planWaiting =
    config?.provider === "codex-plan" &&
    plan.check.kind === "read" &&
    plan.check.status.state === "limit_reached";
  const planResetAt =
    planWaiting && plan.check.kind === "read"
      ? resetLabel(plan.check.status.resetsAtMs)
      : undefined;
  const titles = {
    welcome: title,
    access: !access.read
      ? tx("Check access on this Mac")
      : access.all
        ? tx("All set on this Mac")
        : access.ready
          ? tx("Act and See are allowed")
          : tx("Allow access on this Mac"),
    sample: title,
    voice: tx("Talk to {name}", { name: LIVE_AGENT_NAME }),
    model: showPlanOptions ? tx("Model and speed") : tx("Choose a model"),
    review:
      view === "check"
        ? tx("Choose a safety check")
        : view === "more"
          ? tx("More options")
          : !canStart(readiness)
            ? tx("Review your setup")
            : planWaiting
              ? planResetAt
                ? tx("Ready after {time}", { time: planResetAt })
                : tx("Ready when your plan resets")
              : tx("Ready when you are"),
  };
  const accessFailure = screenBlocker ? (
    <span role="alert" className="text-sm text-error-foreground">
      {screenBlocker}
    </span>
  ) : (
    tx("Couldn’t check access. Try again when this Mac is available.")
  );
  const copy = {
    welcome: hint,
    access:
      accessCheck === "failed"
        ? accessFailure
        : !access.read
          ? tx("macOS decides what {name} may do. Checking what is allowed now.", {
              name: LIVE_AGENT_NAME,
            })
          : access.all
            ? tx(
                "{name} can act, see and hear. You can change this in System Settings at any time.",
                {
                  name: LIVE_AGENT_NAME,
                },
              )
            : access.ready
              ? tx("Hear is optional. Allow it now, or type your requests and allow it later.")
              : tx(
                  "Allow each one for {host} in System Settings. This page updates when you come back.",
                  {
                    host,
                  },
                ),
    sample: hint,
    voice: tx("Use the shortcut to open the bar. Type anytime or speak with voice access."),
    model: showPlanOptions
      ? tx(
          "Your ChatGPT plan offers these models with pictures. Your choice is saved when you continue.",
        )
      : config &&
          (config.provider === "codex-plan"
            ? // A saved plan is connected until its check says otherwise.
              plan.check.kind === "read" && !planUsable(plan.check)
            : nothingConnected(config, false) && !planUsable(plan.check))
        ? tx("Connect a model first. Pick one way below and follow its steps.")
        : tx("The model sees your screen and decides each step."),
    review:
      view === "check"
        ? tx(SAFETY_CHECK_PAGE_LINE)
        : view === "more"
          ? tx("Optional. Nothing here is needed to start.")
          : tx(
              "After setup, press {keys} to open the bar. Move the pointer to pause. Click Stop or press Esc twice to end the action and close Persi Jarvis.",
              { keys: shortcutKeys },
            ),
  };

  // Model page --------------------------------------------------------------------------------
  const preset = savedPreset(config);
  // A saved model that is no longer offered stays listed, with its saved price.
  const shown = preset && !OFFERED.includes(preset) ? [...OFFERED, preset] : OFFERED;
  const needsKey = config?.provider !== "openai" || !config.hasKey || replaceKey;
  // The server's fields or the plan's status take the room the other choices' notes would use.
  const expanded = !!routes.current || choice === PLAN || choice === "anthropic";
  // Balance the two columns whether or not the ChatGPT plan is available.
  const claudeOnLeft = !planOffered && shown.length < SERVER_ROUTES.length;
  const modelColumn = "grid content-start gap-2";
  const claudeCard = (
    <ChoiceCard
      logo={<ProviderLogo brand="claude" className="mt-0.5" />}
      checked={choice === "anthropic"}
      disabled={busy}
      onSelect={() => pick("anthropic")}
      quiet={expanded}
      title={tx("Claude")}
      note={tx("Connect directly with your Anthropic API key. Anthropic bills each use.")}
      badge={
        config?.provider === "anthropic" && config.model ? (
          <Badge tone="success">{tx("Saved")}</Badge>
        ) : undefined
      }
    />
  );
  const modelPage =
    config && showPlanOptions && planShown && planPick ? (
      <div className="mt-4 grid w-full text-left">
        <PlanChoicePanel
          status={planShown}
          model={planPick.model}
          tier={planPick.tier}
          {...(config.provider === "codex-plan" && config.consent !== null
            ? { savedModel: planShown.model }
            : {})}
          disabled={busy}
          onModel={(model) => setPlanDraft((draft) => ({ ...draft, model }))}
          onTier={(tier) => setPlanDraft((draft) => ({ ...draft, tier }))}
        />
      </div>
    ) : (
      config && (
        <div className="mt-4 grid w-full gap-4 text-left">
          <div role="radiogroup" aria-label={tx("Model")} className="grid gap-2 sm:grid-cols-2">
            <div className={modelColumn}>
              {planOffered && (
                <ChoiceCard
                  logo={<ProviderLogo brand="openai" className="mt-0.5" />}
                  checked={choice === PLAN}
                  disabled={busy}
                  onSelect={() => pick(PLAN)}
                  quiet={expanded}
                  title={tx("Your ChatGPT plan")}
                  note={(() => {
                    // A known problem replaces the general note; the open card shows it in its panel.
                    const shown = planBadge(plan.check, tx);
                    return shown && shown.tone !== "ready" && choice !== PLAN
                      ? shown.sentence
                      : tx("Uses Codex, signed in with ChatGPT, and your plan’s limits.");
                  })()}
                  badge={(() => {
                    const shown = planBadge(plan.check, tx);
                    if (shown && shown.tone !== "ready")
                      return <Badge tone="warning">{shown.label}</Badge>;
                    if (config.provider === "codex-plan")
                      return <Badge tone="success">{tx("Saved")}</Badge>;
                    return shown ? <Badge tone="success">{shown.label}</Badge> : undefined;
                  })()}
                />
              )}
              {shown.map((p) => {
                const unlisted = listed !== null && !listed.includes(p.value);
                return (
                  <ChoiceCard
                    key={p.value}
                    logo={<ProviderLogo brand="openai" className="mt-0.5" />}
                    checked={choice === p.value}
                    disabled={busy || unlisted}
                    onSelect={() => pick(p.value)}
                    quiet={expanded}
                    title={p.label}
                    note={
                      unlisted
                        ? tx("Not available on your OpenAI account.")
                        : tx(MODEL_NOTES[p.value] ?? p.hint)
                    }
                    badge={
                      preset?.value === p.value ? (
                        <Badge tone="success">{tx("Saved")}</Badge>
                      ) : p.recommended && p.value === FASTEST_VISION_MODEL ? (
                        <Badge tone="gold">{tx("Recommended for planning, fastest")}</Badge>
                      ) : p.value === FASTEST_VISION_MODEL ? (
                        <Badge tone="gold">{tx("Fastest for planning")}</Badge>
                      ) : p.recommended ? (
                        <Badge tone="gold">{tx("Recommended for planning")}</Badge>
                      ) : undefined
                    }
                    // The server's own fields take this room while they are open.
                    meta={
                      expanded
                        ? undefined
                        : `${tx("{input} to read and {output} to write, per million tokens", {
                            input: usd.format(p.prices.inputPerM),
                            output: usd.format(p.prices.outputPerM),
                          })}.${p.stepMs === null ? "" : ` ${tx(STEP_TIME_PHRASE, { seconds: stepSeconds(p.stepMs) })}`}`
                    }
                  />
                );
              })}
              {claudeOnLeft && claudeCard}
            </div>
            <div className={modelColumn}>
              {!claudeOnLeft && claudeCard}
              {SERVER_ROUTES.map((id) => {
                return (
                  <ChoiceCard
                    key={id}
                    logo={
                      id === "custom" ? (
                        <ServerIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
                      ) : (
                        <ProviderLogo brand={id} className="mt-0.5" />
                      )
                    }
                    checked={choice === id}
                    disabled={busy}
                    onSelect={() => pick(id)}
                    quiet={expanded}
                    title={
                      id === "openrouter"
                        ? "OpenRouter"
                        : id === "ollama"
                          ? "Ollama"
                          : tx("Custom server")
                    }
                    note={
                      id === "openrouter"
                        ? tx("Choose a hosted model. OpenRouter bills each use.")
                        : id === "ollama"
                          ? tx("Use a downloaded model on this Mac for free.")
                          : tx("Connect another OpenAI-compatible server.")
                    }
                    badge={<RouteBadge draft={routes.get(id)} config={config} />}
                  />
                );
              })}
            </div>
          </div>
          {choice === "anthropic" ? (
            <ClaudePlanner
              key={config.version}
              config={config}
              bridge={bridge}
              busy={busy}
              selected={claude?.model}
              onSelect={(patch) => {
                setError("");
                setClaudeDraft(patch);
              }}
            />
          ) : routes.current ? (
            <RoutePanel
              key={routes.current.id}
              draft={routes.current}
              update={routes.update}
              run={run}
              bridge={bridge}
              busy={busy}
              config={config}
              refresh={read}
            />
          ) : !choice ? (
            <p role="alert" className="text-sm text-muted-foreground">
              {tx("Choose a model to continue.")}
            </p>
          ) : choice === PLAN ? (
            plan.supported ? (
              <div className="grid gap-3">
                <PlanStatusPanel
                  check={plan.check}
                  disabled={busy}
                  hideNext={!!planSteps?.waiting}
                  onRecheck={() => void plan.recheck()}
                  {...(planPick && planOffersChoice
                    ? {
                        choice: {
                          label: tx("Model and speed"),
                          summary: planSummary(
                            planShown?.models.find((entry) => entry.id === planPick.model),
                            planPick.model,
                            planPick.tier,
                            tx,
                          ),
                          onOpen: openPlanOptions,
                        },
                      }
                    : {})}
                >
                  {planSteps && (planSteps.waiting || planWalked) && (
                    <PlanConnectSteps check={plan.check} />
                  )}
                </PlanStatusPanel>
                {/* A first plan setup starts on the recommended speed: say so, and what it uses,
                    before Continue saves it. */}
                {planFirstChoice &&
                  planPick &&
                  planOffersChoice &&
                  planDraft.tier === undefined &&
                  planPick.tier !== planShown?.tier &&
                  (() => {
                    const entry = planShown?.models.find((item) => item.id === planPick.model);
                    return (
                      <p className="text-xs text-muted-foreground" data-plan-recommended>
                        {tx("{tier} is recommended for a new setup and is saved with Continue.", {
                          tier: tx(LIVE_AGENT_PLAN_TIER_TEXT[planPick.tier].label),
                        })}
                        {entry
                          ? ` ${planUsageLine(entry, planTierRuns(planPick.tier, entry), tx)}`
                          : ""}
                      </p>
                    );
                  })()}
              </div>
            ) : null
          ) : needsKey ? (
            <div className={cn("grid gap-3", !config.hasKey && "-mt-2")}>
              {!config.hasKey && (
                <KeyConnectSteps
                  cap={usd.format(config.capUsd)}
                  keysLink={
                    <a
                      href={OPENAI_KEYS_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="text-primary underline underline-offset-2"
                    >
                      platform.openai.com
                    </a>
                  }
                />
              )}
              <Field
                label={tx("OpenAI API key")}
                hideLabel={!config.hasKey}
                // The steps above already say where to get a key and where it is kept.
                hint={
                  !config.hasKey
                    ? undefined
                    : renderRich(
                        tx(
                          "Get one at {a}. It stays in this Mac’s secret store and is used for every OpenAI request.",
                        ),
                        {
                          a: (
                            <a
                              href={OPENAI_KEYS_URL}
                              target="_blank"
                              rel="noreferrer"
                              className="text-primary underline underline-offset-2"
                            >
                              platform.openai.com
                            </a>
                          ),
                        },
                      )
                }
              >
                {(id) => (
                  <Input
                    id={id}
                    disabled={busy}
                    type="password"
                    autoComplete="off"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    placeholder={tx("Paste your OpenAI API key")}
                  />
                )}
              </Field>
            </div>
          ) : (
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <CheckCircle2Icon aria-hidden className="size-4 text-success-foreground" />
              {preset?.value === choice
                ? tx("Your OpenAI key and this model are saved.")
                : tx("Your OpenAI key is saved.")}
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setListed(null);
                  setReplaceKey(true);
                }}
              >
                {tx("Replace key")}
              </Button>
            </p>
          )}
        </div>
      )
    );

  // Last page ---------------------------------------------------------------------------------
  const recipients = status?.recipients ?? [];
  // The server uses a hostname for a compatible model and a product name for Jev.
  const jevRecipient = recipients.find((name) => name === "OpenRouter" || name === "TypeSafe");
  const jevSuggested = !!config && suggestsJev(config, jevSettings);
  const sharedKey = config?.provider === "openai" && config.hasKey;
  const needsCheckKey =
    config?.decider === "openai-decisions" && !sharedKey && config.hasDecisionsKey !== true;
  // The plan's own label for the Same model card, never the raw id.
  const plannerLabel = config
    ? ((config.provider === PLAN
        ? planShown?.models.find((entry) => entry.id === config.model)?.label
        : undefined) ?? friendlyModel(config.model))
    : "";
  // Jev chosen without a provider or key: it is finished right in the summary.
  const needsJev = config?.decider === "jev" && status?.reason === "no_decision_key";
  // A resumed window says why on the page it opened for, until that reason is fixed.
  const whyShown =
    !!why &&
    !!config &&
    status?.reason === why &&
    page === (MODEL_REASONS.includes(why) ? "model" : "review") &&
    !editing &&
    !showPlanOptions;
  const resumeReason = whyShown && why && config && (
    <span
      role="status"
      data-resume-reason={why}
      className="text-sm font-medium text-warning-foreground"
    >
      {tx("One step before {name} opens.", { name: LIVE_AGENT_NAME })}{" "}
      {statusReasonText(why, config.decider, tx, config.provider)}
    </span>
  );
  // While the check is missing its key, explain the choice in place of the launch instructions.
  // The shortcut and stop instructions return as soon as the person can agree and start.
  const explainKey = whyShown && why === "no_decision_key";
  // The Voice row uses the same Hear reading as the Start button.
  const summary = config
    ? setupSummary(
        {
          config,
          model:
            config.provider === "codex-plan" && planShown
              ? planSummary(
                  planShown.models.find((entry) => entry.id === config.model),
                  friendlyModel(config.model),
                  planShown.tier,
                  tx,
                )
              : friendlyModel(config.model),
          hearAllowed,
          appleSpeech: voiceGrantMet(lastReport?.permissions.speech),
          jev: jevRecipient ?? null,
          cap: usd.format(config.capUsd),
        },
        tx,
      )
    : null;
  const checkKeyField = (
    <form
      className="grid gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        const typed = checkKey.trim();
        if (!typed) return;
        setCheckKey("");
        void run(async () => {
          await read({ decisionsApiKey: typed });
        });
      }}
    >
      <div className="flex items-center gap-2">
        <Input
          aria-label={tx("OpenAI API key for safety checks")}
          type="password"
          autoComplete="off"
          disabled={busy}
          value={checkKey}
          placeholder={tx("Paste your OpenAI API key")}
          onChange={(event) => setCheckKey(event.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" disabled={busy || !checkKey.trim()}>
          {tx("Save")}
        </Button>
      </div>
    </form>
  );
  // OpenAI Decisions with no key: nothing starts, so nothing is sent or charged. The way on is a
  // key, or another check picked here in one click; the Safety check page says what each costs and
  // agreeing again comes with the next start. The check is never switched by itself, and Built-in
  // rules only is not offered as a way around a missing key. One line, so the summary keeps its
  // height. On the ChatGPT plan it says why: OpenAI Decisions takes only an OpenAI API key, never
  // the plan sign-in, so Same model, which needs no key, is offered first.
  const jevReady = jevSettings.provider !== "off" && jevSettings.apiKey.length > 0;
  const missingKeyLine = config && (
    <span role="alert" data-missing-check-key>
      {config.provider === PLAN
        ? (summary?.safety ?? tx("Needs an API key, not your plan."))
        : tx("Add an OpenAI key below, or use")}{" "}
      {missingKeyAlternatives({ provider: config.provider, jevReady }).map((decider, index) => (
        <Fragment key={decider}>
          {index > 0 && ` ${tx("or")} `}
          <Button
            size="sm"
            variant="link"
            className="h-auto p-0 align-baseline"
            disabled={busy}
            aria-label={tx("Use {check}", { check: deciderTitle(decider, tx) })}
            onClick={() =>
              void run(async () => {
                await read({ decider });
              })
            }
          >
            {index === 0 && config.provider === PLAN
              ? tx("Use {check}", { check: deciderTitle(decider, tx) })
              : deciderTitle(decider, tx)}
          </Button>
        </Fragment>
      ))}
      .
    </span>
  );
  const jevConnection = (hint = true) =>
    environmentId ? (
      <JevConnection
        environmentId={environmentId}
        disabled={busy}
        hint={hint}
        onSaved={() =>
          void run(async () => {
            await read();
          })
        }
      />
    ) : (
      <p className="text-sm text-muted-foreground">
        {tx("Jev is set up in the Persi app on this Mac.")}
      </p>
    );
  const deciderEditor = config && (
    <div className="grid w-full gap-3 text-left">
      <p className="text-xs text-muted-foreground">{tx(DECIDER_MEASURED)}</p>
      {jevSuggested && <p className="text-sm">{tx(JEV_SUGGESTED)}</p>}
      <div role="radiogroup" aria-label={tx("Safety check")} className="grid gap-2">
        {deciderOrder(config).map((decider) => (
          <ChoiceCard
            key={decider}
            checked={config.decider === decider}
            disabled={busy}
            onSelect={() => {
              if (decider === config.decider) return;
              void run(async () => {
                await read({ decider });
              });
            }}
            title={deciderTitle(decider, tx)}
            note={deciderLine(decider, config, tx, plannerLabel)}
          />
        ))}
      </div>
      {config.decider === "jev" && jevConnection()}
      {needsCheckKey && (
        <>
          <p role="alert" className="text-sm text-muted-foreground">
            {tx(MISSING_DECISIONS_KEY_SHORT)}
          </p>
          {checkKeyField}
        </>
      )}
    </div>
  );
  const deciderDetail = needsCheckKey ? (
    missingKeyLine
  ) : needsJev ? (
    <span role="alert">
      {tx("Choose where Jev runs and add its key, or pick another safety check.")}
    </span>
  ) : (
    summary?.safety
  );
  // Voice settings sit together, the spending limit apart. Each row wraps on a narrow window.
  const optionRow = "flex flex-wrap items-center justify-between gap-x-4 gap-y-2";
  const moreOptions = config && (
    <div className="grid gap-5">
      <section aria-labelledby="ask-persi-more-voice" className="grid gap-3">
        <h3 id="ask-persi-more-voice" className="text-sm font-semibold">
          {tx("Voice")}
        </h3>
        <div className={optionRow}>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{tx("Speak replies")}</p>
            <p className="text-sm text-muted-foreground">
              {tx("Off by default. Replies are read aloud with your Mac voice.")}
            </p>
          </div>
          <Switch
            checked={config.speak}
            disabled={busy}
            aria-label={tx("Speak replies")}
            onCheckedChange={(speak) => saveOptions(() => {}, speak)}
          />
        </div>
        <div className={optionRow}>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{tx("Hear a sample")}</p>
            <p className="text-sm text-muted-foreground">
              {tx("Hear how replies sound. Nothing plays until you press a button.")}
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            data-return="voice-options"
            onClick={() => saveOptions(openSample)}
          >
            {tx("Voice options")}
            <ChevronRightIcon aria-hidden className="size-4" />
          </Button>
        </div>
      </section>
      <section aria-labelledby="ask-persi-more-spending" className="grid gap-3">
        <h3 id="ask-persi-more-spending" className="text-sm font-semibold">
          {tx("Spending")}
        </h3>
        <div className={optionRow}>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{tx("Spending limit")}</p>
            <p className="text-sm text-muted-foreground">
              {tx("For each time you call it, in US dollars, from {min} to {max}.", {
                min: usd.format(LIVE_AGENT_CAP_USD.min),
                max: usd.format(LIVE_AGENT_CAP_USD.max),
              })}
              {audio.length > 0 && " " + tx("OpenAI transcription is billed separately.")}
            </p>
          </div>
          <Input
            aria-label={tx("Spending limit")}
            className="w-24"
            inputMode="decimal"
            autoComplete="off"
            disabled={busy}
            value={cap}
            onChange={(event) => setCap(event.target.value)}
          />
        </div>
      </section>
    </div>
  );
  const reviewPage = config && status && summary && (
    <div className="mt-2 w-full text-left">
      {view === "check" ? (
        deciderEditor
      ) : view === "more" ? (
        moreOptions
      ) : (
        <dl className="divide-y divide-border/70 border-y border-border/70">
          <SummaryRow
            label={
              <>
                {tx("Model")}
                <InfoTip label={tx("About {topic}", { topic: tx("Model") })}>
                  {tx(MODEL_ROLE)}
                </InfoTip>
              </>
            }
            value={
              config.provider === "codex-plan" ? (
                <span className="inline-flex flex-wrap items-center gap-2">
                  {tx("Your ChatGPT plan")}
                  {planWaiting && <Badge tone="warning">{tx("Limit reached")}</Badge>}
                </span>
              ) : (
                friendlyModel(config.model)
              )
            }
            detail={
              planWaiting
                ? summary.model +
                  " " +
                  (planResetAt
                    ? tx("Steps are refused until {time}.", { time: planResetAt })
                    : tx("Steps are refused until your plan resets."))
                : summary.model
            }
            action={
              <Button
                size="sm"
                variant="link"
                disabled={busy}
                data-return="change-model"
                onClick={() => {
                  go("model", { opener: "change-model" });
                  setChanging(true);
                }}
              >
                {tx("Change")}
              </Button>
            }
          />
          <SummaryRow
            label={
              <>
                {tx("Safety check")}
                <InfoTip label={tx("About {topic}", { topic: tx("Safety check") })}>
                  {config.decider === "off"
                    ? tx("Built-in rules still ask before risky steps.")
                    : tx(SAFETY_CHECK_ROLE)}
                </InfoTip>
              </>
            }
            value={deciderTitle(config.decider, tx)}
            detail={deciderDetail}
            action={
              <Button
                size="sm"
                variant="link"
                disabled={busy}
                data-return="change-check"
                onClick={() => openView("check", "change-check")}
              >
                {tx("Change")}
              </Button>
            }
          >
            {needsCheckKey && checkKeyField}
            {needsJev && jevConnection(false)}
            {jevSuggested && !needsCheckKey && (
              <div className="grid justify-items-start gap-1.5">
                <p className="text-sm text-muted-foreground">
                  {tx("Jev on OpenRouter stopped 32 of 33 risky test steps.")}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await read({ decider: "jev" });
                    })
                  }
                >
                  {tx("Use Jev")}
                </Button>
              </div>
            )}
          </SummaryRow>
          <SummaryRow
            label={
              <>
                {tx("What leaves this Mac")}
                <InfoTip label={tx("About {topic}", { topic: tx("What leaves this Mac") })}>
                  {modelShareText(config.share, tx) +
                    (config.decider !== "off"
                      ? " " + tx("Checks get the request, action, target and app as text only.")
                      : "") +
                    (audio.length > 0
                      ? " " +
                        tx(
                          "After setup, OpenAI receives microphone audio for spoken requests when a key is available.",
                        )
                      : "") +
                    (summary.local ? " " + tx("A local server may forward data.") : "")}
                </InfoTip>
              </>
            }
            detail={
              <span className="text-foreground" data-summary="leaves" aria-live="polite">
                {recipients.length === 0
                  ? tx("Nothing is sent until setup is finished.")
                  : summary.leaves}
              </span>
            }
            action={
              bridge.shareableApps && (
                <SharePicker
                  bridge={bridge}
                  share={config.share}
                  busy={busy}
                  choose={(share) =>
                    void run(async () => {
                      await read({ share });
                    })
                  }
                />
              )
            }
          />
          <SummaryRow
            label={tx("Cost")}
            detail={
              <span className="text-foreground" data-summary="cost">
                {summary.cost}
              </span>
            }
          />
          <SummaryRow
            label={tx("Voice")}
            detail={
              <span className="text-foreground" data-summary="voice">
                {summary.voice}
              </span>
            }
            action={
              // The talk shortcut, speech to text and spoken replies, on the voice step.
              // A one-line row: the link keeps the row at its text height.
              <Button
                size="sm"
                variant="link"
                className="-my-1"
                disabled={busy}
                data-return="change-voice"
                onClick={() => go("voice", { opener: "change-voice" })}
              >
                {tx("Change")}
              </Button>
            }
          />
          <SummaryRow
            label={tx("It asks first")}
            detail={
              <span className="text-foreground">
                {tx("Before it sends, pays, deletes, types a password or submits a sign-in.")}
              </span>
            }
          />
        </dl>
      )}
      {!editing && (
        <Button
          size="sm"
          variant="ghost-muted"
          className="mt-2 -ml-2"
          disabled={activity === "working"}
          data-return="more-options"
          onClick={() => openView("more", "more-options")}
        >
          {tx("More options")}
          <ChevronRightIcon aria-hidden className="size-4" />
        </Button>
      )}
      {!ready && status.reason && !needsCheckKey && !needsJev && !whyShown && (
        <p role="alert" className="mt-3 text-sm text-warning-foreground">
          {statusReasonText(status.reason, config.decider, tx, config.provider)}
        </p>
      )}
      {ready && !editing && (
        // One reason Start is off, from the same reading the access step shows. Nothing when
        // everything is allowed: agreeing is the button's job, not a warning.
        <ReadinessNote
          readiness={readiness}
          screenBlocker={screenBlocker}
          host={host}
          busy={busy}
          canRelaunch={!!window.desktopBridge?.relaunchForComputerUse}
          onCheck={recheckSoon}
          onOpen={(name) => void run(() => allow(name))}
          onRelaunch={() =>
            void run(async () => {
              await window.desktopBridge?.relaunchForComputerUse?.();
            })
          }
        />
      )}
    </div>
  );

  // Only the first page advances after choosing a replacement.
  const pickShortcut = (shortcut: string) =>
    page === "welcome" ? begin(shortcut) : changeShortcut(shortcut);
  const shortcutAlternatives = (
    <div className="mt-2 w-full rounded-xl border p-4 text-sm">
      {!error && (
        <p role="alert" className="text-error-foreground">
          {tx("{shortcut} is taken by another app or feature. Choose a different shortcut.", {
            shortcut: macShortcut(conflict ?? ""),
          })}
        </p>
      )}
      <div className="mt-3 flex flex-wrap justify-center gap-2">
        {FIRST_SHORTCUTS.filter(
          (shortcut) => !conflicts.includes(shortcut) && shortcut !== config?.shortcut,
        ).map((shortcut) => (
          <Button
            key={shortcut}
            variant="outline"
            disabled={busy}
            onClick={() => void run(() => pickShortcut(shortcut))}
          >
            {macShortcut(shortcut)}
          </Button>
        ))}
        <ShortcutRecorder
          disabled={busy}
          onRecord={(shortcut) => void run(() => pickShortcut(shortcut))}
        />
      </div>
    </div>
  );

  // Voice step -------------------------------------------------------------------------------
  const voicePage = config && (
    <div className="mt-1 grid w-full gap-3 text-left">
      <section aria-labelledby="ask-persi-talk-keys" className="grid gap-2">
        <div className="flex items-center justify-between gap-3">
          <h3 id="ask-persi-talk-keys" className="text-sm font-medium">
            {tx("Talk shortcut")}
          </h3>
          <ShortcutRecorder
            disabled={busy}
            variant="link"
            onRecord={(shortcut) => void run(() => changeShortcut(shortcut))}
          />
        </div>
        <TalkKeys
          key={config.shortcut}
          shortcut={config.shortcut}
          tested={conflict ? null : tested}
          unavailable={conflict === config.shortcut}
        />
        {conflict && (
          <p role="alert" className="text-sm text-error-foreground">
            {tx("{shortcut} is taken by another app or feature. Select Change to pick another.", {
              shortcut: macShortcut(conflict),
            })}
          </p>
        )}
      </section>
      <section aria-labelledby="ask-persi-speech" className="grid gap-2">
        <h3 id="ask-persi-speech" className="text-sm font-medium">
          {tx("Speech to text")}
        </h3>
        <WithLocalSpeech environmentId={environmentId}>
          {(local) => (
            <JarvisSpeechSetup
              config={config}
              local={local}
              busy={busy}
              save={(patch) => void run(() => read(patch))}
            />
          )}
        </WithLocalSpeech>
        {access.read && !hearAllowed && (
          <p role="alert" className="flex flex-wrap items-center gap-x-2 text-sm">
            <span className="text-warning-foreground">
              {tx("Hear is not allowed yet. You can type until it is.")}
            </span>
            <Button
              size="sm"
              variant="link"
              className="h-auto px-0"
              disabled={busy}
              data-return="allow-hear"
              onClick={() => void run(() => openAccess())}
            >
              {tx("Allow Hear")}
            </Button>
          </p>
        )}
      </section>
      <div className="flex items-center justify-between gap-4 rounded-lg border px-3.5 py-2">
        <div>
          <p className="text-sm font-medium">{tx("Also speak replies")}</p>
          <p className="text-sm text-muted-foreground">
            {tx("Off by default. Replies are read aloud with your Mac voice.")}
          </p>
        </div>
        <Switch
          checked={speakDraft}
          disabled={busy}
          aria-label={tx("Also speak replies")}
          onCheckedChange={setSpeakDraft}
        />
      </div>
    </div>
  );
  // Leaves the voice step and saves a changed spoken-replies choice.
  async function finishVoice() {
    if (config && speakDraft !== config.speak) {
      if (!(await read({ speak: speakDraft }))) return;
    }
    if (active.current) await openReview();
  }

  // Back names where it goes when that is an inner screen's parent, for screen readers.
  const backLabel = showPlanOptions
    ? undefined
    : backTo?.page === "review" && backTo.view === "more"
      ? tx("Back to More options")
      : backTo?.page === "review" && (editing || page !== "review")
        ? tx("Back to the summary")
        : undefined;

  // Each grant makes the voice ring pulse once.
  const grants = page === "access" ? access.allowed : 0;
  const leftAligned = page === "model" || page === "review" || page === "voice";
  if (resuming)
    return (
      <div ref={pageMotion} className="flex min-h-0 flex-1 flex-col">
        <div data-slot="hands-body" className="min-h-0 flex-1 overflow-y-auto pb-8">
          <AskPersiHero compact phase={null} />
          <div className="flex flex-col items-center gap-2 px-6 pt-5 text-center sm:px-10">
            <DialogTitle className="text-2xl font-semibold tracking-tight pe-0!">
              {LIVE_AGENT_NAME}
            </DialogTitle>
            <DialogDescription className="max-w-md text-base text-muted-foreground">
              {tx("Checking what is still needed…")}
            </DialogDescription>
          </div>
        </div>
      </div>
    );
  return (
    <div ref={pageMotion} className="flex min-h-0 flex-1 flex-col">
      <div data-slot="hands-body" className="min-h-0 flex-1 overflow-y-auto">
        {page === "welcome" || page === "sample" ? (
          <AskPersiHero
            phase={phase}
            level={level}
            busy={activity === "working" || practicing || (page === "sample" && !voiceReady)}
            playing={playing}
            phrase={phrase}
            flightFrom={page === "welcome" ? flight : null}
            onMic={() =>
              practicing ? void leavePractice() : rehearse("voiceCheck", page === "sample")
            }
          />
        ) : page === "access" ? (
          <AskPersiHero compact phase={null} pulse={grants} />
        ) : null}
        <div
          className={cn(
            "flex flex-col gap-2 px-6 sm:px-10",
            // On a phone the title starts below the star and close buttons, never under them.
            leftAligned ? "items-start pt-5 max-sm:pt-16" : "items-center pt-5 text-center",
          )}
          aria-live="polite"
        >
          {/* A centred title needs no room for the close button, which sits above the hero. */}
          <DialogTitle
            className={cn("text-2xl font-semibold tracking-tight", !leftAligned && "pe-0!")}
          >
            {titles[page]}
          </DialogTitle>
          {/* What was recognized comes first, right under the result it belongs to. */}
          {(page === "welcome" || page === "sample") && (
            <HearingCheckWords phase={phase} said={said} />
          )}
          <DialogDescription
            className={cn("text-base text-muted-foreground", !leftAligned && "max-w-md")}
          >
            {explainKey ? resumeReason : copy[page]}
          </DialogDescription>
          {!explainKey && resumeReason}
          {/* Apple speech is OpenAI's backup: say what it does before it is asked for (unless the noPermission hint already says so). */}
          {((page === "welcome" &&
            showVoiceAccess &&
            !(phase === "noPermission" && speechBackupOnly)) ||
            (page === "sample" && !practicing)) &&
            report &&
            speechRole === "backup" &&
            !voiceGrantMet(report.permissions.speech) && (
              <p data-speech-backup="" className="text-compact text-muted-foreground">
                {tx(
                  "OpenAI hears your requests. This mic check, and any request OpenAI can’t hear, use Apple speech recognition on this Mac. You can turn on Persi Jarvis without it.",
                )}
              </p>
            )}
          {page === "welcome" &&
            showVoiceAccess &&
            (report ? (
              <div className="mt-2 grid w-full gap-2">{voiceRows.map(row)}</div>
            ) : (
              checkAgain
            ))}
          {page !== "voice" && tested && !conflict && <ShortcutWorks />}
          {page !== "voice" && conflict !== undefined && shortcutAlternatives}
          {page === "access" && config && (
            <div className="mt-1 grid w-full gap-2">
              <div className="flex justify-center">
                <AccessCount summary={access} />
              </div>
              {access.groups.map(accessRow)}
              {access.stop && accessRow(access.stop)}
            </div>
          )}
          {page === "voice" && voicePage}
          {page === "sample" && !practicing && (
            <>
              {!report ? (
                checkAgain
              ) : missingVoice.length > 0 ? (
                <div className="mt-2 grid w-full gap-2">{voiceRows.map(row)}</div>
              ) : (
                <>
                  <div className="mt-2 flex flex-wrap justify-center gap-2">
                    {report?.hasRehearsal && (
                      <Button disabled={busy} onClick={() => rehearse("rehearsalCheck", true)}>
                        {tx("Try ElevenLabs demo")}
                      </Button>
                    )}
                    {paid && (
                      <Button
                        variant={report?.hasRehearsal ? "outline" : "default"}
                        disabled={busy}
                        onClick={() => rehearse("elevenLabsCheck", true)}
                      >
                        {tx("Try ElevenLabs")}
                      </Button>
                    )}
                    <Button
                      variant={paid || report?.hasRehearsal ? "outline" : "default"}
                      disabled={busy}
                      onClick={() => rehearse("voiceCheck", true)}
                    >
                      {tx("Try Mac voice")}
                    </Button>
                  </div>
                  {report?.hasRehearsal && (
                    <p className="text-sm text-muted-foreground">
                      {tx("The demo plays a saved ElevenLabs reply offline. Repeat it for free.")}
                    </p>
                  )}
                  <p className="text-sm text-muted-foreground">
                    {paid
                      ? tx(
                          "ElevenLabs receives one sample sentence. Voice credits apply. Your audio stays on this Mac.",
                        )
                      : report?.hasRehearsal
                        ? null
                        : canEditVoice
                          ? tx("The Mac voice is free. ElevenLabs is optional.")
                          : tx("The Mac voice is free.")}
                  </p>
                </>
              )}
              {canEditVoice && (
                <Button variant="link" size="sm" disabled={busy} onClick={() => setVoiceOpen(true)}>
                  {paid ? tx("Change ElevenLabs voice") : tx("Connect ElevenLabs")}
                </Button>
              )}
              {canEditVoice && voiceOpen && (
                <VoiceSettings
                  startWithElevenLabs
                  controlledOpen
                  onControlledOpenChange={setVoiceOpen}
                />
              )}
            </>
          )}
          {page === "model" && modelPage}
          {page === "review" && reviewPage}
          {visibleError && (
            <p role="alert" className="flex items-start gap-2 text-sm text-error-foreground">
              <AlertCircleIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span className="flex-1">{visibleError}</span>
              {!error && lostVoiceName && lostVoiceState !== "restricted" && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void run(() => allow(lostVoiceName))}
                >
                  {lostVoiceState === "missing" ? tx("Allow") : tx("Open System Settings")}
                </Button>
              )}
            </p>
          )}
        </div>
      </div>
      {/* A reused Back or Done button would keep focus when the destination has its own
          footer. Let the returning screen restore focus to the control that opened it. */}
      <div
        key={`${page}-${view}-${showPlanOptions}`}
        data-slot="hands-footer"
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-5 pt-3 pb-5"
      >
        {!backTo && !showPlanOptions ? (
          <span />
        ) : (
          <Button
            disabled={backDisabled}
            variant="ghost"
            aria-label={backLabel}
            onClick={() => goBack()}
          >
            <ChevronLeftIcon />
            {tx("Back")}
          </Button>
        )}
        {page === "welcome" && (
          <Button
            disabled={busy}
            onClick={() =>
              void leavePractice(
                () =>
                  void run(async () => {
                    if (!config) {
                      await read();
                      return;
                    }
                    await begin();
                  }),
              )
            }
          >
            {!config && error
              ? tx("Retry")
              : config?.enabled
                ? tx("Continue")
                : tx("Turn on {name}", { name: LIVE_AGENT_NAME })}
          </Button>
        )}
        {page === "access" &&
          (access.ready ? (
            <Button
              disabled={busy}
              onClick={() =>
                shortened.current && backTo?.page !== "voice" ? void run(openReview) : go("voice")
              }
            >
              {access.all ? tx("Continue") : tx("Continue without Hear")}
            </Button>
          ) : (
            checkAgain
          ))}
        {page === "voice" && (
          <Button disabled={busy} onClick={() => void run(finishVoice)}>
            {tx("Continue")}
          </Button>
        )}
        {page === "model" &&
          (showPlanOptions ? (
            <Button disabled={busy} onClick={closePlanOptions}>
              {tx("Done")}
            </Button>
          ) : (
            <Button
              disabled={
                busy ||
                !choice ||
                (choice === "anthropic" && !claude) ||
                (!!routes.current && !routes.keep && !routes.patch) ||
                planBlocked
              }
              aria-describedby={planBlocked ? continueHint : undefined}
              onClick={() => void run(routes.current ? chooseServer : chooseModel)}
            >
              {tx("Continue")}
            </Button>
          ))}
        {page === "sample" && (
          <Button disabled={backDisabled} onClick={() => back()}>
            {tx("Done")}
          </Button>
        )}
        {page === "model" && !showPlanOptions && planBlocked && (
          <p id={continueHint} className="w-full text-right text-xs text-muted-foreground">
            {plan.check.kind === "idle" || plan.check.kind === "checking"
              ? tx("Checking your ChatGPT plan.")
              : tx("Continue turns on when your ChatGPT plan is ready. Or choose another model.")}
          </p>
        )}
        {page === "review" &&
          (editing ? (
            <Button disabled={backDisabled} onClick={() => back()}>
              {tx("Done")}
            </Button>
          ) : (
            <Button
              disabled={busy || !canStart(readiness)}
              aria-describedby={startHint}
              onClick={() => void run(launch)}
            >
              {hearAllowed
                ? consent
                  ? tx("Listen once")
                  : tx("Agree and listen once")
                : consent
                  ? tx("Start with typing")
                  : tx("Agree and start with typing")}
            </Button>
          ))}
        {page === "review" && !editing && (
          <p id={startHint} className="w-full text-right text-xs text-muted-foreground">
            {hearAllowed
              ? tx(
                  "The mic turns off after one request or 8 seconds without speech. Press your shortcut to speak again, or click the mic to keep listening.",
                )
              : tx("The mic stays off. Type your request in the bar at the top of your screen.")}
          </p>
        )}
      </div>
    </div>
  );
}

const PAGE_ORDER: readonly Page[] = ["welcome", "model", "access", "voice", "review", "sample"];
/**
 * The window's content settles on the handoff's sheet spring (k 220, c 22) when it opens, and
 * pages slide in on its step spring (k 200, c 24) from the side they come from. With reduced
 * motion pages only fade. The dialog keeps its own short entrance, so focus lands on time.
 */
function usePageMotion(page: Page): RefObject<HTMLDivElement | null> {
  const root = useRef<HTMLDivElement>(null);
  const previous = useRef(page);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof el.animate !== "function" || reducedMotion()) return;
    const { easing, duration } = springCurve(220, 22);
    el.animate([{ transform: "translateY(10px) scale(0.97)" }, { transform: "none" }], {
      duration,
      easing,
    });
  }, []);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = page;
    const el = root.current;
    if (from === page || !el || typeof el.animate !== "function") return;
    if (reducedMotion()) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: "ease-out" });
      return;
    }
    const side = PAGE_ORDER.indexOf(page) < PAGE_ORDER.indexOf(from) ? -1 : 1;
    const { easing, duration } = springCurve(200, 24);
    el.animate([{ transform: `translateX(${side * 24}px)` }, { transform: "none" }], {
      duration,
      easing,
    });
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
  }, [page]);
  return root;
}

const MODIFIER_NAMES: Readonly<Record<string, string>> = {
  ControlLeft: "Control",
  ControlRight: "Control",
  AltLeft: "Alt",
  AltRight: "Alt",
  MetaLeft: "Command",
  MetaRight: "Command",
  ShiftLeft: "Shift",
  ShiftRight: "Shift",
};

/** Turns the next chord pressed into an accelerator. Only physical key positions are read. */
export function acceleratorFromKeys(codes: readonly string[], code: string): string | null {
  const key = /^Key([A-Z])$/.exec(code)?.[1] ?? /^Digit(\d)$/.exec(code)?.[1];
  if (!key) return null;
  const order = ["Command", "Control", "Alt", "Shift"];
  const modifiers = order.filter((name) => codes.some((held) => MODIFIER_NAMES[held] === name));
  if (modifiers.length === 0 || (modifiers.length === 1 && modifiers[0] === "Shift")) return null;
  return [...modifiers, key].join("+");
}

function ShortcutRecorder({
  disabled,
  onRecord,
  variant = "outline",
}: {
  disabled: boolean;
  onRecord: (shortcut: string) => void;
  variant?: "outline" | "link";
}) {
  const tx = useTx();
  const [recording, setRecording] = useState(false);
  const record = useRef(onRecord);
  useEffect(() => {
    record.current = onRecord;
  }, [onRecord]);
  useEffect(() => {
    if (!recording) return;
    // The app's own shortcuts are let go while recording, so pressing one records it instead
    // of starting that feature. They come back before the new shortcut is saved.
    const release = holdAppShortcuts();
    const held = new Set<string>();
    const onDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      // Escape cancels the recording only; the setup window stays open.
      if (event.code === "Escape") {
        setRecording(false);
        return;
      }
      if (MODIFIER_NAMES[event.code]) {
        held.add(event.code);
        return;
      }
      const shortcut = acceleratorFromKeys([...held], event.code);
      if (!shortcut) return;
      setRecording(false);
      void release().then(() => record.current(shortcut));
    };
    const onUp = (event: KeyboardEvent) => held.delete(event.code);
    const stop = () => setRecording(false);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") stop();
    };
    window.addEventListener("keydown", onDown, true);
    window.addEventListener("keyup", onUp, true);
    window.addEventListener("blur", stop);
    window.addEventListener("pagehide", stop);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", stop);
      window.removeEventListener("pagehide", stop);
      document.removeEventListener("visibilitychange", onVisibility);
      void release();
    };
  }, [recording]);
  return (
    <Button
      variant={recording ? "default" : variant}
      size={variant === "link" ? "sm" : "default"}
      disabled={disabled}
      aria-pressed={recording}
      onClick={() => setRecording(!recording)}
    >
      {recording ? tx("Press your shortcut…") : tx("Change")}
    </Button>
  );
}
