// @vitest-environment jsdom
import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("../../studio/machineNickname", () => ({
  useMachineNickname: (_id: string, label?: string | null) => label ?? "",
  useMachineNicknames: () => (id: string, label?: string | null) => label ?? id,
  machineNickname: (id: string, label?: string | null) => label ?? id,
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("../../hooks/useSettings", () => ({
  usePrimarySettings: (select: (settings: { timestampFormat: string }) => unknown) =>
    select({ timestampFormat: "locale" }),
}));
vi.mock("../../state/session", () => ({
  useEnvironmentScope: () => true,
  readEnvironmentScope: () => true,
  useEnvironmentsWithScope: (environments: ReadonlyArray<{ readonly environmentId: string }>) =>
    new Set(environments.map(({ environmentId }) => environmentId)),
}));
vi.mock("../../state/server", () => ({ serverEnvironment: { consumeResetCredit: "consume" } }));
// One function for every render, as the real hook memoizes it.
const command = vi.hoisted(() => () => Promise.resolve(undefined));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => command }));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationsAtom: "presentations" },
}));
vi.mock("../../localApi", () => ({ ensureLocalApi: () => ({ shell: { openExternal: vi.fn() } }) }));

import { UsageLimitsPooled } from "./UsageLimitsPooled";

const now = Date.parse("2026-10-15T12:00:00.000Z");
const checkedAt = "2026-10-15T11:59:00.000Z";
const claude = ProviderDriverKind.make("claudeAgent");

function claudeOn(auth: ServerProvider["auth"], usedPercent: number): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: claude,
    displayName: "Claude",
    enabled: true,
    installed: true,
    version: "2.1.0",
    status: "ready",
    auth,
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [
        {
          id: "five_hour",
          kind: "session",
          label: "Session",
          usedPercent,
          windowDurationMins: 300,
          resetsAt: "2026-10-15T14:00:00.000Z",
        },
      ],
    },
  };
}

function machine(label: string, providers: ServerProvider[]) {
  return { entry: { target: { label } }, serverConfig: { providers } };
}

describe("pooled quota bars name the account and the machine", () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  async function render(presentations: Parameters<typeof UsageLimitsPooled>[0]["presentations"]) {
    await act(() => root.render(<UsageLimitsPooled presentations={presentations} now={now} />));
  }

  const segments = () =>
    [...container.querySelectorAll<HTMLButtonElement>("button[aria-label]")].map(
      (button) => button.getAttribute("aria-label") ?? "",
    );

  it("labels each bar with the reported email and machine instead of the instance name", async () => {
    await render(
      new Map([
        [
          EnvironmentId.make("m1"),
          machine("Anton's MacBook Pro M1Max (190)", [
            claudeOn(
              { status: "authenticated", email: "work@example.com", label: "Claude Max" },
              2,
            ),
          ]),
        ],
        [
          EnvironmentId.make("m4"),
          machine("Anton's MacBook M4MAX (149)", [
            claudeOn({ status: "authenticated", email: "home@example.com" }, 0),
          ]),
        ],
      ]),
    );
    const text = container.textContent ?? "";
    expect(text).toContain("w••••k@ex••••le.com #13f590a5");
    expect(text).toContain("Anton's MacBook Pro M1Max (190)");
    expect(text).toContain("h••••e@ex••••le.com #5a93c267");
    expect(text).toContain("Anton's MacBook M4MAX (149)");
    expect(segments()).toEqual(
      expect.arrayContaining([
        expect.stringMatching(
          /^w••••k@ex••••le\.com #13f590a5 on Anton's MacBook Pro M1Max \(190\): 98% left/,
        ),
        expect.stringMatching(
          /^h••••e@ex••••le\.com #5a93c267 on Anton's MacBook M4MAX \(149\): 100% left/,
        ),
      ]),
    );
  });

  it("falls back to the plan, then to the instance name, without inventing an email", async () => {
    await render(
      new Map([
        [
          EnvironmentId.make("plan"),
          machine("Plan host", [claudeOn({ status: "authenticated", label: "Claude Pro" }, 50)]),
        ],
        [
          EnvironmentId.make("old"),
          machine("Old host", [claudeOn({ status: "authenticated" }, 10)]),
        ],
      ]),
    );
    expect(segments()).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^Claude Pro on Plan host: 50% left/),
        expect.stringMatching(/^Claude on Old host: 90% left/),
      ]),
    );
    expect(container.textContent).not.toContain("@");
  });

  it("shows the full identity in the segment details", async () => {
    await render(
      new Map([
        [
          EnvironmentId.make("m4"),
          machine("Anton's MacBook M4MAX (149)", [
            claudeOn(
              { status: "authenticated", email: "home@example.com", label: "Claude Max" },
              30,
            ),
          ]),
        ],
      ]),
    );
    const segment = container.querySelector<HTMLButtonElement>("button[aria-label^='h••••e@']")!;
    await act(async () => segment.click());
    const details = document.body.textContent ?? "";
    expect(details).toContain("Account");
    expect(details).toContain("Plan");
    expect(details).toContain("Claude Max");
    expect(details).toContain("Machine");
  });

  it("says a kept read is from an offline machine and when it was taken", async () => {
    const kept = claudeOn({ status: "authenticated", email: "away@example.com" }, 100);
    await render(
      new Map([
        [
          EnvironmentId.make("m3"),
          {
            ...machine("Anton's MacBook Pro", [
              {
                ...kept,
                usageLimits: {
                  checkedAt: "2026-10-15T09:00:00.000Z",
                  windows: [
                    {
                      id: "seven_day",
                      kind: "weekly",
                      label: "Weekly",
                      usedPercent: 100,
                      windowDurationMins: 7 * 24 * 60,
                      resetsAt: "2026-10-15T10:00:00.000Z",
                    },
                  ],
                },
              },
            ]),
            connection: { phase: "reconnecting" },
          },
        ],
      ]),
    );
    expect(segments()).toEqual([
      expect.stringMatching(
        /^a••••y@ex••••le\.com #24ae4d85 on Anton's MacBook Pro · offline: 100% left, reset$/,
      ),
    ]);
    const segment = container.querySelector<HTMLButtonElement>("button[aria-label^='a••••y@']")!;
    await act(async () => segment.click());
    const details = document.body.textContent ?? "";
    expect(details).toContain("reset since the last read");
    expect(details).toContain("3h 0m ago · machine offline");
  });
});
