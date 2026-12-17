import { expect, it } from "vite-plus/test";
import { shortcutParts } from "./HandsKeyboard";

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
