import {
  ANTIGRAVITY_DEFAULT_MODEL,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { ComponentProps, ReactNode } from "react";
import type { ModelPickerContent } from "./ModelPickerContent";

import { deriveProviderInstanceEntries } from "../../providerInstances";
import { ProviderModelPicker } from "./ProviderModelPicker";
import type { ModelEsque } from "./providerIconUtils";

const contentState = vi.hoisted(() => ({
  render: false,
  props: null as ComponentProps<typeof ModelPickerContent> | null,
  popups: [] as Array<Record<string, unknown>>,
}));
vi.mock("../ui/popover", async (original) => ({
  ...(await original<typeof import("../ui/popover")>()),
  PopoverPopup: ({ children, ...props }: { children: ReactNode } & Record<string, unknown>) => {
    contentState.popups.push(props);
    return contentState.render ? <div>{children}</div> : null;
  },
}));
vi.mock("./ModelPickerContent", async (original) => ({
  ...(await original<typeof import("./ModelPickerContent")>()),
  ModelPickerContent: (props: ComponentProps<typeof ModelPickerContent>) => {
    contentState.props = props;
    return null;
  },
}));
afterEach(() => {
  contentState.render = false;
  contentState.props = null;
  contentState.popups = [];
});

function providerEntry(instanceId: string, driver: string) {
  const provider: ServerProvider = {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-08-28T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
  };
  return deriveProviderInstanceEntries([provider])[0]!;
}

function renderPicker(input: {
  instanceId: string;
  driver: string;
  model: string;
  options: ReadonlyArray<ModelEsque>;
  includeEntry?: boolean;
  triggerLabel?: string;
}) {
  const instanceId = ProviderInstanceId.make(input.instanceId);
  const entry = providerEntry(input.instanceId, input.driver);
  return renderToStaticMarkup(
    <ProviderModelPicker
      activeInstanceId={instanceId}
      model={input.model}
      lockedProvider={null}
      instanceEntries={input.includeEntry === false ? [] : [entry]}
      modelOptionsByInstance={new Map([[instanceId, input.options]])}
      onInstanceModelChange={() => {}}
      {...(input.triggerLabel ? { triggerLabel: input.triggerLabel } : {})}
    />,
  );
}

describe("ProviderModelPicker", () => {
  it("shows a neutral aggregate value without a representative model or availability badge", () => {
    const markup = renderPicker({
      instanceId: "codex_personal",
      driver: "codex",
      model: "gpt-5",
      options: [{ slug: "gpt-5", name: "GPT 5", isUnavailable: true }],
      triggerLabel: "Mixed values",
    });
    expect(markup).toContain("Mixed values");
    expect(markup).not.toContain("GPT 5");
    expect(markup).not.toContain("Unavailable");
  });

  it.each(["", ANTIGRAVITY_DEFAULT_MODEL])(
    "shows a choice prompt before Antigravity has an account catalog for %s",
    (model) => {
      const markup = renderPicker({
        instanceId: "antigravity",
        driver: "antigravity",
        model,
        options: [],
      });

      expect(markup).toContain("Choose model");
      expect(markup).not.toContain(ANTIGRAVITY_DEFAULT_MODEL);
    },
  );

  it.each([{ aliases: [ANTIGRAVITY_DEFAULT_MODEL] }, { isDefault: true }])(
    "shows the actual default model for an Antigravity marker with %j",
    (defaultMetadata) => {
      const markup = renderPicker({
        instanceId: "google_work",
        driver: "antigravity",
        model: ANTIGRAVITY_DEFAULT_MODEL,
        options: [
          { slug: "gemini-fast", name: "Gemini Fast" },
          { slug: "gemini-pro", name: "Gemini Pro", ...defaultMetadata },
        ],
      });

      expect(markup).toContain("Gemini Pro");
      expect(markup).not.toContain("Gemini Fast");
      expect(markup).not.toContain(ANTIGRAVITY_DEFAULT_MODEL);
    },
  );

  it.each(["opencode", "antigravity"])(
    "keeps the selected model label when the %s account catalog does not contain it",
    (driver) => {
      const markup = renderPicker({
        instanceId: "team_runtime",
        driver,
        model: "missing-model",
        options: [{ slug: "fallback", name: "Fallback model" }],
      });

      expect(markup).toContain("missing-model");
      expect(markup).not.toContain("Fallback model");
    },
  );

  it.each(["codex"])("uses the first option label for a missing %s model", (driver) => {
    const markup = renderPicker({
      instanceId: `${driver}_work`,
      driver,
      model: "missing-model",
      options: [{ slug: "fallback-model", name: "Fallback model" }],
    });

    expect(markup).toContain("Fallback model");
    expect(markup).not.toContain(">missing-model<");
  });
});

describe("ProviderModelPicker setup callbacks", () => {
  function renderCallbacks(input: { disabled?: boolean; manage?: boolean } = {}) {
    contentState.render = true;
    const onManageProviders = vi.fn();
    const onOpenProviderSetup = vi.fn();
    const entry = providerEntry("copilot", "acpRegistry");
    renderToStaticMarkup(
      <ProviderModelPicker
        activeInstanceId={entry.instanceId}
        model="default"
        unset
        lockedProvider={null}
        instanceEntries={[entry]}
        modelOptionsByInstance={new Map()}
        disabled={input.disabled ?? false}
        onOpenProviderSetup={onOpenProviderSetup}
        {...(input.manage ? { onManageProviders } : {})}
        onInstanceModelChange={() => {}}
      />,
    );
    return { onManageProviders, onOpenProviderSetup, props: contentState.props! };
  }

  it("passes a dedicated management destination separately from instance repair", () => {
    const { props, onManageProviders, onOpenProviderSetup } = renderCallbacks({ manage: true });
    props.onManageProviders!();
    expect(onManageProviders).toHaveBeenCalledOnce();
    expect(onOpenProviderSetup).not.toHaveBeenCalled();
    props.onOpenProviderSetup!(ProviderInstanceId.make("gemini"));
    expect(onOpenProviderSetup).toHaveBeenCalledWith("gemini");
  });

  it("gives existing picker callers a management action through their setup destination", () => {
    const { props, onOpenProviderSetup } = renderCallbacks();
    props.onManageProviders!();
    expect(onOpenProviderSetup).toHaveBeenCalledWith("copilot");
  });

  it("does not navigate when an already-open picker becomes disabled", () => {
    const { props, onManageProviders, onOpenProviderSetup } = renderCallbacks({
      disabled: true,
      manage: true,
    });
    props.onManageProviders!();
    props.onOpenProviderSetup!(ProviderInstanceId.make("gemini"));
    expect(onManageProviders).not.toHaveBeenCalled();
    expect(onOpenProviderSetup).not.toHaveBeenCalled();
  });
});

describe("Weave picker button", () => {
  const instanceId = ProviderInstanceId.make("codex");
  const picker = (extra: Partial<ComponentProps<typeof ProviderModelPicker>> = {}) => (
    <ProviderModelPicker
      activeInstanceId={instanceId}
      model="gpt-6.1-sol"
      lockedProvider={null}
      instanceEntries={[providerEntry("codex", "codex")]}
      modelOptionsByInstance={
        new Map([[instanceId, [{ slug: "gpt-6.1-sol", name: "GPT-6.1-Sol" }]]])
      }
      onInstanceModelChange={() => {}}
      {...extra}
    />
  );

  it("hands the effort strip to the list only while the picker is enabled", () => {
    contentState.render = true;
    const effort = {
      options: [{ id: "high", label: "High" }],
      value: "high",
      locked: null,
      select: vi.fn(),
      fast: null,
    };
    renderToStaticMarkup(picker({ effort }));
    expect(contentState.props?.effort).toBe(effort);
    renderToStaticMarkup(picker({ effort, disabled: true }));
    expect(contentState.props?.effort).toBeUndefined();
  });

  it("badges only a non-default instance and names its harness and account (1798)", () => {
    const claude = (instanceId: string, displayName: string, signedIn: boolean) =>
      deriveProviderInstanceEntries([
        {
          instanceId: ProviderInstanceId.make(instanceId),
          driver: ProviderDriverKind.make("claudeAgent"),
          displayName,
          enabled: true,
          installed: true,
          version: null,
          status: "ready",
          auth: { status: signedIn ? "authenticated" : "unauthenticated" },
          checkedAt: "2026-12-11T00:00:00.000Z",
          models: [],
          slashCommands: [],
          skills: [],
        } as ServerProvider,
      ])[0]!;
    const chip = (selected: string, workSignedIn: boolean) => {
      const entries = [
        claude("claudeAgent", "Claude", !workSignedIn),
        claude("claude_work", "Claude Work", workSignedIn),
      ];
      return renderToStaticMarkup(
        <ProviderModelPicker
          activeInstanceId={ProviderInstanceId.make(selected)}
          model="claude-fable-5-2"
          lockedProvider={null}
          instanceEntries={entries}
          modelOptionsByInstance={
            new Map(
              entries.map((entry) => [
                entry.instanceId,
                [{ slug: "claude-fable-5-2", name: "Fable 5.2" }],
              ]),
            )
          }
          triggerParts={{ provider: "", model: "Fable 5.2" }}
          onInstanceModelChange={() => {}}
        />,
      );
    };
    const fallback = chip("claudeAgent", false);
    expect(fallback).not.toContain(">CL<");
    expect(fallback).toContain('aria-label="Model: Fable 5.2. Change model"');
    const work = chip("claude_work", true);
    // The composer passes its provider part; the label already names the harness.
    const withProvider = renderToStaticMarkup(
      <ProviderModelPicker
        activeInstanceId={ProviderInstanceId.make("claude_work")}
        model="claude-fable-5-2"
        lockedProvider={null}
        instanceEntries={[
          claude("claudeAgent", "Claude", false),
          claude("claude_work", "Claude Work", true),
        ]}
        modelOptionsByInstance={new Map()}
        triggerParts={{ provider: "Claude Code", model: "Fable 5.2" }}
        onInstanceModelChange={() => {}}
      />,
    );
    expect(withProvider).toContain(
      'aria-label="Model: Fable 5.2, Claude Code · account: Claude Work. Change model"',
    );
    // A host's own accessible name gains the account too.
    const hosted = renderToStaticMarkup(
      <ProviderModelPicker
        activeInstanceId={ProviderInstanceId.make("claude_work")}
        model="claude-fable-5-2"
        lockedProvider={null}
        instanceEntries={[
          claude("claudeAgent", "Claude", false),
          claude("claude_work", "Claude Work", true),
        ]}
        modelOptionsByInstance={new Map()}
        triggerAriaLabel="Coordinator model: Fable 5.2. Change model"
        onInstanceModelChange={() => {}}
      />,
    );
    expect(hosted).toContain(
      'aria-label="Coordinator model: Fable 5.2, Claude Code · account: Claude Work. Change model"',
    );
    expect(work).toContain(">CW<");
    expect(work).toContain(
      'aria-label="Model: Fable 5.2, Claude Code · account: Claude Work. Change model"',
    );
  });
});
