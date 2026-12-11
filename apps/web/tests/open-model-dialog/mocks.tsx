// Stand-ins for what the open model dialog asks a server for: one machine with
// default settings, this device may manage providers, saving succeeds, and the
// model list (once the dialog asks for one) is a canned OpenRouter list.
import { DEFAULT_UNIFIED_SETTINGS, type UnifiedSettings } from "@specweave-studio/contracts";
import { Atom } from "effect/reactivity";

const params = new URLSearchParams(location.search);
export const fixture = {
  theme: params.get("theme") === "dark" ? "dark" : "light",
  calls: [] as unknown[][],
};
Object.assign(window, { fixtureCalls: fixture.calls });

// hooks/useSettings
export const useEnvironmentSettings = <T = UnifiedSettings,>(
  _environmentId: unknown,
  selector?: (settings: UnifiedSettings) => T,
): T => (selector ? selector(DEFAULT_UNIFIED_SETTINGS) : (DEFAULT_UNIFIED_SETTINGS as T));
export const usePersistEnvironmentProviderInstanceMutation =
  () =>
  async (...args: unknown[]) => {
    fixture.calls.push(["persist", ...args]);
    return { _tag: "Success", value: undefined } as const;
  };

// state/session
export const useEnvironmentScope = () => true;
export const readEnvironmentScope = () => true;

// The OpenRouter list the dialog shows once it asks the server (increment 1775).
// Prices are US dollars per million tokens.
const OPEN_MODELS = [
  {
    id: "moonshotai/kimi-k3.1-pro",
    name: "Kimi K3.1 Pro",
    contextLength: 262144,
    inputPricePerMillion: 0.6,
    outputPricePerMillion: 2.5,
  },
  {
    id: "z-ai/glm-5.4",
    name: "GLM 5.4",
    contextLength: 202752,
    inputPricePerMillion: 0.45,
    outputPricePerMillion: 1.8,
  },
  {
    id: "deepseek/deepseek-v4-pro",
    name: "DeepSeek V4 Pro",
    contextLength: 163840,
    inputPricePerMillion: 0.5,
    outputPricePerMillion: 2,
  },
  {
    id: "deepseek/deepseek-v4.1-flash",
    name: "DeepSeek V4.1 Flash",
    contextLength: 163840,
    inputPricePerMillion: 0.14,
    outputPricePerMillion: 0.56,
  },
  {
    id: "qwen/qwen3.5-coder",
    name: "Qwen3.5 Coder",
    contextLength: 262144,
    inputPricePerMillion: 0.3,
    outputPricePerMillion: 1.2,
  },
];
// The server's answer (OpenModelListResult): a key containing "invalid" is refused,
// as a vendor's 401 would be; any other key is accepted.
const openModelsResult = (request: { readonly input?: { readonly key?: string } }) => {
  fixture.calls.push(["listOpenModels", { ...request, input: { ...request.input, key: "…" } }]);
  const key = request.input?.key;
  const keyStatus =
    key === undefined ? "unverified" : key.includes("invalid") ? "invalid" : "valid";
  return {
    _tag: "Success",
    value: { source: "live", keyStatus, models: OPEN_MODELS },
  } as const;
};

// state/server: every member is a harmless stand-in (an atom holding null), so
// nothing reaches a server. listOpenModels is the command useAtomCommand answers.
const atoms = new Map<PropertyKey, unknown>();
export const serverEnvironment = new Proxy({} as Record<PropertyKey, unknown>, {
  get(_target, name) {
    if (name === "listOpenModels") return "listOpenModels";
    if (!atoms.has(name)) {
      const atom = Atom.make(null as unknown);
      atoms.set(
        name,
        Object.assign(() => atom, { label: String(name) }),
      );
    }
    return atoms.get(name);
  },
});

// state/use-atom-command: the model list answers with OPEN_MODELS; any other
// command succeeds at once and is recorded.
export const useAtomCommand = (command: unknown) => async (input: unknown) => {
  if (command === "listOpenModels") return openModelsResult(input as never);
  const label =
    typeof command === "string" ? command : String((command as { label?: unknown })?.label);
  fixture.calls.push([label, input]);
  return { _tag: "Success", value: undefined } as const;
};
