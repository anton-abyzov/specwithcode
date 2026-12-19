import * as DateTime from "effect/DateTime";
import {
  type ModelSelection,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { effectiveFallbackOrder } from "./modelTiers.ts";
import { usageResetAt } from "./providerFallback.ts";
import { defaultTrackSelections } from "./modelTracks.ts";
import { providerUsageReading } from "./providerUsageReading.ts";
import {
  addTrackEntry,
  moveTrackEntry,
  describeSources,
  describeTrack,
  moveSource,
  sourceHold,
  sourceStatus,
  trackEntryRefusal,
  trackEntrySource,
} from "./modelTrackRules.ts";

const now = Date.parse("2026-11-14T18:00:00.000Z");
const fresh = DateTime.formatIso(DateTime.makeUnsafe(now));
const reset = "2026-11-14T20:55:00.000Z";

function provider(
  id: string,
  driver: string,
  slugs: ReadonlyArray<string>,
  used: number | null,
  over: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: fresh,
    version: null,
    models: slugs.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
    slashCommands: [],
    skills: [],
    ...(used === null
      ? {}
      : {
          usageLimits: {
            checkedAt: fresh,
            windows: [
              { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: used, resetsAt: reset },
            ],
          },
        }),
    ...over,
  };
}

const sel = (instanceId: string, model: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
});
const ids = (rows: ReadonlyArray<{ provider: ServerProvider }>) =>
  rows.map((row) => row.provider.instanceId as string);

const copilotIcon = {
  iconUrl: "https://cdn.agentclientprotocol.com/registry/v1/latest/github-copilot-cli.svg",
};
const copilot = provider(
  "copilot",
  "acpRegistry",
  ["claude-opus-5.5", "gpt-6.1-sol", "gpt-6-luna"],
  null,
  copilotIcon,
);
const claude = provider("claudeAgent", "claudeAgent", ["claude-opus-5-5", "claude-fable-5-2"], 13);
const codex = provider("codex", "codex", ["gpt-6.1-sol", "gpt-6-astra", "gpt-6-luna"], 100);
const muse = provider("muse", "muse", ["muse-wonder-1.0"], 5);
const apiKey = provider("claude-api", "claudeAgent", ["claude-opus-5-5"], null, {
  auth: { status: "authenticated", type: "apiKey" },
});
const all = [copilot, apiKey, claude, codex, muse];

describe("sources", () => {
  it("lists harnesses first, then other subscriptions, then sources never picked on their own", () => {
    const rows = describeSources({ providers: all, nowMs: now });
    expect(ids(rows)).toEqual(["claudeAgent", "codex", "muse", "copilot", "claude-api"]);
    expect(rows.at(-1)?.hold).toBe("per-token");
    expect(rows.find((row) => row.provider.instanceId === "codex")?.status).toEqual({
      state: "limited",
      until: Date.parse(reset),
      stillRuns: false,
    });
  });

  it("keeps a spent source that still runs its included models limited, with its reset", () => {
    const spentCopilot = provider("copilot", "acpRegistry", ["gpt-6.1-sol"], 100, {
      ...copilotIcon,
      usageLimits: {
        checkedAt: fresh,
        ordinaryUsageAllowed: true,
        windows: [
          { id: "premium", kind: "monthly", label: "Premium", usedPercent: 100, resetsAt: reset },
        ],
      },
    });
    expect(sourceStatus(spentCopilot, now)).toEqual({
      state: "limited",
      until: Date.parse(reset),
      stillRuns: true,
    });
    expect(sourceStatus(spentCopilot, now, "gpt-6.1-sol").stillRuns).toBe(true);
  });

  const antigravityGroups = (geminiUsed: number, claudeUsed = 40) =>
    provider("antigravity", "antigravity", ["gemini-3-pro", "claude-opus-5-5"], null, {
      usageLimits: {
        checkedAt: fresh,
        windows: [
          {
            id: "gemini",
            kind: "session",
            label: "Gemini",
            usedPercent: geminiUsed,
            resetsAt: reset,
            modelScope: "Gemini",
            modelIds: ["gemini-3-pro"],
          },
          {
            id: "claude",
            kind: "weekly",
            label: "Claude",
            usedPercent: claudeUsed,
            resetsAt: reset,
            modelScope: "Claude",
            modelIds: ["claude-opus-5-5"],
          },
        ],
      },
    });
  const spentCopilot = provider("copilot", "acpRegistry", ["gpt-6.1-sol"], null, {
    ...copilotIcon,
    usageLimits: {
      checkedAt: fresh,
      ordinaryUsageAllowed: true,
      windows: [
        { id: "premium", kind: "monthly", label: "Premium", usedPercent: 100, resetsAt: reset },
      ],
    },
  });
  const deniedCodex = provider("codex", "codex", ["gpt-6.1-sol"], null, {
    usageLimits: {
      checkedAt: fresh,
      spendControlReached: true,
      windows: [
        { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 40, resetsAt: reset },
      ],
    },
  });

  it("takes the limit and reset from the same reading the provider card words", () => {
    for (const source of [
      codex,
      claude,
      muse,
      copilot,
      spentCopilot,
      deniedCodex,
      antigravityGroups(100),
      antigravityGroups(30),
      antigravityGroups(100, 100),
    ]) {
      const status = sourceStatus(source, now);
      const reading = providerUsageReading(source, now);
      expect(status.state === "limited", source.instanceId).toBe(reading.kind === "spent");
      if (reading.kind === "spent") {
        expect(status.until).toBe(reading.resetsAt);
        expect(status.stillRuns).toBe(reading.stillRuns);
      }
    }
    expect(sourceStatus(deniedCodex, now)).toEqual({
      state: "limited",
      until: null,
      stillRuns: false,
    });
  });

  it("limits a source whose model groups are all spent, as its card says", () => {
    const allSpent = antigravityGroups(100, 100);
    expect(providerUsageReading(allSpent, now)).toMatchObject({ kind: "spent", scope: "Claude" });
    expect(sourceStatus(allSpent, now)).toEqual({
      state: "limited",
      until: Date.parse(reset),
      stillRuns: false,
    });
  });

  it("keeps a provider that is not ready not-ready, whatever denial it last carried", () => {
    for (const over of [{ status: "error" as const }, { enabled: false }]) {
      const broken = { ...deniedCodex, ...over };
      expect(sourceStatus(broken, now)).toEqual({
        state: "not-ready",
        until: null,
        stillRuns: false,
      });
    }
  });

  it("reads a denial past its reset as not-ready, as before, never limited", () => {
    const pastReset = "2026-11-14T17:00:00.000Z";
    const stale = provider("claude", "claudeAgent", ["claude-opus-5-5"], null, {
      usageLimits: {
        checkedAt: fresh,
        ordinaryUsageAllowed: false,
        nativeDenialResetsAt: pastReset,
        windows: [
          {
            id: "five_hour",
            kind: "session",
            label: "Session",
            usedPercent: 100,
            resetsAt: pastReset,
          },
        ],
      },
    });
    expect(providerUsageReading(stale, now).kind).toBe("not-read");
    expect(sourceStatus(stale, now)).toEqual({ state: "not-ready", until: null, stillRuns: false });
  });

  it("does not stop a whole source for one spent model group, and its card shows the room left", () => {
    const groups = antigravityGroups(100);
    expect(providerUsageReading(groups, now)).toMatchObject({
      kind: "room",
      leftPercent: 60,
      scope: "Claude",
    });
    expect(sourceStatus(groups, now).state).toBe("ready");
  });

  it("keeps a saved order ahead of the default and a per-token source last", () => {
    const order = [copilot.instanceId, apiKey.instanceId];
    expect(ids(describeSources({ providers: all, order, nowMs: now }))).toEqual([
      "copilot",
      "claudeAgent",
      "codex",
      "muse",
      "claude-api",
    ]);
  });

  it("moves a source and refuses a move across the automatic boundary", () => {
    const rows = describeSources({ providers: all, nowMs: now });
    expect(moveSource(rows, 3, 0)).toEqual({
      order: ["copilot", "claudeAgent", "codex", "muse"],
    });
    // A held source the person named and a source that is switched off keep their places.
    const saved = [ProviderInstanceId.make("cursor-off"), apiKey.instanceId, copilot.instanceId];
    expect(
      moveSource(describeSources({ providers: all, order: saved, nowMs: now }), 1, 0, saved),
    ).toEqual({ order: ["claudeAgent", "copilot", "codex", "muse", "claude-api", "cursor-off"] });
    expect(moveSource(rows, 4, 0)).toEqual({ refused: "held-source" });
    expect(moveSource(rows, 0, 4)).toEqual({ refused: "into-held" });
  });
});

describe("track rows", () => {
  it("shows the built-in order with each model's sources, harness first", () => {
    const rows = describeTrack({ track: "daily", saved: [], providers: all, nowMs: now });
    expect(rows.map((row) => [row.model, ids(row.sources)])).toEqual([
      ["claude-opus-5-5", ["claudeAgent", "copilot", "claude-api"]],
      // Nothing here lists Sonnet 5.5: its row waits for a source.
      ["claude-sonnet-5-5", []],
      // The built-in GPT-6.2 Sol entry runs on the GPT-6.1 Sol these sources list.
      ["gpt-6.2-sol", ["codex", "copilot"]],
      ["gpt-6-luna", ["codex", "copilot"]],
    ]);
    expect(rows.every((row) => row.builtIn)).toBe(true);
    expect(rows.at(-1)?.free).toBe(true);
    expect(rows[2]?.sources[0]?.status.state).toBe("limited");
    // The per-token source is listed with its billing, and never started on.
    expect(rows[0]?.sources.at(-1)).toMatchObject({ hold: "per-token", used: false });
  });

  it("starts a built-in row where the resolver does: the saved Sources order first", () => {
    const sourceOrder = [copilot.instanceId, claude.instanceId];
    const rows = describeTrack({
      track: "daily",
      saved: [],
      providers: all,
      sourceOrder,
      nowMs: now,
    });
    expect(ids(rows[0]!.sources).slice(0, 2)).toEqual(["copilot", "claudeAgent"]);
    expect(rows[0]?.selection).toEqual(defaultTrackSelections("daily", all, sourceOrder)[0]);
    expect(
      effectiveFallbackOrder(
        {
          providerLimitFallbackModelSelection: null,
          modelLanes: { complex: [], routine: [] },
          defaultModelProviders: sourceOrder,
        },
        undefined,
        all,
      )
        .order.slice(0, 2)
        .map((entry) => entry.instanceId as string),
    ).toEqual(["copilot", "claudeAgent"]);
  });

  it("orders the other sources of a saved entry by room, as the limit walk does", () => {
    const cursor = provider("cursor", "acpRegistry", ["claude-opus-5-5"], 90);
    const devin = provider("devin", "acpRegistry", ["claude-opus-5-5"], 5);
    const rows = describeTrack({
      track: "daily",
      saved: [sel("claudeAgent", "claude-opus-5-5")],
      providers: [claude, cursor, devin],
      nowMs: now,
    });
    expect(ids(rows[0]!.sources)).toEqual(["claudeAgent", "devin", "cursor"]);
  });

  it("shows a model only a per-token source lists as held, not as missing", () => {
    const gemini = provider("gemini", "acpRegistry", ["gemini-4-neon"], null);
    const review = describeTrack({
      track: "review",
      saved: [],
      providers: [...all, gemini],
      nowMs: now,
    });
    const neon = review[0]!;
    expect(neon.selection).toBeNull();
    expect(neon.sources).toMatchObject([{ hold: "per-token", used: false }]);
  });

  it("marks a saved per-token entry: it spends on Daily and never reviews", () => {
    const saved = [sel("claude-api", "claude-opus-5-5")];
    const first = (track: "daily" | "review") =>
      describeTrack({ track, saved, providers: all, nowMs: now })[0]!.sources[0];
    expect(first("daily")).toMatchObject({ hold: "per-token", used: true });
    expect(first("review")).toMatchObject({ hold: "per-token", used: false });
  });

  it("holds a plan source for the one model it bills per use", () => {
    const routed = {
      ...copilot,
      models: copilot.models.map((model) =>
        model.slug === "claude-opus-5.5" ? { ...model, billing: "paid-router" as const } : model,
      ),
    };
    const rows = describeTrack({ track: "daily", saved: [], providers: [routed], nowMs: now });
    expect(rows[0]).toMatchObject({ selection: null });
    expect(rows[0]?.sources).toMatchObject([{ hold: "per-token", used: false }]);
    // The same source still runs the models it bills by plan (Sol, after Sonnet's empty row).
    expect(rows[2]?.sources[0]).toMatchObject({ hold: null, used: true });
  });

  it("allows a free model stored in Complex and flags one stored in Review", () => {
    const complexRows = describeTrack({
      track: "complex",
      saved: [sel("codex", "gpt-6-luna")],
      providers: all,
      nowMs: now,
    });
    expect(complexRows[0]).toMatchObject({ free: false, misplaced: false });
    const reviewRows = describeTrack({
      track: "review",
      saved: [sel("codex", "gpt-6-luna")],
      providers: all,
      nowMs: now,
    });
    expect(reviewRows[0]).toMatchObject({ free: false, misplaced: true });
  });

  it("follows the saved Sources order and keeps a named source first", () => {
    const rows = describeTrack({
      track: "daily",
      saved: [sel("claude-api", "claude-opus-5-5")],
      providers: all,
      sourceOrder: [copilot.instanceId],
      nowMs: now,
    });
    expect(ids(rows[0]!.sources)).toEqual(["claude-api", "copilot", "claudeAgent"]);
    expect(rows[0]?.builtIn).toBe(false);
  });
});

describe("moves that cannot work", () => {
  it("refuses a duplicate, a free model in Review, and a full track; allows a free model in Complex", () => {
    const base = { providers: all, existing: [sel("copilot", "claude-opus-5.5")] };
    expect(trackEntryRefusal({ ...base, track: "daily", model: { slug: "claude-opus-5-5" } })).toBe(
      "duplicate",
    );
    expect(
      trackEntryRefusal({ ...base, track: "complex", model: { slug: "gpt-6-luna" } }),
    ).toBeNull();
    expect(trackEntryRefusal({ ...base, track: "review", model: { slug: "gpt-6-luna" } })).toBe(
      "free-in-hard-track",
    );
    expect(
      trackEntryRefusal({ ...base, track: "daily", model: { slug: "gpt-6-luna" } }),
    ).toBeNull();
    expect(
      trackEntryRefusal({
        track: "daily",
        model: { slug: "gpt-6-astra" },
        providers: all,
        existing: Array.from({ length: 8 }, (_, index) => sel("codex", `m-${index}`)),
      }),
    ).toBe("full");
  });

  it("refuses a source billed per token and keeps a free entry last on Daily", () => {
    expect(
      trackEntryRefusal({
        track: "daily",
        model: { slug: "claude-opus-5-5" },
        // Nothing else here lists the model: a track would have to start on the key.
        providers: [apiKey, codex, muse],
        existing: [],
        instanceId: apiKey.instanceId,
      }),
    ).toBe("per-token");
    const entries = [sel("claudeAgent", "claude-opus-5-5"), sel("codex", "gpt-6-luna")];
    expect(moveTrackEntry({ track: "daily", entries, providers: all, from: 1, to: 0 })).toEqual({
      refused: "free-not-last",
    });
    expect(
      addTrackEntry({
        track: "daily",
        entries,
        providers: all,
        entry: sel("muse", "muse-wonder-1.0"),
      }),
    ).toEqual([entries[0], sel("muse", "muse-wonder-1.0"), entries[1]]);
    const hard = [sel("claudeAgent", "claude-fable-5-2"), sel("codex", "gpt-6-astra")];
    expect(
      moveTrackEntry({ track: "complex", entries: hard, providers: all, from: 1, to: 0 }),
    ).toEqual({ entries: [hard[1], hard[0]] });
  });

  it("lets the person add an open-model route to Daily or Complex by hand, not Review (1513)", () => {
    // Auth as the server stamps it: a keyed route reads apiKey, a local one local.
    const route = (preset: string, billing: "api" | "local") =>
      provider(`claude_${preset}`, "claudeAgent", ["glm-5.4"], null, {
        openModelPreset: preset,
        auth: {
          status: "authenticated",
          type: billing === "local" ? "local" : "apiKey",
          label: billing === "local" ? "Local" : "Your key",
        },
        models: [
          { slug: "glm-5.4", name: "GLM 5.4", isCustom: false, capabilities: null, billing },
        ],
      });
    for (const source of [route("zai", "api"), route("ollama", "local")]) {
      for (const track of ["daily", "complex", "review"] as const) {
        // Review refuses every open-model route, keyed or local.
        expect(
          trackEntryRefusal({
            track,
            model: { slug: "glm-5.4" },
            providers: [...all, source],
            existing: [],
            instanceId: source.instanceId,
          }),
        ).toBe(track === "review" ? "open-model-review" : null);
      }
    }
    // Every other per-token source is still refused: a hand-built key has no marker.
    const byHand = route("zai", "api");
    const { openModelPreset: _marker, ...unmarked } = byHand;
    expect(
      trackEntryRefusal({
        track: "daily",
        model: { slug: "glm-5.4" },
        providers: [...all, unmarked],
        existing: [],
        instanceId: unmarked.instanceId,
      }),
    ).toBe("per-token");
  });

  it("never lists an open-model route as a source a row runs on by itself (1513)", () => {
    const local = provider("claude_ollama", "claudeAgent", ["claude-opus-5-5"], null, {
      openModelPreset: "ollama",
      models: [
        {
          slug: "claude-opus-5-5",
          name: "claude-opus-5-5",
          isCustom: false,
          capabilities: null,
          billing: "local",
        },
      ],
    });
    const rows = describeTrack({
      track: "daily",
      saved: [],
      providers: [...all, local],
      nowMs: now,
    });
    const opusRow = rows.find((row) => row.model === "claude-opus-5-5");
    expect(ids(opusRow!.sources).at(-1)).toBe("claude_ollama");
    expect(opusRow?.sources.at(-1)).toMatchObject({ hold: null, used: false });
    // Saved by the person on its own row, it runs there.
    const saved = describeTrack({
      track: "daily",
      saved: [sel("claude_ollama", "claude-opus-5-5")],
      providers: [...all, local],
      nowMs: now,
    });
    expect(saved[0]?.sources[0]).toMatchObject({ used: true });
    expect(ids(saved[0]!.sources)[0]).toBe("claude_ollama");
    // On Review it never runs, even saved there by hand before the refusal.
    const review = describeTrack({
      track: "review",
      saved: [sel("claude_ollama", "claude-opus-5-5")],
      providers: [...all, local],
      nowMs: now,
    });
    const route = review[0]?.sources.find(
      (source) => source.provider.instanceId === "claude_ollama",
    );
    expect(route).toMatchObject({ used: false });
  });
});

describe("built-in rows keep their effort", () => {
  it("keeps High on the built-in Neon row even when its source is absent", () => {
    const rows = describeTrack({ track: "review", saved: [], providers: [], nowMs: now });
    expect(rows[0]).toMatchObject({
      model: "gemini-4-neon",
      effort: "high",
      selection: null,
    });
  });
});

describe("usage unknown in Review", () => {
  const stale = DateTime.formatIso(DateTime.makeUnsafe(now - 12 * 60_000));
  const withLimits = (limits: Partial<NonNullable<ServerProvider["usageLimits"]>>) =>
    provider("claudeAgent", "claudeAgent", ["claude-opus-5-5"], 13, {
      usageLimits: { checkedAt: fresh, windows: [], ...limits },
    });
  const reason = (source: ServerProvider) =>
    describeTrack({
      track: "review",
      saved: [sel("claudeAgent", "claude-opus-5-5")],
      providers: [source],
      nowMs: now,
    })[0]?.sources[0]?.usage;

  it("names why a ready source's usage is unknown", () => {
    const weekly = {
      id: "weekly",
      kind: "weekly" as const,
      label: "Weekly",
      usedPercent: 13,
      resetsAt: reset,
    };
    expect(reason(withLimits({ checkedAt: stale, windows: [weekly] }))).toEqual({
      kind: "stale",
      readAt: now - 12 * 60_000,
    });
    expect(reason(withLimits({ unavailable: { reason: "unsupported" } }))).toEqual({
      kind: "cannot-report",
    });
    expect(
      reason(withLimits({ unavailable: { reason: "probeFailed", message: "timed out" } })),
    ).toEqual({ kind: "check-failed", message: "timed out" });
    expect(reason(withLimits({ windows: [weekly], nativeDenialObservedAt: fresh }))).toEqual({
      kind: "refused",
    });
    expect(reason(claude)).toBe(null);
    // Copilot reports no usage at all: it is ready, not unknown.
    expect(reason(copilot)).toBe(null);
  });

  it("does not describe another model's scoped denial as an Opus refusal", () => {
    expect(
      reason(
        withLimits({
          ordinaryUsageAllowed: false,
          nativeDenialObservedAt: fresh,
          windows: [
            {
              id: "weekly_fable",
              kind: "weekly",
              label: "Fable weekly",
              modelScope: "fable",
              usedPercent: 100,
              resetsAt: reset,
            },
          ],
        }),
      ),
    ).toEqual({ kind: "no-model-window" });
  });
});

describe("adding a model picked on a source a track never starts on (1629)", () => {
  const neon = "gemini-4-neon";
  const enterprise = provider("copilot-enterprise", "acpRegistry", [neon], null, copilotIcon);
  const personal = provider("copilot", "acpRegistry", [neon], null, copilotIcon);
  const geminiCli = provider("acpRegistry_gemini", "acpRegistry", [neon], null, {
    displayName: "Gemini CLI",
    auth: { status: "authenticated", type: "gemini-api-key" },
  });
  const antigravity = provider("antigravity", "antigravity", [neon], null, {
    auth: { status: "authenticated", type: "gemini-api-key" },
  });
  const here = [geminiCli, antigravity, enterprise, personal, claude, codex];
  const picked = sel("acpRegistry_gemini", neon);
  const codexAuto = provider("codex", "codex", ["auto"], 10);

  it.each(["daily", "complex", "review"] as const)(
    "adds it to %s on the subscription that lists it, per-use sources kept as never automatic",
    (track) => {
      expect(
        trackEntryRefusal({
          track,
          model: { slug: neon },
          existing: [],
          providers: here,
          instanceId: geminiCli.instanceId,
        }),
      ).toBeNull();
      const entry = trackEntrySource({ entry: picked, providers: here });
      expect(entry).toEqual(sel("copilot-enterprise", neon));
      const saved = addTrackEntry({ track, entries: [], providers: here, entry: entry! });
      const [row] = describeTrack({ track, saved, providers: here, nowMs: now });
      expect(
        row?.sources.map((source) => [source.provider.instanceId, source.hold, source.used]),
      ).toEqual([
        ["copilot-enterprise", null, true],
        ["copilot", null, true],
        ["acpRegistry_gemini", "per-token", false],
        ["antigravity", "per-token", false],
      ]);
    },
  );

  it("follows the Sources order when choosing the subscription", () => {
    expect(
      trackEntrySource({ entry: picked, providers: here, sourceOrder: [personal.instanceId] }),
    ).toEqual(sel("copilot", neon));
  });

  it("saves the source's own spelling of the model", () => {
    const dotted = provider("copilot", "acpRegistry", ["claude-opus-5.5"], null, copilotIcon);
    expect(
      trackEntrySource({
        entry: sel("claude-api", "claude-opus-5-5"),
        providers: [apiKey, dotted],
      }),
    ).toEqual(sel("copilot", "claude-opus-5.5"));
  });

  it("keeps a pick on a source that is not held, and skips a source that is off", () => {
    const direct = sel("copilot", neon);
    expect(trackEntrySource({ entry: direct, providers: here })).toBe(direct);
    const off = [geminiCli, { ...enterprise, enabled: false }, personal];
    expect(trackEntrySource({ entry: picked, providers: off })).toEqual(sel("copilot", neon));
  });

  it("still refuses a model only held sources list, and names why", () => {
    const only = [geminiCli, antigravity, claude];
    expect(trackEntrySource({ entry: picked, providers: only })).toBeNull();
    expect(
      trackEntryRefusal({
        track: "complex",
        model: { slug: neon },
        existing: [],
        providers: only,
        instanceId: geminiCli.instanceId,
      }),
    ).toBe("per-token");
  });

  it("judges a duplicate before the source", () => {
    expect(
      trackEntryRefusal({
        track: "complex",
        model: { slug: neon },
        existing: [sel("copilot", neon)],
        providers: here,
        instanceId: geminiCli.instanceId,
      }),
    ).toBe("duplicate");
  });

  it("calls a Gemini CLI on a Google login unknown billing, not per use, and still holds it", () => {
    const google = (type: string, over: Partial<ServerProvider["auth"]> = {}) =>
      provider("acpRegistry_gemini", "acpRegistry", [neon], null, {
        displayName: "Gemini CLI",
        auth: { status: "authenticated", type, ...over },
      });
    expect(sourceHold(google("oauth-personal"), neon)).toBe("unknown-billing");
    expect(sourceHold(google("oauth-business"), neon)).toBe("unknown-billing");
    expect(sourceHold(google("gemini-api-key"), neon)).toBe("per-token");
    expect(sourceHold(google("vertex-ai"), neon)).toBe("per-token");
    expect(sourceHold(google("oauth-personal", { apiKeyBilling: true }), neon)).toBe("per-token");
    const unset = provider("acpRegistry_gemini", "acpRegistry", [neon], null);
    expect(sourceHold(unset, neon)).toBe("per-token");
    // Held either way: an add picked on it still lands on the subscription.
    expect(
      trackEntrySource({ entry: picked, providers: [google("oauth-personal"), enterprise] }),
    ).toEqual(sel("copilot-enterprise", neon));
  });

  it("never moves the pick onto a route whose billing is not proven", () => {
    const pi = provider("pi", "pi", [], null, {
      models: [
        {
          slug: "openrouter/google/gemini-4-neon",
          name: "Gemini 4 Neon",
          isCustom: true,
          capabilities: null,
        },
      ],
    });
    expect(trackEntrySource({ entry: picked, providers: [geminiCli, pi] })).toBeNull();
    expect(trackEntrySource({ entry: picked, providers: [geminiCli, pi, personal] })).toEqual(
      sel("copilot", neon),
    );
    // Not every source is billed per use, so the refusal does not say so.
    expect(
      trackEntryRefusal({
        track: "daily",
        model: { slug: neon },
        existing: [],
        providers: [geminiCli, pi],
        instanceId: geminiCli.instanceId,
      }),
    ).toBe("unknown-billing");
  });

  it("never moves a selector without a version onto another source's selector", () => {
    const geminiAuto = { ...geminiCli, models: [...geminiCli.models, ...codexAuto.models] };
    expect(
      trackEntrySource({
        entry: sel("acpRegistry_gemini", "auto"),
        providers: [geminiAuto, codexAuto],
      }),
    ).toBeNull();
  });

  it("moves a free model onto a free plan before a paid one", () => {
    const luna = "gpt-6-luna";
    const plan = (id: string, auth: ServerProvider["auth"]) =>
      provider(id, "codex", [luna], null, { auth });
    const here = [
      plan("codex-paid", { status: "authenticated", label: "Plus" }),
      plan("codex-free", { status: "authenticated", label: "Free" }),
      plan("codex-api", { status: "authenticated", type: "apiKey" }),
    ];
    expect(trackEntrySource({ entry: sel("codex-api", luna), providers: here })).toEqual(
      sel("codex-free", luna),
    );
  });
});

describe("Antigravity CLI as a Claude source", () => {
  // The models `agy acp` lists on a Google AI Ultra account.
  const antigravity = provider(
    "antigravity",
    "antigravity",
    [
      "gemini-4-neon",
      "gemini-4-carbon",
      "gemini-4-hydrogen",
      "gemini-pro-orchestrator-neon",
      "gemini-pro-orchestrator",
      "gemini-pro-orchestrator-argon",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
    ],
    null,
    { displayName: "Antigravity", auth: { status: "authenticated", type: "oauth-personal" } },
  );
  const anthropic = provider(
    "claudeAgent",
    "claudeAgent",
    ["claude-opus-5-5", "claude-fable-5-2", "claude-sonnet-5-5"],
    13,
  );
  const copilotModels = ["claude-opus-5.5", "claude-sonnet-5.5", "claude-fable-5"];
  const copilots = [
    provider("acpRegistry_github_copilot", "acpRegistry", copilotModels, 40, copilotIcon),
    provider("acpRegistry_github_copilot_2", "acpRegistry", copilotModels, 60, copilotIcon),
  ];
  const here = [antigravity, ...copilots, anthropic];
  const row = (track: "daily" | "complex", model: string) =>
    describeTrack({ track, saved: [], providers: here, nowMs: now }).find(
      (entry) => entry.model === model,
    );

  it("adds Antigravity to Claude Opus 5.5 unheld, after Claude and the Copilot sources", () => {
    const opus = row("daily", "claude-opus-5-5");
    expect(opus?.sources.map((source) => [source.provider.instanceId, source.slug])).toEqual([
      ["claudeAgent", "claude-opus-5-5"],
      // Copilot sources report room, so the one with more goes first;
      // Antigravity reports none and the maker's harness is not it.
      ["acpRegistry_github_copilot", "claude-opus-5.5"],
      ["acpRegistry_github_copilot_2", "claude-opus-5.5"],
      ["antigravity", "claude-opus-5-5"],
    ]);
    expect(opus?.sources.at(-1)).toMatchObject({ hold: null, used: true });
    // A saved Opus row walks the same chain.
    const saved = describeTrack({
      track: "daily",
      saved: [sel("claudeAgent", "claude-opus-5-5")],
      providers: here,
      nowMs: now,
    });
    expect(ids(saved[0]?.sources ?? [])).toEqual([
      "claudeAgent",
      "acpRegistry_github_copilot",
      "acpRegistry_github_copilot_2",
      "antigravity",
    ]);
  });

  it("matches no Antigravity model for Claude Fable 5.2", () => {
    const fable = row("complex", "claude-fable-5-2");
    expect(fable).toBeDefined();
    expect(fable?.sources.map((source) => [source.provider.instanceId, source.slug])).toEqual([
      ["claudeAgent", "claude-fable-5-2"],
      ["acpRegistry_github_copilot", "claude-fable-5"],
      ["acpRegistry_github_copilot_2", "claude-fable-5"],
    ]);
  });

  it("limits only the Claude rows when the Claude group of `agy usage` is spent", () => {
    // Windows as the server publishes them: each group names its members,
    // with the session's slugs added.
    const claudeReset = "2026-11-14T19:30:00.000Z";
    const limited = {
      ...antigravity,
      usageLimits: {
        checkedAt: fresh,
        windows: [
          {
            id: "Claude%20and%20GPT%20models/3p-5h",
            kind: "session" as const,
            label: "Claude and GPT models: Five Hour",
            modelScope: "Claude and GPT models",
            modelIds: [
              "Claude Opus 5.5",
              "claude-opus-5-5",
              "Claude Sonnet 5.5",
              "claude-sonnet-5-5",
            ],
            usedPercent: 100,
            resetsAt: claudeReset,
          },
          {
            id: "Gemini%20Models/gemini-5h",
            kind: "session" as const,
            label: "Gemini Models: Five Hour",
            modelScope: "Gemini Models",
            modelIds: ["Gemini 4 Neon", "gemini-4-neon", "antigravity-default"],
            usedPercent: 8,
            resetsAt: reset,
          },
        ],
      },
    } satisfies ServerProvider;
    for (const slug of ["claude-opus-5-5", "claude-sonnet-5-5"]) {
      expect(sourceStatus(limited, now, slug)).toEqual({
        state: "limited",
        until: Date.parse(claudeReset),
        stillRuns: false,
      });
    }
    expect(sourceStatus(limited, now, "gemini-4-neon")).toEqual({
      state: "ready",
      until: null,
      stillRuns: false,
    });
    // The source as a whole stays ready: a model-bound window caps no turn
    // without its model.
    expect(sourceStatus(limited, now)).toEqual({ state: "ready", until: null, stillRuns: false });
    expect(usageResetAt(limited, 100, now, "gemini-4-neon")).toBeNull();
    const opus = describeTrack({
      track: "daily",
      saved: [],
      providers: [limited, ...copilots, anthropic],
      nowMs: now,
    }).find((entry) => entry.model === "claude-opus-5-5");
    expect(
      opus?.sources.find((source) => source.provider.instanceId === "antigravity")?.status,
    ).toEqual({
      state: "limited",
      until: Date.parse(claudeReset),
      stillRuns: false,
    });
  });
});

describe("an emptied Complex track (1934)", () => {
  it("has no rows instead of the built-in order", () => {
    expect(
      describeTrack({ track: "complex", saved: [], empty: true, providers: all, nowMs: now }),
    ).toEqual([]);
    expect(
      describeTrack({ track: "complex", saved: [], providers: all, nowMs: now }).length,
    ).toBeGreaterThan(0);
    // Only Complex can be empty by choice: Daily keeps its built-in order.
    expect(
      describeTrack({ track: "daily", saved: [], empty: true, providers: all, nowMs: now }).length,
    ).toBeGreaterThan(0);
  });
});
