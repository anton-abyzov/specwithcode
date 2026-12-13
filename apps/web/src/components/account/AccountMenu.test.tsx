import { act, type ReactNode } from "react";
import { create, type ReactTestInstance } from "react-test-renderer";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  navigate: vi.fn(),
  setOpenMobile: vi.fn(),
  isMobile: false,
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => [] }));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => state.navigate }));
vi.mock("../../state/environments", () => ({
  usePrimaryEnvironment: () => ({ environmentId: "env-here", label: "M4" }),
  usePullRequestsSupported: () => false,
}));
vi.mock("../../state/server", () => ({ primaryServerKeybindingsAtom: {} }));
vi.mock("../../keybindings", () => ({ shortcutLabelForCommand: () => null }));
vi.mock("../pullRequest/pullRequestIcons", () => ({
  PullRequestGlyph: { pullRequest: () => null },
}));
vi.mock("../pullRequest/pullRequestListPreferences", () => ({
  readPullRequestListPreferences: () => ({}),
}));
vi.mock("../settings/AddDeviceDialog", () => ({
  AddDeviceDialog: (props: {
    open: boolean;
    environmentId: string | null;
    onShowFallback: (target: string) => void;
  }) => (
    <dialog
      data-add-device
      open={props.open}
      data-environment={props.environmentId ?? ""}
      onClose={() => props.onShowFallback("phone-connect")}
    />
  ),
}));
vi.mock("../ui/menu", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    Menu: Pass,
    MenuGroup: Pass,
    MenuGroupLabel: Pass,
    MenuPopup: Pass,
    MenuSeparator: () => null,
    MenuShortcut: Pass,
    MenuTrigger: () => null,
    MenuItem: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) => (
      <button type="button" onClick={onClick}>
        {children}
      </button>
    ),
  };
});
vi.mock("../ui/sidebar", () => ({
  SidebarMenuButton: ({ children }: { children?: ReactNode }) => <>{children}</>,
  SidebarMenuItem: ({ children }: { children?: ReactNode }) => <>{children}</>,
  useSidebar: () => ({ isMobile: state.isMobile, setOpenMobile: state.setOpenMobile }),
}));
vi.mock("../ui/tooltip", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return { Tooltip: Pass, TooltipPopup: () => null, TooltipTrigger: Pass };
});

import { AccountMenu } from "./AccountMenu";

function textOf(node: ReactTestInstance | string): string {
  return typeof node === "string" ? node : node.children.map(textOf).join("");
}
async function mount(element: React.ReactElement) {
  let renderer: ReturnType<typeof create> | null = null;
  await act(async () => {
    renderer = create(element);
  });
  return renderer!;
}
const item = (renderer: ReturnType<typeof create>, label: string) =>
  renderer.root.findAllByType("button").find((button) => textOf(button) === label)!;

// The add dialog loads on first open; loaded once here, it opens within the click's act().
beforeAll(async () => {
  await import("../settings/AddDeviceDialog");
});
beforeEach(() => {
  state.navigate.mockReset();
  state.setOpenMobile.mockReset();
  state.isMobile = false;
});

describe("the account menu's way to add a device or a machine", () => {
  it("opens the add dialog in place instead of jumping to Settings > Machines", async () => {
    const renderer = await mount(<AccountMenu compact={false} connect={null} />);
    const dialog = () => renderer.root.find((node) => node.props["data-add-device"] === true);
    // Its code loads on the first open, so nothing is mounted before it.
    expect(renderer.root.findAll((node) => node.props["data-add-device"] === true)).toHaveLength(0);
    await act(async () => item(renderer, "Add a device or machine").props.onClick());
    expect(dialog().props.open).toBe(true);
    expect(dialog().props["data-environment"]).toBe("env-here");
    expect(state.navigate).not.toHaveBeenCalled();
    expect(state.setOpenMobile).not.toHaveBeenCalled();
  });

  it("sends a fallback to its place in Settings > Machines", async () => {
    const renderer = await mount(<AccountMenu compact={false} connect={null} />);
    await act(async () => item(renderer, "Add a device or machine").props.onClick());
    const dialog = renderer.root.find((node) => node.props["data-add-device"] === true);
    await act(async () => dialog.props.onClose());
    expect(state.navigate).toHaveBeenCalledExactlyOnceWith({
      to: "/settings/machines",
      hash: "phone-connect",
    });
  });
});
