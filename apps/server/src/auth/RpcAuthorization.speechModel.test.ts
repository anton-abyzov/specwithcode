import {
  AuthEnvironmentMaintainScope,
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  CLIENT_GUARDED_RPC_SCOPES,
  clientRpcRequiredScopes,
  WS_METHODS,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";

import { requiredScopeForRpcMethod } from "./RpcAuthorization.ts";

/**
 * The local speech model (1923 AC-04) downloads 672 MB onto this machine only
 * when someone allowed to maintain it asks, like a machine tool install; the
 * status shows a folder on the host, so it needs a filesystem read.
 */
describe("speech model download over the socket", () => {
  const expected = {
    [WS_METHODS.speechModelStatus]: AuthFilesystemReadScope,
    [WS_METHODS.speechModelDownload]: AuthEnvironmentMaintainScope,
    [WS_METHODS.speechModelCancel]: AuthEnvironmentMaintainScope,
    [WS_METHODS.speechModelVerify]: AuthEnvironmentMaintainScope,
    [WS_METHODS.speechModelRemove]: AuthEnvironmentMaintainScope,
  } as const;
  // What a worker grant minted for another machine holds (`workerGrantMint.ts`).
  const workerGrant = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];

  it("refuses a sign-in without the scope, in the server and in the window's guard alike", () => {
    for (const [method, scope] of Object.entries(expected)) {
      expect(requiredScopeForRpcMethod(method), method).toBe(scope);
      expect(workerGrant, method).not.toContain(requiredScopeForRpcMethod(method));
      expect(CLIENT_GUARDED_RPC_SCOPES[method as keyof typeof expected], method).toBe(scope);
      expect(clientRpcRequiredScopes(method, {}), method).toEqual([scope]);
    }
  });
});
