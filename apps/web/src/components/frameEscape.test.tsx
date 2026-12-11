// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  FRAME_ESCAPE_METHOD,
  FRAME_ESCAPE_OWN_ATTRIBUTE,
  FRAME_ESCAPE_SHELL_ATTRIBUTE,
  reportedFrameEscape,
  shellFrameEscape,
} from "./frameEscape";
import {
  type WhiteboardEscapeState,
  whiteboardEscapeState,
} from "./office/whiteboard/frame/escapeState";

const REPORT = { jsonrpc: "2.0", method: FRAME_ESCAPE_METHOD };

function overlayWithFrame() {
  const overlay = document.createElement("div");
  const frame = document.createElement("iframe");
  overlay.append(frame);
  document.body.append(overlay);
  return { overlay, frame };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe("an Escape reported by a frame (1777)", () => {
  it.each([
    ["the focused frame inside", { focus: true, inside: true, own: false, data: REPORT }, true],
    ["a frame without focus", { focus: false, inside: true, own: false, data: REPORT }, false],
    ["a frame outside the viewer", { focus: true, inside: false, own: false, data: REPORT }, false],
    [
      "a frame whose host answers it",
      { focus: true, inside: true, own: true, data: REPORT },
      false,
    ],
    [
      "another message",
      { focus: true, inside: true, own: false, data: { jsonrpc: "2.0", method: "ui/open-link" } },
      false,
    ],
  ])("%s", (_name, setup, closes) => {
    const { overlay, frame } = overlayWithFrame();
    const elsewhere = document.createElement("div");
    document.body.append(elsewhere);
    if (setup.own) frame.setAttribute(FRAME_ESCAPE_OWN_ATTRIBUTE, "");
    if (setup.focus) frame.focus();
    const event = new MessageEvent("message", {
      data: setup.data,
      source: frame.contentWindow,
    });
    const found = reportedFrameEscape(event, setup.inside ? overlay : elsewhere);
    expect(found === frame).toBe(closes);
  });

  it("ignores a report from a window that is not the focused frame", () => {
    const { overlay, frame } = overlayWithFrame();
    const other = overlayWithFrame().frame;
    frame.focus();
    const event = new MessageEvent("message", { data: REPORT, source: other.contentWindow });
    expect(reportedFrameEscape(event, overlay)).toBeNull();
  });
});

describe("an Escape the desktop window reports for a PDF (1777)", () => {
  it.each([
    ["the focused PDF inside", { pdf: true, focus: true, inside: true }, true],
    ["a frame that reports for itself", { pdf: false, focus: true, inside: true }, false],
    ["a PDF without focus", { pdf: true, focus: false, inside: true }, false],
    ["a PDF outside the viewer", { pdf: true, focus: true, inside: false }, false],
  ])("%s", (_name, setup, closes) => {
    const { overlay, frame } = overlayWithFrame();
    const elsewhere = document.createElement("div");
    document.body.append(elsewhere);
    if (setup.pdf) frame.setAttribute(FRAME_ESCAPE_SHELL_ATTRIBUTE, "");
    if (setup.focus) frame.focus();
    expect(shellFrameEscape(setup.inside ? overlay : elsewhere) === frame).toBe(closes);
  });
});

describe("what Escape can cancel on a whiteboard (1777)", () => {
  const idle: WhiteboardEscapeState = {
    selectedElementIds: {},
    selectedGroupIds: {},
    editingGroupId: null,
    editingFrame: null,
    editingTextElement: null,
    newElement: null,
    multiElement: null,
    selectedLinearElement: null,
    openDialog: null,
    openMenu: null,
    openPopup: null,
    openSidebar: null,
    contextMenu: null,
    showHyperlinkPopup: false,
    croppingElementId: null,
    activeTool: { type: "selection" } as WhiteboardEscapeState["activeTool"],
  };

  it.each<[string, Partial<WhiteboardEscapeState>, number]>([
    ["a selection", { selectedElementIds: { a: true } }, 0],
    ["an open dialog", { openDialog: { name: "help" } }, 0],
    ["an open menu", { openMenu: "canvas" }, 0],
    ["a frame title being edited", { editingFrame: "frame-1" }, 0],
    [
      "a drawing tool",
      { activeTool: { type: "rectangle" } as WhiteboardEscapeState["activeTool"] },
      0,
    ],
    ["a pop-up of the editor's own", {}, 1],
  ])("tells %s apart from nothing to cancel", (_name, change, openElements) => {
    const busy = whiteboardEscapeState({ ...idle, ...change }, openElements);
    expect(busy).not.toBe(whiteboardEscapeState(idle));
  });

  it("is the same when nothing changed, so that Escape goes to the viewer", () => {
    const selected = (ids: ReadonlyArray<string>) =>
      whiteboardEscapeState({
        ...idle,
        selectedElementIds: Object.fromEntries(ids.map((id) => [id, true as const])),
      });
    expect(selected(["a", "b"])).toBe(selected(["b", "a"]));
  });
});
