import {
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
  AuthSettingsWriteScope,
  CLIENT_GUARDED_RPC_SCOPES,
  clientRpcRequiredScopes,
  EnvironmentId,
  WS_METHODS,
  type AuthPrincipal,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";

import {
  PERSONAL_DATA_RPC_METHODS,
  refusesOwnerOnlyRpc,
  requiredScopeForRpcMethod,
} from "./RpcAuthorization.ts";

const coordinator: AuthPrincipal = {
  kind: "coordinator",
  environmentId: EnvironmentId.make("env-other-machine"),
};

describe("personal data stays with the machine's owner", () => {
  it("refuses another machine's key, whatever scopes it holds", () => {
    for (const method of PERSONAL_DATA_RPC_METHODS) {
      expect(refusesOwnerOnlyRpc(method, coordinator), method).toBe(true);
    }
  });

  it("covers the permission itself, linking the assistant, the Google accounts, the Telegram chat and Slack", () => {
    expect(new Set(PERSONAL_DATA_RPC_METHODS)).toEqual(
      new Set([
        WS_METHODS.personalDataStatus,
        WS_METHODS.personalDataSetAccess,
        WS_METHODS.personalLinkPreview,
        WS_METHODS.personalLinkLeave,
        WS_METHODS.personalLinkSetRoutineOwner,
        WS_METHODS.personalLinkSetShared,
        WS_METHODS.personalLinkShareStatus,
        WS_METHODS.personalLinkPreviewContinuation,
        WS_METHODS.personalLinkPrepareContinuation,
        WS_METHODS.personalLinkSendContinuation,
        WS_METHODS.personalLinkUndo,
        WS_METHODS.googleAccountStatus,
        WS_METHODS.googleAccountConfigureClient,
        WS_METHODS.googleAccountStartSignIn,
        WS_METHODS.googleAccountCompleteSignIn,
        WS_METHODS.googleAccountSetProjectAccess,
        WS_METHODS.googleAccountDisconnect,
        WS_METHODS.googleAccountRemove,
        WS_METHODS.googleAccountSetLabel,
        WS_METHODS.telegramChannelStatus,
        WS_METHODS.telegramChannelConfigure,
        WS_METHODS.telegramChannelUnpair,
        WS_METHODS.telegramChannelRemove,
        WS_METHODS.slackStatus,
        WS_METHODS.slackConfigureClient,
        WS_METHODS.slackStartSignIn,
        WS_METHODS.slackCompleteSignIn,
        WS_METHODS.slackSetProjectAccess,
        WS_METHODS.slackDisconnect,
        WS_METHODS.slackRemove,
        WS_METHODS.writingStyleStatus,
        WS_METHODS.writingStyleLearn,
        WS_METHODS.writingStyleUpdate,
        WS_METHODS.writingStyleDelete,
      ]),
    );
  });

  it("refuses a coordinator key and a worker grant for the writing style, in the window's guard too (1903 AC-05)", () => {
    // What a worker grant minted for another machine holds (`workerGrantMint.ts`).
    const workerGrant = [AuthOrchestrationReadScope, AuthOrchestrationOperateScope];
    for (const method of [
      WS_METHODS.writingStyleStatus,
      WS_METHODS.writingStyleLearn,
      WS_METHODS.writingStyleUpdate,
      WS_METHODS.writingStyleDelete,
    ]) {
      expect(refusesOwnerOnlyRpc(method, coordinator), method).toBe(true);
      expect(requiredScopeForRpcMethod(method), method).toBe(AuthSettingsWriteScope);
      expect(workerGrant, method).not.toContain(requiredScopeForRpcMethod(method));
      expect(CLIENT_GUARDED_RPC_SCOPES[method], method).toBe(AuthSettingsWriteScope);
      expect(clientRpcRequiredScopes(method, undefined), method).toEqual([AuthSettingsWriteScope]);
    }
  });

  it("requires thread operation and refuses worker keys for every conversation copy step", () => {
    for (const method of [
      WS_METHODS.personalLinkPreviewContinuation,
      WS_METHODS.personalLinkPrepareContinuation,
      WS_METHODS.personalLinkSendContinuation,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationOperateScope);
      expect(clientRpcRequiredScopes(method, undefined)).toEqual([AuthOrchestrationOperateScope]);
      expect(refusesOwnerOnlyRpc(method, coordinator)).toBe(true);
    }
  });

  it("needs settings access to read or change which machines may read personal data", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.personalDataStatus)).toBe(AuthSettingsWriteScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.personalDataSetAccess)).toBe(
      AuthSettingsWriteScope,
    );
  });

  it("needs settings access for the Persi switch, in the window's own guard too (1448 AC-15)", () => {
    for (const method of [
      WS_METHODS.personalLinkSetShared,
      WS_METHODS.personalLinkShareStatus,
      WS_METHODS.personalLinkUndo,
    ]) {
      expect(requiredScopeForRpcMethod(method), method).toBe(AuthSettingsWriteScope);
      expect(CLIENT_GUARDED_RPC_SCOPES[method], method).toBe(AuthSettingsWriteScope);
      expect(clientRpcRequiredScopes(method, undefined), method).toEqual([AuthSettingsWriteScope]);
    }
  });

  it("reads Slack status at the read scope and needs settings access for every Slack change (1769 AC-06)", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.slackStatus)).toBe(AuthOrchestrationReadScope);
    for (const method of [
      WS_METHODS.slackConfigureClient,
      WS_METHODS.slackStartSignIn,
      WS_METHODS.slackCompleteSignIn,
      WS_METHODS.slackSetProjectAccess,
      WS_METHODS.slackDisconnect,
      WS_METHODS.slackRemove,
    ]) {
      expect(requiredScopeForRpcMethod(method), method).toBe(AuthSettingsWriteScope);
      expect(clientRpcRequiredScopes(method, undefined), method).toEqual([AuthSettingsWriteScope]);
    }
  });

  it("leaves other machines' ordinary work alone", () => {
    expect(refusesOwnerOnlyRpc(WS_METHODS.accessListGrants, coordinator)).toBe(false);
    expect(refusesOwnerOnlyRpc(WS_METHODS.serverGetConfig, coordinator)).toBe(false);
  });
});
