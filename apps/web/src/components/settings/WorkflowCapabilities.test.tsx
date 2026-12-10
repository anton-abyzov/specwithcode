import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ProviderDriverKind, ProviderInstanceId } from "@specweave-studio/contracts";
import { WorkflowCapabilities } from "./WorkflowCapabilities";
let renderer: ReactTestRenderer;
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(async () => {
  await act(() => renderer?.unmount());
  vi.unstubAllGlobals();
});
const presence = {
  label: "Codex",
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  path: "/x/SKILL.md",
  scope: "project",
  enabled: true,
};
describe("workflow capability view", () => {
  it("keeps older remote snapshots unknown", async () => {
    await act(() => {
      renderer = create(<WorkflowCapabilities presence={presence} />);
    });
    expect(JSON.stringify(renderer.toJSON())).toContain("Readiness unknown");
    expect(JSON.stringify(renderer.toJSON())).toContain("has not supplied dependency evidence");
  });
});
