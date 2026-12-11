// @vitest-environment jsdom

import { ThreadId, type OrchestrationV2PendingBackgroundTask } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { waitedOnBackgroundTasks } from "../../studio/threadSubagents";
import { backgroundWorkBannerItem } from "./backgroundWorkBanner";
import { STOP_BACKGROUND_WORK_LABEL } from "./BackgroundWorkStrip";

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const child = ThreadId.make("thread:c3");
/** An idle thread whose only work left is one child thread at work. */
const waitedOn = waitedOnBackgroundTasks(
  { working: [{ threadId: child, title: "Review C3" }], stalled: [], unread: [] },
  [],
);

async function renderStrip(providerTasks: readonly OrchestrationV2PendingBackgroundTask[]) {
  const onOpenRelatedThread = vi.fn();
  const onStop = vi.fn();
  const item = backgroundWorkBannerItem({
    threadId: "thread:parent",
    providerTasks,
    waitedOn,
    onOpenRelatedThread,
    stop: { stopping: false, disabled: false, onStop },
  });
  if (item === null) throw new Error("expected the strip");
  await act(async () =>
    root.render(
      <div>
        {item.title}
        {item.actions}
      </div>,
    ),
  );
  return { onOpenRelatedThread, onStop };
}

const stopButton = () =>
  container.querySelector(`button[aria-label="${STOP_BACKGROUND_WORK_LABEL}"]`);

describe("the open thread's strip for the threads it waits on", () => {
  it("lists a child at work, opens it, and offers no Stop that could not end it", async () => {
    const { onOpenRelatedThread } = await renderStrip([]);
    const open = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Open subagent Review C3"]',
    );
    expect(open).not.toBeNull();
    await act(async () => open?.click());
    expect(onOpenRelatedThread).toHaveBeenCalledWith(child);
    expect(stopButton()).toBeNull();
  });

  it("keeps Stop for the provider's own work beside a waited-on child", async () => {
    const { onStop } = await renderStrip([
      { taskId: "dev", kind: "command", description: "vp run dev" },
    ]);
    const stop = stopButton() as HTMLButtonElement | null;
    expect(stop).not.toBeNull();
    await act(async () => stop?.click());
    expect(onStop).toHaveBeenCalledTimes(1);
  });
});
