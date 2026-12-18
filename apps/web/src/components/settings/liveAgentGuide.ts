import type { LiveAgentConfig } from "@specweave-studio/shared/liveAgent/protocol";
import type { LiveAgentPlanStatus } from "@specweave-studio/shared/liveAgent/planStatus";

/**
 * The first-call guide for Persi Jarvis: a small hint beside the launcher, then three coach steps
 * after the first start. It keeps one local flag and nothing else: no screen, no model, no bridge.
 */
export type GuideStage = "new" | "hinted" | "done";

const GUIDE_KEY = "persi:live-agent-first-call";
const STAGES: readonly GuideStage[] = ["new", "hinted", "done"];

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Where the guide stands. Without local storage it reads as done: a guide that cannot remember
 * its dismissal would come back on every launch.
 */
export function readGuideStage(): GuideStage {
  const store = storage();
  if (!store) return "done";
  try {
    const value = store.getItem(GUIDE_KEY);
    if (value === null) return "new";
    return (STAGES as readonly string[]).includes(value) ? (value as GuideStage) : "done";
  } catch {
    return "done";
  }
}

/** Moves the guide on. It never moves back: a dismissed hint or coach stays dismissed. */
export function writeGuideStage(stage: GuideStage): void {
  const store = storage();
  if (!store) return;
  if (STAGES.indexOf(stage) <= STAGES.indexOf(readGuideStage())) return;
  try {
    store.setItem(GUIDE_KEY, stage);
  } catch {
    // A full or blocked store only means the guide may show once more.
  }
}

/** Sent when a session starts from the setup window, so the launcher can show the coach steps. */
export const LIVE_AGENT_STARTED = "persi-live-agent-started";

/**
 * Nothing that can decide a step is connected: no API key, no server address, and no ChatGPT
 * plan that answered. The setup then opens on the plan and shows each option's steps.
 */
export function nothingConnected(
  config: Pick<LiveAgentConfig, "provider" | "hasKey" | "baseUrl">,
  planReady: boolean,
): boolean {
  switch (config.provider) {
    case "anthropic":
    case "openai":
      return !config.hasKey;
    case "openai-compatible":
      return config.baseUrl.trim() === "";
    case "codex-plan":
      return !planReady;
  }
}

/**
 * How far the ChatGPT plan walk-through has come: installed, signed in, checked. `waiting` is set
 * while the next step is the person's, so the page may check again by itself. Null for a state
 * the steps do not cover; its status line says what to do instead.
 */
export function planWalk(
  status: Pick<LiveAgentPlanStatus, "state"> | null,
): { readonly done: 0 | 1 | 2 | 3; readonly waiting: boolean } | null {
  switch (status?.state) {
    case "codex_missing":
      return { done: 0, waiting: true };
    case "signed_out":
    case "api_key":
      return { done: 1, waiting: true };
    case "ready":
    case "limit_reached":
      return { done: 3, waiting: false };
    default:
      return null;
  }
}
