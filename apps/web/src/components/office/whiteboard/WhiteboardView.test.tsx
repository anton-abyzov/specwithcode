import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vite-plus/test";

import { WHITEBOARD_HOST_PROPERTY, type WhiteboardFrameElement } from "./bridge";
import { WhiteboardView } from "./WhiteboardView";

it("loads the latest disk revision when it arrived while the frame was starting", () => {
  const frame = {} as WhiteboardFrameElement;
  const view = (text: string) => <WhiteboardView name="Sketch" text={text} mode="light" />;
  const latest = JSON.stringify({ type: "excalidraw", elements: [], appState: { gridSize: 20 } });
  let renderer!: ReactTestRenderer;
  vi.stubGlobal("window", new EventTarget());
  try {
    act(() => {
      renderer = create(view(""), {
        createNodeMock: (node) => (node.type === "iframe" ? frame : null),
      });
    });
    act(() => renderer.update(view(latest)));
    const load = vi.fn();
    act(() =>
      frame[WHITEBOARD_HOST_PROPERTY]!.onReady({
        load,
        setTheme: vi.fn(),
        setViewOnly: vi.fn(),
        serialize: vi.fn(),
        exportPng: vi.fn(),
        exportSvg: vi.fn(),
        focus: vi.fn(),
        key: vi.fn(),
      }),
    );
    expect(load).toHaveBeenCalledExactlyOnceWith(latest);
  } finally {
    act(() => renderer?.unmount());
    vi.unstubAllGlobals();
  }
});
