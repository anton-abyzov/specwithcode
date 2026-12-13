import * as Effect from "effect/Effect";

import * as AgentMemoryNotice from "./AgentMemoryNotice.ts";
import * as LeftoverProcesses from "./LeftoverProcesses.ts";

/**
 * The server's watchers over processes agents start: the memory-limit notice
 * and the sweep that stops what finished threads left behind (1764).
 */
export const start = Effect.andThen(AgentMemoryNotice.start, LeftoverProcesses.start);
