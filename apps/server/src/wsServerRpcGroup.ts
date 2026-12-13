/**
 * The RPC group `/ws` serves, with the middleware every call passes through.
 *
 * Kept apart from ws.ts so a test can check the very group the server hands
 * to `RpcServer.make`: handlers registered through another group object (the
 * scheduled task handlers, for one) still run under these middlewares, since
 * the server applies the middleware of the group it serves.
 *
 * Middleware added later wraps middleware added earlier, so instrumentation
 * wraps the deadline, which wraps authorization, and a call answered at its
 * deadline is still recorded.
 *
 * @module wsServerRpcGroup
 */
import { WsRpcGroup } from "@specweave-studio/contracts";

import { RpcDeadline } from "./observability/RpcDeadline.ts";
import { RpcInstrumentation } from "./observability/RpcInstrumentation.ts";
import { ReservedCommandIds } from "./orchestration-v2/CardAnswerIntake.ts";

export const ServerWsRpcGroup = WsRpcGroup.middleware(RpcDeadline)
  .middleware(RpcInstrumentation)
  // A client command id may never start with `server:` (1550 AC-05).
  .middleware(ReservedCommandIds);
