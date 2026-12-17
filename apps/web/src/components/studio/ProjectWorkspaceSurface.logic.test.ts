import { describe, expect, it } from "vite-plus/test";
import type { AttentionRoot } from "@specweave-studio/client-runtime/state/projectAttention";
import { paneWords } from "../../studio/assistantTerms";
import {
  headerArtifactsButtonShown,
  workerThreadsNeedingYou,
  workersNeedYouText,
} from "./ProjectWorkspaceSurface.logic";

const root = (id: string, overrides: Partial<AttentionRoot> = {}): AttentionRoot =>
  ({
    key: id,
    thread: { id, environmentId: "env-1" },
    coordinator: false,
    freshness: "fresh",
    actions: [{ reason: "approval" }],
    working: false,
    descendantWorking: false,
    ...overrides,
  }) as unknown as AttentionRoot;

describe("workerThreadsNeedingYou", () => {
  it("points the coordinator's chip at the workers that ask, in order", () => {
    const threads = workerThreadsNeedingYou([
      root("coordinator", { coordinator: true, actions: [] }),
      root("quiet", { actions: [] }),
      root("elsewhere", { raised: false }),
      root("worker-a"),
      root("worker-b"),
    ]);
    expect(threads.map((thread) => thread.id)).toEqual(["worker-a", "worker-b"]);
  });

  it("adds a counted remote worker that is not loaded here, after the loaded ones", () => {
    const asks = workerThreadsNeedingYou(
      [root("worker-a")],
      [
        { environmentId: "env-2", threadId: "remote", title: "Fix", machineLabel: "m4" },
        {
          environmentId: "env-2",
          threadId: "muted",
          title: "Other",
          machineLabel: "m4",
          raised: false,
        },
      ],
    );
    expect(asks.map((ask) => [ask.id, ask.unloaded ?? false])).toEqual([
      ["worker-a", false],
      ["remote", true],
    ]);
  });

  it("leaves the chip to the coordinator's own ask", () => {
    expect(
      workerThreadsNeedingYou([root("coordinator", { coordinator: true }), root("worker-a")]),
    ).toEqual([]);
  });
});

describe("workersNeedYouText", () => {
  it("counts threads, and topics for the personal assistant", () => {
    expect(workersNeedYouText(1)).toBe("1 thread needs you");
    expect(paneWords(true)(workersNeedYouText(2))).toBe("2 topics need you");
  });
});

describe("headerArtifactsButtonShown", () => {
  it("hides the button while the Overview tab bar shows the Artifacts tab", () => {
    expect(headerArtifactsButtonShown({ paneOpen: true, threadSelected: false })).toBe(false);
  });

  it("shows it with the Overview closed, or a thread filling the panel", () => {
    expect(headerArtifactsButtonShown({ paneOpen: false, threadSelected: false })).toBe(true);
    expect(headerArtifactsButtonShown({ paneOpen: true, threadSelected: true })).toBe(true);
  });
});
