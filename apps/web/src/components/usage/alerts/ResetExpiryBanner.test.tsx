// @vitest-environment jsdom
import { EnvironmentId, ProviderInstanceId } from "@specweave-studio/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

import { ResetExpiryBanner } from "./ResetExpiryBanner";
import { resetBannerModel } from "./resetBanner.logic";

vi.mock("../../../state/session", () => ({
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));
vi.mock("../../../state/server", () => ({ serverEnvironment: { consumeResetCredit: "consume" } }));
const consume = vi.hoisted(() =>
  vi.fn(async () => ({ _tag: "Success", value: { outcome: "reset" } })),
);
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => consume }));

afterEach(() => {
  document.body.innerHTML = "";
  consume.mockClear();
});

const now = Date.parse("2026-11-30T18:19:00.000Z");
const model = (at: number) =>
  resetBannerModel({
    expiring: [
      { id: "c1", expiresAt: "2026-11-30T20:15:00.000Z" },
      { id: "c2", expiresAt: "2026-12-01T22:44:00.000Z" },
    ],
    available: 4,
    laterExpiresAt: Date.parse("2026-12-12T22:38:00.000Z"),
    weekly: { usedPercent: 61, resetsAt: Date.parse("2026-12-03T15:19:00.000Z") },
    clock: { now: at, timeZone: "America/New_York", locale: "en-US" },
  });

it("offers one reset, confirms what it spends, and spends only that reset", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ now, toFake: ["Date"] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const environmentId = EnvironmentId.make("studio-host");
  const input = { instanceId: ProviderInstanceId.make("codex"), creditId: "c1" };
  try {
    await act(async () =>
      root.render(
        <ResetExpiryBanner
          environmentId={environmentId}
          input={input}
          label="Codex Pro"
          now={now}
          model={model}
        />,
      ),
    );
    const rows = [...host.querySelectorAll('[data-testid="reset-expiry-row"]')];
    expect(rows.map((row) => row.textContent)).toEqual([
      "Reset 1expires Mon, Nov 30 at 3:15 PM EST1 h 56 min leftUse reset 1",
      "Reset 2expires Tue, Dec 1 at 5:44 PM EST1 d 4 h 25 min leftStays banked",
    ]);
    // One button for the whole banner: it can never read as "use both".
    const buttons = host.querySelectorAll('[data-testid="reset-expiry-use"]');
    expect(buttons).toHaveLength(1);

    await act(async () => (buttons[0] as HTMLButtonElement).click());
    expect(consume).not.toHaveBeenCalled();
    const dialog = document.querySelector('[data-testid="reset-expiry-confirm"]');
    expect(dialog?.textContent).toContain("Use reset 1 now?");
    expect(dialog?.textContent).toContain(
      "Spends 1 reset: reset 1, which expires Mon, Nov 30 at 3:15 PM EST.",
    );
    expect(dialog?.textContent).toContain("Weekly goes from 61% used to 0% used (100% left)");
    expect(dialog?.textContent).toContain("3 resets stay banked");

    const cancel = [...document.querySelectorAll("button")].find(
      (button) => button.textContent === "Cancel",
    );
    await act(async () => cancel!.click());
    expect(consume).not.toHaveBeenCalled();

    await act(async () => (buttons[0] as HTMLButtonElement).click());
    const confirm = document.querySelector<HTMLButtonElement>(
      '[data-testid="reset-expiry-confirm-use"]',
    );
    await act(async () => confirm!.click());
    expect(consume).toHaveBeenCalledTimes(1);
    expect(consume).toHaveBeenCalledWith({ environmentId, input });
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("spends the reset the dialog names after the first one expires on an open page", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // 3:20 PM EST: reset c1 expired at 3:15 PM, but the page still pins it.
  const later = Date.parse("2026-11-30T20:20:00.000Z");
  vi.useFakeTimers({ now: later, toFake: ["Date"] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const environmentId = EnvironmentId.make("studio-host");
  const credits = [
    { id: "c1", expiresAt: "2026-11-30T20:15:00.000Z" },
    { id: "c2", expiresAt: "2026-12-01T22:44:00.000Z" },
  ];
  try {
    await act(async () =>
      root.render(
        <ResetExpiryBanner
          environmentId={environmentId}
          input={{ instanceId: ProviderInstanceId.make("codex"), creditId: "c1" }}
          label="Codex Pro"
          now={now}
          model={(at) =>
            resetBannerModel({
              expiring: credits.filter((credit) => Date.parse(credit.expiresAt) > at),
              available: 3,
              laterExpiresAt: null,
              weekly: null,
              clock: { now: at, timeZone: "America/New_York", locale: "en-US" },
            })
          }
        />,
      ),
    );
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-testid="reset-expiry-use"]')!.click(),
    );
    expect(document.querySelector('[data-testid="reset-expiry-confirm"]')?.textContent).toContain(
      "which expires Tue, Dec 1 at 5:44 PM EST",
    );
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[data-testid="reset-expiry-confirm-use"]')!
        .click(),
    );
    expect(consume).toHaveBeenCalledWith({
      environmentId,
      input: { instanceId: "codex", creditId: "c2" },
    });
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("closes an open confirmation when the reset it names expires, so it never spends another", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ now, toFake: ["Date", "setInterval", "clearInterval"] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const credits = [
    { id: "c1", expiresAt: "2026-11-30T18:20:30.000Z" },
    { id: "c2", expiresAt: "2026-12-01T22:44:00.000Z" },
  ];
  try {
    await act(async () =>
      root.render(
        <ResetExpiryBanner
          environmentId={EnvironmentId.make("studio-host")}
          input={{ instanceId: ProviderInstanceId.make("codex"), creditId: "c1" }}
          label="Codex Pro"
          now={now}
          model={(at) =>
            resetBannerModel({
              expiring: credits.filter((credit) => Date.parse(credit.expiresAt) > at),
              available: 2,
              laterExpiresAt: null,
              weekly: null,
              clock: { now: at, timeZone: "America/New_York", locale: "en-US" },
            })
          }
        />,
      ),
    );
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-testid="reset-expiry-use"]')!.click(),
    );
    expect(document.querySelector('[data-testid="reset-expiry-confirm"]')?.textContent).toContain(
      "which expires Mon, Nov 30 at 1:20 PM EST",
    );
    // Two minute ticks: c1 expires while the dialog is open.
    await act(async () => vi.advanceTimersByTime(120_000));
    expect(document.querySelector('[data-testid="reset-expiry-confirm-use"]')).toBeNull();
    expect(consume).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});

it("closes an open confirmation when its route changes, and names the reset after it is used", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ now, toFake: ["Date"] });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const exactHost = EnvironmentId.make("studio-host");
  const olderHost = EnvironmentId.make("older-host");
  const codex = ProviderInstanceId.make("codex");
  const render = (
    environmentId: EnvironmentId,
    input: { instanceId: typeof codex; creditId?: string },
  ) =>
    act(async () =>
      root.render(
        <ResetExpiryBanner
          environmentId={environmentId}
          input={input}
          label="Codex Pro"
          now={now}
          model={model}
        />,
      ),
    );
  const open = () =>
    act(async () =>
      host.querySelector<HTMLButtonElement>('[data-testid="reset-expiry-use"]')!.click(),
    );
  try {
    await render(exactHost, { instanceId: codex, creditId: "c1" });
    await open();
    // A newer reading from an older host takes over the account: the dialog closes.
    await render(olderHost, { instanceId: codex });
    expect(document.querySelector('[data-testid="reset-expiry-confirm-use"]')).toBeNull();
    expect(consume).not.toHaveBeenCalled();

    await render(exactHost, { instanceId: codex, creditId: "c1" });
    await open();
    await act(async () =>
      document
        .querySelector<HTMLButtonElement>('[data-testid="reset-expiry-confirm-use"]')!
        .click(),
    );
    expect(consume).toHaveBeenCalledWith({
      environmentId: exactHost,
      input: { instanceId: codex, creditId: "c1" },
    });
    expect(host.textContent).toContain(
      "Used the reset that would have expired Mon, Nov 30 at 3:15 PM EST. Your weekly limit is back to 100%.",
    );
    expect(host.textContent).not.toContain("Reset applied");
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
  }
});
