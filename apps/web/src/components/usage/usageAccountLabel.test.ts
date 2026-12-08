import { EnvironmentId, ProviderDriverKind } from "@specweave-studio/contracts";
import type { LimitAccount } from "@specweave-studio/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { instanceLabel, limitAccountLabel } from "./usageAccountLabel";

const account = (over: Partial<LimitAccount> = {}): LimitAccount => ({
  key: "codex:1",
  driver: ProviderDriverKind.make("codex"),
  displayName: null,
  email: undefined,
  plan: undefined,
  accentColor: undefined,
  environments: [],
  sourceLabel: null,
  offline: false,
  redeem: null,
  limits: {
    checkedAt: "2026-11-28T12:00:00.000Z",
    windows: [],
  } as unknown as LimitAccount["limits"],
  ...over,
});

const onMachine = (label: string) => ({
  environmentId: EnvironmentId.make(`environment-${label}`),
  label,
});

describe("instanceLabel", () => {
  it("prefers the instance's own name", () => {
    expect(instanceLabel(account({ displayName: "Work Codex" }))).toBe("Work Codex");
  });

  it("falls back to the provider's label, then the raw driver", () => {
    expect(instanceLabel(account())).toBe("Codex");
    expect(instanceLabel(account({ driver: ProviderDriverKind.make("some-fork") }))).toBe(
      "some-fork",
    );
  });
});

describe("limitAccountLabel", () => {
  it("masks an email and names the machine it is signed in on", () => {
    expect(
      limitAccountLabel(
        account({ email: "antonabyzov@gmail.com", environments: [onMachine("M5")] }),
      ),
    ).toEqual({
      primary: "an••••ov@gmail.com #252c5e3b",
      machine: "M5",
      summary: "an••••ov@gmail.com #252c5e3b on M5",
    });
  });

  it("joins several machines", () => {
    expect(
      limitAccountLabel(account({ plan: "Pro", environments: [onMachine("M4"), onMachine("M5")] })),
    ).toEqual({ primary: "Pro", machine: "M4, M5", summary: "Pro on M4, M5" });
  });

  it("says via for a hub that reported the account", () => {
    expect(
      limitAccountLabel(account({ displayName: "team-hub", sourceLabel: "Hub server" })),
    ).toEqual({ primary: "team-hub", machine: "Hub server", summary: "team-hub via Hub server" });
  });

  it("marks a kept read from an unreachable machine as offline", () => {
    expect(
      limitAccountLabel(account({ plan: "Plus", environments: [onMachine("M4")], offline: true })),
    ).toEqual({ primary: "Plus", machine: "M4 · offline", summary: "Plus on M4 · offline" });
  });

  it("does not add the offline suffix without a machine", () => {
    expect(limitAccountLabel(account({ plan: "Plus", offline: true }))).toEqual({
      primary: "Plus",
      machine: null,
      summary: "Plus",
    });
  });

  it("uses the instance name and no machine when nothing was reported", () => {
    expect(
      limitAccountLabel(account({ displayName: "Work Codex", environments: [onMachine("")] })),
    ).toEqual({ primary: "Work Codex", machine: null, summary: "Work Codex" });
  });
});
