/**
 * The `cloudEnvironments.*` handlers (1648): Settings > Machines' cloud
 * environments. Scopes are checked by the group middleware
 * (`CLIENT_GUARDED_RPC_SCOPES`); the token is write-only, so no handler ever
 * returns it. Registered apart from ws.ts (see `WsCloudEnvironmentsRpcGroup`).
 */
import {
  CLOUD_ENVIRONMENT_RPC_METHODS as M,
  WsCloudEnvironmentsRpcGroup,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import { CloudEnvironments } from "./CloudEnvironments.ts";

export const layerRpcHandlers = WsCloudEnvironmentsRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const environments = yield* CloudEnvironments;
    return {
      [M.list]: () => environments.snapshot,
      [M.catalog]: () => environments.catalog,
      [M.setToken]: ({ token }) => environments.setToken(token),
      [M.clearToken]: () => environments.clearToken,
      [M.create]: (input) => environments.create(input),
      [M.sleep]: ({ id }) => environments.sleep(id),
      [M.wake]: ({ id }) => environments.wake(id),
      [M.destroy]: (input) => environments.destroy(input),
      [M.update]: (input) => environments.update(input),
      [M.linkStep]: (input) => environments.linkStep(input),
      [M.sshPlan]: (input) => environments.sshPlan(input),
      [M.sshRun]: (input) => environments.sshRun(input),
      [M.sshRemove]: ({ id }) => environments.sshRemove(id),
    };
  }),
);
