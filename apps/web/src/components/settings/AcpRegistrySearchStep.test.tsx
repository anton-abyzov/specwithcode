import type { ReactElement } from "react";
import {
  EnvironmentId,
  ProviderDriverKind,
  type AcpRegistrySearchAgent,
} from "@specweave-studio/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { visitElements } from "../../test/reactElementTree";
import { reactHookHarness as hooks } from "../../test/reactHookHarness";

const atoms = vi.hoisted(() => ({
  search: Symbol("acp-search"),
  prepare: Symbol("acp-prepare"),
}));

const state = vi.hoisted(() => ({
  result: null as { readonly agents: ReadonlyArray<AcpRegistrySearchAgent> } | null,
  error: null as string | null,
  isPending: false,
  canManage: true,
  refresh: vi.fn(),
  search: vi.fn(() => atoms.search),
  prepare: vi.fn(),
}));

const lifecycle = vi.hoisted(() => ({
  cleanups: [] as Array<() => void>,
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return {
    ...actual,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
    useEffect: (effect: () => void | (() => void)) => {
      const cleanup = effect();
      if (cleanup) lifecycle.cleanups.push(cleanup);
    },
    useRef: reactHookHarness.useRef,
    useLayoutEffect: (effect: () => void | (() => void)) => {
      const cleanup = effect();
      if (cleanup) lifecycle.cleanups.push(cleanup);
    },
    useState: reactHookHarness.useState,
  };
});

vi.mock("react/compiler-runtime", async () => {
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return { c: reactHookHarness.useMemoCache };
});

vi.mock("../../state/server", () => ({
  serverEnvironment: {
    searchAcpRegistry: state.search,
    prepareAcpRegistryAgent: atoms.prepare,
  },
}));

vi.mock("../../state/session", () => ({
  useEnvironmentScope: () => state.canManage,
  readEnvironmentScope: () => state.canManage,
}));

vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({
    data: state.result,
    error: state.error,
    isPending: state.isPending,
    refresh: state.refresh,
  }),
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => state.prepare,
}));

vi.mock("@specweave-studio/client-runtime/state/runtime", () => ({
  isAtomCommandInterrupted: () => false,
  squashAtomCommandFailure: () => new Error("Prepare failed."),
}));

import { AcpRegistrySearchStep } from "./AcpRegistrySearchStep";
import { FeaturedAcpProviders } from "./FeaturedAcpProviders";

const environmentId = EnvironmentId.make("remote-device");
const gemini: AcpRegistrySearchAgent = {
  id: "gemini",
  name: "Gemini CLI",
  version: "1.2.3",
  description: "Google's agent",
  authors: ["Google <gemini-cli@google.com>", "Contributor"],
  license: "Apache-2.0",
  website: "https://example.com/docs",
  repository: "https://example.com/source",
  icon: "https://example.com/icon.png",
  distribution: "npx",
  integrity: "registry",
};

function render(options?: {
  readonly configured?: boolean;
  readonly onPrepared?: (agent: AcpRegistrySearchAgent) => void;
}): ReactElement<Record<string, unknown>> {
  hooks.beginRender();
  return AcpRegistrySearchStep({
    environmentId,
    providerInstances: options?.configured
      ? {
          acpRegistry_gemini: {
            driver: ProviderDriverKind.make("acpRegistry"),
            config: { agentId: "gemini" },
          },
        }
      : {},
    onPrepared: options?.onPrepared ?? vi.fn(),
    onManualConfiguration: vi.fn(),
  }) as ReactElement<Record<string, unknown>>;
}

function renderSearch(options?: Parameters<typeof render>[0]) {
  const initial = render(options);
  const input = findByAriaLabel(initial, "Search ACP Registry");
  (input.props.onChange as (event: { currentTarget: { value: string } }) => void)({
    currentTarget: { value: "Gemini" },
  });
  vi.advanceTimersByTime(300);
  return render(options);
}

function findByAriaLabel(
  tree: ReactElement<Record<string, unknown>>,
  label: string,
): ReactElement<Record<string, unknown>> {
  const found = visitElements(tree, (element) => element.props["aria-label"] === label);
  expect(found).not.toBeNull();
  return found!;
}

describe("AcpRegistrySearchStep", () => {
  beforeEach(() => {
    state.canManage = true;
    vi.useFakeTimers();
    hooks.reset();
    state.result = null;
    state.error = null;
    state.isPending = false;
    state.refresh.mockReset();
    state.search.mockClear();
    state.prepare.mockReset().mockResolvedValue({
      _tag: "Success",
      value: { agentId: "gemini", version: "1.2.3", distribution: "npx", prepared: true },
    });
    lifecycle.cleanups = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
  });
  afterEach(() => {
    for (const cleanup of lifecycle.cleanups) cleanup();
    vi.useRealTimers();
  });

  it("prepares a result before handing it back to the wizard", async () => {
    state.prepare.mockResolvedValueOnce({
      _tag: "Success",
      value: { agentId: "gemini", version: "2.0.0", distribution: "binary", prepared: true },
    });
    state.result = { agents: [gemini] };
    const onPrepared = vi.fn();
    const tree = renderSearch({ onPrepared });

    const add = findByAriaLabel(tree, "Add Gemini CLI");
    (add.props.onClick as (() => void) | undefined)?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(state.prepare).toHaveBeenCalledWith({
      environmentId,
      input: { agentId: "gemini" },
    });
    expect(onPrepared).toHaveBeenCalledWith({
      ...gemini,
      version: "2.0.0",
      distribution: "binary",
    });
  });

  it("rechecks the grant before preparing an agent", async () => {
    state.result = { agents: [gemini] };
    const onPrepared = vi.fn();
    const add = findByAriaLabel(renderSearch({ onPrepared }), "Add Gemini CLI");
    state.canManage = false;
    await (add.props.onClick as () => void)();
    expect(state.prepare).not.toHaveBeenCalled();
    expect(onPrepared).not.toHaveBeenCalled();
  });

  it("prevents duplicate installs before the next render", async () => {
    let resolvePrepare!: (value: { readonly _tag: "Success"; readonly value: unknown }) => void;
    state.prepare.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePrepare = resolve;
        }),
    );
    state.result = { agents: [gemini] };
    const onPrepared = vi.fn();
    const add = findByAriaLabel(renderSearch({ onPrepared }), "Add Gemini CLI");
    (add.props.onClick as () => void)();
    (add.props.onClick as () => void)();
    expect(state.prepare).toHaveBeenCalledOnce();
    resolvePrepare({
      _tag: "Success",
      value: { agentId: gemini.id, version: gemini.version, distribution: gemini.distribution },
    });
    await Promise.resolve();
    expect(onPrepared).toHaveBeenCalledOnce();
  });

  it("shares one preparation lock between featured and search results", async () => {
    let resolvePrepare!: (value: { readonly _tag: "Success"; readonly value: unknown }) => void;
    state.prepare.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePrepare = resolve;
        }),
    );
    const featuredAgent = { ...gemini, id: "github-copilot-cli", name: "GitHub Copilot" };
    state.result = { agents: [gemini] };
    const onPrepared = vi.fn();
    const tree = renderSearch({ onPrepared });
    const featured = visitElements(tree, (element) => element.type === FeaturedAcpProviders)!;
    expect(
      visitElements(tree, (element) => element.props["aria-label"] === "Add GitHub Copilot"),
    ).toBeNull();
    (featured.props.onPrepare as (agent: AcpRegistrySearchAgent) => void)(featuredAgent);
    (findByAriaLabel(tree, "Add Gemini CLI").props.onClick as () => void)();
    expect(state.prepare).toHaveBeenCalledOnce();
    expect(state.prepare).toHaveBeenCalledWith({
      environmentId,
      input: { agentId: featuredAgent.id },
    });
    resolvePrepare({
      _tag: "Success",
      value: { agentId: featuredAgent.id, version: "2.0.0", distribution: "binary" },
    });
    await Promise.resolve();
    expect(onPrepared).toHaveBeenCalledWith({
      ...featuredAgent,
      version: "2.0.0",
      distribution: "binary",
    });
  });


});
