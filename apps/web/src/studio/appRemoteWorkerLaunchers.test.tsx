// @vitest-environment jsdom
import type { AttentionMember } from "@specweave-studio/client-runtime/state/projectAttention";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { useAppRemoteWorkerLaunchers } from "./appRemoteWorkerLaunchers";
import {
  __resetRemoteWorkerLaunchersForTests,
  currentRemoteWorkerLaunchers,
} from "./remoteWorkerLaunchers";

const members: AttentionMember[] = [
  {
    environmentId: "host-a",
    projectId: "p",
    coordinatorThreadId: "project-coordinator:p",
    freshness: "live",
    remoteWorkers: [{ environmentId: "host-b", remoteThreadId: "worker", state: "running" }],
  },
];
vi.mock("./useProjectAttention", () => ({ useAttentionMembers: () => members }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => __resetRemoteWorkerLaunchersForTests());

function Reader() {
  useAppRemoteWorkerLaunchers([{ environmentId: "host-a", id: "p" }]);
  return null;
}

describe("the app's remote worker launcher reader", () => {
  it("names each remote worker's coordinator with no sidebar or Overview mounted", () => {
    expect(currentRemoteWorkerLaunchers().size).toBe(0);
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<Reader />));
    expect(currentRemoteWorkerLaunchers().get(JSON.stringify(["host-b", "worker"]))).toBe("host-a");
    act(() => root.unmount());
    expect(currentRemoteWorkerLaunchers().size).toBe(0);
  });
});
