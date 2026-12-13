// @vitest-environment jsdom

import { EnvironmentId, type AuthEnvironmentScope } from "@specweave-studio/contracts";
import { act, type ComponentProps, type ReactNode } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("../hooks/useTheme", () => ({ useTheme: () => ({ resolvedTheme: "dark" }) }));
vi.mock("../hooks/useSettings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../hooks/useSettings")>();
  const settings = actual.getClientSettings();
  return {
    ...actual,
    useClientSettings: (select?: (value: typeof settings) => unknown) =>
      select ? select(settings) : settings,
  };
});
vi.mock("./ui/tooltip", async () => {
  const { cloneElement, isValidElement } = await import("react");
  return {
    Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
    TooltipTrigger({
      render,
      children,
    }: ComponentProps<typeof import("./ui/tooltip").TooltipTrigger>) {
      if (!isValidElement(render)) return <>{children}</>;
      return children === undefined ? render : cloneElement(render, undefined, children);
    },
    TooltipPopup: () => null,
  };
});
vi.mock("../state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => vi.fn() }));
vi.mock("../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../state/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/session")>();
  const { AuthStandardClientScopes } = await import("@specweave-studio/contracts");
  const grantedScopes = new Set<AuthEnvironmentScope>(AuthStandardClientScopes);
  const hasScope = (environmentId: EnvironmentId | null, scope: AuthEnvironmentScope) =>
    environmentId !== null && grantedScopes.has(scope);
  return {
    ...actual,
    useEnvironmentScope: hasScope,
    readEnvironmentScope: hasScope,
    usePreparedConnection: () => ({ _tag: "Loading" }),
  };
});
vi.mock("../state/entities", () => ({
  readThreadShell: () => null,
  useProjects: () => [],
  useServerConfigs: () => new Map(),
}));

let remoteOpenMode: "local-exec" | "remote" = "local-exec";
vi.mock("../remoteOpen", () => ({
  useRemoteOpenResolution: (environmentId: EnvironmentId | null) => ({
    state: {
      mode: environmentId === EnvironmentId.make("env-remote") ? "remote" : remoteOpenMode,
    },
    isResolved: true,
  }),
}));
vi.mock("../editorPreferences", () => ({
  useOpenInPreferredEditor: () => vi.fn(),
  usePreferredEditor: () => [null, vi.fn()],
}));

const openSystemSettingsMock = vi.fn().mockResolvedValue(undefined);
let localApiEnabled = true;
vi.mock("../localApi", () => ({
  readLocalApi: () =>
    localApiEnabled
      ? {
          shell: {
            openExternal: vi.fn(),
            openSystemSettings: openSystemSettingsMock,
          },
        }
      : undefined,
}));

let mockIsElectron = true;
vi.mock("../env", () => ({
  get isElectron() {
    return mockIsElectron;
  },
}));

vi.mock("../lib/utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/utils")>();
  return {
    ...actual,
    isMacPlatform: () => true,
  };
});

import ChatMarkdown from "./ChatMarkdown";

afterEach(() => {
  openSystemSettingsMock.mockClear();
  remoteOpenMode = "local-exec";
  localApiEnabled = true;
  mockIsElectron = true;
});

describe("ChatMarkdown allowlisted macOS System Settings deep links", () => {
  it("renders an interactive button that opens System Settings on local macOS desktop", () => {
    let renderer: ReactTestRenderer | null = null;
    act(() => {
      renderer = create(
        <ChatMarkdown
          text="Open [Sharing](x-apple.systempreferences:com.apple.Sharing-Settings.extension)."
          cwd="/Users/anton/project"
          environmentId={EnvironmentId.make("env-local")}
        />,
      );
    });

    const buttons = renderer!.root.findAllByProps({
      "data-system-settings-pane": "sharing",
    });
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.type).toBe("button");

    act(() => {
      buttons[0]!.props.onClick({
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
    });
    expect(openSystemSettingsMock).toHaveBeenCalledTimes(1);
    expect(openSystemSettingsMock).toHaveBeenCalledWith("sharing");
    renderer!.unmount();
  });

  it("renders a non-clickable machine-aware badge when viewing a remote thread", () => {
    remoteOpenMode = "remote";
    let renderer: ReactTestRenderer | null = null;
    act(() => {
      renderer = create(
        <ChatMarkdown
          text="Open [Sharing](x-apple.systempreferences:com.apple.Sharing-Settings.extension)."
          cwd="/Users/anton/project"
          environmentId={EnvironmentId.make("env-remote")}
        />,
      );
    });

    const badges = renderer!.root.findAllByProps({
      "data-system-settings-pane": "sharing",
    });
    expect(badges).toHaveLength(1);
    expect(badges[0]!.type).toBe("span");
    expect(openSystemSettingsMock).not.toHaveBeenCalled();
    renderer!.unmount();
  });

  it("strips non-allowlisted x-apple.systempreferences URLs", () => {
    let renderer: ReactTestRenderer | null = null;
    act(() => {
      renderer = create(
        <ChatMarkdown
          text="Do not open [Unknown](x-apple.systempreferences:com.apple.Security-Settings.extension)."
          cwd="/Users/anton/project"
          environmentId={EnvironmentId.make("env-local")}
        />,
      );
    });

    const buttons = renderer!.root.findAll(
      (node) => typeof node.props["data-system-settings-pane"] === "string",
    );
    expect(buttons).toHaveLength(0);
    const anchors = renderer!.root.findAllByType("a");
    for (const anchor of anchors) {
      expect(String(anchor.props.href ?? "")).not.toContain("x-apple.systempreferences");
    }
    renderer!.unmount();
  });

  it("keeps local file links clickable while rendering peer System Settings links as inert badges", () => {
    let renderer: ReactTestRenderer | null = null;
    act(() => {
      renderer = create(
        <ChatMarkdown
          text="Read [checklist.txt](/Users/anton/project/docs/checklist.txt) and open [Sharing](x-apple.systempreferences:com.apple.Sharing-Settings.extension)."
          cwd="/Users/anton/project"
          environmentId={EnvironmentId.make("env-local")}
          systemSettingsEnvironmentId={EnvironmentId.make("env-remote")}
        />,
      );
    });

    const badges = renderer!.root.findAllByProps({
      "data-system-settings-pane": "sharing",
    });
    expect(badges).toHaveLength(1);
    expect(badges[0]!.type).toBe("span");

    const fileAnchors = renderer!.root
      .findAllByType("a")
      .filter((anchor) => String(anchor.props.href ?? "").includes("checklist.txt"));
    expect(fileAnchors).toHaveLength(1);
    renderer!.unmount();
  });
});
