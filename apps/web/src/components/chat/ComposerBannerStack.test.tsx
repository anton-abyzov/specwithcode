import { cloneElement, type ReactElement, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { ComposerBannerStack } from "./ComposerBannerStack";

vi.mock("../ui/popover", () => ({
  Popover: "popover",
  PopoverTrigger: ({ render, children }: { render: ReactElement; children: ReactNode }) =>
    cloneElement(render, {}, children),
  PopoverPopup: "popup",
}));
vi.mock("../ui/button", () => ({ Button: "button" }));
vi.mock("../ui/scroll-area", () => ({ ScrollArea: "div" }));

let renderer: ReactTestRenderer;
afterEach(async () => {
  if (renderer) await act(() => renderer.unmount());
  vi.unstubAllGlobals();
});

const notice = (
  id: string,
  variant: "default" | "error" | "info" | "warning",
  priority?: "urgent" | "activity" | "notice",
) => ({
  id,
  variant,
  ...(priority ? { priority } : {}),
  icon: null,
  title: id,
  onDismiss: () => {},
});

const surfaces = () =>
  renderer.root.findAll(
    (node) => typeof node.type === "string" && node.props["data-composer-banner-surface"],
  );
const titles = () =>
  surfaces()
    .filter((node) => node.props["data-composer-banner-surface"] === "floating")
    .map(
      (node) =>
        node.findAll(
          (child) => child.type === "span" && child.props.className?.includes("font-medium"),
        )[0]?.props.children,
    );

it("orders an account change or limit, then errors, warnings, running work and the rest", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await act(() => {
    renderer = create(
      <ComposerBannerStack
        items={[
          notice("info", "info"),
          notice("watcher", "default", "activity"),
          notice("warning", "warning"),
          notice("error", "error"),
          notice("account", "info", "urgent"),
        ]}
      />,
    );
  });
  const toggle = renderer.root.findByProps({ "aria-expanded": false });
  expect(toggle.props.children[1]).toBe("3 more notices");
  await act(() => toggle.props.onClick());
  expect(titles()).toEqual(["account", "error", "warning", "watcher", "info"]);
});

