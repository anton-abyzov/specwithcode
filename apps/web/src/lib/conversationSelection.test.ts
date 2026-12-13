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
  selection.setBaseAndExtent(right.firstChild!, 3, left.firstChild!, 1);
  right.dispatchEvent(new Event("copy", { bubbles: true }));
  expect(selection.anchorNode).toBe(right.firstChild);
  expect(selection.toString()).toBe("Bra");
  const payload = chatMarkdownClipboardPayload(selection)!;
  expect(payload.text).toBe("Bra");
  expect(payload.html).not.toContain("Alpha");
});

it("keeps the native anchor while dragging across a streaming sibling", () => {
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
