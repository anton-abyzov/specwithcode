import { expect, it } from "vite-plus/test";
import {
  fullAccessAcpProjectFolders,
  projectFolderAccessErrorMessage,
  providerSupportsFullAccessProjectFolders,
} from "./projectEnvironment.ts";

const full = { runtimeMode: "full-access", interactionMode: "default" };
it("admits only the existing unrestricted ACP folder policy", () => {
  expect(fullAccessAcpProjectFolders(full)).toBe(true);
  expect(
    fullAccessAcpProjectFolders({
      ...full,
      approvalPolicy: "never",
      sandboxPolicy: { type: "dangerFullAccess" },
    }),
  ).toBe(true);
  for (const override of [
    { runtimeMode: "approval-required" },
    { runtimeMode: "auto" },
    { runtimeMode: "auto-accept-edits" },
    { interactionMode: "plan" },
    { approvalPolicy: "on-request" },
    { approvalPolicy: null },
    { sandboxPolicy: null },
    { sandboxPolicy: [] },
    { sandboxPolicy: { type: "readOnly" } },
    { sandboxPolicy: { type: "workspaceWrite" } },
    { sandboxPolicy: { type: "externalSandbox" } },
    { sandboxPolicy: { type: "unknown" } },
  ])
    expect(fullAccessAcpProjectFolders({ ...full, ...override })).toBe(false);
});

it("recognizes both acpRegistry and antigravity as full-access additional-folder providers", () => {
  expect(providerSupportsFullAccessProjectFolders("acpRegistry")).toBe(true);
  expect(providerSupportsFullAccessProjectFolders("antigravity")).toBe(true);
  for (const driver of [
    "codex",
    "claudeAgent",
    "muse",
    "grok",
    "cursor",
    "opencode",
    "pi",
    undefined,
  ]) {
    expect(providerSupportsFullAccessProjectFolders(driver)).toBe(false);
  }
});

it("explains the exact missing permission or override in plain Persi language", () => {
  const supervised = projectFolderAccessErrorMessage({
    driver: "antigravity",
    runtimePolicy: { ...full, runtimeMode: "approval-required" },
  });
  expect(supervised).toContain("Antigravity needs Full access");
  expect(supervised).toContain("set to Supervised");
  expect(supervised).not.toContain("ACP");
  expect(supervised).not.toContain("SpecWithCode");

  const plan = projectFolderAccessErrorMessage({
    driver: "antigravity",
    runtimePolicy: { ...full, interactionMode: "plan" },
  });
  expect(plan).toContain("Antigravity cannot use additional project folders while Plan mode is on");
  expect(plan).toContain("Exit Plan mode");

  const overrides = projectFolderAccessErrorMessage({
    driver: "antigravity",
    runtimePolicy: {
      ...full,
      approvalPolicy: "on-request",
      sandboxPolicy: { type: "readOnly" },
    },
  });
  expect(overrides).toContain("approval override is set to Ask on request");
  expect(overrides).toContain("sandbox override is set to Read only");
  expect(overrides).not.toContain("ACP");

  const noFullAccess = projectFolderAccessErrorMessage({
    driver: "antigravity",
    runtimePolicy: full,
    supportedRuntimeModes: ["approval-required"],
  });
  expect(noFullAccess).toContain("Antigravity does not support Full access");
  expect(noFullAccess).not.toContain("Antigravity (in Full access)");

  const missingPolicy = projectFolderAccessErrorMessage({
    driver: "antigravity",
    runtimePolicy: undefined,
  });
  expect(missingPolicy).toContain("cannot confirm this thread's permission mode");

  const unblockedFallback = projectFolderAccessErrorMessage({
    driver: "antigravity",
    runtimePolicy: full,
  });
  expect(unblockedFallback).toContain(
    "cannot use additional project folders with this provider configuration",
  );
  expect(unblockedFallback).not.toContain("Antigravity (in Full access)");

  const codexExternal = projectFolderAccessErrorMessage({
    driver: "codex",
    runtimePolicy: { ...full, sandboxPolicy: { type: "externalSandbox" } },
  });
  expect(codexExternal).toContain("Codex cannot use additional project folders");
  expect(codexExternal).toContain("external sandbox override");

  const grok = projectFolderAccessErrorMessage({ driver: "grok", runtimePolicy: full });
  expect(grok).toContain("Grok does not support additional project folders");
  expect(grok).toContain("Codex, Claude or Muse Code");
});
