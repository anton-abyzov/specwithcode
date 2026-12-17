// Stand-ins for the live readers the first-run window uses. Settings live in memory.
import { useSyncExternalStore } from "react";

type DecisionModel = { provider: "off" | "openrouter" | "typesafe"; apiKey: string; model: string };
// ?jev=openrouter: Jev's provider is chosen; ?jev=openrouter-key: its key is saved too.
const jev = new URLSearchParams(location.search).get("jev") ?? "";
let decisionModel: DecisionModel = {
  provider: jev.startsWith("openrouter") ? "openrouter" : "off",
  apiKey: jev.endsWith("-key") ? "••••" : "",
  model: "",
};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const settings = () => ({
  decisionModel,
  voice: { provider: "mac", elevenLabsApiKey: "", elevenLabsVoiceId: "" },
});
let snapshot = settings();
export function jevKeySaved() {
  return decisionModel.provider !== "off" && decisionModel.apiKey !== "";
}
export function jevLabel() {
  return decisionModel.provider === "openrouter"
    ? "OpenRouter"
    : decisionModel.provider === "typesafe"
      ? "TypeSafe"
      : null;
}
export const useEnvironmentSettings = <T,>(_id: unknown, select: (s: typeof snapshot) => T) =>
  select(useSyncExternalStore(subscribe, () => snapshot));
export const usePrimarySettings = <T,>(select: (s: typeof snapshot) => T) =>
  select(useSyncExternalStore(subscribe, () => snapshot));
export const useUpdateEnvironmentSettings =
  () => (patch: { decisionModel?: Partial<DecisionModel> }) => {
    if (!patch.decisionModel) return;
    // Mask the key as the server does: it only reports that one is saved.
    const { apiKey, ...rest } = patch.decisionModel;
    decisionModel = {
      ...decisionModel,
      ...rest,
      ...(apiKey === undefined ? {} : { apiKey: apiKey ? "••••" : "" }),
    };
    snapshot = settings();
    for (const listener of listeners) listener();
  };
export const usePrimaryEnvironment = () => ({
  environmentId: "fixture-environment",
  entry: { target: { _tag: "PrimaryConnectionTarget" } },
});
export const isThisMachineTarget = () => true;
export const canHostVoiceCall = () => false;
export const VoiceSettings = () => null;
export const statusReasonText = (reason: string) =>
  ({
    no_decision_key: "Choose where Jev runs and add its key, or pick another safety check.",
    no_model: "Choose a model.",
    no_key: "Add an API key.",
  })[reason] ?? reason;
export const SettingsRow = () => null;
export const TeamRulesLabel = () => null;
export const useTeamRules = () => ({ summary: null, state: null });
export const teamRulesDecisionModelLock = () => null;
