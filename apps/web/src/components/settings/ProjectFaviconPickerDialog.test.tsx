import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { reactHookHarness as hooks } from "../../test/reactHookHarness";

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return {
    ...actual,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
    useMemo: reactHookHarness.useMemo,
    useState: reactHookHarness.useState,
  };
});

vi.mock("react/compiler-runtime", async () => {
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return { c: reactHookHarness.useMemoCache };
});

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => ({}),
}));

vi.mock("~/state/server", () => ({
  primaryServerKeybindingsAtom: Symbol("keybindings"),
}));

vi.mock("~/hooks/useTheme", () => ({
  useTheme: () => ({ resolvedTheme: "dark" }),
}));

vi.mock("../files/projectFilesQueryState", () => ({
  useProjectFilePickerQuery: () => ({
    entries: [],
    error: null,
    isPending: false,
    matchedQuery: "",
  }),
}));

vi.mock("../ui/toast", () => ({
  toastManager: { add: vi.fn() },
}));

import { canPickExternalProjectFavicon } from "./ProjectFaviconPickerDialog";

describe("ProjectFaviconPickerDialog", () => {
  beforeEach(() => {
    hooks.reset();
    vi.stubGlobal("navigator", { platform: "MacIntel" });
  });

  it("hides the native picker for WSL project paths", () => {
    expect(canPickExternalProjectFavicon("/home/me/project", "Win32")).toBe(false);
    expect(canPickExternalProjectFavicon("C:\\Users\\me\\project", "Win32")).toBe(true);
  });

});
