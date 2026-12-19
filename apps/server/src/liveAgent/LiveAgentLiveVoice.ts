import { LIVE_AGENT_LIVE_VOICE } from "@specweave-studio/shared/liveAgent/protocol";
import * as Context from "effect/Context";

import { VOICE_WORD_MATCH } from "./LiveAgentVoiceGuard.ts";

/** Whether GPT-Live voice may be chosen (1953). Tests set it; production reads the shared switch. */
export class LiveAgentLiveVoice extends Context.Reference<boolean>(
  "specweave-studio/liveAgent/LiveAgentLiveVoice",
  { defaultValue: () => LIVE_AGENT_LIVE_VOICE },
) {}

/**
 * Whether GPT-Live's reply audio must say the released line word for word (`ReplyGuard`) rather
 * than play inside the reply window (`ReplyWindowGuard`). Off in production (`VOICE_WORD_MATCH`);
 * tests of the strict matcher turn it on.
 */
export class LiveAgentVoiceWordMatch extends Context.Reference<boolean>(
  "specweave-studio/liveAgent/LiveAgentVoiceWordMatch",
  { defaultValue: () => VOICE_WORD_MATCH },
) {}
