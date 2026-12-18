import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
} from "@specweave-studio/contracts";
import type { LimitPresentations } from "@specweave-studio/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { availabilityText, modelAvailability, USAGE_FRESH_MS } from "./modelAvailability";
import {
  needsSharedReading,
  sharedAccountReading,
  sharedReadingSignature,
  withSharedReading,
} from "./sharedAccountReading";

const now = Date.parse("2026-11-30T18:40:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const HOUR = 3_600_000;
const M5 = EnvironmentId.make("env-m5");
const M4 = EnvironmentId.make("env-m4");
const M1 = EnvironmentId.make("env-m1");
const EMAIL = "owner@example.com";

const weekly = (usedPercent: number): ServerProviderUsageWindow => ({
  id: "secondary",
  kind: "weekly",
  label: "Weekly",
  usedPercent,
  resetsAt: iso(now + 70 * HOUR),
  windowDurationMins: 10080,
});

const reading = (usedPercent: number, checkedAt = now - 60_000): ServerProviderUsageLimits => ({
  checkedAt: iso(checkedAt),
  windows: [weekly(usedPercent)],
});

const provider = (over: Partial<ServerProvider> = {}): ServerProvider => ({
  instanceId: ProviderInstanceId.make("codex"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated", type: "chatgpt", label: "ChatGPT", email: EMAIL },
  checkedAt: iso(now),
  version: null,
  models: [],
  slashCommands: [],
  skills: [],
  ...over,
});

/** M5's managed Codex: signed in to ChatGPT, but its own usage can't be read. */
const managed = provider({
  usageLimits: {
    checkedAt: iso(now),
    windows: [],
    unavailable: { reason: "unsupported", message: "Usage isn't readable with this sign-in." },
    externalUsage: { label: "ChatGPT usage", url: "https://chatgpt.com/#settings/Usage" },
  },
});

const machines = (
  ...hosts: ReadonlyArray<readonly [EnvironmentId, string, readonly ServerProvider[]]>
): LimitPresentations =>
  new Map(
    hosts.map(([environmentId, label, providers]) => [
      environmentId,
      { entry: { target: { label } }, serverConfig: { providers } },
    ]),
  );

const self = { environmentId: M5, instanceId: ProviderInstanceId.make("codex") };

describe("sharedAccountReading", () => {
  it("borrows the same ChatGPT account's reading from another machine (the M5 case)", () => {
    const presentations = machines(
      [M5, "M5", [managed]],
      [M4, "m4", [provider({ usageLimits: reading(68) })]],
    );
    const shared = sharedAccountReading(managed, self, presentations);
    expect(shared?.readOn).toBe("m4");
    expect(shared?.limits.windows[0]?.usedPercent).toBe(68);

    const input = { provider: managed, model: "gpt-6.2-sol", nowMs: now };
    const own = modelAvailability(input);
    expect(own.kind).toBe("unreported");
    const state = withSharedReading(own, input, shared);
    expect(state).toMatchObject({ kind: "room", leftPercent: 32, readOn: "m4" });
    const words = availabilityText(state, { provider: "Codex", nowMs: now, machine: "M5" });
    expect(words.long).toContain("32% of the weekly limit is left");
    expect(words.long).toContain("Read on m4, which is signed in to the same account.");
  });

  it("takes the freshest reading, uses the machine's nickname, and never reads itself", () => {
    const presentations = machines(
      [M5, "M5", [managed]],
      [M4, "anton-s-macbook-m4max", [provider({ usageLimits: reading(60, now - 10 * 60_000) })]],
      [M1, "m1", [provider({ usageLimits: reading(68, now - 30_000) })]],
    );
    expect(sharedAccountReading(managed, self, presentations)?.readOn).toBe("m1");
    const named = sharedAccountReading(
      managed,
      self,
      machines([M4, "anton-s-macbook-m4max", [provider({ usageLimits: reading(60) })]]),
      (environmentId, host) => (environmentId === M4 ? "m4" : host),
    );
    expect(named?.readOn).toBe("m4");
    // The instance's own reading is never a "shared" one.
    const readable = provider({ usageLimits: reading(10) });
    expect(sharedAccountReading(readable, self, machines([M5, "M5", [readable]]))).toBeNull();
  });

  it("never lends a Claude subscription reading to a local open model on the same home", () => {
    const claude = ProviderDriverKind.make("claudeAgent");
    const ollama = provider({
      instanceId: ProviderInstanceId.make("claudeAgent_ollama"),
      driver: claude,
      openModelPreset: "ollama",
      auth: { status: "authenticated", type: "local", email: EMAIL },
      checkedAt: iso(now - 2 * USAGE_FRESH_MS),
    });
    const subscription = provider({
      instanceId: ProviderInstanceId.make("claudeAgent"),
      driver: claude,
      auth: { status: "authenticated", email: EMAIL },
      usageLimits: reading(40),
    });
    const presentations = machines([M5, "M5", [ollama, subscription]]);
    const local = { environmentId: M5, instanceId: ollama.instanceId };
    expect(sharedAccountReading(ollama, local, presentations)).toBeNull();
    expect(modelAvailability({ provider: ollama, model: "qwen", nowMs: now }).kind).toBe(
      "unreported",
    );
  });

  it("reads a usage hub's account when no machine has it", () => {
    const presentations: LimitPresentations = new Map([
      [
        M4,
        {
          entry: { target: { label: "m4" } },
          serverConfig: {
            providers: [],
            usageLimitSources: [
              {
                id: "hub",
                label: "Team hub",
                accounts: [
                  {
                    id: "a.json",
                    driver: ProviderDriverKind.make("codex"),
                    email: EMAIL,
                    usageLimits: reading(40),
                  },
                ],
              },
            ] as never,
          },
        },
      ],
    ]);
    expect(sharedAccountReading(managed, self, presentations)?.readOn).toBe("Team hub");
  });

  it("never uses another account, a signed-out instance, or an unreadable reading", () => {
    const other = provider({
      auth: { status: "authenticated", email: "someone-else@example.com" },
      usageLimits: reading(90),
    });
    const signedOut = provider({
      auth: { status: "unauthenticated", email: EMAIL },
      usageLimits: reading(90),
    });
    const failed = provider({
      usageLimits: { ...reading(90), unavailable: { reason: "probeFailed" } },
    });
    const presentations = machines([M4, "m4", [other, signedOut, failed]]);
    expect(sharedAccountReading(managed, self, presentations)).toBeNull();
    // An instance that is not signed in has no account to match.
    const notSignedIn = provider({ auth: { status: "unauthenticated", email: EMAIL } });
    expect(
      sharedAccountReading(
        notSignedIn,
        self,
        machines([M4, "m4", [provider({ usageLimits: reading(50) })]]),
      ),
    ).toBeNull();
  });

  it("matches ACP agents only by the same registry agent, never by email alone", () => {
    const acp = (icon: string | undefined, limits?: ServerProviderUsageLimits) =>
      provider({
        instanceId: ProviderInstanceId.make(
          `acp_${icon?.includes("gemini") ? "gemini" : icon ? "copilot" : "none"}`,
        ),
        driver: ProviderDriverKind.make("acpRegistry"),
        auth: { status: "authenticated", email: EMAIL },
        ...(icon ? { iconUrl: icon } : {}),
        ...(limits ? { usageLimits: limits } : {}),
      });
    const COPILOT = "https://cdn.example/github-copilot-cli.svg";
    const GEMINI = "https://cdn.example/gemini.svg";
    const gemini = acp(GEMINI);
    const copilotHere = acp(COPILOT);
    const presentations = machines([M4, "m4", [acp(COPILOT, reading(100))]]);
    const here = { environmentId: M5, instanceId: copilotHere.instanceId };
    expect(sharedAccountReading(gemini, here, presentations)).toBeNull();
    expect(sharedAccountReading(copilotHere, here, presentations)?.readOn).toBe("m4");
    expect(sharedAccountReading(acp(undefined), here, presentations)).toBeNull();
  });
});

describe("withSharedReading", () => {
  const shared = { limits: reading(100), readOn: "m4" };
  const input = { provider: managed, model: null, nowMs: now };

  it("keeps the instance's own reading whenever it says something", () => {
    const own = modelAvailability({
      provider: provider({ usageLimits: reading(20) }),
      model: null,
      nowMs: now,
    });
    expect(own.kind).toBe("room");
    expect(withSharedReading(own, input, shared)).toBe(own);
    const offline = { kind: "offline", machineLabel: "M5" } as const;
    expect(withSharedReading(offline, input, shared)).toBe(offline);
    expect(needsSharedReading({ kind: "unknown", reason: "notSignedIn" })).toBe(false);
    expect(needsSharedReading({ kind: "unknown", reason: "probeFailed" })).toBe(true);
  });

  it("warns of a limit spent on the same account elsewhere, and shows an old peer read as old", () => {
    const own = modelAvailability(input);
    expect(withSharedReading(own, input, shared)).toMatchObject({
      kind: "exhausted",
      readOn: "m4",
    });
    const old = { limits: reading(40, now - USAGE_FRESH_MS - 60_000), readOn: "m4" };
    expect(withSharedReading(own, input, old)).toMatchObject({
      kind: "stale",
      leftPercent: 60,
      readOn: "m4",
    });
  });

  it("leaves the unknown ring when that machine's limit reset since its read", () => {
    const own = modelAvailability(input);
    const reset = {
      limits: {
        checkedAt: iso(now - 6 * HOUR),
        windows: [{ ...weekly(40), id: "primary", kind: "session", resetsAt: iso(now - HOUR) }],
      } as ServerProviderUsageLimits,
      readOn: "m4",
    };
    expect(withSharedReading(own, input, reset)).toBe(own);
  });

  it("gives the same signature for an unchanged reading and a new one when it moves", () => {
    const a = { limits: reading(68), readOn: "m4" };
    expect(sharedReadingSignature(a)).toBe(sharedReadingSignature({ ...a }));
    expect(sharedReadingSignature(a)).not.toBe(
      sharedReadingSignature({ limits: reading(69), readOn: "m4" }),
    );
    expect(sharedReadingSignature(null)).toBe("");
  });
});
