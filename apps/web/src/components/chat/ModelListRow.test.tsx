// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { ProviderDriverKind, ProviderInstanceId } from "@specweave-studio/contracts";

import { deriveProviderInstanceEntries } from "../../providerInstances";
import { Combobox } from "../ui/combobox";
import { TooltipProvider } from "../ui/tooltip";
import { ModelListRow } from "./ModelListRow";
import { ModelPickerProviderChips } from "./ModelPickerProviderChips";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const antigravityId = ProviderInstanceId.make("antigravity");
const codexId = ProviderInstanceId.make("codex");
const claudeId = ProviderInstanceId.make("claudeAgent");

describe("ModelListRow disabled feedback", () => {
  it("reports the disabled reason on click and omits the inner identity tooltip", async () => {
    const onDisabledClick = vi.fn();
    const reason =
      "Antigravity cannot open extra folders added to this project. Remove the extra folders or choose another provider.";

    await act(async () => {
      root.render(
        <TooltipProvider delay={0}>
          <Combobox inline items={[`${antigravityId}:gemini-4-neon`]} open>
            <ModelListRow
              index={0}
              model={{ slug: "gemini-4-neon", name: "Gemini 4 Neon" }}
              instanceId={antigravityId}
              driverKind={ProviderDriverKind.make("antigravity")}
              providerDisplayName="Antigravity"
              providerAsTitle={{ label: "Antigravity" }}
              identity="Antigravity · Gemini 4 Neon"
              isFavorite={false}
              isSelected={false}
              disabledReason={reason}
              onDisabledClick={onDisabledClick}
              onToggleFavorite={vi.fn()}
            />
          </Combobox>
        </TooltipProvider>,
      );
    });

    const lead = container.querySelector<HTMLElement>("[data-model-row-lead]")!;
    // The inner identity tooltip must not wrap the lead when the row is disabled,
    // otherwise hovering the provider name shadows the outer disabledReason tooltip.
    expect(lead.hasAttribute("data-popup-open")).toBe(false);
    expect(lead.getAttribute("aria-describedby")).toBeNull();

    const item = container.querySelector<HTMLElement>('[data-slot="combobox-item"]')!;
    expect(item.hasAttribute("data-disabled")).toBe(true);

    await act(async () => {
      item.click();
    });
    expect(onDisabledClick).toHaveBeenCalledTimes(1);
    expect(onDisabledClick).toHaveBeenCalledWith(reason);
  });

  it("keeps the identity tooltip trigger on enabled rows", async () => {
    const onDisabledClick = vi.fn();

    await act(async () => {
      root.render(
        <TooltipProvider delay={0}>
          <Combobox inline items={[`${antigravityId}:gemini-4-neon`]} open>
            <ModelListRow
              index={0}
              model={{ slug: "gemini-4-neon", name: "Gemini 4 Neon" }}
              instanceId={antigravityId}
              driverKind={ProviderDriverKind.make("antigravity")}
              providerDisplayName="Antigravity"
              providerAsTitle={{ label: "Antigravity" }}
              identity="Antigravity · Gemini 4 Neon"
              isFavorite={false}
              isSelected={false}
              disabledReason={null}
              onDisabledClick={onDisabledClick}
              onToggleFavorite={vi.fn()}
            />
          </Combobox>
        </TooltipProvider>,
      );
    });

    const item = container.querySelector<HTMLElement>('[data-slot="combobox-item"]')!;
    expect(item.hasAttribute("data-disabled")).toBe(false);

    await act(async () => {
      item.click();
    });
    expect(onDisabledClick).not.toHaveBeenCalled();
  });
});

describe("ModelPickerProviderChips disabled feedback", () => {
  const entries = deriveProviderInstanceEntries([
    {
      instanceId: claudeId,
      driver: ProviderDriverKind.make("claudeAgent"),
      displayName: "Claude Code",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-12-14T00:00:00.000Z",
      models: [{ slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: null }],
      slashCommands: [],
      skills: [],
    },
    {
      instanceId: codexId,
      driver: ProviderDriverKind.make("codex"),
      displayName: "Codex",
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-12-14T00:00:00.000Z",
      models: [{ slug: "gpt-6.3-astra", name: "GPT-6.3-Astra", isCustom: false, capabilities: null }],
      slashCommands: [],
      skills: [],
    },
  ]);

  it("keeps locked provider buttons disabled while reporting the tooltip reason on click", async () => {
    const onSelect = vi.fn();
    const onDisabledSelect = vi.fn();
    const lockTooltip = "Codex is unavailable in this thread. Start a new thread to switch providers.";

    await act(async () => {
      root.render(
        <TooltipProvider delay={0}>
          <ModelPickerProviderChips
            layout="column"
            selected={claudeId}
            onSelect={onSelect}
            onDisabledSelect={onDisabledSelect}
            onFocusSearch={vi.fn()}
            instanceEntries={entries}
            disabledInstanceIds={new Set([codexId])}
            getDisabledInstanceTooltip={() => lockTooltip}
          />
        </TooltipProvider>,
      );
    });

    const codexButton = container.querySelector<HTMLButtonElement>(
      `[data-model-picker-provider="${codexId}"] button`,
    )!;
    expect(codexButton.disabled).toBe(true);
    expect(codexButton.className).toContain("pointer-events-none");

    const disabledTrigger = container.querySelector<HTMLElement>(
      `[data-disabled-provider-trigger="${codexId}"]`,
    )!;
    await act(async () => {
      disabledTrigger.click();
    });
    expect(onSelect).not.toHaveBeenCalled();
    expect(onDisabledSelect).toHaveBeenCalledTimes(1);
    expect(onDisabledSelect).toHaveBeenCalledWith(lockTooltip);
  });
});
