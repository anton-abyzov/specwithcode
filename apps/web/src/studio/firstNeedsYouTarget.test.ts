import { describe, expect, it } from "vite-plus/test";

import { firstNeedsYouTarget } from "./firstNeedsYouTarget";

type Root = Parameters<typeof firstNeedsYouTarget>[0][number];

const ask = (threadId: string, environmentId = "env-a") =>
  ({ environmentId, projectId: "p1", threadId }) as unknown as Root["actions"][number];

const root = (
  id: string,
  options: { coordinator?: boolean; asks?: string[]; raised?: boolean } = {},
): Root =>
  ({
    thread: { id, environmentId: "env-a", projectId: "p1" },
    coordinator: options.coordinator ?? false,
    actions: (options.asks ?? []).map((threadId) => ask(threadId)),
    ...(options.raised === undefined ? {} : { raised: options.raised }),
  }) as unknown as Root;

describe("firstNeedsYouTarget", () => {
  it("opens the first worker that needs the person, not the coordinator before it", () => {
    expect(
      firstNeedsYouTarget([
        root("coord", { coordinator: true, asks: ["coord"] }),
        root("quiet"),
        root("w1", { asks: ["w1"] }),
        root("w2", { asks: ["w2"] }),
      ]),
    ).toEqual({ environmentId: "env-a", threadId: "w1" });
  });

  it("opens the subagent that holds a worker's ask", () => {
    expect(firstNeedsYouTarget([root("w1", { asks: ["w1-sub"] })])?.threadId).toBe("w1-sub");
  });

  it("keeps opening the project when only the coordinator, or another machine's item, waits", () => {
    expect(
      firstNeedsYouTarget([
        root("coord", { coordinator: true, asks: ["coord"] }),
        root("w1", { asks: ["w1"], raised: false }),
      ]),
    ).toBeNull();
  });

  it("falls back to a counted remote worker when no loaded thread asks (1863)", () => {
    const remote = [
      { environmentId: "env-b", threadId: "filed", filedElsewhere: true },
      { environmentId: "env-b", threadId: "muted", raised: false },
      { environmentId: "env-b", threadId: "remote" },
    ];
    expect(firstNeedsYouTarget([root("quiet")], remote)).toEqual({
      environmentId: "env-b",
      threadId: "remote",
    });
    // A loaded worker leads; the coordinator's own ask keeps the badge on the project.
    expect(firstNeedsYouTarget([root("w", { asks: ["w"] })], remote)?.threadId).toBe("w");
    expect(firstNeedsYouTarget([root("c", { coordinator: true, asks: ["c"] })], remote)).toBeNull();
  });
});
