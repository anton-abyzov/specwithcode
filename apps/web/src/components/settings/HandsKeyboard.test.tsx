import { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { HandsKeyboard, shortcutParts } from "./HandsKeyboard";

vi.mock("../../i18n", () => ({
  useTx: () => (s: string, values: Record<string, string>) =>
    s.replace(/\{(\w+)\}/g, (_, name) => values?.[name] ?? ""),
}));

let tree: ReactTestRenderer | undefined;
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  vi.unstubAllGlobals();
});

function mount(shortcut = "Control+Alt+H") {
  const win = new EventTarget();
  const suppress = vi.fn(async (_on: boolean) => {});
  Object.assign(win, { desktopBridge: { setSnapShotShortcutSuppressed: suppress } });
  vi.stubGlobal("window", win);
  const doc = Object.assign(new EventTarget(), {
    hasFocus: () => true,
    visibilityState: "visible" as DocumentVisibilityState,
  });
  vi.stubGlobal("document", doc);
  act(() => {
    tree = create(<HandsKeyboard shortcut={shortcut} />);
  });
  const key = (type: "keydown" | "keyup", code: string) =>
    act(() => {
      // Only the physical position is given: the page never needs the typed character.
      win.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
    });
  const lit = (code: string) =>
    tree!.root.findAll((n) => n.props["data-code"] === code && typeof n.type === "string")[0]!
      .props["data-down"] === true;
  const marked = (code: string) =>
    tree!.root.findAll((n) => n.props["data-code"] === code && typeof n.type === "string")[0]!
      .props["data-target"] === true;
  const text = () => JSON.stringify(tree!.toJSON());
  return { win, doc, suppress, key, lit, marked, text };
}

it("names each part of a chord by its physical keys, either side", () => {
  expect(shortcutParts("Control+Alt+H")).toEqual([
    { label: "Control", codes: ["ControlLeft", "ControlRight"] },
    { label: "Option", codes: ["AltLeft", "AltRight"] },
    { label: "H", codes: ["KeyH"] },
  ]);
  expect(shortcutParts("CmdOrCtrl+Shift+Space").map((part) => part.label)).toEqual([
    "Command",
    "Shift",
    "Space",
  ]);
});

it("marks the shortcut in place, lights held keys and shows success for the whole chord", () => {
  const { key, lit, marked, text } = mount();
  expect(marked("ControlLeft")).toBe(true);
  expect(marked("AltRight")).toBe(true);
  expect(marked("KeyH")).toBe(true);
  expect(marked("KeyJ")).toBe(false);
  key("keydown", "KeyQ");
  expect(lit("KeyQ")).toBe(true);
  key("keyup", "KeyQ");
  key("keydown", "ControlLeft");
  key("keydown", "AltRight");
  expect(text()).toContain("Holding Control + Option. Now add H.");
  key("keydown", "KeyH");
  expect(text()).toContain("Your shortcut works.");
  key("keyup", "KeyH");
  expect(text()).toContain("Your shortcut works.");
});

it("lets keys go on blur and on Command up, and gives the app's shortcuts back when it closes", () => {
  const { win, suppress, key, lit } = mount("Command+Shift+K");
  expect(suppress).toHaveBeenLastCalledWith(true);
  key("keydown", "MetaLeft");
  key("keydown", "KeyK");
  key("keyup", "MetaLeft");
  // macOS sends no key up for K while Command is held.
  expect(lit("KeyK")).toBe(false);
  key("keydown", "ShiftLeft");
  act(() => {
    win.dispatchEvent(new Event("blur"));
  });
  expect(lit("ShiftLeft")).toBe(false);
  expect(suppress).toHaveBeenLastCalledWith(false);
  act(() => {
    win.dispatchEvent(new Event("focus"));
  });
  expect(suppress).toHaveBeenLastCalledWith(true);
  act(() => tree!.unmount());
  tree = undefined;
  expect(suppress).toHaveBeenLastCalledWith(false);
});

it("gives the app's shortcuts back when the page hides, and takes them again when it shows", () => {
  const { doc, suppress } = mount();
  expect(suppress).toHaveBeenLastCalledWith(true);
  act(() => {
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
  });
  // A hidden page gets no blur on every platform; the shortcuts must not stay let go.
  expect(suppress).toHaveBeenLastCalledWith(false);
  act(() => {
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
  });
  expect(suppress).toHaveBeenLastCalledWith(true);
  expect(suppress).toHaveBeenCalledTimes(3);
});
