import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

// A zone west of UTC exposes a clock read as local time (it once ran 4h fast).
process.env.TZ = "America/New_York";
// The real clock's shape: a UTC minute with no zone suffix.
vi.mock("~/hooks/useNowMinute", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/hooks/useNowMinute")>()),
  useNowMinute: () => "2026-10-15T12:00",
}));

import { formatRunDuration, ThreadMetaRow } from "./ThreadMetaRow";

const folder = {
  label: "~/Projects/github/specweave-umb/repositories/anton-abyzov/specweave",
  path: "/Users/someone/Projects/github/specweave-umb/repositories/anton-abyzov/specweave",
};

describe("ThreadMetaRow", () => {
  beforeEach(() => vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-10-15T12:00:00Z")));
  afterEach(() => vi.restoreAllMocks());

  it("reads a turn blocked on the person as needing you, in the waiting tone", () => {
    const render = (awaitingPerson: "approval" | "answer" | "sign-in" | null) =>
      renderToStaticMarkup(
        <ThreadMetaRow
          origin={null}
          folder={null}
          run={{ startedAt: "2026-10-14T20:50:00.000Z", completedAt: null }}
          awaitingPerson={awaitingPerson}
          pullRequests={[]}
          onOpenPullRequest={vi.fn()}
        />,
      );
    const approval = render("approval");
    expect(approval).toContain("Needs you");
    expect(approval).not.toContain("Running");
    expect(approval).toContain('data-run-state="waiting"');
    expect(approval).toContain("text-warning-foreground");
    expect(render("answer")).toContain("Needs you");
    expect(render("sign-in")).toContain("Needs you");
    // With nothing asked of the person the same turn is still running.
    const running = render(null);
    expect(running).toContain("Running · 15h 10m elapsed");
    expect(running).not.toContain("text-warning-foreground");
  });

  it.each([
    [20_000, "<1m"],
    [31 * 60_000 + 18_000, "31m"],
    [235 * 60_000, "3h 55m"],
    [120 * 60_000, "2h"],
    [52 * 3_600_000, "2d 4h"],
  ])("formats %s ms as %s", (ms, label) => {
    expect(formatRunDuration(ms)).toBe(label);
  });
});
