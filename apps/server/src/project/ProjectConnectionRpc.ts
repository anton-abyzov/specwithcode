import { WS_METHODS, WsNativeConnectionsRpcGroup } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import * as Connections from "./ProjectConnectionService.ts";
import * as McpSignInRpc from "./connections/McpSignInRpc.ts";
export const handlers = Effect.gen(function* () {
  const service = yield* Connections.ProjectConnectionService;
  return {
    [WS_METHODS.nativeConnectionsRead]: service.discoverNative,
    [WS_METHODS.projectsConnectionsRead]: service.read,
    [WS_METHODS.projectsConnectionSave]: service.save,
    [WS_METHODS.projectsConnectionCheck]: service.check,
    [WS_METHODS.projectsConnectionRevoke]: service.revoke,
  };
});

const layerApplyHandlers = WsNativeConnectionsRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const service = yield* Connections.ProjectConnectionService;
    return {
      [WS_METHODS.nativeConnectionApply]: service.applyNative,
      [WS_METHODS.projectsConnectionCredentialSet]: service.setCredential,
    };
  }),
);

/** Each AI tool's own MCP sign-in (1557) rides along, so ws.ts registers it without a new import. */
export const layerNativeApplyHandlers = Layer.merge(
  layerApplyHandlers,
  McpSignInRpc.layerRpcHandlers,
);
