import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ModelSelection,
  type PendingModelReplacement,
  type ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  livePendingReplacements,
  PENDING_REPLACEMENT_TTL_MS,
  planMachineReplacements,
  type ReplaceEnvironment,
  settlePendingReplacement,
  undoReplacementWrite,
} from "./modelReplaceWrites";

const codex: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: "2026-11-28T10:00:00.000Z",
  version: null,
  models: ["gpt-6.2-sol", "gpt-6.1-sol"].map((slug) => ({
    slug,
    name: slug === "gpt-6.2-sol" ? "GPT-6.2 Sol" : "GPT-6.1 Sol",
    isCustom: false,
    capabilities: null,
  })),
  slashCommands: [],
  skills: [],
};
const claude: ServerProvider = {
  ...codex,
  instanceId: ProviderInstanceId.make("claudeAgent"),
  driver: ProviderDriverKind.make("claudeAgent"),
  models: [
    { slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: null },
  ],
};
const sel = (instanceId: string, model: string, effort?: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model,
  ...(effort === undefined ? {} : { options: [{ id: "reasoningEffort", value: effort }] }),
});
const project = "aed6d625-728f-47fa-a2be-fca0b276b965" as ProjectId;
const opus = sel("claudeAgent", "claude-opus-5-5");

function machine(
  id: string,
  over: Partial<ServerSettings>,
  phase: "connected" | "offline" = "connected",
  perKey = true,
): ReplaceEnvironment {
  return {
    environmentId: id as EnvironmentId,
    label: id,
    connection: { phase },
    serverConfig:
      phase === "connected"
        ? {
            settings: { ...DEFAULT_SERVER_SETTINGS, ...over },
            providers: [codex, claude],
            environment: {
              capabilities: {
                projectSettingsOverrides: true,
                projectSettingsOverrideChanges: perKey,
              },
            },
          }
        : null,
  };
}

const SOL_61 = { slug: "gpt-6.1-sol", name: "GPT-6.1 Sol" };
const SOL_62 = { slug: "gpt-6.2-sol", name: "GPT-6.2 Sol" };

describe("planMachineReplacements", () => {
  const m5 = machine("M5", {
    modelLanes: { routine: [opus, sel("codex", "gpt-6.1-sol", "high")], complex: [opus] },
    adversarialReview: {
      ...DEFAULT_SERVER_SETTINGS.adversarialReview,
      reviewers: [sel("codex", "gpt-6.1-sol", "xhigh")],
    },
    projectSettingsOverrides: {
      [project]: {
        modelLanes: { routine: [sel("codex", "gpt-6.1-sol", "medium")] },
        responseStyle: "concise",
      },
    } as ServerSettings["projectSettingsOverrides"],
  });

  it("writes each machine through its own settings and keeps the lane it does not change (AC-04)", () => {
    const [result] = planMachineReplacements({
      environments: [m5],
      writable: new Set(["M5" as EnvironmentId]),
      from: SOL_61,
      to: SOL_62,
    });
    expect(result?.kind).toBe("ready");
    if (result?.kind !== "ready") return;
    expect(result.write?.serverWrites).toHaveLength(1);
    const patch = result.write!.serverWrites[0]!.patch;
    expect(result.write!.serverWrites[0]!.environmentId).toBe("M5");
    expect(patch.modelLanes).toEqual({
      routine: [opus, sel("codex", "gpt-6.2-sol", "high")],
      complex: [opus],
    });
    expect(patch.adversarialReview).toEqual({ reviewers: [sel("codex", "gpt-6.2-sol", "xhigh")] });
    expect(patch.projectSettingsOverrideChanges).toEqual({
      [project]: { set: { modelLanes: { routine: [sel("codex", "gpt-6.2-sol", "medium")] } } },
    });
  });

  /** `environment` after `patch` landed on it, as its next config reads. */
  function applied(environment: ReplaceEnvironment, patch: Record<string, unknown>) {
    const settings = environment.serverConfig!.settings;
    const changes = (patch.projectSettingsOverrideChanges ?? {}) as Record<
      string,
      { set: Record<string, unknown> }
    >;
    const overrides = { ...settings.projectSettingsOverrides } as Record<string, object>;
    for (const [id, change] of Object.entries(changes))
      overrides[id] = { ...overrides[id], ...change.set };
    for (const [id, entry] of Object.entries(
      (patch.projectSettingsOverrides ?? {}) as Record<string, object>,
    ))
      overrides[id] = entry;
    return machine(
      environment.environmentId,
      {
        ...settings,
        ...(patch.modelLanes
          ? { modelLanes: patch.modelLanes as ServerSettings["modelLanes"] }
          : {}),
        ...(patch.adversarialReview
          ? {
              adversarialReview: {
                ...settings.adversarialReview,
                ...(patch.adversarialReview as object),
              },
            }
          : {}),
        projectSettingsOverrides: overrides as ServerSettings["projectSettingsOverrides"],
      },
      "connected",
      environment.serverConfig!.environment!.capabilities.projectSettingsOverrideChanges ?? false,
    );
  }

  it("undoes against the settings as they are then, and keeps lists edited since", () => {
    const [result] = planMachineReplacements({
      environments: [m5],
      writable: new Set(["M5" as EnvironmentId]),
      from: SOL_61,
      to: SOL_62,
    });
    if (result?.kind !== "ready") throw new Error("expected ready");
    const after = applied(m5, result.write!.serverWrites[0]!.patch as Record<string, unknown>);
    // Complex and Review are edited after the replace.
    const edited = applied(after, {
      modelLanes: { ...after.serverConfig!.settings.modelLanes, complex: [] },
      adversarialReview: { reviewers: [opus] },
    });
    const undo = undoReplacementWrite(edited, result.lists);
    expect(undo.kept).toBe(1);
    const patch = undo.write!.serverWrites[0]!.patch;
    expect(patch.modelLanes).toEqual({
      routine: [opus, sel("codex", "gpt-6.1-sol", "high")],
      complex: [],
    });
    expect(patch.adversarialReview).toBeUndefined();
    expect(patch.projectSettingsOverrideChanges).toEqual({
      [project]: { set: { modelLanes: { routine: [sel("codex", "gpt-6.1-sol", "medium")] } } },
    });
  });

  it("leaves everything when the machine is not connected for Undo", () => {
    const [result] = planMachineReplacements({
      environments: [m5],
      writable: new Set(["M5" as EnvironmentId]),
      from: SOL_61,
      to: SOL_62,
    });
    if (result?.kind !== "ready") throw new Error("expected ready");
    const undo = undoReplacementWrite(machine("M5", {}, "offline"), result.lists);
    expect(undo).toEqual({ write: null, kept: result.lists.length });
  });

  it("undoes a whole override entry on an older server with the entry's other keys as they are now", () => {
    const old = machine("m3", m5.serverConfig!.settings, "connected", false);
    const [result] = planMachineReplacements({
      environments: [old],
      writable: new Set(["m3" as EnvironmentId]),
      from: SOL_61,
      to: SOL_62,
    });
    if (result?.kind !== "ready") throw new Error("expected ready");
    const after = applied(old, result.write!.serverWrites[0]!.patch as Record<string, unknown>);
    const edited = applied(after, {
      projectSettingsOverrides: {
        [project]: {
          ...after.serverConfig!.settings.projectSettingsOverrides[project],
          responseStyle: "detailed",
        },
      },
    });
    const undo = undoReplacementWrite(edited, result.lists);
    expect(undo.write!.serverWrites[0]!.patch.projectSettingsOverrides).toEqual({
      [project]: {
        modelLanes: { routine: [sel("codex", "gpt-6.1-sol", "medium")] },
        responseStyle: "detailed",
      },
    });
  });

  it("waits on an older server when the whole entry it takes would save project scripts", () => {
    const withScripts = machine(
      "m3",
      {
        ...m5.serverConfig!.settings,
        projectSettingsOverrides: {
          [project]: {
            modelLanes: { routine: [sel("codex", "gpt-6.1-sol")] },
            defaultProjectScripts: [],
          },
        } as unknown as ServerSettings["projectSettingsOverrides"],
      },
      "connected",
      false,
    );
    const results = planMachineReplacements({
      environments: [withScripts],
      writable: new Set(["m3" as EnvironmentId]),
      from: SOL_61,
      to: SOL_62,
      hasScope: (_id, scope) => scope === "settings:write",
    });
    expect(
      results.map((result) => (result.kind === "waiting" ? result.reason : result.kind)),
    ).toEqual(["needs-grant"]);
  });

  it("writes a whole override entry to a server without per-key changes, keeping its other keys", () => {
    const old = machine("m3", m5.serverConfig!.settings, "connected", false);
    const [result] = planMachineReplacements({
      environments: [old],
      writable: new Set(["m3" as EnvironmentId]),
      from: SOL_61,
      to: SOL_62,
    });
    if (result?.kind !== "ready") throw new Error("expected ready");
    expect(result.write!.serverWrites[0]!.patch.projectSettingsOverrides).toEqual({
      [project]: {
        modelLanes: { routine: [sel("codex", "gpt-6.2-sol", "medium")] },
        responseStyle: "concise",
      },
    });
  });

  it("does not overwrite lists that differ between machines with one list (AC-04)", () => {
    const m4 = machine("m4", {
      modelLanes: { routine: [sel("codex", "gpt-6.1-sol")], complex: [] },
    });
    const results = planMachineReplacements({
      environments: [m5, m4],
      writable: new Set(["M5", "m4"] as EnvironmentId[]),
      from: SOL_61,
      to: SOL_62,
    });
    const patches = results.map((result) =>
      result.kind === "ready" ? result.write?.serverWrites[0]?.patch.modelLanes : null,
    );
    expect(patches).toEqual([
      { routine: [opus, sel("codex", "gpt-6.2-sol", "high")], complex: [opus] },
      { routine: [sel("codex", "gpt-6.2-sol")], complex: [] },
    ]);
  });

  it("lists an offline machine and one this window cannot write as waiting (AC-05)", () => {
    const results = planMachineReplacements({
      environments: [machine("win", {}, "offline"), machine("linux-mini", {})],
      writable: new Set(),
      from: SOL_61,
      to: SOL_62,
    });
    expect(
      results.map((result) => (result.kind === "waiting" ? result.reason : result.kind)),
    ).toEqual(["offline", "no-settings-write"]);
  });

  it("has no write where nothing changes", () => {
    const [result] = planMachineReplacements({
      environments: [machine("m1", {})],
      writable: new Set(["m1" as EnvironmentId]),
      from: SOL_61,
      to: SOL_62,
    });
    expect(result?.kind === "ready" && result.write).toBe(null);
  });
});

describe("waiting requests", () => {
  const request = (createdAt: string, ids: string[]): PendingModelReplacement => ({
    id: `r-${createdAt}`,
    from: SOL_61,
    to: SOL_62,
    waiting: ids.map((environmentId) => ({ environmentId, label: environmentId })),
    createdAt,
  });

  it("drops a request after 30 days (AC-05)", () => {
    const now = Date.parse("2026-11-28T12:00:00.000Z");
    const fresh = request("2026-11-27T12:00:00.000Z", ["win"]);
    const stale = request(new Date(now - PENDING_REPLACEMENT_TTL_MS - 1).toISOString(), ["m3"]);
    expect(livePendingReplacements([fresh, stale], now)).toEqual([fresh]);
  });

  it("stops waiting for a machine once it took the change, and drops a settled request", () => {
    const both = request("2026-11-28T12:00:00.000Z", ["win", "m3"]);
    const once = settlePendingReplacement([both], both.id, "win" as EnvironmentId);
    expect(once[0]?.waiting.map((machine) => machine.environmentId)).toEqual(["m3"]);
    expect(settlePendingReplacement(once, both.id, "m3" as EnvironmentId)).toEqual([]);
  });
});
