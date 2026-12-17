import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_CAP_USD,
  LIVE_AGENT_CONSENT_VERSION,
  FASTEST_VISION_MODEL,
  LIVE_AGENT_VISION_MODELS,
  OPENAI_DECISIONS_MODEL,
  consentCovers,
  isAllowedBaseUrl,
  parseConfigPatch,
  STEP_TIME_PHRASE,
  stepSeconds,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentDecider,
  type LiveAgentPermissionReport,
  type LiveAgentPermissionName,
  type LiveAgentStatus,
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
} from "lucide-react";
import { AccessCount, AccessRow, Tick, type AccessGroup } from "./AskPersiAccess";
import {
  KeyConnectSteps,
  PlanConnectSteps,
  ServerConnectSteps,
  usePlanWatch,
} from "./AskPersiConnect";
import { InfoTip } from "./AskPersiInfoTip";
import { ReadinessNote } from "./AskPersiReadinessNote";
import { canStart, mergeVoiceGrants, setupReadiness } from "./askPersiReadiness";
import { setupSummary } from "./askPersiSummary";
import { LIVE_AGENT_STARTED, nothingConnected, planWalk } from "./liveAgentGuide";
import {
  PlanChoicePanel,
  PlanStatusPanel,
  initialPlanModel,
  planBadge,
  planChoosable,
  planSummary,
  planUsable,
  resetLabel,
  savePlanChoice,
  usePlanStatus,
} from "./AskPersiPlan";
import { type LiveAgentPlanTier } from "@specweave-studio/shared/liveAgent/planStatus";
import { SPEECH_MODELS, MAC_SPEECH_MODEL, SpeechModelList } from "./SpeechModelList";
import {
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
import { AskPersiHero, type FlightOrigin, type Listening } from "./AskPersiHero";
import { reducedMotion, springCurve } from "./askPersiMotion";
import { macShortcut } from "./HandsArtwork";
import { holdAppShortcuts } from "./appShortcutHold";
import { ShortcutWorks, TalkKeys, useShortcutTest } from "./TalkShortcut";
import { statusReasonText } from "./LiveAgentSettings";
import { DECIDER_MEASURED, JEV_SUGGESTED, suggestsJev } from "./liveAgentDeciderText";
import {
  HANDS_WELCOME_CLOSED,
  readLiveAgentBridge,
  keyRejected,
  rememberLiveAgentShortcut,
  liveAgentErrorText,
  type HandsBridge,
  takeHandsFlight,
  useVoicePractice,
} from "./liveAgentBridge";

/**
 * The setup in order: welcome, model, access, voice, review. `sample` is an inner page of the
 * review's More options, where a spoken reply can be tried.
 */
type Page = "welcome" | "model" | "access" | "voice" | "review" | "sample";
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
  speech: ["Speech Recognition", "Turn speech into words on this Mac.", AudioLinesIcon],
} as const;

const MODEL_NOTES: Readonly<Record<string, string>> = {
  "gpt-6.1-terra": "Fast. Best for most tasks.",
  "gpt-6.3-astra": "Most capable. Slower and about 8 times the price.",
};
type Preset = (typeof LIVE_AGENT_VISION_MODELS)[number];
/** Presets a new setup is offered, the recommended one first. */
const OFFERED: readonly Preset[] = LIVE_AGENT_VISION_MODELS.filter((p) => !p.retired).sort(
  (a, b) => Number(b.recommended) - Number(a.recommended),
);
const CUSTOM = "custom";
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

/** A model's name for people: the preset's label, or the id a custom server uses. */
export function friendlyModel(id: string): string {
  if (id === OPENAI_DECISIONS_MODEL) return "GPT-6 Luna";
  return LIVE_AGENT_VISION_MODELS.find((preset) => preset.value === id)?.label ?? id;
}

/** What each safety check does, in one line. */
function deciderLine(decider: LiveAgentDecider, config: LiveAgentConfig, tx: Tx): string {
  switch (decider) {
    case "openai-decisions":
      return tx("{model} takes a quick second look before each click.", {
        model: friendlyModel(OPENAI_DECISIONS_MODEL),
      });
    case "jev":
      return tx("A very fast, low-cost check through OpenRouter or TypeSafe.");
    case "planner":
      return tx("{model} checks its own steps. Nothing extra is sent.", {
        model: friendlyModel(config.model) || tx("Your model"),
      });
    case "off":
      return tx(
        "No second look. It still asks before it sends, pays, deletes, types a password or submits a sign-in.",
      );
  }
}
const DECIDER_LABELS: Readonly<Record<LiveAgentDecider, string>> = {
  "openai-decisions": "OpenAI Decisions",
  jev: "Jev",
  planner: "Same model",
  off: "Built-in rules only",
};
const DECIDER_ORDER: readonly LiveAgentDecider[] = ["openai-decisions", "jev", "planner", "off"];

export default function HandsWelcome({ onClose }: { onClose: () => void }) {
  const primary = usePrimaryEnvironment();
  const bridge = readLiveAgentBridge();
  const tx = useTx();
  const local =
    primary?.entry.target._tag === "PrimaryConnectionTarget" && isThisMachineTarget(primary.entry);
  // The chevron left the sidebar button to open this window; it goes home when the window closes.
  const [flight] = useState(takeHandsFlight);
  // Close, Escape and a click outside leave an inner page first; only the main pages end the setup.
  const stepBack = useRef<(() => boolean) | null>(null);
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
      onOpenChange={(open) => {
        if (!open && !stepBack.current?.()) onClose();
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
    <div className="grid grid-cols-[9.5rem_1fr_auto] items-start gap-x-4 gap-y-2 py-2 max-sm:grid-cols-[1fr_auto]">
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
        checked ? "border-primary bg-primary/8" : "border-border hover:bg-accent/60",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "mt-1 grid size-4 shrink-0 place-items-center rounded-full border",
          checked ? "border-primary bg-primary" : "border-muted-foreground/50",
        )}
      >
        {checked && <span className="size-1.5 rounded-full bg-primary-foreground" />}
      </span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex flex-wrap items-center gap-2 text-base font-medium">
          {title}
          {badge}
        </span>
        {!quiet && <span className="text-sm text-muted-foreground">{note}</span>}
        {meta && !quiet && (
          <span className="text-sm text-muted-foreground tabular-nums">{meta}</span>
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
}: {
  bridge: HandsBridge;
  onClose: () => void;
  /** Set to this window's way back while it is open; it answers whether there was one. */
  stepBack?: RefObject<(() => boolean) | null>;
  /** Where Jev's provider and key are saved; without it the window cannot set up Jev. */
  environmentId?: EnvironmentId;
  /** Where the chevron was on screen when the sidebar button opened this window. */
  flight?: FlightOrigin | null;
}) {
  const tx = useTx();
  const startHint = useId();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [lastReport, setLastReport] = useState<LiveAgentPermissionReport | null>(null);
  // How the newest read of macOS went. A failed read never turns a held report into "missing".
  const [probe, setProbe] = useState<"idle" | "checking" | { error: string }>("idle");
  const accessCheck = typeof probe === "string" ? probe : "failed";
  // A recheck asked for while another task held the lock; it runs when that task ends.
  const recheckQueued = useRef(false);
  const [page, setPage] = useState<Page>("welcome");
  const pageMotion = usePageMotion(page);
  // A page change removes the button that had focus. Put focus on the window at once: left on
  // the page body, the dialog moves it there a frame later, after a quick Tab may have reached
  // the next control, and the Enter meant for that control is lost.
  useLayoutEffect(() => {
    if (document.activeElement !== document.body) return;
    const popup = pageMotion.current?.closest<HTMLElement>("[data-slot=dialog-popup]");
    popup?.focus({ preventScroll: true });
  });
  const [phase, setPhase] = useState<Listening>(null);
  const level = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [showVoiceAccess, setShowVoiceAccess] = useState(false);
  const practiceTask = useRef<Promise<void> | null>(null);
  const [practicing, setPracticing] = useState(false);
  const practiceTicket = useRef(0);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const voicePractice = useVoicePractice(bridge);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const conflict = conflicts.at(-1);
  const canEditVoice = !!window.desktopBridge?.synthesizeVoice && canHostVoiceCall();
  // Rows the user had to act on stay listed, so a grant reads as "Allowed".
  const [asked, setAsked] = useState<readonly LiveAgentPermissionName[]>([]);
  const [pendingPane, setPendingPane] = useState<LiveAgentPermissionName | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Model page.
  const [choice, setChoice] = useState("");
  const [listed, setListed] = useState<readonly string[] | null>(null);
  const [key, setKey] = useState("");
  const [replaceKey, setReplaceKey] = useState(false);
  const [server, setServer] = useState({ baseUrl: "", model: "", key: "", input: "", output: "" });
  // Last page.
  // The last page shows the summary, or one of its choices in its place.
  const [view, setView] = useState<"summary" | "check" | "more">("summary");
  const editing = view !== "summary";
  // The model page opened from the last page's Change, so leaving it goes back there.
  const [changing, setChanging] = useState(false);
  const [checkKey, setCheckKey] = useState("");
  const [cap, setCap] = useState("");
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
  const consent = !!setup && consentCovers(setup.config, setup.status.recipients);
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
  const planShown = plan.check.kind === "read" ? plan.check.status : null;
  const planPick = planShown
    ? {
        model: planDraft.model ?? initialPlanModel(planShown, planShown.model),
        tier: planDraft.tier ?? planShown.tier,
      }
    : null;
  const planOffersChoice =
    !!bridge.planChoose && !!planShown && planShown.models.length > 0 && planChoosable(plan.check);
  const showPlanOptions = planOptions && page === "model" && choice === PLAN && planOffersChoice;
  const readiness = setupReadiness({ report: lastReport, check: accessCheck, status, consent });
  const { access } = readiness;
  const report = access.read ? lastReport : null;
  const missingVoice = (["microphone", "speech"] as const).filter(
    (name) => report?.permissions[name] !== "granted",
  );
  const voiceRows = (["microphone", "speech"] as const).filter(
    (name) => asked.includes(name) || missingVoice.includes(name),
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
  const visibleError =
    error ||
    (typeof probe !== "string" &&
    (page === "sample" || page === "voice" || (page === "welcome" && showVoiceAccess))
      ? liveAgentErrorText(probe.error, tx)
      : "");
  const fail = (code: string) => setError(liveAgentErrorText(code, tx));
  // A single owner for probes and practice. A focus change while a mic or a
  // permission sheet is up must never launch a second helper.
  async function run(task: () => Promise<unknown>, options?: { keepError: boolean }) {
    if (lock.current || practiceTask.current) return;
    lock.current = true;
    setBusy(true);
    if (!options?.keepError) setError("");
    try {
      await task();
    } catch {
      if (active.current) fail("unavailable");
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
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
    void run(refresh, { keepError: true });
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
    setChoice(next);
    setError("");
    // Another provider: the OpenAI key's model list does not apply.
    if (next === CUSTOM || next === PLAN) setListed(null);
  }
  function go(next: Page) {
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
    setChanging(false);
    setPendingPane(null);
    // A model list belongs to the key it was read with; every visit reads it again.
    if (next === "model") setListed(null);
    if (next === "model" && config) {
      // The saved choice comes back selected; a first visit starts on the recommended model.
      const saved = savedPreset(config);
      setChoice(
        config.provider === "openai-compatible"
          ? CUSTOM
          : (config.provider === "codex-plan" || nothingConnected(config, false)) && planOffered
            ? PLAN
            : (saved?.value ?? OFFERED[0]?.value ?? CUSTOM),
      );
      setServer({
        baseUrl: config.baseUrl,
        model: config.provider === "openai-compatible" ? config.model : "",
        key: "",
        input:
          config.provider === "openai-compatible" && config.prices
            ? String(config.prices.inputPerM)
            : "",
        output:
          config.provider === "openai-compatible" && config.prices
            ? String(config.prices.outputPerM)
            : "",
      });
    }
    if (next === "review" && config) setCap(String(config.capUsd));
    if (next === "voice") setSpeakDraft(!!config?.speak);
    setPage(next);
  }
  async function read(patch?: LiveAgentConfigPatch) {
    // A new key or provider makes the last model list stale.
    if (patch?.apiKey !== undefined || patch?.provider !== undefined) setListed(null);
    const saved = patch ? await bridge.saveConfig(patch) : await bridge.getConfig();
    if (!active.current) return;
    if (!saved.ok) {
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
  async function refresh() {
    setProbe("checking");
    const result = await bridge
      .permissions()
      .catch(() => ({ ok: false as const, error: "unavailable" }));
    if (!active.current) return;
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
    if (voiceOpen) return;
    // A focus event during a probe or practice must wait for the helper to be free.
    const check = () => recheckSoon();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [bridge, page, voiceOpen, showVoiceAccess]);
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
  async function openAccess(orReview = false) {
    const current = await refresh();
    if (!active.current) return;
    if (!current) return setPage("access");
    go(orReview && current.ready ? "review" : "access");
  }
  /** The last page, with macOS read again: it never judges access from an earlier page's reading. */
  async function openReview() {
    go("review");
    await refresh();
  }
  /** The voice sample under More options, with a fresh reading of Microphone and Speech. */
  async function openSample() {
    const current = await refresh();
    if (!active.current) return;
    if (!current) return setPage("sample");
    go("sample");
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
    if (lock.current) return;
    const task = practiceTask.current;
    if (!task) {
      if (active.current) then?.();
      return;
    }
    // Reserve a single continuation synchronously, before React updates the footer.
    lock.current = true;
    setBusy(true);
    practiceTicket.current++;
    voicePractice.stop();
    setPhase(null);
    setPlaying(false);
    try {
      await task;
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
    if (active.current) then?.();
    if (active.current && recheckQueued.current) recheckSoon();
  }
  /** Leaves an inner page for the one that opened it. False on a main page. */
  function back(): boolean {
    if (page === "review" && editing) {
      // Escape does not blur the field, so a typed limit is saved here too.
      if (view === "more") saveCap();
      setView("summary");
      recheckSoon();
      return true;
    }
    if (showPlanOptions) {
      setPlanDraft(planDraftBefore.current);
      setPlanOptions(false);
      return true;
    }
    if (page === "model" && changing) {
      go("review");
      recheckSoon();
      return true;
    }
    // While macOS or a check still holds the sample page, closing must stay possible.
    if (page === "sample" && canReview && !lock.current) {
      void leavePractice(() => {
        go("review");
        setView("more");
        recheckSoon();
      });
      return true;
    }
    return false;
  }
  useEffect(() => {
    if (!stepBack) return;
    stepBack.current = back;
    return () => {
      stepBack.current = null;
    };
  });
  function saveCap() {
    if (!config) return;
    const value = Number(cap.trim());
    if (cap.trim() === "" || value === config.capUsd) return setCap(String(config.capUsd));
    if (parseConfigPatch({ capUsd: value }) === null) {
      setCap(String(config.capUsd));
      return setError(
        tx("Enter a limit from {min} to {max}.", {
          min: usd.format(LIVE_AGENT_CAP_USD.min),
          max: usd.format(LIVE_AGENT_CAP_USD.max),
        }),
      );
    }
    void run(async () => {
      await read({ capUsd: value });
    });
  }
  function rehearse(
    action: "voiceCheck" | "elevenLabsCheck" | "rehearsalCheck" = "voiceCheck",
    reply = false,
  ) {
    if (lock.current || practiceTask.current || (action === "elevenLabsCheck" && !paid)) return;
    const ticket = ++practiceTicket.current;
    const current = () => active.current && practiceTicket.current === ticket;
    setPracticing(true);
    setError("");
    setPhase("preparing");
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
          fresh.value.permissions.speech !== "granted"
        ) {
          setPhase(null);
          setShowVoiceAccess(true);
          return;
        }
        setShowVoiceAccess(false);
      }
      let heard = false;
      let failed = false;
      const result = await voicePractice.start(action, () => {}, {
        mode: reply ? "reply" : "silent",
        onSignal: (signal) => {
          if (!current()) return;
          if (typeof signal === "number") {
            level.current = signal / 100;
            return;
          }
          if (signal === "playbackFailed") {
            failed = true;
            setPlaying(false);
            setError(tx("I heard you, but couldn’t play the reply. Check your audio output."));
            return;
          }
          if (heard) return;
          heard = ["sunset", "night", "day", "heard"].includes(signal);
          if (heard && reply) setPlaying(true);
          if (signal === "unavailable") failed = true;
          setPhase(signal);
        },
      });
      if (!current() || !result) return;
      if (!result.ok) {
        setPhase(null);
        if (result.error === "unavailable") {
          const latest = await bridge.permissions();
          if (!current()) return;
          if (latest.ok) {
            recordReport(latest.value);
            if (
              latest.value.permissions.microphone !== "granted" ||
              latest.value.permissions.speech !== "granted"
            ) {
              setShowVoiceAccess(true);
              return;
            }
          }
          if (action === "elevenLabsCheck") {
            setError(tx("ElevenLabs couldn’t prepare the reply. Check your voice, key and usage."));
            return;
          }
        }
        fail(result.error);
        return;
      }
      if (!heard && !failed) setPhase("missed");
      // A practice report is only for this exercise. Never use it to authorize a live session.
      setLastReport((current) => mergeVoiceGrants(current, result.value));
      if (
        result.value.permissions.microphone !== "granted" ||
        result.value.permissions.speech !== "granted"
      ) {
        setPhase(null);
        setShowVoiceAccess(true);
      }
    }
    practiceTask.current = listen()
      .catch(() => {
        if (current()) {
          setPhase(null);
          fail("unavailable");
        }
      })
      .finally(() => {
        practiceTask.current = null;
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
      await openAccess();
    } else if (next.status.reason)
      setError(statusReasonText(next.status.reason, next.config.decider, tx));
  }
  async function choosePlan() {
    if (!setup) return;
    // Only a plan that answered may be saved; the panel says what to do otherwise.
    // A plan whose saved model is gone may be saved with another model it offers.
    if (plan.supported && !planChoosable(plan.check)) return;
    const saved =
      setup.config.provider === "codex-plan" ? setup : await read({ provider: "codex-plan" });
    if (!saved) return;
    // The model and speed picked here. A model change clears consent on the server, so the last
    // page asks to agree again.
    if (planShown && planPick && bridge.planChoose) {
      const choice = {
        ...(planPick.model !== planShown.model ? { model: planPick.model } : {}),
        ...(planPick.tier !== planShown.tier ? { tier: planPick.tier } : {}),
      };
      if (choice.model !== undefined || choice.tier !== undefined) {
        const result = await savePlanChoice(bridge, choice);
        if (!active.current) return;
        if (!result.ok) return fail(result.error);
        plan.accept(result.value);
        setPlanDraft({});
      }
    }
    return afterSave(await read());
  }
  async function chooseModel() {
    if (!setup) return;
    if (choice === PLAN) return choosePlan();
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
    const baseUrl = server.baseUrl.trim();
    const model = server.model.trim();
    const input = server.input.trim();
    const output = server.output.trim();
    if (!isAllowedBaseUrl(baseUrl))
      return setError(
        tx("Enter the server address with https, or http only for a server on this Mac."),
      );
    if (!model || parseConfigPatch({ model }) === null)
      return setError(tx("Enter the model name your server uses."));
    const prices = { inputPerM: Number(input), outputPerM: Number(output) };
    if (input === "" || output === "" || parseConfigPatch({ prices }) === null)
      return setError(tx("Enter both prices in US dollars per million tokens, from 0 to 1000."));
    const patch: LiveAgentConfigPatch = {
      provider: "openai-compatible",
      baseUrl,
      model,
      prices,
      ...(server.key.trim() ? { apiKey: server.key.trim() } : {}),
    };
    if (parseConfigPatch(patch) === null) return setError(tx("Check the server details."));
    const next = await read(patch);
    if (next) setServer((previous) => ({ ...previous, key: "" }));
    await afterSave(next);
  }
  async function launch() {
    if (!setup || !status || !canStart(readiness)) return;
    // A start reads macOS itself: a permission turned off since the last look stops here, named.
    const fresh = await refresh();
    if (!active.current || !fresh?.ready) return;
    const current = await bridge.getConfig();
    if (!active.current) return;
    if (!current.ok) return fail(current.error);
    if (current.value.version !== setup.config.version) {
      setListed(null);
      go("welcome");
      if (await read()) setError(tx("Setup changed. Review the new choices before starting."));
      return;
    }
    if (!consent) {
      const saved = await read({
        consent: { recipients: [...status.recipients], version: LIVE_AGENT_CONSENT_VERSION },
      });
      if (!saved?.status.ready) {
        if (saved?.status.reason)
          setError(statusReasonText(saved.status.reason, saved.config.decider, tx));
        else if (saved) fail("unavailable");
        return;
      }
    }
    if (!active.current) return;
    // A new grant must never upgrade the typing button the person actually pressed.
    const result = await bridge.start({
      listen:
        hearAllowed &&
        fresh.permissions.microphone === "granted" &&
        fresh.permissions.speech === "granted",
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
  // Any words will do: the practice only says that it heard you, never what you said.
  // A plain test phrase, so it never reads as a wake word: only the shortcut starts listening.
  const phrase = tx("Can you hear me?");
  const listening = phase === "listening" || phase === "recognizing";
  const recognized =
    phase === "heard" || phase === "day" || phase === "sunset" || phase === "night";
  const title =
    phase === "preparing"
      ? tx("Getting ready…")
      : listening
        ? tx("Listening…")
        : phase === "missed"
          ? tx("{name} didn’t catch that", { name: LIVE_AGENT_NAME })
          : phase === "unavailable"
            ? tx("Speech is unavailable")
            : recognized
              ? tx("{name} can hear you", { name: LIVE_AGENT_NAME })
              : page === "sample"
                ? tx("Hear a sample reply")
                : tx("Welcome to {name}", { name: LIVE_AGENT_NAME });
  const hint =
    phase === "preparing"
      ? tx("Select the square to cancel.")
      : listening
        ? tx("Say “{phrase}”. Pause to finish or select the square to cancel.", { phrase })
        : phase === "unavailable"
          ? tx("Check your microphone and on-device dictation, then try again.")
          : phase === "missed"
            ? tx("Select the mic and say “{phrase}”.", { phrase })
            : playing
              ? tx("Your microphone is off. Select the square to end playback.")
              : page === "sample"
                ? recognized
                  ? tx("Your microphone is off. You can try another voice or go back.")
                  : tx("Choose a voice, then ask “Can you hear me?” This only plays a sample.")
                : showVoiceAccess && !voiceReady
                  ? tx("Allow voice on this Mac to try it, or continue without it.")
                  : recognized
                    ? config?.shortcut
                      ? tx("The microphone is off again. Later, press {keys} in any app to talk.", {
                          keys: macShortcut(config.shortcut),
                        })
                      : tx("The microphone is off again.")
                    : tx(
                        "Ask out loud or type, and {name} does it on your screen. Try it here: click the mic and say “{phrase}”.",
                        { phrase, name: LIVE_AGENT_NAME },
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
    voice: tx(
      "After setup, press your shortcut to speak or type. With voice access, Persi Jarvis listens for one request.",
    ),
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
        ? tx("A quick second look before each click, typing or key press.")
        : view === "more"
          ? tx("Optional. Nothing here is needed to start.")
          : tx(
              "After setup, press {keys} to speak or type. Move the pointer to pause. Click Stop or press Esc twice to end the action and close Persi Jarvis.",
              { keys: shortcutKeys },
            ),
  };

  // Model page --------------------------------------------------------------------------------
  const preset = savedPreset(config);
  // A saved model that is no longer offered stays listed, with its saved price.
  const shown = preset && !OFFERED.includes(preset) ? [...OFFERED, preset] : OFFERED;
  const needsKey = config?.provider !== "openai" || !config.hasKey || replaceKey;
  // The server's fields or the plan's status take the room the other choices' notes would use.
  const expanded = choice === CUSTOM || choice === PLAN;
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
          <div role="radiogroup" aria-label={tx("Model")} className="grid gap-2">
            {planOffered && (
              <ChoiceCard
                checked={choice === PLAN}
                disabled={busy}
                onSelect={() => pick(PLAN)}
                quiet={expanded && choice !== PLAN}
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
                      <Badge tone="gold">{tx("Recommended, fastest")}</Badge>
                    ) : p.value === FASTEST_VISION_MODEL ? (
                      <Badge tone="gold">{tx("Fastest")}</Badge>
                    ) : p.recommended ? (
                      <Badge tone="gold">{tx("Recommended")}</Badge>
                    ) : undefined
                  }
                  // The server's own fields take this room while they are open.
                  meta={
                    choice === CUSTOM || choice === PLAN
                      ? undefined
                      : `${tx("{input} to read and {output} to write, per million tokens", {
                          input: usd.format(p.prices.inputPerM),
                          output: usd.format(p.prices.outputPerM),
                        })}${p.stepMs === null ? "" : ` ${tx(STEP_TIME_PHRASE, { seconds: stepSeconds(p.stepMs) })}`}`
                  }
                />
              );
            })}
            <ChoiceCard
              checked={choice === CUSTOM}
              disabled={busy}
              onSelect={() => pick(CUSTOM)}
              // Its steps below say what it is, while it has none saved.
              quiet={expanded && (choice !== CUSTOM || config.provider !== "openai-compatible")}
              title={tx("Your own server")}
              note={tx("Any OpenAI-compatible server, such as one on this Mac.")}
              badge={
                config.provider === "openai-compatible" && config.model ? (
                  <Badge tone="success">{tx("Saved")}</Badge>
                ) : (
                  // Said plainly: this way was never run with it.
                  <Badge tone="warning">
                    {tx("Not tested with {name} yet", { name: LIVE_AGENT_NAME })}
                  </Badge>
                )
              }
            />
          </div>
          {choice === CUSTOM ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {config.provider !== "openai-compatible" && (
                // Close under the chosen card, so the steps read as its own.
                <div className="-mt-2 sm:col-span-2">
                  <ServerConnectSteps />
                </div>
              )}
              <div className="sm:col-span-2">
                <Field label={tx("Server address")}>
                  {(id) => (
                    <Input
                      id={id}
                      disabled={busy}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={
                        config.provider === "openai-compatible"
                          ? "https://api.example.com/v1"
                          : // The steps above leave the example to this field: a server on this Mac.
                            "http://localhost:1234/v1"
                      }
                      value={server.baseUrl}
                      onChange={(e) => setServer((s) => ({ ...s, baseUrl: e.target.value }))}
                    />
                  )}
                </Field>
              </div>
              <Field label={tx("Model name")}>
                {(id) => (
                  <Input
                    id={id}
                    disabled={busy}
                    autoComplete="off"
                    spellCheck={false}
                    value={server.model}
                    onChange={(e) => setServer((s) => ({ ...s, model: e.target.value }))}
                  />
                )}
              </Field>
              <Field label={tx("API key")}>
                {(id) => (
                  <Input
                    id={id}
                    type="password"
                    disabled={busy}
                    autoComplete="off"
                    placeholder={
                      config.provider === "openai-compatible" && config.hasKey ? tx("Saved") : ""
                    }
                    value={server.key}
                    onChange={(e) => setServer((s) => ({ ...s, key: e.target.value }))}
                  />
                )}
              </Field>
              <Field label={tx("Price to read")}>
                {(id) => (
                  <Input
                    id={id}
                    disabled={busy}
                    inputMode="decimal"
                    autoComplete="off"
                    value={server.input}
                    onChange={(e) => setServer((s) => ({ ...s, input: e.target.value }))}
                  />
                )}
              </Field>
              <Field label={tx("Price to write")}>
                {(id) => (
                  <Input
                    id={id}
                    disabled={busy}
                    inputMode="decimal"
                    autoComplete="off"
                    value={server.output}
                    onChange={(e) => setServer((s) => ({ ...s, output: e.target.value }))}
                  />
                )}
              </Field>
              <p className="text-xs text-muted-foreground sm:col-span-2">
                {tx(
                  "Prices in US dollars per million tokens. A server on this Mac needs no key; enter 0 and 0 if it is free.",
                )}
              </p>
            </div>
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
  // Jev chosen without a provider or key: it is finished right in the summary.
  const needsJev = config?.decider === "jev" && status?.reason === "no_decision_key";
  // Every row below the model's name is written from the saved choices, never from fixed text.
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
        {DECIDER_ORDER.map((decider) => (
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
            title={
              decider === "openai-decisions"
                ? `${tx(DECIDER_LABELS[decider])} (${friendlyModel(OPENAI_DECISIONS_MODEL)})`
                : tx(DECIDER_LABELS[decider])
            }
            note={deciderLine(decider, config, tx)}
          />
        ))}
      </div>
      {config.decider === "jev" && jevConnection()}
      {needsCheckKey && checkKeyField}
    </div>
  );
  const deciderDetail = needsCheckKey ? (
    <span role="alert">{summary?.safety}</span>
  ) : needsJev ? (
    <span role="alert">
      {tx("Choose where Jev runs and add its key, or pick another safety check.")}
    </span>
  ) : (
    summary?.safety
  );
  const moreOptions = config && (
    <div className="grid gap-5">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium">{tx("Speak replies")}</p>
          <p className="text-sm text-muted-foreground">
            {tx("Off by default. Replies are read aloud with your Mac voice.")}
          </p>
        </div>
        <Switch
          checked={config.speak}
          disabled={busy}
          aria-label={tx("Speak replies")}
          onCheckedChange={(speak) =>
            void run(async () => {
              await read({ speak });
            })
          }
        />
      </div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium">{tx("Spending limit")}</p>
          <p className="text-sm text-muted-foreground">
            {tx("For each time you call it, in US dollars, from {min} to {max}.", {
              min: usd.format(LIVE_AGENT_CAP_USD.min),
              max: usd.format(LIVE_AGENT_CAP_USD.max),
            })}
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
          onBlur={saveCap}
        />
      </div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-medium">{tx("Voice")}</p>
          <p className="text-sm text-muted-foreground">
            {tx("Hear how replies sound. Nothing plays until you press a button.")}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void leavePractice(() => void run(openSample))}
        >
          {tx("Voice options")}
        </Button>
      </div>
    </div>
  );
  const reviewPage = config && status && summary && (
    <div className="mt-4 w-full text-left">
      {view === "check" ? (
        deciderEditor
      ) : view === "more" ? (
        moreOptions
      ) : (
        <dl className="divide-y divide-border/70 border-y border-border/70">
          <SummaryRow
            label={tx("Model")}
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
                onClick={() => {
                  go("model");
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
                    : tx(
                        "A second look checks that each step matches your request. Risky steps still need your approval.",
                      )}
                </InfoTip>
              </>
            }
            value={
              config.decider === "openai-decisions"
                ? `${tx(DECIDER_LABELS[config.decider])} (${friendlyModel(OPENAI_DECISIONS_MODEL)})`
                : tx(DECIDER_LABELS[config.decider])
            }
            detail={deciderDetail}
            action={
              <Button size="sm" variant="link" disabled={busy} onClick={() => setView("check")}>
                {tx("Change")}
              </Button>
            }
          >
            {needsCheckKey && checkKeyField}
            {needsJev && jevConnection(false)}
            {jevSuggested && (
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
                  {tx(
                    "The model gets a screen picture, the front app, control names and positions, your request, the pointer and earlier steps.",
                  ) +
                    (config.decider !== "off"
                      ? " " + tx("Checks get the request, action, target and app as text only.")
                      : "") +
                    (summary.local ? " " + tx("A local server may forward data.") : "")}
                </InfoTip>
              </>
            }
            detail={
              <span className="text-foreground" data-summary="leaves">
                {recipients.length === 0
                  ? tx("Nothing is sent until setup is finished.")
                  : summary.leaves}
              </span>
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
          onClick={() => setView("more")}
        >
          {tx("More options")}
          <ChevronRightIcon aria-hidden className="size-4" />
        </Button>
      )}
      {!ready && status.reason && !needsCheckKey && !needsJev && (
        <p role="alert" className="mt-3 text-sm text-warning-foreground">
          {statusReasonText(status.reason, config.decider, tx)}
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
  const hearAllowed = access.groups.find((g) => g.spec.id === "hear")?.granted ?? false;
  const voicePage = config && (
    <div className="mt-3 grid w-full gap-5 text-left">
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
        <SpeechModelList
          label={tx("Speech to text")}
          models={SPEECH_MODELS}
          current={MAC_SPEECH_MODEL.id}
          disabled={busy}
        />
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
              onClick={() => void run(() => openAccess())}
            >
              {tx("Allow Hear")}
            </Button>
          </p>
        )}
      </section>
      <div className="flex items-center justify-between gap-4 rounded-lg border px-3.5 py-3">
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

  // Each grant makes the voice ring pulse once.
  const grants = page === "access" ? access.allowed : 0;
  const leftAligned = page === "model" || page === "review" || page === "voice";
  return (
    <div ref={pageMotion} className="flex min-h-0 flex-1 flex-col">
      <div data-slot="hands-body" className="min-h-0 flex-1 overflow-y-auto">
        {page === "welcome" || page === "sample" ? (
          <AskPersiHero
            phase={phase}
            level={level}
            busy={busy || practicing || (page === "sample" && !voiceReady)}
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
            leftAligned ? "items-start pt-6 max-sm:pt-16" : "items-center pt-5 text-center",
          )}
          aria-live="polite"
        >
          {/* A centred title needs no room for the close button, which sits above the hero. */}
          <DialogTitle
            className={cn("text-2xl font-semibold tracking-tight", !leftAligned && "pe-0!")}
          >
            {titles[page]}
          </DialogTitle>
          <DialogDescription
            className={cn("text-base text-muted-foreground", !leftAligned && "max-w-md")}
          >
            {copy[page]}
          </DialogDescription>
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
              {visibleError}
            </p>
          )}
        </div>
      </div>
      <div
        data-slot="hands-footer"
        className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-5 pt-3 pb-5"
      >
        {page === "welcome" ? (
          <span />
        ) : editing ? (
          <span />
        ) : (
          <Button
            disabled={busy}
            variant="ghost"
            onClick={() => {
              if (back()) return;
              const earlier: Partial<Record<Page, Page>> = {
                model: "welcome",
                access: "model",
                voice: "access",
                review: "voice",
              };
              void leavePractice(() => {
                const to = earlier[page] ?? "welcome";
                // Access is shown from a fresh reading, as when it was first reached.
                if (to === "access") void run(() => openAccess());
                else go(to);
              });
            }}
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
            <Button disabled={busy} onClick={() => go("voice")}>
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
            <Button disabled={busy} onClick={() => setPlanOptions(false)}>
              {tx("Done")}
            </Button>
          ) : (
            <Button
              disabled={
                busy || !choice || (choice === PLAN && plan.supported && !planChoosable(plan.check))
              }
              onClick={() => void run(choice === CUSTOM ? chooseServer : chooseModel)}
            >
              {tx("Continue")}
            </Button>
          ))}
        {page === "review" &&
          (editing ? (
            <Button disabled={busy} onClick={back}>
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
                  ? tx("Start listening")
                  : tx("Agree and start listening")
                : consent
                  ? tx("Start with typing")
                  : tx("Agree and start with typing")}
            </Button>
          ))}
        {page === "review" && !editing && (
          <p id={startHint} className="w-full text-right text-xs text-muted-foreground">
            {hearAllowed
              ? tx(
                  "Say or type one request in the bar at the top of your screen. Then the mic turns off.",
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
