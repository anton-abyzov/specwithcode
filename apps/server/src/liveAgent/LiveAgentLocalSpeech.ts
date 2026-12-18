import { LIVE_AGENT_LOCAL_SPEECH } from "@specweave-studio/shared/liveAgent/protocol";
import * as Context from "effect/Context";

/** Whether the local speech model may be chosen. Tests set it; production reads the shared switch. */
export class LiveAgentLocalSpeech extends Context.Reference<boolean>(
  "specweave-studio/liveAgent/LiveAgentLocalSpeech",
  { defaultValue: () => LIVE_AGENT_LOCAL_SPEECH },
) {}
