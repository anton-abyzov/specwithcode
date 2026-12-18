import { describe, expect, it } from "@effect/vitest";

import {
  AuthFilesystemReadScope,
  AuthSettingsWriteScope,
  AuthFilesystemWriteScope,
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
} from "./auth.ts";
import { CLIENT_GUARDED_RPC_SCOPES, clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { DOCUMENT_SESSION_RPC_METHODS } from "./documentSession.ts";
import { HANDOFF_BATCH_RPC_METHODS, handoffBatchRpcs } from "./handoffBatchRpc.ts";
import {
  planProjectSync,
  planProjectSyncRepository,
  PROJECT_SYNC_RPC_METHODS,
  type ProjectSyncRepositoryFacts,
  projectSyncRpcs,
} from "./projectSync.ts";
import { requiredScopesForServerSettingsPatch } from "./settings.ts";
import { SHARE_BUNDLES_RPC_METHODS, shareBundlesRpcs } from "./shareBundlesRpc.ts";
import { SLACK_RPC_METHODS, slackRpcs } from "./slack.ts";

const facts = (change: Partial<ProjectSyncRepositoryFacts> = {}): ProjectSyncRepositoryFacts => ({
  path: ".",
  branch: "main",
  head: "a".repeat(40),
  upstream: "origin/main",
  ahead: 0,
  behind: 0,
  uncommitted: 0,
  inUseBy: null,
  remote: "https://example.com/acme/app.git",
  fetch: "ok",
  fetchError: null,
  ...change,
});

describe("project sync scopes (1390 AC-33)", () => {
  const expected = {
    [PROJECT_SYNC_RPC_METHODS.projectSyncStatus]: AuthFilesystemReadScope,
    [PROJECT_SYNC_RPC_METHODS.projectSyncInventory]: AuthOrchestrationOperateScope,
    [PROJECT_SYNC_RPC_METHODS.projectSyncFetch]: AuthSourceControlWriteScope,
    [PROJECT_SYNC_RPC_METHODS.projectSyncRun]: AuthSourceControlWriteScope,
    [PROJECT_SYNC_RPC_METHODS.projectSyncSendExtras]: AuthSourceControlWriteScope,
  };

  it("gives each call exactly one scope from the existing set", () => {
    for (const [method, scope] of Object.entries(expected)) {
      expect(clientRpcRequiredScopes(method, undefined), method).toEqual([scope]);
      expect(CLIENT_GUARDED_RPC_SCOPES[method as keyof typeof expected]).toBe(scope);
    }
  });

  it("covers every call the contract defines", () => {
    expect(projectSyncRpcs.map((rpc) => rpc._tag).toSorted()).toEqual(
      Object.keys(expected).toSorted(),
    );
    const guarded = Object.keys(CLIENT_GUARDED_RPC_SCOPES);
    expect(guarded.filter((method) => method.startsWith("projectSync."))).toHaveLength(5);
    // The session calls of the first design gave way to the batch's (see below).
    expect(guarded.filter((method) => method.startsWith("handOff."))).toEqual([]);
  });

  it("keeps the calls a sync is modelled on at the scopes it copies", () => {
    expect(clientRpcRequiredScopes("handoffMode.checkpointNow", undefined)).toEqual([
      AuthSourceControlWriteScope,
    ]);
  });
});

describe("hand off batch scopes (1390 AC-33)", () => {
  const expected = {
    [HANDOFF_BATCH_RPC_METHODS.handoffBatchStart]: AuthOrchestrationOperateScope,
    [HANDOFF_BATCH_RPC_METHODS.handoffBatchRead]: AuthFilesystemReadScope,
    [HANDOFF_BATCH_RPC_METHODS.handoffBatchPlan]: AuthOrchestrationOperateScope,
  };

  it("gives each call a window can make exactly one scope from the existing set", () => {
    for (const [method, scope] of Object.entries(expected)) {
      expect(clientRpcRequiredScopes(method, undefined), method).toEqual([scope]);
      expect(CLIENT_GUARDED_RPC_SCOPES[method as keyof typeof expected]).toBe(scope);
    }
  });

  it("covers every call the batch's contract defines", () => {
    expect(handoffBatchRpcs.map((rpc) => rpc._tag).toSorted()).toEqual(
      Object.keys(expected).toSorted(),
    );
    expect(
      Object.keys(CLIENT_GUARDED_RPC_SCOPES).filter((method) => method.startsWith("handoffBatch.")),
    ).toHaveLength(3);
  });

  it("starts a batch at the scope of the calls it replaces, and reads one at a read scope", () => {
    expect(CLIENT_GUARDED_RPC_SCOPES["away.start"]).toBe(expected["handoffBatch.start"]);
    expect(CLIENT_GUARDED_RPC_SCOPES["handoffMode.handOffMachine"]).toBe(
      expected["handoffBatch.start"],
    );
    expect(CLIENT_GUARDED_RPC_SCOPES["projectSync.status"]).toBe(expected["handoffBatch.read"]);
  });
});

describe("Slack scopes (1769 AC-06)", () => {
  const expected = {
    [SLACK_RPC_METHODS.slackConfigureClient]: AuthSettingsWriteScope,
    [SLACK_RPC_METHODS.slackStartSignIn]: AuthSettingsWriteScope,
    [SLACK_RPC_METHODS.slackCompleteSignIn]: AuthSettingsWriteScope,
    [SLACK_RPC_METHODS.slackSetProjectAccess]: AuthSettingsWriteScope,
    [SLACK_RPC_METHODS.slackDisconnect]: AuthSettingsWriteScope,
    [SLACK_RPC_METHODS.slackRemove]: AuthSettingsWriteScope,
  };

  it("needs settings access in the window for every change", () => {
    for (const [method, scope] of Object.entries(expected)) {
      expect(clientRpcRequiredScopes(method, undefined), method).toEqual([scope]);
      expect(CLIENT_GUARDED_RPC_SCOPES[method as keyof typeof expected]).toBe(scope);
    }
  });

  it("guards every call the contract defines except the status read", () => {
    expect(
      slackRpcs
        .map((rpc) => rpc._tag)
        .filter((method) => method !== SLACK_RPC_METHODS.slackStatus)
        .toSorted(),
    ).toEqual(Object.keys(expected).toSorted());
    const guarded = Object.keys(CLIENT_GUARDED_RPC_SCOPES);
    expect(guarded.filter((method) => method.startsWith("slack."))).toHaveLength(6);
  });
});

describe("the sync plan (1390 AC-11)", () => {
  it("gives each state its one action", () => {
    const plan = (
      change: Partial<ProjectSyncRepositoryFacts>,
      otherBranch: string | null = "main",
    ) => {
      const step = planProjectSyncRepository(facts(change), { branch: otherBranch });
      return `${step.action}:${step.reason}`;
    };
    expect(plan({ behind: 3 })).toBe("fast-forward:behind");
    expect(plan({})).toBe("none:up-to-date");
    expect(plan({ ahead: 2 })).toBe("none:not-pushed");
    expect(plan({ ahead: 2, behind: 1 })).toBe("fetch:diverged");
    expect(plan({ behind: 1, uncommitted: 4 })).toBe("fetch:uncommitted");
    expect(plan({ behind: 1, inUseBy: "Fix login" })).toBe("fetch:in-use");
    expect(plan({ branch: "feature", behind: 1 })).toBe("fetch:other-branch");
    expect(plan({ branch: null, upstream: null })).toBe("fetch:detached");
    expect(plan({ upstream: null })).toBe("none:no-upstream");
    expect(plan({ fetch: "failed", fetchError: "no route", behind: 5 })).toBe("none:fetch-failed");
    expect(plan({ fetch: "no-remote", remote: null, upstream: null })).toBe("none:no-remote");
  });

  it("clones a repository only the other machine has, when that one names a remote", () => {
    const steps = planProjectSync(
      [facts()],
      [facts(), facts({ path: "repositories/a" }), facts({ path: "notes", remote: null })],
    );
    expect(steps.map((step) => `${step.path} ${step.action}:${step.reason}`)).toEqual([
      ". none:up-to-date",
      "repositories/a clone:missing",
      "notes none:missing-no-remote",
    ]);
  });

  it("does not hold a repository back for a branch the other machine is not on", () => {
    expect(planProjectSyncRepository(facts({ behind: 1 }), { branch: null }).action).toBe(
      "fast-forward",
    );
    expect(planProjectSyncRepository(facts({ behind: 1 }), null).action).toBe("fast-forward");
  });
});

describe("native connection edit scopes (1472)", () => {
  it("needs file read, file write and terminal rights to change another tool's servers", () => {
    expect(
      clientRpcRequiredScopes("connections.nativeApply", { action: "add", preview: true }),
    ).toEqual([AuthFilesystemReadScope, AuthFilesystemWriteScope, AuthTerminalOperateScope]);
  });
});

describe("workbook edit scopes (1451)", () => {
  it("guards a workbook save behind file write and an import behind file read", () => {
    expect(CLIENT_GUARDED_RPC_SCOPES["design.saveWorkbook"]).toBe(AuthFilesystemWriteScope);
    expect(CLIENT_GUARDED_RPC_SCOPES["design.importWorkbook"]).toBe(AuthFilesystemReadScope);
  });
});

describe("live document session scopes (1480)", () => {
  const session = { cwd: "/p", relativePath: "a.sheet.json", sessionKey: "k1234567" };

  it("lets a read-only window watch a document, and only a writer join to edit", () => {
    expect(
      clientRpcRequiredScopes(DOCUMENT_SESSION_RPC_METHODS.documentSessionOpen, {
        ...session,
        access: "view",
      }),
    ).toEqual([AuthFilesystemReadScope]);
    expect(
      clientRpcRequiredScopes(DOCUMENT_SESSION_RPC_METHODS.documentSessionOpen, {
        ...session,
        access: "edit",
      }),
    ).toEqual([AuthFilesystemReadScope, AuthFilesystemWriteScope]);
    // A payload that does not say is held to the stricter rule.
    expect(
      clientRpcRequiredScopes(DOCUMENT_SESSION_RPC_METHODS.documentSessionOpen, session),
    ).toEqual([AuthFilesystemReadScope, AuthFilesystemWriteScope]);
  });

  it("needs file write for every change, and file read to show where a window is", () => {
    expect(
      clientRpcRequiredScopes(DOCUMENT_SESSION_RPC_METHODS.documentSessionUpdate, {
        ...session,
        update: "AAA=",
      }),
    ).toEqual([AuthFilesystemReadScope, AuthFilesystemWriteScope]);
    expect(CLIENT_GUARDED_RPC_SCOPES[DOCUMENT_SESSION_RPC_METHODS.documentSessionUpdate]).toBe(
      AuthFilesystemWriteScope,
    );
    expect(CLIENT_GUARDED_RPC_SCOPES[DOCUMENT_SESSION_RPC_METHODS.documentSessionPresence]).toBe(
      AuthFilesystemReadScope,
    );
  });
});

describe("share bundle scopes (1930 AC-18)", () => {
  it("requires settings write access for both Web links setting values", () => {
    expect(requiredScopesForServerSettingsPatch({ shareWebLinks: true })).toEqual([
      AuthSettingsWriteScope,
    ]);
    expect(requiredScopesForServerSettingsPatch({ shareWebLinks: false })).toEqual([
      AuthSettingsWriteScope,
    ]);
  });
  const expected = {
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesPreview]: AuthFilesystemReadScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesList]: AuthFilesystemReadScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesGrant]: AuthSettingsWriteScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesRevoke]: AuthSettingsWriteScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesMoveGrant]: AuthSettingsWriteScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesGrants]: AuthFilesystemReadScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesEvents]: AuthFilesystemReadScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesGet]: AuthFilesystemReadScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesOpen]: AuthFilesystemReadScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesFreeze]: AuthFilesystemWriteScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesExportZip]: AuthFilesystemWriteScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesImportZip]: AuthFilesystemWriteScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesReceiveLink]: AuthFilesystemWriteScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesAddToProject]: AuthFilesystemWriteScope,
    [SHARE_BUNDLES_RPC_METHODS.shareBundlesDelete]: AuthFilesystemWriteScope,
  };

  it("gives every call the contract defines exactly one scope", () => {
    expect(shareBundlesRpcs.map((rpc) => rpc._tag).toSorted()).toEqual(
      Object.keys(expected).toSorted(),
    );
    for (const [method, scope] of Object.entries(expected)) {
      expect(clientRpcRequiredScopes(method, undefined), method).toEqual([scope]);
    }
  });
});
