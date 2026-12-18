import {
  ORCHESTRATION_V2_WS_METHODS,
  AuthAccessWriteScope,
  AuthEnvironmentMaintainScope,
  AuthDiagnosticsReadScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  AuthStandardClientScopes,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSourceControlWriteScope,
  AuthPreviewOperateScope,
  AuthRelayReadScope,
  AuthRelayWriteScope,
  AuthTerminalReadScope,
  AuthTerminalOperateScope,
  LOOSE_FILE_REFUSAL,
  PROJECT_CREDENTIALS_RPC_METHODS,
  WS_METHODS,
  ProjectId,
  CommandId,
  WsRpcGroup,
  clientRpcRequiredScopes,
  type AuthEnvironmentScope,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcTest from "effect/rpc/RpcTest";

import {
  RPC_REQUIRED_SCOPES,
  requiredScopeForRpcMethod,
  requiredScopeForDeviceList,
} from "./RpcAuthorization.ts";
import * as RpcAuthorization from "./RpcAuthorization.ts";
import { isOwnAppSession } from "./personDevice.ts";

describe("RPC authorization scopes", () => {
  it("allows only local owner sessions to select a Copilot sign-in host", () => {
    const owner = { subject: "desktop-bootstrap", scopes: [AuthProvidersManageScope] } as const;
    for (const subject of ["desktop-bootstrap", "administrative-bootstrap", "local-cli-owner"]) {
      expect(RpcAuthorization.canSelectCopilotSignInHost({ ...owner, subject })).toBe(true);
    }
    const serviceOwner = {
      subject: "one-time-token",
      scopes: [AuthProvidersManageScope, AuthAccessWriteScope],
    } as const;
    expect(RpcAuthorization.canSelectCopilotSignInHost(serviceOwner)).toBe(true);
    expect(RpcAuthorization.canSelectCopilotSignInHost({ ...serviceOwner, boundDevice: {} })).toBe(
      false,
    );
    expect(RpcAuthorization.canSelectCopilotSignInHost({ ...owner, scopes: [] })).toBe(false);
    expect(
      RpcAuthorization.canSelectCopilotSignInHost({ ...owner, subject: "managed-relay-bootstrap" }),
    ).toBe(false);
    expect(
      RpcAuthorization.canSelectCopilotSignInHost({
        ...owner,
        principal: { kind: "coordinator", environmentId: EnvironmentId.make("env-m4") },
      }),
    ).toBe(false);
    expect(RpcAuthorization.canSelectCopilotSignInHost({ ...owner, deviceKey: "jkt:laptop" })).toBe(
      false,
    );
  });

  it("declares exactly one scope for every RPC in the server group", () => {
    expect(new Set(Object.keys(RPC_REQUIRED_SCOPES))).toEqual(new Set(WsRpcGroup.requests.keys()));
  });

  it("lets a read list a project's credentials, and asks for more to save or check them", () => {
    expect(requiredScopeForRpcMethod(PROJECT_CREDENTIALS_RPC_METHODS.projectCredentialsScan)).toBe(
      "filesystem:read",
    );
    expect(requiredScopeForRpcMethod(PROJECT_CREDENTIALS_RPC_METHODS.projectCredentialsSave)).toBe(
      "filesystem:write",
    );
    // Sign-in state says which services a person uses: not for a read-only client.
    expect(requiredScopeForRpcMethod(PROJECT_CREDENTIALS_RPC_METHODS.projectCredentialsProbe)).toBe(
      "orchestration:operate",
    );
  });

  it("authorizes background policy reporting and observation deliberately", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.serverReportClientActivity)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.serverReportHostPowerState)).toBe(
      AuthEnvironmentMaintainScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.serverGetBackgroundPolicy)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.subscribeBackgroundPolicy)).toBe(
      AuthOrchestrationReadScope,
    );
  });

  it("keeps webhook delivery logs, which hold request bodies, behind operate scope", () => {
    for (const method of [
      WS_METHODS.scheduledTasksListWebhookDeliveries,
      WS_METHODS.scheduledTasksGetWebhookDelivery,
      WS_METHODS.scheduledTasksRotateWebhookToken,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationOperateScope);
    }
  });

  it("allows relay status reads without granting relay installation access", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.cloudGetRelayClientStatus)).toBe(
      AuthRelayReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.cloudInstallRelayClient)).toBe(AuthRelayWriteScope);
  });

  it("sends secrets only with access:write, while withdrawing them needs no more than the copy", () => {
    const send = clientRpcRequiredScopes(WS_METHODS.machineHandoffCopySecrets, {
      operationId: "op",
      paths: [".env"],
      destinationLabel: "m5",
    });
    expect(send).toContain("access:write");
    const withdraw = clientRpcRequiredScopes(WS_METHODS.machineHandoffCopySecrets, {
      operationId: "op",
      paths: [],
      destinationLabel: "m5",
    });
    expect(withdraw).not.toContain("access:write");
    expect(withdraw).toContain(AuthOrchestrationOperateScope);
    // Anything that is not a plain empty list is treated as a send.
    expect(clientRpcRequiredScopes(WS_METHODS.machineHandoffCopySecrets, undefined)).toContain(
      "access:write",
    );
  });

  it("lets a session without access:write send secrets only sealed, and never an agent", () => {
    const input = { operationId: "op", paths: [".env"], destinationLabel: "m5" };
    const sealed = clientRpcRequiredScopes(WS_METHODS.machineHandoffCopySealedSecrets, input);
    expect(sealed).not.toContain("access:write");
    expect(sealed).toContain(AuthOrchestrationOperateScope);
    for (const scope of sealed) expect(AuthStandardClientScopes).toContain(scope);
    // The plain route keeps its bar, so the two never trade places.
    expect(clientRpcRequiredScopes(WS_METHODS.machineHandoffCopySecrets, input)).toContain(
      "access:write",
    );
    expect(
      clientRpcRequiredScopes(WS_METHODS.machineHandoffCopySecretsRoute, {
        destinationEnvironmentId: "env-m5",
      }),
    ).toContain(AuthOrchestrationOperateScope);
    const agent = { kind: "coordinator", environmentId: EnvironmentId.make("env-m4") } as const;
    expect(
      RpcAuthorization.refusesOwnerOnlyRpc(WS_METHODS.machineHandoffCopySealedSecrets, agent),
    ).toBe(true);
    expect(
      RpcAuthorization.refusesOwnerOnlyRpc(WS_METHODS.machineHandoffCopySealedSecrets, {
        kind: "device",
        id: "device-m5",
      }),
    ).toBe(false);
  });

  it("requires permission to operate on a thread before uploading feedback", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.providerUploadFeedback)).toBe(
      AuthOrchestrationOperateScope,
    );
  });

  it("reads snapshots with file read, and makes, deletes or copies them only with file write", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.artifactSnapshotsList)).toBe(
      AuthFilesystemReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.artifactSnapshotsOpen)).toBe(
      AuthFilesystemReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.artifactSnapshotsRead)).toBe(
      AuthFilesystemReadScope,
    );
    for (const method of [
      WS_METHODS.artifactSnapshotsCreate,
      WS_METHODS.artifactSnapshotsDelete,
      WS_METHODS.artifactSnapshotsCopyToProject,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthFilesystemWriteScope);
    }
  });

  it("previews and reads share bundles with file read, and makes or deletes them only with file write", () => {
    for (const method of [
      WS_METHODS.shareBundlesPreview,
      WS_METHODS.shareBundlesList,
      WS_METHODS.shareBundlesEvents,
      WS_METHODS.shareBundlesGrants,
      WS_METHODS.shareBundlesGet,
      WS_METHODS.shareBundlesOpen,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthFilesystemReadScope);
    }
    for (const method of [
      WS_METHODS.shareBundlesGrant,
      WS_METHODS.shareBundlesRevoke,
      WS_METHODS.shareBundlesMoveGrant,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthSettingsWriteScope);
    }
    for (const method of [
      WS_METHODS.shareBundlesFreeze,
      WS_METHODS.shareBundlesDelete,
      WS_METHODS.shareBundlesExportZip,
      WS_METHODS.shareBundlesImportZip,
      WS_METHODS.shareBundlesReceiveLink,
      WS_METHODS.shareBundlesAddToProject,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthFilesystemWriteScope);
    }
  });

  it("keeps share bundle changes from another machine's coordinator key, and lets it list them", () => {
    const coordinator = {
      kind: "coordinator",
      environmentId: EnvironmentId.make("env-m4"),
    } as const;
    for (const method of [
      WS_METHODS.shareBundlesPreview,
      WS_METHODS.shareBundlesFreeze,
      WS_METHODS.shareBundlesExportZip,
      WS_METHODS.shareBundlesImportZip,
      WS_METHODS.shareBundlesReceiveLink,
      WS_METHODS.shareBundlesAddToProject,
      WS_METHODS.shareBundlesGrant,
      WS_METHODS.shareBundlesRevoke,
      WS_METHODS.shareBundlesMoveGrant,
      WS_METHODS.shareBundlesDelete,
    ]) {
      expect(RpcAuthorization.refusesOwnerOnlyRpc(method, coordinator), method).toBe(true);
    }
    for (const method of [
      WS_METHODS.shareBundlesList,
      WS_METHODS.shareBundlesEvents,
      WS_METHODS.shareBundlesGrants,
      WS_METHODS.shareBundlesGet,
      WS_METHODS.shareBundlesOpen,
    ]) {
      expect(RpcAuthorization.refusesOwnerOnlyRpc(method, coordinator), method).toBe(false);
    }
  });

  it("requires write access to import agent session history", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.agentSessionsScan)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.agentSessionsImport)).toBe(
      AuthOrchestrationOperateScope,
    );
  });

  it("lets only a device that may add providers list open models with a key", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.serverListOpenModels)).toBe(
      AuthProvidersManageScope,
    );
  });

  it("separates ACP Registry discovery from provisioning", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.serverSearchAcpRegistry)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.serverPrepareAcpRegistryAgent)).toBe(
      AuthProvidersManageScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.serverUninstallAcpRegistryManagedBinary)).toBe(
      AuthProvidersManageScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.serverAcceptAcpRegistryUrlAuth)).toBe(
      AuthProvidersManageScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.serverListAcpRegistrySessions)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.serverImportAcpRegistrySession)).toBe(
      AuthOrchestrationOperateScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.serverLogoutAcpRegistry)).toBe(
      AuthProvidersManageScope,
    );
  });

  it("reads the reviewer menu under the same scope as the pull request it belongs to", () => {
    // The candidate list is a read like the detail beside it, and asking somebody for a review is
    // a write like every other pull request operation.
    expect(requiredScopeForRpcMethod(WS_METHODS.pullRequestsChecks)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.pullRequestsReviewerCandidates)).toBe(
      requiredScopeForRpcMethod(WS_METHODS.pullRequestsDetail),
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.pullRequestsRequestReviewers)).toBe(
      requiredScopeForRpcMethod(WS_METHODS.pullRequestsComment),
    );
  });

  it("requires source control writes to start, retry, or cancel project clones", () => {
    for (const method of [
      WS_METHODS.projectCloneStart,
      WS_METHODS.projectCloneRetry,
      WS_METHODS.projectCloneCancel,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthSourceControlWriteScope);
    }
    expect(requiredScopeForRpcMethod(WS_METHODS.subscribeProjectClones)).toBe(
      AuthOrchestrationReadScope,
    );
  });

  it("separates viewing pull request file progress from writing it", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.pullRequestsFilesViewed)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.pullRequestsSetFilesViewed)).toBe(
      AuthSourceControlWriteScope,
    );
  });

  it("separates preview control from observation", () => {
    for (const method of [
      WS_METHODS.previewOpen,
      WS_METHODS.previewNavigate,
      WS_METHODS.previewResize,
      WS_METHODS.previewRefresh,
      WS_METHODS.previewClose,
      WS_METHODS.previewReportStatus,
      WS_METHODS.previewAdjust,
      WS_METHODS.previewClearProfile,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthPreviewOperateScope);
    }
    for (const method of [
      WS_METHODS.previewList,
      WS_METHODS.subscribePreviewEvents,
      WS_METHODS.subscribeDiscoveredLocalServers,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthOrchestrationReadScope);
    }
  });

  it("separates passive terminal observation from operations that can change a shell", () => {
    for (const method of [
      WS_METHODS.terminalObserve,
      WS_METHODS.subscribeTerminalEvents,
      WS_METHODS.subscribeTerminalMetadata,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthTerminalReadScope);
    }
    for (const method of [
      WS_METHODS.terminalAttach,
      WS_METHODS.terminalOpen,
      WS_METHODS.terminalWrite,
      WS_METHODS.terminalResize,
      WS_METHODS.terminalClear,
      WS_METHODS.terminalRestart,
      WS_METHODS.terminalClose,
      WS_METHODS.terminalCloseIdle,
    ]) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthTerminalOperateScope);
    }
  });

  it("rejects unknown RPC method names", () => {
    for (const method of ["server.notRegistered", "toString", "constructor"]) {
      expect(() => requiredScopeForRpcMethod(method)).toThrow(
        `RPC method ${method} has no declared authorization scope.`,
      );
    }
  });
});

it("requires operate permission for host retry while preserving read-only listing", () => {
  expect(requiredScopeForDeviceList({})).toBe(AuthOrchestrationReadScope);
  expect(requiredScopeForDeviceList({ retryHostId: "remote-host" })).toBe(
    AuthOrchestrationOperateScope,
  );
});

it("requires operate permission for tool updates even alongside a read-only check", () => {
  expect(requiredScopeForDeviceList({ updateTool: "agent", inspectOnly: true })).toBe(
    AuthOrchestrationOperateScope,
  );
  expect(requiredScopeForDeviceList({ updateTool: "hub" })).toBe(AuthOrchestrationOperateScope);
});

describe("RPC scope middleware", () => {
  const tested = [WS_METHODS.serverProbe, WS_METHODS.serverRetryResourceTelemetry] as const;
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
        !(tested as ReadonlyArray<string>).includes(tag),
    ),
  );

  it.effect.each([
    { scopes: [AuthOrchestrationReadScope], missing: AuthEnvironmentMaintainScope },
    {
      scopes: [AuthOrchestrationReadScope, AuthEnvironmentMaintainScope],
      missing: AuthDiagnosticsReadScope,
    },
    {
      scopes: [AuthOrchestrationReadScope, AuthDiagnosticsReadScope],
      missing: AuthEnvironmentMaintainScope,
    },
  ])("rejects telemetry retry without $missing before its handler runs", ({ scopes, missing }) =>
    Effect.gen(function* () {
      const handled: Array<string> = [];
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverProbe, () => Effect.succeed({})),
            group.toLayerHandler(WS_METHODS.serverRetryResourceTelemetry, () =>
              Effect.sync(() => handled.push("retry")).pipe(Effect.andThen(Effect.never)),
            ),
            RpcAuthorization.layer(scopes),
          ),
        ),
      );

      expect(yield* client[WS_METHODS.serverProbe]({})).toEqual({});
      expect(
        yield* client[WS_METHODS.serverRetryResourceTelemetry]({}).pipe(Effect.flip),
      ).toMatchObject({
        _tag: "EnvironmentAuthorizationError",
        requiredPermission: missing,
      });
      expect(handled).toEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("Board move authorization", () => {
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (
        tag,
      ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.projectsBoardMove> =>
        tag !== WS_METHODS.projectsBoardMove,
    ),
  );

  it("requires filesystem:write on both server and client RPC tables", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.projectsBoardMove)).toBe(AuthFilesystemWriteScope);
    expect(clientRpcRequiredScopes(WS_METHODS.projectsBoardMove, undefined)).toEqual([
      AuthFilesystemWriteScope,
    ]);
  });

  it.effect("refuses board moves without filesystem:write before the handler runs", () =>
    Effect.gen(function* () {
      const handled: Array<string> = [];
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.projectsBoardMove, () =>
              Effect.sync(() => handled.push("move")).pipe(Effect.andThen(Effect.never)),
            ),
            RpcAuthorization.layer([AuthFilesystemReadScope, AuthOrchestrationReadScope]),
          ),
        ),
      );
      expect(
        yield* client[WS_METHODS.projectsBoardMove]({
          projectId: ProjectId.make("project-1"),
          incrementId: "0042-demo",
          target: "paused",
        } as never).pipe(Effect.flip),
      ).toMatchObject({
        _tag: "EnvironmentAuthorizationError",
        requiredPermission: AuthFilesystemWriteScope,
      });
      expect(handled).toEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("Delivered report authorization (1456)", () => {
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (
        tag,
      ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.usageDeliveredReport> =>
        tag !== WS_METHODS.usageDeliveredReport,
    ),
  );

  it.effect.each([
    {
      scopes: [AuthOrchestrationReadScope, AuthDiagnosticsReadScope],
      missing: AuthFilesystemReadScope,
    },
    {
      scopes: [AuthOrchestrationReadScope, AuthFilesystemReadScope],
      missing: AuthDiagnosticsReadScope,
    },
  ])(
    "refuses the Delivered report without $missing before its handler runs",
    ({ scopes, missing }) =>
      Effect.gen(function* () {
        const handled: Array<string> = [];
        const client = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.mergeAll(
              group.toLayerHandler(WS_METHODS.usageDeliveredReport, () =>
                Effect.sync(() => handled.push("delivered")).pipe(Effect.andThen(Effect.never)),
              ),
              RpcAuthorization.layer(scopes),
            ),
          ),
        );
        expect(
          yield* client[WS_METHODS.usageDeliveredReport]({
            sinceDay: "2026-11-01",
            untilDay: "2026-11-07",
            timeZone: "UTC",
          } as never).pipe(Effect.flip),
        ).toMatchObject({ _tag: "EnvironmentAuthorizationError", requiredPermission: missing });
        expect(handled).toEqual([]);
      }).pipe(Effect.scoped),
  );
});

describe("settings mutation authorization", () => {
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (
        tag,
      ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.serverUpdateSettings> =>
        tag !== WS_METHODS.serverUpdateSettings,
    ),
  );
  const providerInstanceMutation = {
    operation: "remove" as const,
    instanceId: ProviderInstanceId.make("codex_work"),
  };

  it.effect("allows provider-only mutations while denying mixed settings without their grant", () =>
    Effect.gen(function* () {
      let handled = 0;
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverUpdateSettings, () =>
              Effect.sync(() => {
                handled++;
                return DEFAULT_SERVER_SETTINGS;
              }),
            ),
            RpcAuthorization.layer([AuthProvidersManageScope]),
          ),
        ),
      );
      yield* client[WS_METHODS.serverUpdateSettings]({ patch: {}, providerInstanceMutation });
      expect(handled).toBe(1);
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: { defaultRuntimeMode: "full-access" },
          providerInstanceMutation,
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthSettingsWriteScope });
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: { shareWebLinks: true },
          providerInstanceMutation,
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthSettingsWriteScope });
      // Opting a machine into pre-releases is a settings change like any other.
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: { includePrereleases: true },
          providerInstanceMutation,
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthSettingsWriteScope });
      expect(handled).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("does not let a settings grant create or remove providers", () =>
    Effect.gen(function* () {
      let handled = false;
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverUpdateSettings, () =>
              Effect.sync(() => {
                handled = true;
                return DEFAULT_SERVER_SETTINGS;
              }),
            ),
            RpcAuthorization.layer([AuthSettingsWriteScope]),
          ),
        ),
      );
      expect(
        yield* client[WS_METHODS.serverUpdateSettings]({
          patch: {},
          providerInstanceMutation,
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthProvidersManageScope });
      expect(handled).toBe(false);
    }).pipe(Effect.scoped),
  );
});

it.effect("requires task permission before attaching a prepared worktree to a thread", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<
          keyof typeof RPC_REQUIRED_SCOPES,
          typeof WS_METHODS.gitPreparePullRequestThread
        > => tag !== WS_METHODS.gitPreparePullRequestThread,
      ),
    );
    let handled = false;
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(WS_METHODS.gitPreparePullRequestThread, () =>
            Effect.sync(() => {
              handled = true;
            }).pipe(Effect.andThen(Effect.never)),
          ),
          RpcAuthorization.layer([AuthSourceControlWriteScope]),
        ),
      ),
    );
    expect(
      yield* client[WS_METHODS.gitPreparePullRequestThread]({
        cwd: "/repo",
        reference: "42",
        mode: "worktree",
        threadId: ThreadId.make("thread"),
      }).pipe(Effect.flip),
    ).toMatchObject({ requiredPermission: AuthOrchestrationOperateScope });
    expect(handled).toBe(false);
  }).pipe(Effect.scoped),
);

const designAssetResource = {
  _tag: "design-asset",
  owner: { kind: "playground" },
  designId: "d_abc",
  asset: `${"a".repeat(64)}.png`,
} as const;

it.effect("separates host file URLs from readable attachment URLs", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.assetsCreateUrl> =>
          tag !== WS_METHODS.assetsCreateUrl,
      ),
    );
    let handled = 0;
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(WS_METHODS.assetsCreateUrl, () =>
            Effect.sync(() => {
              handled++;
              return { relativeUrl: "/api/assets/file", expiresAt: 1 };
            }),
          ),
          RpcAuthorization.layer([AuthOrchestrationReadScope]),
        ),
      ),
    );
    yield* client[WS_METHODS.assetsCreateUrl]({
      resource: { _tag: "attachment", attachmentId: "image" },
    });
    for (const resource of [
      { _tag: "workspace-file", threadId: ThreadId.make("thread"), path: "file.txt" },
      { _tag: "media-file", threadId: ThreadId.make("thread"), path: "/repo/image.png" },
      { _tag: "draft-workspace-file", cwd: "/repo", path: "file.txt" },
      designAssetResource,
    ] as const) {
      expect(
        yield* client[WS_METHODS.assetsCreateUrl]({ resource }).pipe(Effect.flip),
      ).toMatchObject({
        requiredScope: AuthOrchestrationReadScope,
        requiredPermission: AuthFilesystemReadScope,
      });
    }
    expect(handled).toBe(1);
  }).pipe(Effect.scoped),
);

it.effect("mints design image URLs only with filesystem:read, like design.get", () =>
  Effect.gen(function* () {
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (
          tag,
        ): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof WS_METHODS.assetsCreateUrl> =>
          tag !== WS_METHODS.assetsCreateUrl,
      ),
    );
    const makeClient = (scopes: ReadonlyArray<AuthEnvironmentScope>) =>
      RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.assetsCreateUrl, () =>
              Effect.succeed({ relativeUrl: "/api/assets/design", expiresAt: 1 }),
            ),
            RpcAuthorization.layer(scopes),
          ),
        ),
      );
    const denied = yield* makeClient([AuthOrchestrationReadScope]);
    expect(
      yield* denied[WS_METHODS.assetsCreateUrl]({ resource: designAssetResource }).pipe(
        Effect.flip,
      ),
    ).toMatchObject({ requiredPermission: AuthFilesystemReadScope });
    const allowed = yield* makeClient([AuthFilesystemReadScope]);
    expect(
      yield* allowed[WS_METHODS.assetsCreateUrl]({ resource: designAssetResource }),
    ).toMatchObject({ relativeUrl: "/api/assets/design" });
  }).pipe(Effect.scoped),
);

describe("project plan command authorization", () => {
  const tested = [WS_METHODS.projectsPlanVerify] as const;
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
        !(tested as ReadonlyArray<string>).includes(tag),
    ),
  );
  it.effect.each([
    { scopes: [AuthOrchestrationOperateScope], missing: AuthTerminalOperateScope },
    { scopes: [AuthTerminalOperateScope], missing: AuthOrchestrationOperateScope },
    { scopes: [AuthOrchestrationReadScope], missing: AuthOrchestrationOperateScope },
  ])("rejects verification without $missing before execution", ({ scopes, missing }) =>
    Effect.gen(function* () {
      let invoked = false;
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.projectsPlanVerify, () =>
              Effect.sync(() => {
                invoked = true;
              }).pipe(Effect.andThen(Effect.never)),
            ),
            RpcAuthorization.layer(scopes),
          ),
        ),
      );
      expect(
        yield* client[WS_METHODS.projectsPlanVerify]({
          projectId: ProjectId.make("project"),
          taskId: "T-1",
          expectedRevision: 1,
          commandId: CommandId.make("command"),
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: missing });
      expect(invoked).toBe(false);
    }),
  );
});

it.effect("rejects native config discovery without filesystem read before reading files", () =>
  Effect.gen(function* () {
    const method = WS_METHODS.nativeConnectionsRead;
    expect(requiredScopeForRpcMethod(method)).toBe(AuthFilesystemReadScope);
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof method> => tag !== method,
      ),
    );
    let handled = false;
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(method, () =>
            Effect.sync(() => {
              handled = true;
              return {
                observedAt: new Date().toISOString(),
                sources: [],
                connections: [],
                truncated: false,
                runtime: "unverified" as const,
              };
            }),
          ),
          RpcAuthorization.layer([AuthOrchestrationReadScope]),
        ),
      ),
    );
    const error = yield* client[method]({}).pipe(Effect.flip);
    expect(error._tag).toBe("EnvironmentAuthorizationError");
    expect(handled).toBe(false);
  }),
);

describe("project link authorization", () => {
  const tested = [WS_METHODS.projectLinkAccept] as const;
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
        !(tested as ReadonlyArray<string>).includes(tag),
    ),
  );
  const member = {
    environmentId: "m4" as never,
    projectId: ProjectId.make("kept"),
    coordinatorThreadId: ThreadId.make("project-coordinator:kept"),
  };
  it.effect.each([
    { scopes: [AuthOrchestrationOperateScope], missing: AuthSettingsWriteScope },
    { scopes: [AuthSettingsWriteScope], missing: AuthOrchestrationOperateScope },
  ])(
    "rejects relinquishing a coordinator without $missing before execution",
    ({ scopes, missing }) =>
      Effect.gen(function* () {
        let invoked = false;
        const client = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.mergeAll(
              group.toLayerHandler(WS_METHODS.projectLinkAccept, () =>
                Effect.sync(() => {
                  invoked = true;
                }).pipe(Effect.andThen(Effect.never)),
              ),
              RpcAuthorization.layer(scopes),
            ),
          ),
        );
        expect(
          yield* client[WS_METHODS.projectLinkAccept]({
            operationId: "11111111-1111-4111-8111-111111111111",
            projectId: ProjectId.make("joining"),
            kept: member,
            logicalProject: {
              id: "logical:kept",
              title: "EasyChamp",
              coordinatorId: "coordinator:logical:kept",
              members: [member],
            },
            coordinatorBinding: { epoch: 0, state: "active" },
            keptFingerprint: {
              root: "folder",
              repositories: [],
              skippedLinks: 0,
              truncated: false,
            },
          }).pipe(Effect.flip),
        ).toMatchObject({ requiredPermission: missing });
        expect(invoked).toBe(false);
      }),
  );
});

describe("skills control center authorization", () => {
  const tested = [
    WS_METHODS.projectsSkillsVersions,
    WS_METHODS.projectsSkillsAction,
    WS_METHODS.projectsSkillsFleetPush,
    WS_METHODS.projectsSkillsStudioLink,
  ] as const;
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
        !(tested as ReadonlyArray<string>).includes(tag),
    ),
  );
  const projectId = ProjectId.make("project");
  const toggle = (provider: string) =>
    ({
      kind: "toggle-skill",
      provider: ProviderDriverKind.make(provider),
      instanceId: ProviderInstanceId.make(provider),
      enabled: false,
      scope: "user",
    }) as const;
  const actions = [
    { action: { kind: "install-version", version: "1.2.3" }, wide: true },
    { action: { kind: "pin", version: "1.2.3" }, wide: true },
    { action: { kind: "unpin" }, wide: true },
    { action: { kind: "update-latest" }, wide: true },
    { action: toggle("claudeAgent"), wide: false },
    { action: toggle("codex"), wide: true },
    {
      action: {
        kind: "toggle-plugin",
        provider: ProviderDriverKind.make("claudeAgent"),
        instanceId: ProviderInstanceId.make("claudeAgent"),
        pluginId: "sw@specweave",
        enabled: false,
        scope: "user",
      },
      wide: true,
    },
  ] as const;

  it.each(actions)("asks the same scopes on client and server for $action.kind", (entry) => {
    const input = { projectId, skill: "sw-do", preview: true, action: entry.action };
    expect(clientRpcRequiredScopes(WS_METHODS.projectsSkillsAction, input)).toEqual(
      entry.wide
        ? [AuthFilesystemWriteScope, AuthTerminalOperateScope]
        : [AuthFilesystemWriteScope],
    );
  });

  it("reads versions with read access, pushes with maintain and links with operate", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.projectsSkillsVersions)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.projectsSkillsFleetPush)).toBe(
      AuthEnvironmentMaintainScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.projectsSkillsStudioLink)).toBe(
      AuthOrchestrationOperateScope,
    );
  });

  it.effect.each(actions.filter((entry) => entry.wide))(
    "rejects $action.kind without terminal operate before its handler runs",
    (entry) =>
      Effect.gen(function* () {
        let invoked = false;
        const never = () =>
          Effect.sync(() => {
            invoked = true;
          }).pipe(Effect.andThen(Effect.never));
        const client = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.mergeAll(
              group.toLayerHandler(WS_METHODS.projectsSkillsVersions, never),
              group.toLayerHandler(WS_METHODS.projectsSkillsAction, never),
              group.toLayerHandler(WS_METHODS.projectsSkillsFleetPush, never),
              group.toLayerHandler(WS_METHODS.projectsSkillsStudioLink, never),
              RpcAuthorization.layer([AuthFilesystemWriteScope, AuthOrchestrationOperateScope]),
            ),
          ),
        );
        expect(
          yield* client[WS_METHODS.projectsSkillsAction]({
            projectId,
            skill: "sw-do",
            preview: false,
            action: entry.action,
          }).pipe(Effect.flip),
        ).toMatchObject({ requiredPermission: AuthTerminalOperateScope });
        expect(
          yield* client[WS_METHODS.projectsSkillsFleetPush]({
            projectId,
            skillId: "anton-abyzov/vskill/sw-do",
            version: "1.2.3",
            pin: true,
            targets: [{ machineId: "m3", scope: "user" }],
          }).pipe(Effect.flip),
        ).toMatchObject({ requiredPermission: AuthEnvironmentMaintainScope });
        expect(invoked).toBe(false);
      }).pipe(Effect.scoped),
  );
});

describe("skill repos, search and update authorization", () => {
  const tested = [
    WS_METHODS.projectsSkillRepos,
    WS_METHODS.projectsSkillsSearch,
    WS_METHODS.projectsSkillsUpdate,
  ] as const;
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
        !(tested as ReadonlyArray<string>).includes(tag),
    ),
  );
  const projectId = ProjectId.make("project");
  const install = { repo: "owner/repo", skill: "sw-do" };

  const clientWith = (scopes: ReadonlyArray<AuthEnvironmentScope>, invoked: { count: number }) => {
    const handler = () =>
      Effect.sync(() => {
        invoked.count += 1;
      }).pipe(Effect.andThen(Effect.never));
    return RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(WS_METHODS.projectsSkillRepos, handler),
          group.toLayerHandler(WS_METHODS.projectsSkillsSearch, handler),
          group.toLayerHandler(WS_METHODS.projectsSkillsUpdate, handler),
          RpcAuthorization.layer(scopes),
        ),
      ),
    );
  };

  it.effect("refuses a repo change without settings write before its handler runs", () =>
    Effect.gen(function* () {
      const invoked = { count: 0 };
      const client = yield* clientWith([AuthOrchestrationReadScope], invoked);
      for (const operation of ["connect", "disconnect"] as const)
        expect(
          yield* client[WS_METHODS.projectsSkillRepos]({
            projectId,
            operation,
            repo: "owner/repo",
          }).pipe(Effect.flip),
        ).toMatchObject({ requiredPermission: AuthSettingsWriteScope });
      expect(invoked.count).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses an install or update without terminal operate or file write", () =>
    Effect.gen(function* () {
      const invoked = { count: 0 };
      const noTerminal = yield* clientWith(
        [AuthOrchestrationReadScope, AuthFilesystemWriteScope],
        invoked,
      );
      expect(
        yield* noTerminal[WS_METHODS.projectsSkillsUpdate]({
          projectId,
          operation: "install",
          install,
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthTerminalOperateScope });
      expect(
        yield* noTerminal[WS_METHODS.projectsSkillsUpdate]({
          projectId,
          operation: "update",
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthTerminalOperateScope });
      const noWrite = yield* clientWith(
        [AuthOrchestrationReadScope, AuthTerminalOperateScope],
        invoked,
      );
      expect(
        yield* noWrite[WS_METHODS.projectsSkillsUpdate]({
          projectId,
          operation: "install",
          install,
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthFilesystemWriteScope });
      expect(invoked.count).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a notes search without file read and opening a note without terminal", () =>
    Effect.gen(function* () {
      const invoked = { count: 0 };
      const reader = yield* clientWith([AuthOrchestrationReadScope], invoked);
      expect(
        yield* reader[WS_METHODS.projectsSkillsSearch]({
          projectId,
          operation: "search",
          query: "report",
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthFilesystemReadScope });
      const files = yield* clientWith(
        [AuthOrchestrationReadScope, AuthFilesystemReadScope],
        invoked,
      );
      expect(
        yield* files[WS_METHODS.projectsSkillsSearch]({
          projectId,
          operation: "open-note",
          note: "Daily/note.md",
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthTerminalOperateScope });
      expect(invoked.count).toBe(0);
    }).pipe(Effect.scoped),
  );
});

describe("local Terminal.app handoff authorization", () => {
  it("allows local owner sessions with terminal:operate and denies remote or unprivileged sessions", () => {
    expect(
      RpcAuthorization.canOpenInLocalTerminalApp({
        subject: "desktop-bootstrap",
        scopes: [AuthTerminalOperateScope],
      }),
    ).toBe(true);
    expect(
      RpcAuthorization.canOpenInLocalTerminalApp({
        subject: "local-cli-owner",
        scopes: [AuthTerminalOperateScope],
      }),
    ).toBe(true);
    expect(
      RpcAuthorization.canOpenInLocalTerminalApp({
        subject: "one-time-token",
        scopes: [AuthTerminalOperateScope, AuthAccessWriteScope],
      }),
    ).toBe(true);
    expect(
      RpcAuthorization.canOpenInLocalTerminalApp({
        subject: "desktop-bootstrap",
        scopes: [AuthOrchestrationReadScope],
      }),
    ).toBe(false);
    expect(
      RpcAuthorization.canOpenInLocalTerminalApp({
        subject: "desktop-bootstrap",
        deviceKey: "remote-device-key",
        scopes: [AuthTerminalOperateScope, AuthAccessWriteScope],
      }),
    ).toBe(false);
    expect(
      RpcAuthorization.canOpenInLocalTerminalApp({
        subject: "desktop-bootstrap",
        boundDevice: { deviceId: "iphone-1" },
        scopes: [AuthTerminalOperateScope, AuthAccessWriteScope],
      }),
    ).toBe(false);
    expect(
      RpcAuthorization.canOpenInLocalTerminalApp({
        subject: "desktop-bootstrap",
        principal: { kind: "coordinator", machineId: "m5" } as never,
        scopes: [AuthTerminalOperateScope, AuthAccessWriteScope],
      }),
    ).toBe(false);
    expect(
      RpcAuthorization.canOpenInLocalTerminalApp({
        subject: "paired-browser",
        scopes: [AuthTerminalOperateScope, AuthAccessWriteScope],
      }),
    ).toBe(false);
  });

  it("allows only local owner sessions with terminal:operate to reset local sudo tickets", () => {
    for (const subject of ["desktop-bootstrap", "administrative-bootstrap", "local-cli-owner"]) {
      expect(
        RpcAuthorization.canResetLocalSudoTickets({
          subject,
          scopes: [AuthTerminalOperateScope],
        }),
      ).toBe(true);
    }
    expect(
      RpcAuthorization.canResetLocalSudoTickets({
        subject: "one-time-token",
        scopes: [AuthTerminalOperateScope, AuthAccessWriteScope],
      }),
    ).toBe(true);
    expect(
      RpcAuthorization.canResetLocalSudoTickets({
        subject: "desktop-bootstrap",
        scopes: [AuthTerminalReadScope],
      }),
    ).toBe(false);
    expect(
      RpcAuthorization.canResetLocalSudoTickets({
        subject: "one-time-token",
        scopes: [AuthTerminalOperateScope],
      }),
    ).toBe(false);
    expect(
      RpcAuthorization.canResetLocalSudoTickets({
        subject: "desktop-bootstrap",
        deviceKey: "remote-device",
        scopes: [AuthTerminalOperateScope, AuthAccessWriteScope],
      }),
    ).toBe(false);
    expect(
      RpcAuthorization.canResetLocalSudoTickets({
        subject: "one-time-token",
        boundDevice: {},
        scopes: [AuthTerminalOperateScope, AuthAccessWriteScope],
      }),
    ).toBe(false);
    expect(
      RpcAuthorization.canResetLocalSudoTickets({
        subject: "desktop-bootstrap",
        principal: { kind: "coordinator", machineId: "m5" } as never,
        scopes: [AuthTerminalOperateScope, AuthAccessWriteScope],
      }),
    ).toBe(false);
    expect(
      RpcAuthorization.canResetLocalSudoTickets({
        subject: "paired-browser",
        scopes: [AuthTerminalOperateScope, AuthAccessWriteScope],
      }),
    ).toBe(false);
  });
});

describe("workbook save and import authorization (1451)", () => {
  const tested = [WS_METHODS.designSaveWorkbook, WS_METHODS.designImportWorkbook] as const;
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (tag): tag is Exclude<keyof typeof RPC_REQUIRED_SCOPES, (typeof tested)[number]> =>
        !(tested as ReadonlyArray<string>).includes(tag),
    ),
  );

  it("needs file write to save a workbook and file read to import one", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.designSaveWorkbook)).toBe(AuthFilesystemWriteScope);
    expect(requiredScopeForRpcMethod(WS_METHODS.designImportWorkbook)).toBe(
      AuthFilesystemReadScope,
    );
  });

  it.effect("refuses a save without file write before its handler runs", () =>
    Effect.gen(function* () {
      const invoked = { count: 0 };
      const handler = () =>
        Effect.sync(() => {
          invoked.count += 1;
        }).pipe(Effect.andThen(Effect.never));
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.designSaveWorkbook, handler),
            group.toLayerHandler(WS_METHODS.designImportWorkbook, handler),
            RpcAuthorization.layer([AuthOrchestrationReadScope, AuthFilesystemReadScope]),
          ),
        ),
      );
      expect(
        yield* client[WS_METHODS.designSaveWorkbook]({
          path: "/tmp/budget.xlsx",
          sheetJson: "{}",
          expectedRevision: "abc",
        }).pipe(Effect.flip),
      ).toMatchObject({ requiredPermission: AuthFilesystemWriteScope });
      expect(invoked.count).toBe(0);
    }).pipe(Effect.scoped),
  );
});

describe("Link routine move authorization (1472)", () => {
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (
        tag,
      ): tag is Exclude<
        keyof typeof RPC_REQUIRED_SCOPES,
        typeof WS_METHODS.projectLinkMoveRoutine
      > => tag !== WS_METHODS.projectLinkMoveRoutine,
    ),
  );

  it.effect.each([
    {
      scopes: [AuthOrchestrationReadScope, AuthOrchestrationOperateScope],
      missing: AuthSettingsWriteScope,
    },
    {
      scopes: [AuthOrchestrationReadScope, AuthSettingsWriteScope],
      missing: AuthOrchestrationOperateScope,
    },
  ])(
    "refuses moving a linked copy's routine without $missing before its handler runs",
    ({ scopes, missing }) =>
      Effect.gen(function* () {
        const handled: Array<string> = [];
        const client = yield* RpcTest.makeClient(group).pipe(
          Effect.provide(
            Layer.mergeAll(
              group.toLayerHandler(WS_METHODS.projectLinkMoveRoutine, () =>
                Effect.sync(() => handled.push("move")).pipe(Effect.andThen(Effect.never)),
              ),
              RpcAuthorization.layer(scopes),
            ),
          ),
        );
        expect(
          yield* client[WS_METHODS.projectLinkMoveRoutine]({
            projectId: ProjectId.make("project-joining"),
            target: EnvironmentId.make("env-kept"),
            routineId: "routine",
            choice: "move",
          }).pipe(Effect.flip),
        ).toMatchObject({ _tag: "EnvironmentAuthorizationError", requiredPermission: missing });
        expect(handled).toEqual([]);
      }).pipe(Effect.scoped),
  );
});

describe("loose-file grant authorization (1728)", () => {
  const looseMethods = [WS_METHODS.projectsReadLooseFile, WS_METHODS.projectsWriteLooseFile];
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (
        tag,
      ): tag is Exclude<
        keyof typeof RPC_REQUIRED_SCOPES,
        typeof WS_METHODS.projectsReadLooseFile | typeof WS_METHODS.projectsWriteLooseFile
      > => !(looseMethods as ReadonlyArray<string>).includes(tag),
    ),
  );
  const appSession = {
    subject: "desktop-bootstrap",
    scopes: [AuthAccessWriteScope, AuthFilesystemReadScope, AuthFilesystemWriteScope],
  };

  it("asks the file write scope to read or save a loose file, on both tables", () => {
    for (const method of looseMethods) {
      expect(requiredScopeForRpcMethod(method)).toBe(AuthFilesystemWriteScope);
      expect(clientRpcRequiredScopes(method, undefined)).toEqual([AuthFilesystemWriteScope]);
    }
  });

  it("answers only the desktop app's own session on a connection from this machine", () => {
    const here = (session: Parameters<typeof isOwnAppSession>[0], arrived: boolean) =>
      isOwnAppSession(session) && arrived;
    expect(
      RpcAuthorization.refusesLooseFileRpc(
        WS_METHODS.projectsWriteLooseFile,
        here(appSession, true),
      ),
    ).toBe(false);
    const refusedCallers: ReadonlyArray<readonly [string, boolean]> = [
      ["the app's session from another machine", here(appSession, false)],
      [
        "a startup-link browser",
        here({ ...appSession, subject: "administrative-bootstrap" }, true),
      ],
      ["a paired browser", here({ ...appSession, subject: "one-time-token" }, true)],
      ["the command line", here({ ...appSession, subject: "local-cli-owner" }, true)],
      ["a bot", here({ ...appSession, clientDeviceType: "bot" }, true)],
      ["a coordinator key", here({ ...appSession, principal: { kind: "coordinator" } }, true)],
      ["a paired device", here({ ...appSession, deviceKey: "jkt:abc" }, true)],
      ["a minted credential", here({ ...appSession, boundDevice: {} }, true)],
    ];
    for (const [, ownAppHere] of refusedCallers)
      for (const method of looseMethods)
        expect(RpcAuthorization.refusesLooseFileRpc(method, ownAppHere)).toBe(true);
    // Every other call is unaffected.
    expect(RpcAuthorization.refusesLooseFileRpc(WS_METHODS.projectsReadFile, false)).toBe(false);
  });

  it.effect.each([
    {
      name: "a session that is not the desktop app's",
      scopes: appSession.scopes,
      ownAppHere: false,
    },
    {
      name: "the app's session without file write",
      scopes: [AuthFilesystemReadScope],
      ownAppHere: true,
    },
  ])("refuses $name before the handler runs", ({ scopes, ownAppHere }) =>
    Effect.gen(function* () {
      const handled: Array<string> = [];
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.projectsReadLooseFile, () =>
              Effect.sync(() => handled.push("read")).pipe(Effect.andThen(Effect.never)),
            ),
            group.toLayerHandler(WS_METHODS.projectsWriteLooseFile, () =>
              Effect.sync(() => handled.push("write")).pipe(Effect.andThen(Effect.never)),
            ),
            RpcAuthorization.layer(scopes, undefined, undefined, undefined, ownAppHere),
          ),
        ),
      );
      const read = yield* client[WS_METHODS.projectsReadLooseFile]({ grantId: "made-up" }).pipe(
        Effect.flip,
      );
      const write = yield* client[WS_METHODS.projectsWriteLooseFile]({
        grantId: "made-up",
        contents: "{}",
        expectedRevision: "r1",
      }).pipe(Effect.flip);
      for (const refusal of [read, write])
        expect(refusal).toMatchObject(
          ownAppHere
            ? {
                _tag: "EnvironmentAuthorizationError",
                requiredPermission: AuthFilesystemWriteScope,
              }
            : { _tag: "EnvironmentAuthorizationError", message: LOOSE_FILE_REFUSAL },
        );
      expect(handled).toEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("machine resource action authorization (1904 AC-12)", () => {
  const group = WsRpcGroup.omit(
    ...[...WsRpcGroup.requests.keys()].filter(
      (
        tag,
      ): tag is Exclude<
        keyof typeof RPC_REQUIRED_SCOPES,
        typeof WS_METHODS.serverRunMachineResourceAction
      > => tag !== WS_METHODS.serverRunMachineResourceAction,
    ),
  );
  const run = (principal: Parameters<typeof RpcAuthorization.layer>[1]) =>
    Effect.gen(function* () {
      const handled: Array<string> = [];
      const client = yield* RpcTest.makeClient(group).pipe(
        Effect.provide(
          Layer.mergeAll(
            group.toLayerHandler(WS_METHODS.serverRunMachineResourceAction, (input) =>
              Effect.sync(() => {
                handled.push(input.ownerId);
                return { ok: true };
              }),
            ),
            RpcAuthorization.layer([AuthEnvironmentMaintainScope], principal),
          ),
        ),
      );
      const result = yield* client[WS_METHODS.serverRunMachineResourceAction]({
        ownerId: "thread:t-1",
        action: "stop-thread",
      }).pipe(Effect.result);
      return { handled, result };
    }).pipe(Effect.scoped);

  it.effect("refuses another machine's key with environment:maintain before the handler runs", () =>
    Effect.gen(function* () {
      const { handled, result } = yield* run({
        kind: "coordinator",
        environmentId: EnvironmentId.make("env-m4"),
      });
      expect(handled).toEqual([]);
      expect(result).toMatchObject({
        failure: {
          _tag: "EnvironmentAuthorizationError",
          message:
            "Only a person using this machine can close, pause or stop its work from the leaderboard.",
        },
      });
    }),
  );

  it.effect("lets a person's session with environment:maintain reach the handler", () =>
    Effect.gen(function* () {
      const { handled } = yield* run(undefined);
      expect(handled).toEqual(["thread:t-1"]);
    }),
  );
});

it.effect("a read-only paired window cannot Resolve on the destination", () =>
  Effect.gen(function* () {
    const tag = ORCHESTRATION_V2_WS_METHODS.dispatchCommand;
    const group = WsRpcGroup.omit(
      ...[...WsRpcGroup.requests.keys()].filter(
        (key): key is Exclude<keyof typeof RPC_REQUIRED_SCOPES, typeof tag> => key !== tag,
      ),
    );
    let handled = false;
    const client = yield* RpcTest.makeClient(group).pipe(
      Effect.provide(
        Layer.mergeAll(
          group.toLayerHandler(tag, () =>
            Effect.sync(() => {
              handled = true;
            }).pipe(Effect.andThen(Effect.die("should not dispatch"))),
          ),
          RpcAuthorization.layer([AuthOrchestrationReadScope]),
        ),
      ),
    );
    expect(
      yield* client[tag]({
        type: "thread.settle",
        commandId: CommandId.make("resolve"),
        threadId: ThreadId.make("remote"),
      }).pipe(Effect.flip),
    ).toMatchObject({
      _tag: "EnvironmentAuthorizationError",
      requiredPermission: AuthOrchestrationOperateScope,
    });
    expect(handled).toBe(false);
  }).pipe(Effect.scoped),
);
