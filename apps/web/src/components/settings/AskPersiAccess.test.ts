import { expect, it } from "vite-plus/test";
import type {
  LiveAgentPermissionReport,
  LiveAgentPermissions,
} from "@specweave-studio/shared/liveAgent/protocol";
import { accessSummary } from "./AskPersiAccess";

const report = (permissions: Partial<LiveAgentPermissions>): LiveAgentPermissionReport => ({
  permissions: {
    microphone: "missing",
    speech: "missing",
    screen: "granted",
    accessibility: "granted",
    inputMonitoring: "granted",
    ...permissions,
  } as LiveAgentPermissions,
  required: ["microphone", "speech"],
  ready: false,
  modes: [],
});

it("names Speech Recognition in the Hear row only while it is needed", () => {
  const hear = (permissions: Partial<LiveAgentPermissions>) =>
    accessSummary(report(permissions)).groups.find((group) => group.spec.id === "hear")!;

  const apple = hear({ speech: "granted" });
  expect(apple.macName).toBe("Microphone and Speech Recognition");
  expect(apple.done).toEqual(["speech"]);

  // With the local speech model there is nothing to allow but the microphone.
  const local = hear({ speech: "notRequired" });
  expect(local.macName).toBe("Microphone");
  expect(local.done).toEqual([]);
  expect(local.pending).toEqual({ name: "microphone", state: "missing" });
});
