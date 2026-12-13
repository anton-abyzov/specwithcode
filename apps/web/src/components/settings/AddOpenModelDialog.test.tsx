import { EnvironmentId } from "@specweave-studio/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { visitElements } from "../../test/reactElementTree";
import { reactHookHarness as hooks } from "../../test/reactHookHarness";

const actions = vi.hoisted(() => ({
  toast: vi.fn(),
  canManageProviders: true,
  listOpenModels: vi.fn(),
}));

const settingsHooks = vi.hoisted(() => ({
  read: vi.fn(() => ({ providerInstances: {} as Record<string, unknown> })),
  mutate: vi.fn(),
  useMutation: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return {
    ...actual,
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
    useEffect: () => undefined,
    useMemo: reactHookHarness.useMemo,
    useRef: reactHookHarness.useRef,
    useState: reactHookHarness.useState,
  };
});

vi.mock("react/compiler-runtime", async () => {
  const { reactHookHarness } = await import("../../test/reactHookHarness");
  return { c: reactHookHarness.useMemoCache };
});

vi.mock("@specweave-studio/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@specweave-studio/client-runtime/state/runtime")>()),
  squashAtomCommandFailure: () => new Error("The settings update failed."),
}));

vi.mock("../../hooks/useSettings", () => ({
  useEnvironmentSettings: settingsHooks.read,
  usePersistEnvironmentProviderInstanceMutation: settingsHooks.useMutation,
}));

vi.mock("../../state/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../state/session")>();
  const hasScope = (environmentId: EnvironmentId, scope: string) =>
    environmentId === "remote-device" && scope === "providers:manage" && actions.canManageProviders;
  return { ...actual, useEnvironmentScope: hasScope, readEnvironmentScope: hasScope };
});

vi.mock("../ui/toast", () => ({ toastManager: { add: actions.toast } }));

vi.mock("../../state/server", () => ({ serverEnvironment: { listOpenModels: "listOpenModels" } }));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => {
    if (command !== "listOpenModels") throw new Error("Unexpected command");
    return actions.listOpenModels;
  },
}));

import { AddOpenModelDialog } from "./AddOpenModelDialog";

const remoteEnvironmentId = EnvironmentId.make("remote-device");

function render(onOpenChange = vi.fn(), onCreated = vi.fn()) {
  hooks.beginRender();
  return AddOpenModelDialog({
    open: true,
    environmentId: remoteEnvironmentId,
    onOpenChange,
    onCreated,
  });
}

type Tree = ReturnType<typeof render>;

function find(tree: Tree, accept: (props: Record<string, unknown>) => boolean) {
  return visitElements(tree, (element) => accept(element.props));
}

function tile(tree: Tree, presetId: string) {
  const element = find(tree, (props) => props["data-open-model-preset"] === presetId);
  if (!element) throw new Error(`Missing tile: ${presetId}`);
  return element;
}

function input(tree: Tree, id: string) {
  return find(tree, (props) => props.id === id);
}

function type(tree: Tree, id: string, value: string) {
  const element = input(tree, id);
  if (!element) throw new Error(`Missing input: ${id}`);
  (element.props.onChange as (event: { target: { value: string } }) => void)({
    target: { value },
  });
}

function addButton(tree: Tree) {
  const element = find(
    tree,
    (props) => props.children === "Add model" && typeof props.onClick === "function",
  );
  if (!element) throw new Error("Missing Add model button");
  return element;
}

type SelectorProps = {
  readonly models: ReadonlyArray<{ readonly id: string }>;
  readonly selected: ReadonlyArray<string>;
  readonly onChange: (selected: ReadonlyArray<string>) => void;
};

function selector(tree: Tree): SelectorProps {
  const element = find(
    tree,
    (props) => Array.isArray(props.selected) && typeof props.onChange === "function",
  );
  if (!element) throw new Error("Missing model selector");
  return element.props as unknown as SelectorProps;
}

function keyAlert(tree: Tree) {
  return find(tree, (props) => props.role === "alert" && props.id === "open-model-key-error");
}

function listed(
  ids: ReadonlyArray<string>,
  keyStatus: "valid" | "invalid" | "unverified" = "valid",
) {
  return {
    _tag: "Success",
    value: { source: "live", keyStatus, models: ids.map((id) => ({ id })) },
  } as const;
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function envValue(payload: { instance: { environment: Array<{ name: string; value: string }> } }) {
  return (name: string) => payload.instance.environment.find((row) => row.name === name)?.value;
}

describe("AddOpenModelDialog", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    hooks.reset();
    actions.canManageProviders = true;
    actions.toast.mockReset();
    actions.listOpenModels.mockReset().mockResolvedValue(listed([]));
    settingsHooks.read.mockReset().mockReturnValue({ providerInstances: {} });
    settingsHooks.mutate.mockReset().mockResolvedValue({ _tag: "Success", value: {} });
    settingsHooks.useMutation.mockReset().mockReturnValue(settingsHooks.mutate);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("pre-selects a fixed-id vendor's model and saves the chosen default in every main slot", async () => {
    const onOpenChange = vi.fn();
    const onCreated = vi.fn();
    actions.listOpenModels.mockResolvedValue(listed(["deepseek-flash", "deepseek-v4-pro"]));
    let tree = render(onOpenChange, onCreated);
    (tile(tree, "deepseek").props.onClick as () => void)();
    tree = render(onOpenChange, onCreated);
    expect(input(tree, "open-model-key")?.props.type).toBe("password");
    expect(input(tree, "open-model-address")).toBeNull();
    expect(selector(tree).selected).toEqual(["deepseek-flash"]);
    expect(addButton(tree).props.disabled).toBe(true);
    expect(actions.listOpenModels).not.toHaveBeenCalled();

    type(tree, "open-model-key", "sk-test-deepseek");
    await vi.advanceTimersByTimeAsync(600);
    await flush();
    expect(actions.listOpenModels).toHaveBeenCalledWith({
      environmentId: remoteEnvironmentId,
      input: { presetId: "deepseek", key: "sk-test-deepseek" },
    });
    tree = render(onOpenChange, onCreated);
    const { onChange } = selector(tree);
    onChange(["deepseek-flash", "deepseek-v4-pro"]);
    tree = render(onOpenChange, onCreated);
    onChange(["deepseek-v4-pro", "deepseek-flash"]);
    tree = render(onOpenChange, onCreated);
    expect(addButton(tree).props.disabled).toBe(false);
    (addButton(tree).props.onClick as () => void)();
    await flush();

    const payload = settingsHooks.mutate.mock.calls[0]![0];
    expect(payload).toMatchObject({
      operation: "create",
      instanceId: "claudeAgent_deepseek",
      instance: {
        driver: "claudeAgent",
        displayName: "DeepSeek",
        config: { customModels: ["deepseek-v4-pro", "deepseek-flash"] },
      },
    });
    const value = envValue(payload);
    expect(value("ANTHROPIC_DEFAULT_OPUS_MODEL")).toBe("deepseek-v4-pro");
    expect(value("ANTHROPIC_DEFAULT_SONNET_MODEL")).toBe("deepseek-v4-pro");
    expect(value("ANTHROPIC_DEFAULT_HAIKU_MODEL")).toBe("deepseek-flash");
    expect(payload.instance.environment).toContainEqual({
      name: "ANTHROPIC_AUTH_TOKEN",
      value: "sk-test-deepseek",
      sensitive: true,
    });
    expect(onCreated).toHaveBeenCalledWith("claudeAgent_deepseek");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("lists OpenRouter without a key and saves the checked models, first as default", async () => {
    actions.listOpenModels.mockResolvedValue(
      listed(["other/model", "z-ai/glm-5.4", "qwen/qwen3.5-coder"], "unverified"),
    );
    let tree = render();
    (tile(tree, "openrouter").props.onClick as () => void)();
    await flush();
    expect(actions.listOpenModels).toHaveBeenCalledWith({
      environmentId: remoteEnvironmentId,
      input: { presetId: "openrouter" },
    });
    tree = render();
    expect(selector(tree).selected).toEqual(["z-ai/glm-5.4"]);
    selector(tree).onChange(["z-ai/glm-5.4", "qwen/qwen3.5-coder"]);
    tree = render();
    expect(addButton(tree).props.disabled).toBe(true);

    actions.listOpenModels.mockResolvedValue(listed(["other/model", "z-ai/glm-5.4"]));
    type(tree, "open-model-key", "sk-or-v1-test");
    await vi.advanceTimersByTimeAsync(600);
    await flush();
    tree = render();
    // The person's own choice survives the second list.
    expect(selector(tree).selected).toEqual(["z-ai/glm-5.4", "qwen/qwen3.5-coder"]);
    (addButton(tree).props.onClick as () => void)();
    await flush();
    const payload = settingsHooks.mutate.mock.calls[0]![0];
    expect(payload.instanceId).toBe("claudeAgent_openrouter");
    expect(payload.instance.config).toEqual({
      customModels: ["z-ai/glm-5.4", "qwen/qwen3.5-coder"],
    });
    expect(envValue(payload)("ANTHROPIC_DEFAULT_OPUS_MODEL")).toBe("z-ai/glm-5.4");
  });

  it("disables Add model and says so when the vendor refuses the key", async () => {
    actions.listOpenModels.mockResolvedValue(listed(["kimi-k3"], "invalid"));
    let tree = render();
    (tile(tree, "kimi").props.onClick as () => void)();
    tree = render();
    expect(keyAlert(tree)).toBeNull();
    type(tree, "open-model-key", "sk-wrong-key");
    await vi.advanceTimersByTimeAsync(600);
    await flush();
    tree = render();
    expect(keyAlert(tree)).not.toBeNull();
    expect(addButton(tree).props.disabled).toBe(true);

    // Editing the key clears the refusal.
    type(tree, "open-model-key", "sk-other-key");
    tree = render();
    expect(keyAlert(tree)).toBeNull();
    expect(addButton(tree).props.disabled).toBe(false);
  });

  it("ignores a list reply that arrives after a newer request", async () => {
    let answerFirst: (value: unknown) => void = () => undefined;
    actions.listOpenModels
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce(listed(["kimi-k3"]));
    let tree = render();
    (tile(tree, "kimi").props.onClick as () => void)();
    tree = render();
    type(tree, "open-model-key", "sk-first-key");
    await vi.advanceTimersByTimeAsync(600);
    tree = render();
    type(tree, "open-model-key", "sk-second-key");
    await vi.advanceTimersByTimeAsync(600);
    await flush();
    answerFirst(listed(["kimi-k3"], "invalid"));
    await flush();
    tree = render();
    expect(keyAlert(tree)).toBeNull();
    expect(addButton(tree).props.disabled).toBe(false);
  });

  it("falls back to the bundled list when the request fails", async () => {
    actions.listOpenModels.mockResolvedValue({ _tag: "Failure", cause: new Error("offline") });
    let tree = render();
    (tile(tree, "openrouter").props.onClick as () => void)();
    await flush();
    tree = render();
    const element = find(tree, (props) => typeof props.onRetry === "function");
    expect(element?.props.message).toEqual(expect.any(String));
    expect(selector(tree).models.length).toBeGreaterThan(0);
    expect(selector(tree).selected).toHaveLength(1);
  });

  it("adds a local runtime with nothing checked, using its address", async () => {
    settingsHooks.read.mockReturnValue({
      providerInstances: { claudeAgent_ollama: { driver: "claudeAgent" } },
    });
    let tree = render();
    (tile(tree, "ollama").props.onClick as () => void)();
    await flush();
    expect(actions.listOpenModels).toHaveBeenCalledWith({
      environmentId: remoteEnvironmentId,
      input: { presetId: "ollama" },
    });
    tree = render();
    expect(input(tree, "open-model-key")).toBeNull();
    expect(selector(tree).selected).toEqual([]);
    expect(addButton(tree).props.disabled).toBe(false);
    (addButton(tree).props.onClick as () => void)();
    await flush();
    const payload = settingsHooks.mutate.mock.calls[0]![0];
    expect(payload.instanceId).toBe("claudeAgent_ollama_2");
    expect(payload.instance.config).toBeUndefined();
    expect(payload.instance.environment).toContainEqual({
      name: "ANTHROPIC_BASE_URL",
      value: "http://localhost:11434",
      sensitive: false,
    });
    expect(payload.instance.environment.some((row: { sensitive: boolean }) => row.sensitive)).toBe(
      false,
    );
  });

  it("lists a changed local address and saves the runtime model checked first", async () => {
    actions.listOpenModels.mockResolvedValue(listed(["qwen-local", "llama-local"]));
    let tree = render();
    (tile(tree, "lmstudio").props.onClick as () => void)();
    await flush();
    tree = render();
    type(tree, "open-model-address", "http://127.0.0.1:1300");
    await vi.advanceTimersByTimeAsync(600);
    await flush();
    expect(actions.listOpenModels).toHaveBeenLastCalledWith({
      environmentId: remoteEnvironmentId,
      input: { presetId: "lmstudio", baseUrl: "http://127.0.0.1:1300" },
    });
    tree = render();
    expect(selector(tree).selected).toEqual(["qwen-local"]);
    (addButton(tree).props.onClick as () => void)();
    await flush();
    const payload = settingsHooks.mutate.mock.calls[0]![0];
    expect(payload.instance.config).toEqual({ customModels: ["qwen-local"] });
    expect(envValue(payload)("ANTHROPIC_BASE_URL")).toBe("http://127.0.0.1:1300");
    expect(envValue(payload)("ANTHROPIC_DEFAULT_SONNET_MODEL")).toBe("qwen-local");
  });

  it("keeps the dialog open when the save fails, and saves nothing without the grant", async () => {
    settingsHooks.mutate.mockResolvedValueOnce({ _tag: "Failure", cause: new Error("Conflict") });
    const onOpenChange = vi.fn();
    let tree = render(onOpenChange);
    (tile(tree, "lmstudio").props.onClick as () => void)();
    await flush();
    tree = render(onOpenChange);
    (addButton(tree).props.onClick as () => void)();
    await flush();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(actions.toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: "error", title: "Could not add the open model" }),
    );

    actions.canManageProviders = false;
    settingsHooks.mutate.mockClear();
    tree = render(onOpenChange);
    expect(addButton(tree).props.disabled).toBe(true);
    (addButton(tree).props.onClick as () => void)();
    expect(settingsHooks.mutate).not.toHaveBeenCalled();
  });
});
