// Who does what at the top of Settings > Persi Jarvis, over an in-memory config. Query:
//   ?state=<a key of STATES>&theme=light|dark
// The rows come from the same jarvisModelRoles Settings uses. The planner text is the one
// Settings shows for that route; the safety check row is the one Settings adds after the jobs.
import {
  LIVE_AGENT_DEFAULT_CONFIG,
  type LiveAgentConfig,
} from "@specweave-studio/shared/liveAgent/protocol";
import { createRoot } from "react-dom/client";
import { JarvisJobsGlance } from "../../src/components/settings/JarvisJobsGlance";
import { jarvisModelRoles } from "../../src/components/settings/jarvisModelRoles";
import { deciderTitle } from "../../src/components/settings/liveAgentDeciderText";
import { useTx } from "../../src/i18n";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");

const base: LiveAgentConfig = { ...LIVE_AGENT_DEFAULT_CONFIG, enabled: true };
const STATES: Record<string, { config: LiveAgentConfig; planner: string }> = {
  "openai-key": {
    config: { ...base, provider: "openai", model: "gpt-6.1-terra", hasKey: true },
    planner: "GPT-6.1 Terra with your OpenAI key",
  },
  "chatgpt-plan": {
    config: { ...base, provider: "codex-plan", model: "gpt-6.1-terra", decider: "planner" },
    planner: "GPT-6.1 Terra, Faster on your ChatGPT plan",
  },
  "plan-openai-speech": {
    config: {
      ...base,
      provider: "codex-plan",
      model: "gpt-6.1-terra",
      decider: "planner",
      speechBackend: "openai-realtime",
      hasSpeechKey: true,
      speak: true,
    },
    planner: "GPT-6.1 Terra, Faster on your ChatGPT plan",
  },
  "plan-other-model": {
    config: { ...base, provider: "codex-plan", model: "gpt-6.2-sol", decider: "planner" },
    planner: "GPT-6.2 Sol on your ChatGPT plan",
  },
  claude: {
    config: {
      ...base,
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      hasKey: true,
      decider: "planner",
    },
    planner: "Claude Sonnet 5.5 with your Anthropic key",
  },
  "own-server": {
    config: { ...base, provider: "openai-compatible", model: "llava", decider: "planner" },
    planner: "llava on your own server",
  },
};
const state = params.get("state") ?? "openai-key";
const picked = STATES[state] ?? STATES["openai-key"]!;

function Page() {
  const tx = useTx();
  const [plans, hears, speaks] = jarvisModelRoles(
    picked.config,
    { planner: picked.planner, cloud: true },
    tx,
  );
  return (
    <main className="mx-auto max-w-3xl p-6" data-state={state}>
      <div className="relative overflow-visible rounded-xl border border-border/60 bg-card/60 text-foreground">
        <JarvisJobsGlance
          busy={false}
          rows={[
            {
              ...plans!,
              id: "model",
              changeLabel: tx("Change the planning model"),
              onChange: () => undefined,
            },
            { ...hears!, id: "hears" },
            { ...speaks!, id: "speaks" },
            {
              id: "check",
              label: tx("Action risk check"),
              role: tx("Rates each step for risk"),
              value: deciderTitle(picked.config.decider, tx),
              onChange: () => undefined,
            },
          ]}
        />
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
