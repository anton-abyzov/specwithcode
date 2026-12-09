// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { BackgroundWorkStopButton } from "./BackgroundWorkStrip";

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

function stopButton(): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>("button[aria-label]");
  if (button === null) throw new Error("expected the stop button");
  return button;
}

describe("BackgroundWorkStopButton", () => {
  it("stops when it can act", async () => {
    const onStop = vi.fn();
    await act(async () =>
      root.render(<BackgroundWorkStopButton stopping={false} disabled={false} onStop={onStop} />),
    );
    await act(async () => stopButton().click());
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the thread cannot be operated", { stopping: false, disabled: true }],
    ["it is already stopping", { stopping: true, disabled: false }],
  ])("ignores clicks while %s", async (_, props) => {
    const onStop = vi.fn();
    await act(async () => root.render(<BackgroundWorkStopButton {...props} onStop={onStop} />));
    expect(stopButton().getAttribute("aria-disabled")).toBe("true");
    await act(async () => stopButton().click());
    expect(onStop).not.toHaveBeenCalled();
  });
});

