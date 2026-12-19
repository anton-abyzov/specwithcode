// The Persi Jarvis first-run window (increment 1884) over a stand-in desktop bridge. Query:
//   ?state=<a key of STATES>&jev=openrouter|openrouter-key&theme=light|dark&sidebar=1
//   &perm=0|1|2|3   Act, See and Hear allowed in that order (0: none, 3: all); Allow grants one
//   &plan=<a LiveAgentPlanState>&planfix=1   the ChatGPT plan check; planfix makes Check again pass
//   &view=speech    the speech model list alone, with every download state
//   &guide=new|hinted   the first-call guide's local flag; without it the guide counts as done
//   &connection=<code>|wait and &vision=<code>|wait set the two compatible server checks
//   &start=provider_auth|provider_model|...   refuse a Claude session after setup
//   &keybad=1       OpenAI refuses the saved key when the model list is read
//   &planwait=1     the ChatGPT plan check never answers, so the page stays on Checking
//   &localmodel=absent|partial|downloading|verifying|failed|ready   local speech on, with the
//                   local model in that state (localSpeech.tsx); &localscope=read: no downloads
//   &legacy=1       a desktop without the sidebar's shared activation: the button calls start
// With sidebar=1 the page starts on a stand-in sidebar with the real Persi Jarvis button, which
// opens the window the way the app does. The voice practice is driven from the page through
// window.__practice: nothing listens. verify.mjs walks the pages, presses keys on the shortcut
// page and screenshots each step.
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_SHARE_SCREEN,
  LIVE_AGENT_ROUTE_ERRORS,
  LIVE_AGENT_DEFAULT_CONFIG,
  defaultDecider,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentPermissionReport,
  type LiveAgentStatus,
} from "@specweave-studio/shared/liveAgent/protocol";
import {
  LIVE_AGENT_PLAN_DEFAULT_MODEL,
  describePlanState,
  planModelTest,
  type LiveAgentPlanChoice,
  type LiveAgentPlanState,
  type LiveAgentPlanTier,
} from "@specweave-studio/shared/liveAgent/planStatus";
import {
  anthropicPrices,
  compatibleRouteId,
  type LiveAgentRouteCheckRequest,
  type LiveAgentConnectionCode,
  type LiveAgentVisionCode,
} from "@specweave-studio/shared/liveAgent/modelRoutes";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import HandsWelcome from "../../src/components/settings/HandsWelcome";
import { HANDS_WELCOME } from "../../src/components/settings/liveAgentBridge";
import { SidebarHands } from "../../src/components/sidebar/SidebarHands";
import { SidebarMenu, SidebarProvider } from "../../src/components/ui/sidebar";
import { MAC_SPEECH_MODEL, SpeechModelList } from "../../src/components/settings/SpeechModelList";
import { jevKeySaved, jevLabel } from "./mocks";
import { LocalSpeechHost } from "./localSpeech";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const state = params.get("state") ?? "fresh";
// The first-call guide keeps one local flag; earlier checks ran before it existed, so it is done.
const guideFlag = params.get("guide");
if (guideFlag === "new") localStorage.removeItem("persi:live-agent-first-call");
else localStorage.setItem("persi:live-agent-first-call", guideFlag ?? "done");

const openai = {
  enabled: true,
  hasKey: true,
  model: "gpt-6.1-terra",
  prices: { inputPerM: 1, outputPerM: 5 },
  decider: "openai-decisions",
  capUsd: 10,
} as const;
const claude = {
  enabled: true,
  provider: "anthropic",
  hasKey: true,
  model: "claude-haiku-5-5",
  prices: anthropicPrices("claude-haiku-5-5"),
  decider: "planner",
} as const;
const server = {
  enabled: true,
  provider: "openai-compatible",
  baseUrl: "https://llm.example.com/v1",
  model: "vision-large",
  prices: { inputPerM: 0.5, outputPerM: 2 },
  hasKey: true,
  decider: "openai-decisions",
} as const;
const chatgptPlan = {
  enabled: true,
  provider: "codex-plan",
  model: "gpt-6.2-sol",
  prices: null,
  decider: "planner",
} as const;
const STATES: Record<string, Partial<LiveAgentConfig>> = {
  fresh: {},
  // OpenAI hears; Apple speech is only its backup, so Speech Recognition is optional.
  openaispeech: { speechBackend: "openai-realtime", hasSpeechKey: true },
  access: {},
  denied: {},
  taken: {},
  configured: openai,
  claude,
  claudeMissing: { ...claude, decider: "openai-decisions" },
  astra: { ...openai, model: "gpt-6.3-astra", prices: { inputPerM: 8, outputPerM: 40 } },
  custom: server,
  failedPicture: {
    ...server,
    visionCheck: { baseUrl: server.baseUrl, model: server.model, ok: false, atMs: 1 },
  },
  local: {
    ...server,
    baseUrl: "http://localhost:1234/v1",
    hasKey: false,
    prices: { inputPerM: 0, outputPerM: 0 },
    decider: "planner",
  },
  ollama: {
    ...server,
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "local-vision",
    prices: { inputPerM: 0, outputPerM: 0 },
    hasKey: false,
    decider: "planner",
  },
  mixed: {
    ...server,
    baseUrl: "http://localhost:11434/v1",
    model: "local-vision",
    prices: { inputPerM: 0, outputPerM: 0 },
    hasKey: false,
    decider: "jev",
    speak: true,
  },
  router: { ...server, baseUrl: "https://openrouter.ai/api/v1", decider: "jev" },
  jev: { ...openai, decider: "jev" },
  plan: chatgptPlan,
  // A saved OpenAI Decisions choice beside the plan, with no OpenAI key for checks.
  planDecisions: {
    enabled: true,
    provider: "codex-plan",
    model: "gpt-6.1-terra",
    prices: null,
    hasKey: false,
    decider: "openai-decisions",
  },
  // The plan with no check picked yet: the check follows `defaultDecider`.
  planFresh: { enabled: true, provider: "codex-plan", model: "gpt-6.1-terra", prices: null },
  revoked: {
    ...openai,
    consent: {
      recipients: ["OpenAI"],
      version: LIVE_AGENT_CONSENT_VERSION,
      share: LIVE_AGENT_SHARE_SCREEN,
    },
  },
  // Set up on the ChatGPT plan, then the safety check changed to OpenAI Decisions in Settings:
  // the server cleared consent, and the check has no key of its own yet.
  safetyChanged: { ...chatgptPlan, decider: "openai-decisions" },
};
let config: LiveAgentConfig = { ...LIVE_AGENT_DEFAULT_CONFIG, version: 1, ...STATES[state] };
/** As the server keeps it: until someone picks a check, the check follows `defaultDecider`. */
let deciderPicked = STATES[state]?.decider !== undefined;
if (!deciderPicked && config.provider === "codex-plan")
  config = { ...config, decider: defaultDecider(config, true) };
let planState = (params.get("plan") ?? "ready") as LiveAgentPlanState;
/** The plan's saved model and speed, as the plan choice route keeps them. */
let planPicked: { model: string; tier: LiveAgentPlanTier } = {
  model: LIVE_AGENT_PLAN_DEFAULT_MODEL,
  tier: (params.get("tier") as LiveAgentPlanTier | null) ?? "standard",
};
// &tier=<speed>: a speed saved before. Without it no speed file exists yet.
let tierSaved = params.has("tier");
/**
 * The image models a plan offers, as the server lists them after `model/list`: id, label, whether
 * it lists Faster, whether it lists Ultrafast.
 */
const PLAN_MODELS = [
  ["gpt-6.3-astra", "GPT-6.3 Astra", false, false],
  ["gpt-6.1-terra", "GPT-6.1 Terra", true, false],
  ["gpt-6.2-sol", "GPT-6.2 Sol", true, true],
  ["gpt-6.4-nova", "GPT-6.4 Nova", true, false],
] as const;
/** What the server's plan check answers, with a reset in two hours for a reached limit. */
function planStatus() {
  // An untested Codex is a newer release than any tested one, as after a Codex update.
  const version =
    planState === "codex_missing" ? null : planState === "untested_version" ? "0.180.0" : "0.177.3";
  const text = describePlanState(planState, undefined, version);
  return {
    state: planState,
    sentence: text.sentence,
    next: text.next,
    action: text.action,
    model: planPicked.model,
    effort: planState === "ready" || planState === "limit_reached" ? "low" : null,
    version,
    resetsAtMs: planState === "limit_reached" ? Date.now() + 2 * 3_600_000 : null,
    checkedAtMs: Date.now(),
    tier: planPicked.tier,
    tierSaved,
    models:
      planState === "ready" || planState === "limit_reached"
        ? PLAN_MODELS.map(([id, label, faster, ultrafast]) => ({
            id,
            label,
            faster,
            ultrafast,
            ...planModelTest(id),
          }))
        : [],
  };
}
const ok = <T,>(value: T) => ({ ok: true as const, value });
function status(): LiveAgentStatus {
  // As the server's recipientsOf names them.
  const host = config.provider === "openai-compatible" ? new URL(config.baseUrl).hostname : "";
  const planner =
    config.provider === "anthropic"
      ? "Anthropic"
      : !host
        ? "OpenAI"
        : ["localhost", "127.0.0.1", "[::1]"].includes(host)
          ? "Local server"
          : host;
  const recipients = [planner];
  if (config.decider === "openai-decisions") recipients.push("OpenAI");
  const jev = jevLabel();
  if (config.decider === "jev" && jev) recipients.push(jev);
  const reason: string | undefined =
    config.visionCheck?.ok === false
      ? "vision_failed"
      : !config.enabled
        ? "disabled"
        : !config.model
          ? "no_model"
          : (config.provider === "openai" || config.provider === "anthropic") && !config.hasKey
            ? "no_key"
            : config.decider === "jev" && !jevKeySaved()
              ? "no_decision_key"
              : config.decider === "openai-decisions" &&
                  config.provider !== "openai" &&
                  !config.hasDecisionsKey
                ? "no_decision_key"
                : config.consent
                  ? undefined
                  : "consent_required";
  return {
    enabled: config.enabled,
    ready: reason === undefined,
    ...(reason ? { reason } : {}),
    provider: config.provider,
    model: config.model,
    mode: config.mode,
    decider: config.decider,
    recipients: [...new Set(recipients)],
    spentUsd: 0,
    capUsd: config.capUsd,
    session: null,
  } as LiveAgentStatus;
}
/** What a start answers for the setup as it is now: started, or the refusal the Mac gives. */
function startResult() {
  const { ready, reason } = status();
  if (ready && config.provider === "anthropic") {
    const failure = LIVE_AGENT_ROUTE_ERRORS.find(
      (code) => code.startsWith("provider_") && code === params.get("start"),
    );
    if (failure) return { ok: false as const, error: failure };
  }
  if (ready) return ok({ state: "started" as const });
  const error =
    reason === "disabled" || reason === "consent_required" || reason === "rules_hold"
      ? reason
      : "not_configured";
  return { ok: false as const, error };
}
// "access": nothing allowed yet. "denied": Screen Recording turned off until Allow is pressed
// (the person switches it on in System Settings). "revoked": access was lost after setup.
const perm = params.get("perm");
const ORDER = ["accessibility", "screen", "microphone", "speech"];
const granted = new Set<string>(
  perm === null ? [] : ORDER.slice(0, perm === "3" ? 4 : Math.max(0, Number(perm) || 0)),
);
// &deny=screen: that one was turned off before, until System Settings is opened for it.
const deny = new Set((params.get("deny") ?? "").split(",").filter(Boolean));
const report = (): LiveAgentPermissionReport => {
  if (perm !== null) {
    const state = (name: string) =>
      granted.has(name) ? "granted" : deny.has(name) ? "denied" : "missing";
    return {
      permissions: {
        accessibility: state("accessibility"),
        screen: state("screen"),
        inputMonitoring: "notRequired",
        microphone: state("microphone"),
        speech: state("speech"),
      },
      // As a macOS 27 desktop reports it; &list=accessibility for an older macOS.
      controlList: params.get("list") === "accessibility" ? "accessibility" : "device_control",
      required: ["accessibility", "screen"],
      speechBackup: params.get("state") === "openaispeech",
      ready: granted.has("accessibility") && granted.has("screen"),
      modes: [],
    } as LiveAgentPermissionReport;
  }
  const screen =
    state === "access" || state === "revoked"
      ? "missing"
      : state === "denied" && !granted.has("screen")
        ? "denied"
        : "granted";
  const accessibility = state === "access" && !granted.has("accessibility") ? "missing" : "granted";
  return {
    permissions: {
      screen: state === "access" && granted.has("screen") ? "granted" : screen,
      accessibility,
      inputMonitoring: "notRequired",
      microphone: "granted",
      speech: "granted",
    },
    controlList: params.get("list") === "accessibility" ? "accessibility" : "device_control",
    required: ["accessibility", "screen"],
    ready:
      (state === "access" ? granted.size === 2 : screen === "granted") &&
      accessibility === "granted",
    modes: [],
  } as LiveAgentPermissionReport;
};
// Mimic macOS consuming the final key before the window sees it. The real app
// gets a callback even if the setup window is not focused.
let starts = 0;
let activations = 0;
let practices = 0;
let recording = false;
let lostChord: string | undefined;
let shortcutTest: ((chord: string, taken: boolean) => void) | undefined;
Object.assign(window, {
  __talk: () => ({ starts, activations, practices, guarding: !!shortcutTest }),
  __loseTalkShortcut: () => {
    lostChord = config.shortcut;
    shortcutTest?.(lostChord, true);
  },
});
window.addEventListener(
  "keydown",
  (event) => {
    if (recording || !config.enabled) return;
    const chord = [
      event.metaKey && "Command",
      event.ctrlKey && "Control",
      event.altKey && "Alt",
      event.shiftKey && "Shift",
      event.code.replace(/^Key/, ""),
    ]
      .filter(Boolean)
      .join("+");
    if (chord !== config.shortcut || chord === lostChord) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (shortcutTest) shortcutTest(chord, false);
    else starts++;
  },
  true,
);
let verdict: LiveAgentConfig["visionCheck"];
const bridge = {
  testShortcut: (listener: (chord: string, taken: boolean) => void) => {
    shortcutTest = listener;
    return () => {
      shortcutTest = undefined;
    };
  },
  getConfig: async () =>
    ok(
      params.has("lost") && config.shortcut === "Control+Alt+H"
        ? { ...config, shortcutTaken: true }
        : config,
    ),
  saveConfig: async (patch: LiveAgentConfigPatch) => {
    // "taken": another app already owns the first shortcut.
    if (
      ((state === "taken" || params.has("lost")) &&
        patch.enabled &&
        (patch.shortcut ?? config.shortcut) === "Control+Alt+H") ||
      (lostChord && (patch.shortcut ?? config.shortcut) === lostChord) ||
      patch.shortcut === "Control+Alt+X"
    )
      return { ok: false as const, error: "shortcut_taken" as const };
    const {
      apiKey,
      decisionsApiKey,
      speechApiKey,
      expectedVersion,
      requireVision: _requireVision,
      ...rest
    } = patch;
    if (expectedVersion !== undefined && expectedVersion !== config.version)
      return { ok: false as const, error: "bad_request" as const };
    const switching = patch.provider !== undefined && patch.provider !== config.provider;
    const modelChanged = patch.model !== undefined && patch.model !== config.model;
    // As the server does: the plan is saved with its own model and no prices.
    const plan =
      patch.provider === "codex-plan" && config.provider !== "codex-plan"
        ? { model: LIVE_AGENT_PLAN_DEFAULT_MODEL, prices: null }
        : {};
    config = {
      ...config,
      ...rest,
      ...plan,
      ...(switching || modelChanged ? { consent: null } : {}),
      ...(switching || apiKey !== undefined ? { hasKey: !!apiKey } : {}),
      ...(decisionsApiKey ? { hasDecisionsKey: true } : {}),
      ...(speechApiKey === undefined ? {} : { hasSpeechKey: !!speechApiKey }),
      ...(patch.speechBackend || speechApiKey !== undefined ? { consent: null } : {}),
      version: config.version + 1,
    };
    if (
      config.provider === "openai-compatible" &&
      verdict?.baseUrl === config.baseUrl &&
      verdict.model === config.model
    )
      config = { ...config, visionCheck: verdict };
    if (patch.decider !== undefined) deciderPicked = true;
    else if (!deciderPicked) config = { ...config, decider: defaultDecider(config, true) };
    return ok(config);
  },
  status: async () => ok(status()),
  // The verifier changes only this stand-in and dispatches focus inside its headless page.
  permissions: async () => {
    const change = document.documentElement.dataset.probe;
    const blocker = params.get("blocked") ?? change;
    if (blocker && ["live_control_on", "project_call_on", "computer_action_on"].includes(blocker))
      return { ok: false as const, error: blocker };
    const initial = report();
    if (change === "pending") return new Promise<never>(() => {});
    if (change === "busy") return { ok: false as const, error: "busy" as const };
    if (change === "stop")
      return ok<LiveAgentPermissionReport>({
        ...initial,
        ready: false,
        required: [...initial.required, "inputMonitoring"],
        permissions: { ...initial.permissions, inputMonitoring: "missing" },
      });
    if (change === "denied" || change === "relaunch" || change === "restricted")
      return ok<LiveAgentPermissionReport>({
        ...initial,
        ready: false,
        permissions: { ...initial.permissions, screen: change },
      });
    return ok(initial);
  },
  permissionAction: async (name: string, action: string, practice?: Practice) => {
    if (action === "openPane" || action === "request") granted.add(name);
    if (practice) {
      practices++;
      return practise(practice);
    }
    return ok(report());
  },
  routeCheck: async ({ check, baseUrl, model, provider }: LiveAgentRouteCheckRequest) => {
    const code = params.get(check);
    if (code === "wait") await new Promise<never>(() => {});
    if (check === "vision") {
      if (!code || code === "wrong_answer" || code === "rejected") {
        verdict = { baseUrl, model, ok: !code, atMs: 1 };
        if (
          config.provider === "openai-compatible" &&
          baseUrl === config.baseUrl &&
          model === config.model
        )
          config = { ...config, visionCheck: verdict };
      }
      return ok({ check, code: (code ?? "ok") as LiveAgentVisionCode, ms: 920 });
    }
    if (provider === "anthropic") {
      const models = ["claude-haiku-5-5", "claude-sonnet-5-5", "claude-opus-5-5"].map((id) => ({
        id,
        vision: true,
        prices: anthropicPrices(id),
      }));
      return ok({
        check,
        code: (code ?? "listed") as LiveAgentConnectionCode,
        models: code ? [] : models,
      });
    }
    const route = compatibleRouteId(baseUrl);
    const id =
      route === "ollama"
        ? "gemma3:4b"
        : route === "openrouter"
          ? "qwen/qwen3-vl-8b-instruct"
          : server.model;
    const models = [
      {
        id,
        vision: route === "openrouter" ? true : null,
        prices: route === "openrouter" ? { inputPerM: 0.25, outputPerM: 0.75 } : null,
      },
      { id: "text-only", vision: false, prices: null },
      { id: "no-rates", vision: true, prices: null },
    ];
    return ok({
      check,
      code: (code ??
        (!model
          ? "listed"
          : models.some((entry) => entry.id === model)
            ? "ok"
            : "model_missing")) as LiveAgentConnectionCode,
      models: code ? [] : models,
    });
  },
  visionModels: async () =>
    params.get("keybad")
      ? { ok: false as const, error: "key_rejected" as const }
      : ok(["gpt-6.1-terra", "gpt-6.3-astra"]),
  planStatus: async (recheck: boolean) => {
    if (params.get("planwait")) await new Promise(() => {});
    if (recheck && params.get("planfix")) planState = "ready";
    await new Promise((done) => setTimeout(done, 120));
    return ok(planStatus());
  },
  // As the server does: a model change clears consent.
  planChoose: async (choice: LiveAgentPlanChoice) => {
    if (choice.model !== undefined && choice.model !== planPicked.model) {
      config = { ...config, model: choice.model, consent: null, version: config.version + 1 };
    }
    planPicked = { ...planPicked, ...choice };
    if (choice.tier !== undefined) tierSaved = true;
    return ok(planStatus());
  },
  // Refused while the setup is not ready, as the Mac's start refuses (`refusalFor`).
  start: async () => {
    starts++;
    return startResult();
  },
  cancelVoiceCheck: async () => {
    practiceDone?.();
  },
};

// The sidebar's shared activation, as the Mac's main process answers it. An older desktop has none.
if (!params.get("legacy"))
  Object.assign(bridge, {
    activate: async () => {
      activations++;
      if (params.has("navigation"))
        await new Promise<void>((resolve) => {
          window.addEventListener("fixture-ready", () => resolve(), { once: true });
        });
      return startResult();
    },
  });

// The voice practice, driven by the page: signals go to the window as the helper sends them.
type Practice = { onReady: () => void; onSignal?: (signal: string | number) => void };
let practiceDone: (() => void) | null = null;
let practiceSignal: ((signal: string | number) => void) | null = null;
function practise(practice: Practice) {
  practice.onReady();
  practiceSignal = (signal) => practice.onSignal?.(signal);
  return new Promise<ReturnType<typeof ok<LiveAgentPermissionReport>>>((done) => {
    practiceDone = () => {
      practiceDone = null;
      practiceSignal = null;
      done(ok(report()));
    };
  });
}
/** A scripted "Hello Persi": two words of level, the words arriving, then the final. */
function speak(): Promise<void> {
  return new Promise((finished) => {
    const start = performance.now();
    practiceSignal?.("listening");
    const words = [
      [0, 420],
      [520, 1100],
    ];
    const step = () => {
      const t = performance.now() - start - 300;
      let level = 0;
      for (const [a, b] of words)
        if (t > a! - 50 && t < b! + 80)
          level = Math.max(level, Math.min(1, (t - a! + 50) / 80, (b! + 80 - t) / 100));
      const wobble =
        0.55 + 0.25 * Math.sin(t / 32) * Math.sin(t / 58 + 1.3) + 0.2 * Math.sin(t / 19);
      practiceSignal?.(Math.round(Math.max(0, level * wobble) * 100));
      if (t > 200 && t < 260) practiceSignal?.("recognizing");
      // The words as the helper sends them: each partial, then the final before the outcome.
      if (t > 200 && t < 700) practiceSignal?.("said:Hello");
      if (t >= 700) practiceSignal?.("said:Hello Persi");
      if (t < 1300) return void setTimeout(step, 16);
      practiceSignal?.(0);
      practiceSignal?.("said:Hello Persi");
      practiceSignal?.("heard");
      practiceDone?.();
      finished();
    };
    step();
  });
}
Object.assign(window, {
  __practice: {
    signal: (signal: string | number) => practiceSignal?.(signal),
    finish: () => practiceDone?.(),
    speak,
  },
});
Object.assign(window, {
  desktopBridge: {
    liveAgent: bridge,
    relaunchForComputerUse: async () => {},
    setSnapShotShortcutSuppressed: async (active: boolean) => {
      recording = active;
    },
    getAppBranding: () => ({ displayName: "Persi" }),
    openExternal: async (url: string) => {
      document.documentElement.dataset.opened = url;
      return true;
    },
  },
});
/** The sidebar's foot as the app draws it: the account, with Persi Jarvis's round button beside it. */
function NavigationCheck() {
  const [page, setPage] = useState("Threads");
  return (
    <main className="flex flex-1 flex-col items-start gap-4 p-10">
      <nav className="flex gap-6">
        {["Threads", "Settings"].map((item) => (
          <button key={item} onClick={() => setPage(item)}>
            {item}
          </button>
        ))}
      </nav>
      <h1 className="text-lg font-semibold">{page}</h1>
      <input
        aria-label="Search"
        placeholder="Search"
        className="rounded-md border p-2"
        onFocus={() => window.dispatchEvent(new Event("fixture-ready"))}
      />
    </main>
  );
}
function Sidebar() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const welcome = () => setOpen(true);
    window.addEventListener(HANDS_WELCOME, welcome);
    return () => window.removeEventListener(HANDS_WELCOME, welcome);
  }, []);
  return (
    <SidebarProvider className="min-h-dvh">
      <aside className="flex w-64 flex-col border-r bg-sidebar p-2 text-sidebar-foreground">
        <div className="flex-1" />
        <SidebarMenu className="flex-row items-center">
          <li className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-2 text-compact">
            <span className="grid size-6 place-items-center rounded-full bg-primary text-2xs font-medium text-primary-foreground">
              AL
            </span>
            Alex Lee
          </li>
          <SidebarHands />
        </SidebarMenu>
      </aside>
      {params.has("navigation") && <NavigationCheck />}
      {open && <HandsWelcome onClose={() => setOpen(false)} />}
    </SidebarProvider>
  );
}
/** The speech list with every state a downloadable model can be in, for its own screenshot. */
function SpeechStates() {
  const mb = 1_000_000;
  return (
    <div className="mx-auto grid max-w-xl gap-3 p-8">
      <h1 className="text-lg font-semibold">Speech to text</h1>
      <SpeechModelList
        label="Speech to text"
        current={MAC_SPEECH_MODEL.id}
        models={[
          MAC_SPEECH_MODEL,
          {
            id: "sample-small",
            name: "Sample model, small",
            detail: "A stand-in for a downloadable model.",
            kind: "download",
            sizeBytes: 142 * mb,
            state: "available",
          },
          {
            id: "sample-medium",
            name: "Sample model, medium",
            detail: "A stand-in for a downloadable model.",
            kind: "download",
            sizeBytes: 466 * mb,
            state: "downloading",
            progress: 0.42,
          },
          {
            id: "sample-ready",
            name: "Sample model, ready",
            detail: "Downloaded to this Mac.",
            kind: "download",
            sizeBytes: 1_520 * mb,
            state: "ready",
          },
          {
            id: "sample-failed",
            name: "Sample model, failed",
            detail: "A stand-in for a downloadable model.",
            kind: "download",
            sizeBytes: 142 * mb,
            state: "failed",
            error: "The download did not match its checksum, so it was removed.",
          },
        ]}
      />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  params.get("view") === "speech" ? (
    <SpeechStates />
  ) : params.get("sidebar") ? (
    <Sidebar />
  ) : (
    <LocalSpeechHost>
      <HandsWelcome
        onClose={() => {
          // Kept open, so verify.mjs can count a close and go on from the same page.
          const counted = window as unknown as { __handsClosed?: number };
          counted.__handsClosed = (counted.__handsClosed ?? 0) + 1;
        }}
      />
    </LocalSpeechHost>
  ),
);
