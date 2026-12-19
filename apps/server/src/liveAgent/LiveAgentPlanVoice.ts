import { LIVE_AGENT_PLAN_VOICE } from "@specweave-studio/shared/liveAgent/protocol";
import * as Context from "effect/Context";

/** Whether ChatGPT voice may be chosen (1953, route B). Tests set it; production reads the switch. */
export class LiveAgentPlanVoice extends Context.Reference<boolean>(
  "specweave-studio/liveAgent/LiveAgentPlanVoice",
  { defaultValue: () => LIVE_AGENT_PLAN_VOICE },
) {}
