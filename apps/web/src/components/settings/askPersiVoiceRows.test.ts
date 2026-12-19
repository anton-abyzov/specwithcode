import type {
  LiveAgentPermissionReport,
  LiveAgentPermissions,
} from "@specweave-studio/shared/liveAgent/protocol";
import { expect, it } from "vite-plus/test";
import { shownVoiceRows, voiceRows } from "./askPersiVoiceRows";

const report = (voice: Partial<LiveAgentPermissions>): LiveAgentPermissionReport => ({
  permissions: {
    screen: "granted",
    accessibility: "granted",
    inputMonitoring: "notRequired",
    microphone: "missing",
    speech: "missing",
    ...voice,
  },
  required: ["accessibility", "screen"],
  ready: true,
  modes: [],
});
const rows = (
  voice: Partial<LiveAgentPermissions>,
  extra: Partial<Parameters<typeof voiceRows>[0]> = {},
) =>
  voiceRows({
    shown: ["microphone", "speech"],
    report: report(voice),
    allowedBefore: [],
    phase: null,
    ...extra,
  }).map((row) => `${row.name}:${row.status}${row.revoked ? ":revoked" : ""}`);

it("keeps a voice row listed after macOS allows it", () => {
  const shown = shownVoiceRows([], report({}));
  expect(shown).toEqual(["microphone", "speech"]);
  const after = report({ microphone: "granted" });
  expect(shownVoiceRows(shown, after)).toBe(shown);
  expect(rows({ microphone: "granted" })).toEqual(["microphone:allowed", "speech:ask"]);
  expect(rows({ microphone: "granted", speech: "granted" })).toEqual([
    "microphone:allowed",
    "speech:allowed",
  ]);
});

it("tells allowed, listening and no input apart, and names off, blocked and taken back", () => {
  const mic = { microphone: "granted", speech: "granted" } as const;
  expect(rows(mic, { phase: "listening" })[0]).toBe("microphone:listening");
  expect(rows(mic, { phase: "recognizing" })).toEqual(["microphone:listening", "speech:allowed"]);
  expect(rows(mic, { phase: "noMicrophone" })[0]).toBe("microphone:noInput");
  expect(rows(mic, { phase: "heard" })[0]).toBe("microphone:allowed");
  expect(rows({ microphone: "denied", speech: "restricted" })).toEqual([
    "microphone:off",
    "speech:blocked",
  ]);
  // Allowed earlier in this window, then turned off: the row says so and offers the way back.
  expect(rows({ microphone: "denied" }, { allowedBefore: ["microphone"] })[0]).toBe(
    "microphone:off:revoked",
  );
  expect(rows({ microphone: "missing" }, { allowedBefore: ["microphone"] })[0]).toBe(
    "microphone:ask:revoked",
  );
  // The local speech model needs no Speech Recognition: no row is added for it.
  expect(shownVoiceRows([], report({ speech: "notRequired" }))).toEqual(["microphone"]);
  expect(rows({ speech: "notRequired" })).toEqual(["microphone:ask"]);
});
