import { act } from "react";
import { type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { macAppsRowState } from "./MacAppsRow";

const off = { screenRecording: false, accessibility: false };
const both = { screenRecording: true, accessibility: true };

describe("macAppsRowState", () => {
  it.each([
    ["both allowed", both, null, false, "allowed", null],
    ["neither", off, null, false, "not-allowed", null],
    [
      "Accessibility missing",
      { screenRecording: true, accessibility: false },
      null,
      false,
      "partly",
      "Accessibility",
    ],
    [
      "Screen Recording missing",
      { screenRecording: false, accessibility: true },
      null,
      false,
      "partly",
      "Screen Recording",
    ],
    ["Screen Recording asked for, still off", off, null, true, "needs-reopening", null],
    ["a failed check", both, "Could not check permissions.", false, "could-not-check", null],
  ] as const)("%s", (_name, status, error, screenRecordingRequested, kind, missing) => {
    expect(macAppsRowState({ status, error, screenRecordingRequested })).toEqual({ kind, missing });
  });
});

let renderer: ReactTestRenderer;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(async () => {
  await act(() => renderer?.unmount());
  vi.unstubAllGlobals();
});

type TextNode = string | { readonly children: readonly TextNode[] };
const textOf = (node: TextNode): string =>
  typeof node === "string" ? node : node.children.map(textOf).join("");
