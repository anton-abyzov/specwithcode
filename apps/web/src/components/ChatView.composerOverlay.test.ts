import { RunId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  composerOverlayState,
  isPendingPersonCardOnLiveRun,
  newestLivePendingAccessRequest,
} from "./ChatView.composerOverlay";

describe("composerOverlayState", () => {
  const base = {
    transcriptOnly: true,
    allowPendingRequestActions: true,
    hasPendingRequestControls: true,
    isProviderSubagent: false,
    isRevertingCheckpoint: false,
  };
  it("shows a delegated child's pending card in a transcript-only view, visible and not inert", () => {
    expect(composerOverlayState(base)).toEqual({
      showPendingOnlyOverlay: true,
      composerMounted: true,
      hidden: false,
      inert: false,
    });
    // A provider-native subagent mounts the composer only for its pending card.
    expect(composerOverlayState({ ...base, isProviderSubagent: true })).toMatchObject({
      composerMounted: true,
      hidden: false,
      inert: false,
    });
  });
  it("hides and disables the overlay when the peek does not allow pending actions", () => {
    for (const input of [
      { ...base, allowPendingRequestActions: false },
      { ...base, hasPendingRequestControls: false },
    ]) {
      expect(composerOverlayState(input)).toMatchObject({
        showPendingOnlyOverlay: false,
        hidden: true,
        inert: true,
      });
    }
    expect(
      composerOverlayState({ ...base, allowPendingRequestActions: false, isProviderSubagent: true })
        .composerMounted,
    ).toBe(false);
  });
  it("keeps a full thread's composer visible, and inert only while a checkpoint reverts", () => {
    const full = { ...base, transcriptOnly: false, hasPendingRequestControls: false };
    expect(composerOverlayState(full)).toEqual({
      showPendingOnlyOverlay: false,
      composerMounted: true,
      hidden: false,
      inert: false,
    });
    expect(composerOverlayState({ ...full, isRevertingCheckpoint: true })).toMatchObject({
      hidden: false,
      inert: true,
    });
  });
});

describe("isPendingPersonCardOnLiveRun", () => {
  const card = (fields: Record<string, unknown>) =>
    ({ runId: RunId.make("run-1"), ...fields }) as unknown as Parameters<
      typeof isPendingPersonCardOnLiveRun
    >[0];
  const access = card({ type: "access_request", accessStatus: "pending" });
  const secret = card({ type: "secret_request", secretStatus: "pending" });
  const run = (status: string) =>
    [{ id: RunId.make("run-1"), status }] as unknown as Parameters<
      typeof isPendingPersonCardOnLiveRun
    >[1];
  it("counts pending access and secret cards whose run still waits", () => {
    for (const status of ["running", "waiting", "starting", "preparing", "queued"]) {
      expect(isPendingPersonCardOnLiveRun(access, run(status))).toBe(true);
      expect(isPendingPersonCardOnLiveRun(secret, run(status))).toBe(true);
    }
    // An unknown run is not proof that it ended.
    expect(isPendingPersonCardOnLiveRun(access, [])).toBe(true);
  });
  it("drops a card whose run ended, and answered cards", () => {
    for (const status of ["completed", "failed", "cancelled", "interrupted", "rolled_back"]) {
      expect(isPendingPersonCardOnLiveRun(access, run(status))).toBe(false);
      expect(isPendingPersonCardOnLiveRun(secret, run(status))).toBe(false);
    }
    expect(
      isPendingPersonCardOnLiveRun(
        card({ type: "access_request", accessStatus: "allowed" }),
        run("running"),
      ),
    ).toBe(false);
    expect(
      isPendingPersonCardOnLiveRun(
        card({ type: "secret_request", secretStatus: "provided" }),
        run("running"),
      ),
    ).toBe(false);
    expect(isPendingPersonCardOnLiveRun(card({ type: "assistant_message" }), run("running"))).toBe(
      false,
    );
  });
});

describe("newestLivePendingAccessRequest", () => {
  type Rows = Parameters<typeof newestLivePendingAccessRequest>[0];
  type Runs = Parameters<typeof newestLivePendingAccessRequest>[1];
  const row = (id: string, runId: string, fields: Record<string, unknown> = {}) => ({
    visibility: "local",
    item: { id, type: "access_request", accessStatus: "pending", runId, ...fields },
  });
  const runs = [
    { id: RunId.make("run-live"), status: "waiting" },
    { id: RunId.make("run-ended"), status: "completed" },
  ] as unknown as Runs;
  const pick = (rows: ReadonlyArray<unknown>) =>
    newestLivePendingAccessRequest(rows as Rows, runs)?.id ?? null;

  it("takes the newest access card whose run still waits", () => {
    expect(pick([row("older", "run-live"), row("newer", "run-live")])).toBe("newer");
  });
  it("skips an ended run's access card next to a live one", () => {
    expect(pick([row("live", "run-live"), row("ended", "run-ended")])).toBe("live");
    expect(pick([row("ended", "run-ended")])).toBeNull();
  });
  it("skips inherited rows, answered cards and other items", () => {
    expect(
      pick([
        { ...row("inherited", "run-live"), visibility: "inherited" },
        row("answered", "run-live", { accessStatus: "allowed" }),
        row("secret", "run-live", { type: "secret_request", secretStatus: "pending" }),
      ]),
    ).toBeNull();
  });
});
