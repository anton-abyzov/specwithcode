// @vitest-environment jsdom

import type { EnvironmentId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  create: vi.fn(),
  openPath: vi.fn(),
  open: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => mocks.navigate,
  useLocation: ({ select }: { select: (location: object) => unknown }) => select({ search: {} }),
}));
vi.mock("../../../state/session", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useEnvironmentScopeAccess: () => "granted",
}));
vi.mock("./newWhiteboard", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useCreateWhiteboard: () => ({ create: mocks.create }),
}));
vi.mock("../../studio/shell/ProjectArtifactShelf", () => ({
  useArtifactOpener: () => ({ open: mocks.open, openPath: mocks.openPath, viewer: null }),
}));
vi.mock("../../ui/toast", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  toastManager: { add: mocks.toast },
}));

import { useWhiteboardDeepLink, type WhiteboardRequest } from "./quickWhiteboard";

let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.create.mockResolvedValue("new.excalidraw");
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const artifacts: [] = [];
function Page(props: {
  request: WhiteboardRequest;
  checkoutGone?: boolean;
  loaded?: boolean;
  ready?: boolean;
}) {
  useWhiteboardDeepLink({
    request: props.request,
    ready: props.ready ?? true,
    checkoutGone: props.checkoutGone ?? false,
    environmentId: "m1" as EnvironmentId,
    workspaceRoot: "/a",
    artifacts,
    loaded: props.loaded ?? true,
  });
  return null;
}
const show = (props: Parameters<typeof Page>[0]) =>
  act(async () => root.render(<Page {...props} />));

describe("a whiteboard request", () => {
  it("makes or opens a board once and leaves the URL", async () => {
    await show({ request: "new" });
    await show({ request: "new" });
    expect(mocks.create).toHaveBeenCalledTimes(1);
    await show({ request: null });
    await show({ request: "a.excalidraw", loaded: false });
    expect(mocks.openPath).not.toHaveBeenCalledWith("a.excalidraw", "a.excalidraw");
    await show({ request: "a.excalidraw" });
    expect(mocks.openPath).toHaveBeenCalledWith("a.excalidraw", "a.excalidraw");
    expect(mocks.navigate).toHaveBeenCalledTimes(2);
  });

  it("waits for the thread beside the page to settle", async () => {
    for (const request of ["new", "a.excalidraw"]) {
      await show({ request, ready: false });
      expect(mocks.navigate).not.toHaveBeenCalled();
      await show({ request });
      expect(mocks.navigate).toHaveBeenCalledTimes(1);
      mocks.navigate.mockReset();
      await show({ request: null });
    }
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.openPath).toHaveBeenCalledWith("a.excalidraw", "a.excalidraw");
  });

  it("naming a checkout that is gone touches no other copy", async () => {
    for (const request of ["new", "a.excalidraw"]) {
      await show({ request, checkoutGone: true });
      await show({ request: null });
    }
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.open).not.toHaveBeenCalled();
    expect(mocks.openPath).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledTimes(2);
    expect(mocks.navigate).toHaveBeenCalledTimes(2);
  });
});
