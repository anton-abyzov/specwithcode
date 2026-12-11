import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@specweave-studio/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import type { ProviderInstanceEntry } from "../../providerInstances";
import type { AvailabilityText, ModelAvailability } from "../../studio/modelAvailability";
import { meterParts, ModelPickerUsageBand, type ModelPickerUsage } from "./ModelUsage";

const now = Date.parse("2026-10-21T15:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const HOUR = 3_600_000;

const windows: ServerProviderUsageWindow[] = [
  {
    id: "five_hour",
    kind: "session",
    label: "Session",
    usedPercent: 38,
    resetsAt: iso(now + 2 * HOUR),
    windowDurationMins: 300,
  },
  {
    id: "seven_day_fable",
    kind: "weekly",
    label: "Weekly · Fable",
    usedPercent: 64,
    resetsAt: iso(now + 30 * HOUR),
    windowDurationMins: 10080,
    modelScope: "Fable",
  },
];

const entry = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  displayName: "Claude",
  snapshot: {
    auth: { status: "authenticated", email: "pat@example.com" },
    usageLimits: { checkedAt: iso(now - 60_000), windows },
  } as unknown as ServerProvider,
} as unknown as ProviderInstanceEntry;

const usageIn = (state: ModelAvailability, long: string): ModelPickerUsage => ({
  connected: true,
  environmentId: "env-m4",
  machineLabel: "M4",
  running: null,
  nowMs: now,
  availability: () => state,
  text: (): AvailabilityText => ({ short: "", label: "", long, tone: "muted" }),
  warningReason: () => null,
  formatAt: (ms) => new Date(ms).toISOString(),
});

describe("meterParts", () => {
  const stale = (over: { leftPercent: number | null; wasExhausted: boolean; reset: boolean }) =>
    meterParts(
      {
        kind: "stale",
        leftPercent: over.leftPercent,
        wasExhausted: over.wasExhausted,
        checkedAt: now,
        resetSinceRead: over.reset,
      },
      { short: "", label: "", long: "", tone: "muted" },
      { nowMs: now },
    );

  it("draws no meter for a limit that reset since the read, with or without a partial reading", () => {
    expect(stale({ leftPercent: null, wasExhausted: false, reset: true })).toBeNull();
    expect(stale({ leftPercent: 46, wasExhausted: false, reset: true })).toBeNull();
  });

  it("still warns when a live window is spent, and keeps an old reading approximate", () => {
    expect(stale({ leftPercent: 0, wasExhausted: true, reset: true })?.value).toBe("Limit?");
    expect(stale({ leftPercent: 46, wasExhausted: false, reset: false })?.value).toBe("~46%");
  });

  it("draws a muted dashed ring with Usage unknown when no reader knows the limit", () => {
    const blank = { short: "", label: "", long: "", tone: "muted" } as const;
    for (const state of [
      { kind: "unreported" },
      { kind: "unreported", message: "Usage isn't readable with this sign-in." },
    ] as const) {
      expect(meterParts(state, blank, { nowMs: now })).toEqual({
        ring: { percent: null, tone: "muted", dashed: true },
        value: "Usage unknown",
        detail: null,
      });
    }
    // Per token keeps its tag and a switched account still shows nothing.
    expect(meterParts({ kind: "perToken" }, blank, { nowMs: now })?.value).toBe("per token");
    expect(meterParts({ kind: "switching" }, blank, { nowMs: now })).toBeNull();
  });

  it("draws a reading from another machine like a local one", () => {
    const parts = meterParts(
      {
        kind: "room",
        leftPercent: 32,
        tone: "ok",
        binding: {
          label: "Weekly",
          name: "weekly",
          scope: "account",
          family: null,
          resetsAt: now + 50 * HOUR,
        },
        checkedAt: now - 60_000,
        readOn: "m4",
      },
      { short: "", label: "", long: "", tone: "ok" },
      { nowMs: now },
    );
    expect(parts?.ring).toEqual({ percent: 32, tone: "ok", dashed: false });
  });
});

describe("ModelPickerUsageBand", () => {
  it("displays an Antigravity tier and fresh model buckets without inventing an account limit", () => {
    const scoped = {
      ...entry,
      snapshot: {
        ...entry.snapshot,
        driver: ProviderDriverKind.make("antigravity"),
        usageLimits: { checkedAt: iso(now), planLabel: "Example plan", windows: [windows[1]!] },
      },
    } satisfies ProviderInstanceEntry;
    const html = renderToStaticMarkup(
      <ModelPickerUsageBand
        entry={scoped}
        usage={usageIn({ kind: "unknown", reason: "noWindows" }, "No account-wide reading")}
      />,
    );
    expect(html).toContain("Example plan");
    expect(html).toContain(">36% left<");
    expect(html).not.toContain("No account-wide reading");
  });

  it("names each window with the shared window name, never Session", () => {
    const markup = renderToStaticMarkup(
      <ModelPickerUsageBand
        entry={entry}
        usage={usageIn(
          { kind: "room", leftPercent: 62 } as unknown as ModelAvailability,
          "62% left",
        )}
      />,
    );
    expect(markup).toContain(">5-hour<");
    expect(markup).toContain(">Fable weekly<");
    expect(markup).not.toContain("Session");
    expect(markup).not.toContain("Weekly · Fable");
    expect(markup).toContain("Signed in as p••••t@ex••••le.com");
  });

  it("offers Switch account on a Codex account, and says why when it is out of room", () => {
    const codex = {
      ...entry,
      displayName: "Codex",
      snapshot: {
        ...entry.snapshot,
        driver: "codex",
        auth: { status: "authenticated", type: "chatgpt", email: "pat@example.com" },
      },
    } as unknown as ProviderInstanceEntry;
    const bedrock = {
      ...codex,
      snapshot: { ...codex.snapshot, auth: { status: "authenticated", type: "amazonBedrock" } },
    } as unknown as ProviderInstanceEntry;
    const blocked = usageIn(
      { kind: "denied", resetsAt: null } as unknown as ModelAvailability,
      "Codex is refusing new turns",
    );
    const markup = renderToStaticMarkup(
      <ModelPickerUsageBand entry={codex} usage={blocked} onSwitchAccount={() => {}} />,
    );
    expect(markup).toContain("data-model-picker-switch-account");
    expect(markup).toContain("It signs in separately");
    expect(
      renderToStaticMarkup(
        <ModelPickerUsageBand entry={bedrock} usage={blocked} onSwitchAccount={() => {}} />,
      ),
    ).not.toContain("data-model-picker-switch-account");
    const managed = {
      ...codex,
      snapshot: {
        ...codex.snapshot,
        auth: { status: "authenticated", type: "chatgpt", subscriptionSharing: true },
      },
    } as unknown as ProviderInstanceEntry;
    expect(
      renderToStaticMarkup(
        <ModelPickerUsageBand entry={managed} usage={blocked} onSwitchAccount={() => {}} />,
      ),
    ).not.toContain("data-model-picker-switch-account");
    // Nothing to open, or another provider: no link.
    expect(
      renderToStaticMarkup(<ModelPickerUsageBand entry={codex} usage={blocked} />),
    ).not.toContain("data-model-picker-switch-account");
    expect(
      renderToStaticMarkup(
        <ModelPickerUsageBand entry={entry} usage={blocked} onSwitchAccount={() => {}} />,
      ),
    ).not.toContain("data-model-picker-switch-account");
  });

  it("shows no bars from the previous account while the account switches", () => {
    const markup = renderToStaticMarkup(
      <ModelPickerUsageBand
        entry={entry}
        usage={usageIn({ kind: "switching" }, "New account, not read yet")}
      />,
    );
    expect(markup).toContain('data-model-picker-usage-band="switching"');
    expect(markup).toContain("New account, not read yet");
    expect(markup).not.toContain("data-model-usage-window");
    expect(markup).not.toContain("% left");
  });
});
