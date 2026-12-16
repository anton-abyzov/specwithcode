import { LIVE_AGENT_NAME } from "@specweave-studio/shared/liveAgent/names";
import {
  LIVE_AGENT_CAP_USD,
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_VISION_MODELS,
  OPENAI_DECISIONS_MODEL,
  consentCovers,
  isAllowedBaseUrl,
  parseConfigPatch,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentDecider,
  type LiveAgentPermissionReport,
  type LiveAgentPermissionName,
  type LiveAgentStatus,
} from "@specweave-studio/shared/liveAgent/protocol";
import type { EnvironmentId } from "@specweave-studio/contracts";
import {
  AudioLinesIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  ChevronLeftIcon,
  KeyboardIcon,
  MicIcon,
  MonitorIcon,
  MousePointer2Icon,
} from "lucide-react";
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
import { HandsKeyboard } from "./HandsKeyboard";
import { statusReasonText } from "./LiveAgentSettings";
import {
  HANDS_WELCOME_CLOSED,
  readLiveAgentBridge,
  keyRejected,
  liveAgentErrorText,
  type HandsBridge,
  takeHandsFlight,
  useVoicePractice,
} from "./liveAgentBridge";

const ACCESS_DONE_MS = 1_400;
type Page = "welcome" | "access" | "voice" | "model" | "shortcut" | "review";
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
  microphone: ["Microphone", "Listen when you click the mic.", MicIcon],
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

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
function serverHost(baseUrl: string): { host: string; local: boolean } {
  try {
    const { hostname } = new URL(baseUrl);
    return { host: hostname, local: LOOPBACK.has(hostname) };
  } catch {
    return { host: "", local: false };
  }
}

/** The recipient name the server gives the model's company, as `recipientsOf` writes it. */
function plannerRecipient(config: LiveAgentConfig): string {
  if (config.provider !== "openai-compatible") return "OpenAI";
  const { host, local } = serverHost(config.baseUrl);
  return local ? "Local server" : host.slice(0, 100) || "Compatible server";
}

function list(names: readonly string[], tx: Tx): string {
  if (names.length <= 1) return names[0] ?? "";
  return tx("{first} and {last}", {
    first: names.slice(0, -1).join(", "),
    last: names.at(-1)!,
  });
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
        if (!open) onClose();
      }}
    >
      <DialogPopup
        bottomStickOnMobile={false}
        // Above the toast stack, so an update notice never covers this window.
        viewportClassName="z-[101]"
        // Opaque, so its glass blur would show nothing; without it the hero's motion stays cheap.
        className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-y-auto bg-popover p-0 [-webkit-backdrop-filter:none]! [backdrop-filter:none]! [&_[data-slot=dialog-close]]:bg-popover/90"
      >
        {bridge && local ? (
          <HandsSteps
            bridge={bridge}
            onClose={onClose}
            environmentId={primary.environmentId}
            flight={flight}
          />
        ) : (
          <div className="space-y-2 p-7">
            <DialogTitle>{LIVE_AGENT_NAME}</DialogTitle>
            <DialogDescription>{tx("Open Persi on the Mac you want to use.")}</DialogDescription>
          </div>
        )}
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
  label: string;
  value?: ReactNode;
  detail?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[9.5rem_1fr_auto] items-start gap-x-4 gap-y-2 py-2 max-sm:grid-cols-[1fr_auto]">
      <dt className="pt-0.5 text-sm text-muted-foreground max-sm:col-span-2">{label}</dt>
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
}: {
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  title: string;
  note: string;
  badge?: ReactNode;
  meta?: ReactNode;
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
        <span className="text-sm text-muted-foreground">{note}</span>
        {meta && <span className="text-sm text-muted-foreground tabular-nums">{meta}</span>}
      </span>
    </button>
  );
}

function Badge({ tone, children }: { tone: "gold" | "success"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-2xs font-medium",
        tone === "gold"
          ? "bg-gold-fill text-gold-fill-foreground"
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
}: {
  label: string;
  hint?: ReactNode;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-sm font-medium">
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
  environmentId,
  flight = null,
}: {
  bridge: HandsBridge;
  onClose: () => void;
  /** Where Jev's provider and key are saved; without it the window cannot set up Jev. */
  environmentId?: EnvironmentId;
  /** Where the chevron was on screen when the sidebar button opened this window. */
  flight?: FlightOrigin | null;
}) {
  const tx = useTx();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [report, setReport] = useState<LiveAgentPermissionReport | null>(null);
  const [page, setPage] = useState<Page>("welcome");
  const pageMotion = usePageMotion(page);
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
  const [checkKey, setCheckKey] = useState("");
  const [cap, setCap] = useState("");
  const voice = usePrimarySettings((settings) => settings.voice);
  const paid =
    voice.provider === "elevenlabs" && !!voice.elevenLabsApiKey && !!voice.elevenLabsVoiceId;
  const lock = useRef(false);
  const active = useRef(true);
  const host = window.desktopBridge?.getAppBranding?.()?.displayName ?? "Persi";
  const config = setup?.config;
  const status = setup?.status;
  const consent = !!setup && consentCovers(setup.config, setup.status.recipients);
  // The ChatGPT plan is shown only once the server lets it run; until then nothing names it.
  const planWorks = config?.provider === "codex-plan" && status?.reason !== "codex_unavailable";
  const missingVoice = (["microphone", "speech"] as const).filter(
    (name) => report?.permissions[name] !== "granted",
  );
  const voiceRows = (["microphone", "speech"] as const).filter(
    (name) => asked.includes(name) || missingVoice.includes(name),
  );
  const ready = !!status && (status.ready || status.reason === "consent_required");
  const canReview =
    ready || status?.reason === "no_decision_key" || status?.reason === "no_decision_price";
  const fail = (code: string) => setError(liveAgentErrorText(code, tx));
  // A single owner for probes and practice. A focus change while a mic or a
  // permission sheet is up must never launch a second helper.
  async function run(task: () => Promise<void>) {
    if (lock.current || practiceTask.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch {
      if (active.current) fail("unavailable");
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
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
    setVoiceOpen(false);
    setPhase(null);
    setShowVoiceAccess(false);
    setError("");
    setKey("");
    setCheckKey("");
    setReplaceKey(false);
    setView("summary");
    setPendingPane(null);
    // A model list belongs to the key it was read with; every visit reads it again.
    if (next === "model") setListed(null);
    if (next === "model" && config) {
      // The saved choice comes back selected; a first visit starts on the recommended model.
      const saved = savedPreset(config);
      setChoice(
        config.provider === "openai-compatible"
          ? CUSTOM
          : planWorks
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
    setPage(next);
  }
  async function read(patch?: LiveAgentConfigPatch) {
    // A new key or provider makes the last model list stale.
    if (patch?.apiKey !== undefined || patch?.provider !== undefined) setListed(null);
    const saved = patch ? await bridge.saveConfig(patch) : await bridge.getConfig();
    if (!active.current) return;
    if (!saved.ok) {
      if (saved.error === "shortcut_taken" && patch?.enabled) {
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
    setSetup(next);
    setConflicts([]);
    return next;
  }
  async function refresh() {
    const result = await bridge.permissions();
    if (!active.current) return;
    if (result.ok) {
      setReport(result.value);
      return result.value;
    }
    setReport(null);
    fail(result.error);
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
    if (page !== "access" && page !== "voice" && !showVoiceAccess) return;
    if (voiceOpen) return;
    const check = () =>
      void run(async () => {
        await refresh();
      });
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
  useEffect(() => {
    if (page !== "access" || !report?.ready || busy) return;
    // Leave the last "Allowed" on screen long enough to be seen.
    const timer = setTimeout(() => go("shortcut"), ACCESS_DONE_MS);
    return () => clearTimeout(timer);
  }, [busy, page, report]);

  async function begin(only: boolean, shortcut?: string) {
    if (
      !only &&
      !config?.enabled &&
      !(await read({ enabled: true, ...(shortcut ? { shortcut } : {}) }))
    )
      return;
    if (!active.current) return;
    // Do not render a checklist from a previous reading, even for one frame.
    const current = await refresh();
    if (!active.current) return;
    if (!current) {
      setPage(only ? "voice" : "access");
      return;
    }
    go(only ? "voice" : current.ready ? "shortcut" : "access");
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
    setReport(result.value);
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
        setReport(fresh.value);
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
            setReport(latest.value);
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
      if (
        result.value.permissions.microphone !== "granted" ||
        result.value.permissions.speech !== "granted"
      ) {
        setPhase(null);
        setReport(result.value);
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
        }
      });
  }
  function afterSave(next: Setup | undefined) {
    if (!next) return;
    if (
      next.status.ready ||
      ["consent_required", "no_decision_key", "no_decision_price"].includes(
        next.status.reason ?? "",
      )
    )
      go("review");
    else if (next.status.reason)
      setError(statusReasonText(next.status.reason, next.config.decider, tx));
  }
  async function chooseModel() {
    if (!setup) return;
    if (choice === PLAN) return afterSave(await read());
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
    const firstRun = current.config.decider === "planner" && current.config.consent === null;
    if (savedPreset(current.config) === preset && !firstRun && !typed) return afterSave(current);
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
    afterSave(
      await read({
        model: preset.value,
        prices: preset.prices,
        // A first setup with an OpenAI key checks each click with OpenAI Decisions.
        ...(firstRun ? { decider: "openai-decisions" as const } : {}),
      }),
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
    afterSave(next);
  }
  async function launch() {
    if (!setup || !ready || !report?.ready || !status?.recipients.length) return;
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
    const result = await bridge.start();
    if (!active.current) return;
    if (result.ok) onClose();
    else fail(result.error);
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
  const phrase = page === "voice" ? tx("Can you hear me?") : tx("Hello Persi");
  const listening = phase === "listening" || phase === "recognizing";
  const recognized =
    phase === "heard" || phase === "day" || phase === "sunset" || phase === "night";
  const title =
    phase === "preparing"
      ? tx("Getting ready…")
      : listening
        ? tx("Listening…")
        : phase === "missed"
          ? tx("I didn’t catch that")
          : phase === "unavailable"
            ? tx("Speech is unavailable")
            : recognized
              ? tx("I can hear you")
              : page === "voice"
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
              : page === "voice"
                ? recognized
                  ? tx("Your microphone is off. You can try another voice or go back.")
                  : tx("Choose a voice, then ask “Can you hear me?” This only plays a sample.")
                : showVoiceAccess && !voiceReady
                  ? tx("Allow voice on this Mac to try it, or continue without it.")
                  : recognized
                    ? tx("That is all it takes. The microphone is off again.")
                    : tx(
                        "Ask out loud or type, and {name} does it on your screen. Try it here: click the mic and say “{phrase}”.",
                        { phrase, name: LIVE_AGENT_NAME },
                      );
  const shortcutKeys = macShortcut(config?.shortcut ?? "");
  const titles = {
    welcome: title,
    access: report?.ready ? tx("Access is ready") : tx("Allow access on this Mac"),
    voice: title,
    model: tx("Choose a model"),
    review:
      view === "check"
        ? tx("Choose a safety check")
        : view === "more"
          ? tx("More options")
          : tx("Ready when you are"),
    shortcut: tx("Your shortcut is {keys}", { keys: shortcutKeys }),
  };
  const copy = {
    welcome: hint,
    access: report?.ready
      ? tx("Everything {name} needs is allowed.", { name: LIVE_AGENT_NAME })
      : tx("Turn on {host} in System Settings. This page updates when you come back.", { host }),
    voice: hint,
    model: tx("The model sees your screen and decides each step."),
    review:
      view === "check"
        ? tx("A quick second look before each click, typing or key press.")
        : view === "more"
          ? tx("Optional. Nothing here is needed to start.")
          : tx(
              "Press {keys} in any app, then say or type what you want. Move the pointer to pause. Press Esc twice to stop.",
              { keys: shortcutKeys },
            ),
    shortcut: tx("Press it in any app to call {name}.", { name: LIVE_AGENT_NAME }),
  };

  // Model page --------------------------------------------------------------------------------
  const preset = savedPreset(config);
  // A saved model that is no longer offered stays listed, with its saved price.
  const shown = preset && !OFFERED.includes(preset) ? [...OFFERED, preset] : OFFERED;
  const needsKey = config?.provider !== "openai" || !config.hasKey || replaceKey;
  const modelPage = config && (
    <div className="mt-4 grid w-full gap-4 text-left">
      <div role="radiogroup" aria-label={tx("Model")} className="grid gap-2">
        {planWorks && (
          <ChoiceCard
            checked={choice === PLAN}
            disabled={busy}
            onSelect={() => pick(PLAN)}
            title={tx("Your ChatGPT plan")}
            note={tx(
              "Runs on OpenAI through the Codex app you are signed in to, and uses your plan’s Codex limits.",
            )}
            badge={<Badge tone="success">{tx("Saved")}</Badge>}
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
              title={p.label}
              note={
                unlisted
                  ? tx("Not available on your OpenAI account.")
                  : tx(MODEL_NOTES[p.value] ?? p.hint)
              }
              badge={
                preset?.value === p.value ? (
                  <Badge tone="success">{tx("Saved")}</Badge>
                ) : p.recommended ? (
                  <Badge tone="gold">{tx("Recommended")}</Badge>
                ) : undefined
              }
              // The server's own fields take this room while they are open.
              meta={
                choice === CUSTOM
                  ? undefined
                  : tx("{input} to read and {output} to write, per million tokens", {
                      input: usd.format(p.prices.inputPerM),
                      output: usd.format(p.prices.outputPerM),
                    })
              }
            />
          );
        })}
        <ChoiceCard
          checked={choice === CUSTOM}
          disabled={busy}
          onSelect={() => pick(CUSTOM)}
          title={tx("Your own server")}
          note={tx("Any OpenAI-compatible server, such as one on this Mac.")}
          badge={
            config.provider === "openai-compatible" && config.model ? (
              <Badge tone="success">{tx("Saved")}</Badge>
            ) : undefined
          }
        />
      </div>
      {choice === CUSTOM ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label={tx("Server address")}>
              {(id) => (
                <Input
                  id={id}
                  disabled={busy}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://api.example.com/v1"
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
      ) : choice === PLAN ? null : needsKey ? (
        <Field
          label={tx("OpenAI API key")}
          hint={renderRich(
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
          )}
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
  );

  // Last page ---------------------------------------------------------------------------------
  const recipients = status?.recipients ?? [];
  const planner = config ? plannerRecipient(config) : "";
  const checkers = recipients.filter((name) => name !== planner);
  const sharedKey = config?.provider === "openai" && config.hasKey;
  const needsCheckKey =
    config?.decider === "openai-decisions" && !sharedKey && config.hasDecisionsKey !== true;
  // Jev chosen without a provider or key: it is finished right in the summary.
  const needsJev = config?.decider === "jev" && status?.reason === "no_decision_key";
  const local = config?.provider === "openai-compatible" && serverHost(config.baseUrl).local;
  const free = local && config?.prices?.inputPerM === 0 && config.prices.outputPerM === 0;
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
  const deciderDetail = config ? (
    config.decider === "openai-decisions" ? (
      sharedKey ? (
        tx("A quick second look before each click. Uses the same OpenAI key.")
      ) : config.hasDecisionsKey ? (
        tx("A quick second look before each click. Uses its own OpenAI key.")
      ) : (
        // The reason Start is off until the key below is saved.
        <span role="alert">
          {tx(
            "Your model doesn’t run on OpenAI, so this check needs its own OpenAI key. It is used only for these checks.",
          )}
        </span>
      )
    ) : needsJev ? (
      <span role="alert">
        {tx("Choose where Jev runs and add its key, or pick another safety check.")}
      </span>
    ) : config.decider === "jev" && checkers[0] ? (
      tx("A very fast, low-cost check through {provider}.", { provider: checkers[0] })
    ) : (
      deciderLine(config.decider, config, tx)
    )
  ) : (
    ""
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
          onBlur={() => {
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
          }}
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
          onClick={() => void leavePractice(() => void run(() => begin(true)))}
        >
          {tx("Voice options")}
        </Button>
      </div>
    </div>
  );
  const reviewPage = config && status && (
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
              config.provider === "codex-plan"
                ? tx("Your ChatGPT plan")
                : friendlyModel(config.model)
            }
            detail={
              config.provider === "codex-plan"
                ? tx("Runs {model} through the Codex app you are signed in to.", {
                    model: friendlyModel(config.model),
                  })
                : config.provider === "openai-compatible"
                  ? local
                    ? tx("Runs on your server on this Mac.")
                    : tx("Runs on {host}.", { host: serverHost(config.baseUrl).host })
                  : tx("Sees your screen and decides each step.")
            }
            action={
              <Button size="sm" variant="link" disabled={busy} onClick={() => go("model")}>
                {tx("Change")}
              </Button>
            }
          />
          <SummaryRow
            label={tx("Safety check")}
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
          </SummaryRow>
          <SummaryRow
            label={tx("What leaves this Mac")}
            detail={
              <span className="text-foreground">
                {recipients.length === 0
                  ? tx("Nothing is sent until setup is finished.")
                  : (local && recipients.includes(planner)
                      ? tx(
                          "Pictures of your screen, the names of its app and buttons, and your request stay on your server.",
                        )
                      : tx(
                          "Each step sends a picture of your screen, the names of its app and buttons, and your request to {names}.",
                          { names: recipients.includes(planner) ? planner : list(recipients, tx) },
                        )) +
                    (recipients.includes(planner) && checkers.length
                      ? " " +
                        tx("{names} gets each step and your request to check it.", {
                          names: list(checkers, tx),
                        })
                      : "") +
                    " " +
                    tx("Your voice is turned into text on this Mac; only the text is sent.")}
              </span>
            }
          />
          <SummaryRow
            label={tx("Cost")}
            detail={
              <span className="text-foreground">
                {(config.provider === "codex-plan"
                  ? tx(
                      "Uses your ChatGPT plan’s Codex limits, shared with ChatGPT and Codex. OpenAI’s terms and your plan’s data settings apply.",
                    )
                  : config.provider === "openai"
                    ? tx("Billed to your OpenAI API account.")
                    : free
                      ? tx("Free. Your server runs on this Mac.")
                      : tx("Billed by {host} at your prices.", {
                          host: serverHost(config.baseUrl).host,
                        })) +
                  (config.decider === "openai-decisions" && config.provider !== "openai"
                    ? " " + tx("Safety checks bill your OpenAI account.")
                    : config.decider === "jev"
                      ? " " +
                        (checkers[0]
                          ? tx("Jev checks bill your {provider} key.", { provider: checkers[0] })
                          : tx("Jev checks bill the key you add for Jev."))
                      : "") +
                  (free || config.provider === "codex-plan"
                    ? ""
                    : " " +
                      tx("Stops at {cap} each time you call it.", {
                        cap: usd.format(config.capUsd),
                      }))}
              </span>
            }
          />
          <SummaryRow
            label={tx("It asks first")}
            detail={
              <span className="text-foreground">
                {tx(
                  "Before it sends, pays, deletes, types a password or submits a sign-in. Opening a sign-in page does not ask.",
                )}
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
      {ready && !editing && !report?.ready && (
        // Start stays off until access is back; say so and offer the way there.
        <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-warning-foreground">
            {tx("{name} needs access on this Mac before it can start.", { name: LIVE_AGENT_NAME })}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const current = await refresh();
                if (current && !current.ready) go("access");
              })
            }
          >
            {tx("Allow access")}
          </Button>
        </div>
      )}
    </div>
  );

  const shortcutAlternatives = (
    <div className="mt-2 w-full rounded-xl border p-4 text-sm">
      {!error && (
        <p role="alert">
          {tx("{shortcut} is taken. Choose another shortcut to turn on {name}.", {
            shortcut: macShortcut(conflict ?? ""),
            name: LIVE_AGENT_NAME,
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
            onClick={() => void run(() => begin(false, shortcut))}
          >
            {macShortcut(shortcut)}
          </Button>
        ))}
        <ShortcutRecorder
          disabled={busy}
          onRecord={(shortcut) => void run(() => begin(false, shortcut))}
        />
      </div>
    </div>
  );

  // Each grant makes the planet pulse once.
  const grants = page === "access" ? asked.filter((n) => report?.permissions[n] === "granted") : [];
  return (
    <div ref={pageMotion} className="flex min-h-0 flex-1 flex-col">
      {page === "welcome" || page === "voice" ? (
        <AskPersiHero
          phase={phase}
          level={level}
          busy={busy || practicing || (page === "voice" && !voiceReady)}
          playing={playing}
          phrase={phrase}
          flightFrom={page === "welcome" ? flight : null}
          onMic={() =>
            practicing ? void leavePractice() : rehearse("voiceCheck", page === "voice")
          }
        />
      ) : page === "shortcut" ? (
        <div className="px-4 pt-14 sm:px-6">
          <HandsKeyboard key={config?.shortcut} shortcut={config?.shortcut ?? ""} />
        </div>
      ) : page === "access" ? (
        <AskPersiHero compact phase={null} pulse={grants.length} />
      ) : null}
      <div
        className={cn(
          "flex flex-col gap-2 px-6 sm:px-10",
          page === "model" || page === "review"
            ? "items-start pt-6"
            : "items-center pt-5 text-center",
        )}
        aria-live="polite"
      >
        <DialogTitle className="text-2xl font-semibold tracking-tight">{titles[page]}</DialogTitle>
        <DialogDescription
          className={cn(
            "text-base text-muted-foreground",
            page !== "model" && page !== "review" && "max-w-md",
          )}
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
        {page === "welcome" && conflict !== undefined && shortcutAlternatives}
        {page === "access" && config && (
          <div className="grid w-full gap-2">
            {report?.required
              .filter(
                (name) =>
                  (report.permissions[name] !== "granted" || asked.includes(name)) &&
                  (name !== "inputMonitoring" ||
                    !report.required.includes("accessibility") ||
                    report.permissions.accessibility === "granted"),
              )
              .map(row)}
          </div>
        )}
        {page === "voice" && !practicing && (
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
        {error && (
          <p role="alert" className="text-sm text-destructive-foreground">
            {error}
          </p>
        )}
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 p-5 pt-5">
        {page === "welcome" ? (
          <span />
        ) : editing ? (
          <span />
        ) : (
          <Button
            disabled={busy}
            variant="ghost"
            onClick={() =>
              void leavePractice(() =>
                go(
                  page === "access" || page === "shortcut"
                    ? "welcome"
                    : page === "voice"
                      ? canReview
                        ? "review"
                        : "welcome"
                      : page === "review"
                        ? "model"
                        : "shortcut",
                ),
              )
            }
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
                    await begin(false);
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
        {page === "access" && !report?.ready && checkAgain}
        {page === "shortcut" && (
          <Button disabled={busy} onClick={() => go(canReview ? "review" : "model")}>
            {tx("Continue")}
          </Button>
        )}
        {page === "model" && (
          <Button
            disabled={busy || !choice}
            onClick={() => void run(choice === CUSTOM ? chooseServer : chooseModel)}
          >
            {tx("Continue")}
          </Button>
        )}
        {page === "review" &&
          (editing ? (
            <Button disabled={busy} onClick={() => setView("summary")}>
              {tx("Done")}
            </Button>
          ) : (
            <Button
              disabled={busy || !ready || !report?.ready || !status?.recipients.length}
              onClick={() => void run(launch)}
            >
              {consent ? tx("Start {name}", { name: LIVE_AGENT_NAME }) : tx("Agree and start")}
            </Button>
          ))}
      </div>
    </div>
  );
}

/** A tick that draws itself once, as macOS reports the grant. Whole at once with reduced motion. */
function Tick() {
  const path = useRef<SVGPathElement>(null);
  useEffect(() => {
    const el = path.current;
    if (!el || typeof el.animate !== "function" || reducedMotion()) return;
    el.animate([{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
      duration: 300,
      easing: "cubic-bezier(.2,.7,.3,1)",
    });
  }, []);
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4" fill="none">
      <circle cx="8" cy="8" r="7.2" fill="currentColor" opacity=".14" />
      <path
        ref={path}
        d="m4.6 8.3 2.3 2.3 4.5-4.9"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={1}
        strokeDasharray="1 1"
      />
    </svg>
  );
}

const PAGE_ORDER: readonly Page[] = ["welcome", "access", "voice", "shortcut", "model", "review"];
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
  const order = ["Control", "Alt", "Shift", "Command"];
  const modifiers = order.filter((name) => codes.some((held) => MODIFIER_NAMES[held] === name));
  if (modifiers.length === 0 || (modifiers.length === 1 && modifiers[0] === "Shift")) return null;
  return [...modifiers, key].join("+");
}

function ShortcutRecorder({
  disabled,
  onRecord,
}: {
  disabled: boolean;
  onRecord: (shortcut: string) => void;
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
      variant={recording ? "default" : "outline"}
      disabled={disabled}
      aria-pressed={recording}
      onClick={() => setRecording(!recording)}
    >
      {recording ? tx("Press your shortcut…") : tx("Choose my own")}
    </Button>
  );
}
