import { LIVE_AGENT_LIVE_VOICE } from "@specweave-studio/shared/liveAgent/protocol";
import * as Context from "effect/Context";

/** Whether GPT-Live voice may be chosen (1953). Tests set it; production reads the shared switch. */
export class LiveAgentLiveVoice extends Context.Reference<boolean>(
  "specweave-studio/liveAgent/LiveAgentLiveVoice",
  { defaultValue: () => LIVE_AGENT_LIVE_VOICE },
) {}
