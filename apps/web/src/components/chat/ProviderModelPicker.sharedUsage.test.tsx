/**
 * The composer chip for a sign-in that can't read its own usage (managed
 * Codex on M5, November 30, 2026): it shows the same account's reading from
 * another machine, and a muted "Usage unknown" ring when no machine has one.
 * Thread and coordinator composers mount the same picker.
 */
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { Atom } from "effect/reactivity";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { deriveProviderInstanceEntries } from "../../providerInstances";
import type { ModelAvailability } from "../../studio/modelAvailability";
import { ModelPickerUsageBand } from "./ModelUsage";
import { ProviderModelPicker } from "./ProviderModelPicker";

// The atom keeps its first value, so tests change this one array in place.
const fleet = vi.hoisted(() => ({ providers: [] as unknown[] }));
const setFleet = (...providers: unknown[]) => fleet.providers.splice(0, Infinity, ...providers);

vi.mock("../../state/presentation", async (original) => {
  const actual = await original<typeof import("../../state/presentation")>();
  return {
    ...actual,
    environmentPresentations: {
      ...actual.environmentPresentations,
      presentationsAtom: Atom.make(
        () =>
          new Map([
            [
              "env-m4",
              {
                entry: { target: { label: "m4" } },
                serverConfig: { providers: fleet.providers },
              },
            ],
          ]),
      ),
    },
  };
});
vi.mock("../ui/tooltip", async (original) => ({
  ...(await original<typeof import("../ui/tooltip")>()),
  TooltipPopup: ({ children }: { children: ReactNode }) => (
    <div data-test-tooltip="">{children}</div>
  ),
}));
vi.mock("../ui/popover", async (original) => ({
  ...(await original<typeof import("../ui/popover")>()),
  PopoverPopup: () => null,
}));

const EMAIL = "owner@example.com";
const codexId = ProviderInstanceId.make("codex");

function codex(usageLimits: ServerProvider["usageLimits"]): ServerProvider {
  const now = Date.now();
  return {
    instanceId: codexId,
    driver: ProviderDriverKind.make("codex"),
    displayName: "Codex",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated", type: "chatgpt", label: "ChatGPT", email: EMAIL },
    checkedAt: new Date(now).toISOString(),
    models: [],
    slashCommands: [],
    skills: [],
    ...(usageLimits ? { usageLimits } : {}),
  } as ServerProvider;
}

const managed = () =>
  codex({
    checkedAt: new Date().toISOString(),
    windows: [],
    unavailable: {
      reason: "unsupported",
      message:
        "Usage isn't readable with this sign-in; see chatgpt.com/#settings/Usage, or sign in with the Codex CLI to see it here.",
    },
    externalUsage: { label: "ChatGPT usage", url: "https://chatgpt.com/#settings/Usage" },
  });

const nativeOnM4 = () =>
  codex({
    checkedAt: new Date(Date.now() - 60_000).toISOString(),
    windows: [
      {
        id: "secondary",
        kind: "weekly",
        label: "Weekly",
        usedPercent: 68,
        resetsAt: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        windowDurationMins: 10_080,
      },
    ],
  });

function renderChip(surface: "thread" | "coordinator") {
  return renderToStaticMarkup(
    <ProviderModelPicker
      activeInstanceId={codexId}
      model="gpt-6.2-sol"
      lockedProvider={null}
      instanceEntries={deriveProviderInstanceEntries([managed()])}
      modelOptionsByInstance={new Map([[codexId, [{ slug: "gpt-6.2-sol", name: "GPT-6.2-Sol" }]]])}
      onInstanceModelChange={() => {}}
      triggerParts={{ provider: "Codex", model: "GPT-6.2-Sol" }}
      usage={{
        connected: true,
        environmentId: EnvironmentId.make("env-m5"),
        machineLabel: "M5",
        running: null,
        surface,
      }}
      fit="full"
    />,
  );
}

describe.each(["thread", "coordinator"] as const)(
  "%s composer chip on managed Codex",
  (surface) => {
    beforeEach(() => {
      setFleet();
    });

    it("shows the ring from the same account's reading on another machine", () => {
      setFleet(nativeOnM4());
      const markup = renderChip(surface);
      expect(markup).toContain('data-model-usage-meter="room"');
      expect(markup).toContain('data-model-chip-part="usage-ring"');
      expect(markup).toContain("32% of the weekly limit is left");
      expect(markup).toContain("Read on m4, which is signed in to the same account.");
    });

    it("shows a muted Usage unknown ring when no machine reads the account", () => {
      const markup = renderChip(surface);
      expect(markup).toContain('data-model-usage-meter="unreported"');
      expect(markup).toContain('data-model-chip-part="usage-ring"');
      expect(markup).toContain("Usage isn&#x27;t readable with this sign-in");
    });

    it("never borrows another account's reading", () => {
      setFleet({
        ...nativeOnM4(),
        auth: { status: "authenticated", email: "someone-else@example.com" },
      });
      expect(renderChip(surface)).toContain('data-model-usage-meter="unreported"');
    });
  },
);

describe("usage popover band behind the ring", () => {
  const entry = deriveProviderInstanceEntries([managed()])[0]!;
  const band = (state: ModelAvailability, shared: ServerProvider["usageLimits"] | null) =>
    renderToStaticMarkup(
      <ModelPickerUsageBand
        entry={entry}
        usage={{
          connected: true,
          environmentId: "env-m5",
          machineLabel: "M5",
          running: null,
          nowMs: Date.now(),
          availability: () => state,
          text: () => ({ short: "", label: "", long: "LONG", tone: "muted" }),
          warningReason: () => null,
          formatAt: (ms) => new Date(ms).toISOString(),
          sharedLimits: () => shared ?? null,
        }}
      />,
    );

  it("draws the borrowed reading's bars and names where it was read", () => {
    const peer = nativeOnM4().usageLimits!;
    const markup = band(
      {
        kind: "room",
        leftPercent: 32,
        tone: "ok",
        binding: { label: "Weekly", name: "weekly", scope: "account", family: null, resetsAt: null },
        checkedAt: Date.parse(peer.checkedAt),
        readOn: "m4",
      },
      peer,
    );
    expect(markup).toContain("Codex on M5 · read on m4");
    expect(markup).toContain("Weekly");
  });

  it("says why without bars when no machine reads the account", () => {
    const markup = band({ kind: "unreported", message: "x" }, null);
    expect(markup).toContain('data-model-picker-usage-band="unreported"');
    expect(markup).toContain("LONG");
    expect(markup).not.toContain("read on");
  });
});
