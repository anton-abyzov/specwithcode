// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { chatMarkdownClipboardPayload } from "../markdown-clipboard";
import { installConversationSelection } from "./conversationSelection";

let dispose: () => void;
let left: HTMLElement;
let right: HTMLElement;
let selection: Selection;

beforeEach(() => {
  document.body.innerHTML = `<aside>Sidebar</aside><div data-conversation-find-scope>Alpha</div><div data-conversation-find-scope>Bravo</div><input value="Composer"><footer>Popover</footer>`;
  left = document.querySelector("div")!;
  right = left.nextElementSibling as HTMLElement;
  selection = document.getSelection()!;
  dispose = installConversationSelection(document);
});

afterEach(() => {
  dispose();
  selection.removeAllRanges();
  document.body.replaceChildren();
});

it("clips a backwards drag before copy even when selectionchange is still queued", () => {
  right.dispatchEvent(new Event("pointerdown"));
  selection.setBaseAndExtent(right.firstChild!, 3, left.firstChild!, 1);
  right.dispatchEvent(new Event("copy", { bubbles: true }));
  expect(selection.anchorNode).toBe(right.firstChild);
  expect(selection.toString()).toBe("Bra");
  const payload = chatMarkdownClipboardPayload(selection)!;
  expect(payload.text).toBe("Bra");
  expect(payload.html).not.toContain("Alpha");
});

it("keeps the native anchor while dragging across a streaming sibling", () => {
  left.dispatchEvent(new Event("pointerdown"));
  selection.setBaseAndExtent(left.firstChild!, 2, right.firstChild!, 4);
  right.textContent = "Updated";
  document.dispatchEvent(new Event("selectionchange"));
  expect(selection.toString()).toBe("pha");
  expect(left.contains(selection.focusNode)).toBe(true);
});

it("bounds menu selection after a pane switch and forgets the pane on editor focus", () => {
  for (const pane of [left, right]) {
    pane.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    selection.selectAllChildren(document.body);
    document.dispatchEvent(new Event("selectionchange"));
    expect(selection.toString()).toBe(pane.textContent);
  }
  const input = document.querySelector("input")!;
  input.focus();
  const key = new KeyboardEvent("keydown", {
    key: "a",
    metaKey: true,
    bubbles: true,
    cancelable: true,
  });
  input.dispatchEvent(key);
  expect(key.defaultPrevented).toBe(false);
  selection.selectAllChildren(document.body);
  document.dispatchEvent(new Event("selectionchange"));
  expect(selection.toString()).toBe("");
});

it("uses the clicked pane when Chromium starts Select All in the first pane", () => {
  right.dispatchEvent(new Event("pointerdown"));
  selection.setBaseAndExtent(left.firstChild!, 0, document.body.lastChild!, 1);
  document.dispatchEvent(new Event("selectionchange"));
  expect(selection.toString()).toBe("Bravo");
});

it("preserves a triple-click on a heading ending at the next pane", () => {
  selection.setBaseAndExtent(document.body.firstChild!.firstChild!, 0, left.firstChild!, 0);
  document.dispatchEvent(new Event("selectionchange"));
  expect(selection.toString()).toBe("Sidebar");
  expect(left.contains(selection.focusNode)).toBe(false);
});

it.each(["hidden", "sheet"])("does not select a %s-covered pane", (mode) => {
  left.dispatchEvent(new Event("pointerdown"));
  if (mode === "hidden") left.hidden = true;
  else document.body.appendChild(document.createElement("div")).setAttribute("data-app-sheet", "");
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: "a", ctrlKey: true, cancelable: true }),
  );
  expect(selection.rangeCount).toBe(0);
});

it("extends Shift-click from the original pane even before selectionchange", () => {
  left.dispatchEvent(new MouseEvent("pointerdown"));
  selection.collapse(left.firstChild!, 2);
  left.dispatchEvent(new MouseEvent("pointerup"));
  right.dispatchEvent(new MouseEvent("pointerdown", { shiftKey: true }));
  selection.extend(right.firstChild!, 3);
  right.dispatchEvent(new Event("copy", { bubbles: true }));
  expect(chatMarkdownClipboardPayload(selection)?.text).toBe("pha");
  expect(selection.anchorNode).toBe(left.firstChild);
});

it("keeps an outside drag anchored when the pointer passes both panes", () => {
  const sidebar = document.body.firstChild!.firstChild!;
  sidebar.dispatchEvent(new MouseEvent("pointerdown"));
  selection.setBaseAndExtent(sidebar, 1, document.body.lastChild!, 1);
  document.dispatchEvent(new MouseEvent("pointerup"));
  expect(selection.toString()).toBe("idebar");
  selection.extend(sidebar, 4);
  expect(selection.toString()).toBe("ide");
});

it("recognizes native Select All when a trailing editor collapses the exposed range", () => {
  right.dispatchEvent(new Event("pointerdown"));
  selection.collapse(document.body.firstChild!.firstChild!, 0);
  const full = document.createRange();
  full.selectNodeContents(document.documentElement);
  Object.defineProperty(selection, "getComposedRanges", {
    configurable: true,
    value: () => [full],
  });
  try {
    document.dispatchEvent(new Event("selectionchange"));
    expect(selection.toString()).toBe("Bravo");
  } finally {
    Reflect.deleteProperty(selection, "getComposedRanges");
  }
});
