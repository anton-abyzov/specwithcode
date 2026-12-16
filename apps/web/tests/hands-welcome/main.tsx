// The Ask Persi first-run window (increment 1884) over a stand-in desktop bridge. Query:
//   ?state=<a key of STATES>&jev=openrouter|openrouter-key&theme=light|dark
// verify.mjs walks the pages, presses keys on the shortcut page and screenshots each step.
import {
  LIVE_AGENT_CONSENT_VERSION,
  LIVE_AGENT_DEFAULT_CONFIG,
  type LiveAgentConfig,
  type LiveAgentConfigPatch,
  type LiveAgentPermissionReport,
  type LiveAgentStatus,
} from "@specweave-studio/shared/liveAgent/protocol";
import { createRoot } from "react-dom/client";
import HandsWelcome from "../../src/components/settings/HandsWelcome";
import { jevKeySaved, jevLabel } from "./mocks";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
const state = params.get("state") ?? "fresh";

const openai = {
  enabled: true,
  hasKey: true,
  model: "gpt-6.1-terra",
  prices: { inputPerM: 1, outputPerM: 5 },
  decider: "openai-decisions",
  capUsd: 10,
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
const STATES: Record<string, Partial<LiveAgentConfig>> = {
  fresh: {},
  access: {},
  denied: {},
  taken: {},
  configured: openai,
  astra: { ...openai, model: "gpt-6.3-astra", prices: { inputPerM: 8, outputPerM: 40 } },
  custom: server,
  local: {
    ...server,
    baseUrl: "http://localhost:1234/v1",
    hasKey: false,
    prices: { inputPerM: 0, outputPerM: 0 },
    decider: "planner",
  },
  jev: { ...openai, decider: "jev" },
  plan: {
    enabled: true,
    provider: "codex-plan",
    model: "gpt-6.2-sol",
    prices: null,
    decider: "planner",
  },
  revoked: { ...openai, consent: { recipients: ["OpenAI"], version: LIVE_AGENT_CONSENT_VERSION } },
};
let config: LiveAgentConfig = { ...LIVE_AGENT_DEFAULT_CONFIG, version: 1, ...STATES[state] };
const ok = <T,>(value: T) => ({ ok: true as const, value });
function status(): LiveAgentStatus {
  // As the server's recipientsOf names them.
  const host = config.provider === "openai-compatible" ? new URL(config.baseUrl).hostname : "";
  const planner = !host ? "OpenAI" : host === "localhost" ? "Local server" : host;
  const recipients = [planner];
  if (config.decider === "openai-decisions") recipients.push("OpenAI");
  const jev = jevLabel();
  if (config.decider === "jev" && jev) recipients.push(jev);
  const reason: string | undefined = !config.enabled
    ? "disabled"
    : !config.model
      ? "no_model"
      : config.provider === "openai" && !config.hasKey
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
// "access": nothing allowed yet. "denied": Screen Recording turned off until Allow is pressed
// (the person switches it on in System Settings). "revoked": access was lost after setup.
const granted = new Set<string>();
const report = (): LiveAgentPermissionReport => {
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
    required: ["accessibility", "screen"],
    ready:
      (state === "access" ? granted.size === 2 : screen === "granted") &&
      accessibility === "granted",
    modes: [],
  } as LiveAgentPermissionReport;
};
const bridge = {
  getConfig: async () => ok(config),
  saveConfig: async (patch: LiveAgentConfigPatch) => {
    // "taken": another app already owns the first shortcut.
    if (
      state === "taken" &&
      patch.enabled &&
      (patch.shortcut ?? config.shortcut) === "Control+Alt+H"
    )
      return { ok: false as const, error: "shortcut_taken" as const };
    const { apiKey, decisionsApiKey, ...rest } = patch;
    config = {
      ...config,
      ...rest,
      ...(apiKey ? { hasKey: true } : {}),
      ...(decisionsApiKey ? { hasDecisionsKey: true } : {}),
      version: config.version + 1,
    };
    return ok(config);
  },
  status: async () => ok(status()),
  permissions: async () => ok(report()),
  permissionAction: async (name: string, action: string) => {
    if (action === "openPane") granted.add(name);
    return ok(report());
  },
  visionModels: async () => ok(["gpt-6.1-terra", "gpt-6.3-astra"]),
  start: async () => ok({ state: "started" as const }),
  cancelVoiceCheck: async () => undefined,
};
Object.assign(window, {
  desktopBridge: { liveAgent: bridge, getAppBranding: () => ({ displayName: "Persi" }) },
});
createRoot(document.getElementById("root")!).render(<HandsWelcome onClose={() => {}} />);
