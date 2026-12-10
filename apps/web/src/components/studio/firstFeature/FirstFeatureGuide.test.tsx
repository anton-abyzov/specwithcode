// @vitest-environment jsdom
import type { ProjectBoardCard } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { FirstFeatureGuideView } = await import("./FirstFeatureGuideView");
const { guideView } = await import("./firstFeature.logic");
type Props = Parameters<typeof FirstFeatureGuideView>[0];
type Input = Parameters<typeof guideView>[0];

const card = (over: Partial<ProjectBoardCard> = {}): ProjectBoardCard => ({
  incrementId: "0001-dark-mode-switch",
  title: "Dark mode switch",
  status: "active",
  column: "active",
  tasks: { total: 2, done: 1 },
  blocked: false,
  updatedAt: null,
  pullRequests: [],
  specPath: null,
  ...over,
});
const input = (over: Partial<Input> = {}): Input => ({
  specweave: "off",
  specweaveWaiting: false,
  cards: null,
  askWaiting: false,
  secondFamily: true,
  seenInReview: false,
  openedReview: false,
  skipped: [],
  ...over,
});

describe("FirstFeatureGuideView", () => {
  let root: Root;
  let container: HTMLDivElement;
  let handlers: Omit<Props, "view" | "projectTitle" | "finishedStored">;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    handlers = {
      onShowMe: vi.fn(),
      onWriteRequest: vi.fn(),
      onOpenThread: vi.fn(),
      onOpenReview: vi.fn(),
      onAddReviewer: vi.fn(),
      onSkip: vi.fn(),
      onLeave: vi.fn(),
      onReviewAll: vi.fn(),
      onRemove: vi.fn(),
      onRemoveConfirm: vi.fn(),
      onRemoveCancel: vi.fn(),
    };
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function show(over: Partial<Input>, extra: Partial<Props> = {}) {
    await act(async () =>
      root.render(
        <FirstFeatureGuideView
          view={guideView(input(over))}
          projectTitle="First feature"
          finishedStored={false}
          {...handlers}
          {...extra}
        />,
      ),
    );
  }
  const button = (name: string) =>
    [...container.querySelectorAll("button")].find((entry) => entry.textContent?.trim() === name);
  const text = () => container.textContent ?? "";

  it("draws a skipped knot hollow, not done", async () => {
    await show({ skipped: ["specweave"] });
    const knots = [...container.querySelectorAll("[data-step]")].filter(
      (node) => node.tagName === "LI",
    );
    expect(knots.map((knot) => knot.getAttribute("data-state"))).toEqual([
      "skipped",
      "now",
      "later",
    ]);
  });

  it("ends with the loop and two actions, neither chosen, Remove only once finished is stored", async () => {
    const end = { specweave: "on", cards: [card({ column: "done" })], openedReview: true };
    await show(end);
    expect(text()).toContain("That is the loop: plan, board, work, review, done.");
    expect(text()).toContain("Each review uses the reviewer's plan.");
    expect(button("Skip this step")).toBeUndefined();
    const all = button("Review finished features in all projects on this Mac")!;
    const remove = button("Remove the sample project")!;
    for (const action of [all, remove]) {
      expect(action.getAttribute("aria-pressed")).toBeNull();
      expect(action.getAttribute("aria-checked")).toBeNull();
    }
    expect(remove.disabled).toBe(true);
    all.click();
    expect(handlers.onReviewAll).toHaveBeenCalledOnce();
    await show(end, { finishedStored: true });
    button("Remove the sample project")!.click();
    expect(handlers.onRemove).toHaveBeenCalledOnce();
    await show(end, { finishedStored: true, removing: "confirm", reviewAll: "done" });
    expect(text()).toContain(
      "Remove First feature from SpecWithCode? Its folder and files stay on disk.",
    );
    expect(text()).toContain("On for all projects on this Mac.");
    button("Remove")!.click();
    expect(handlers.onRemoveConfirm).toHaveBeenCalledOnce();
  });
});
