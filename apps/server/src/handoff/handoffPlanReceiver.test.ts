/**
 * What a receiving machine answers for a thread on a track (1934): a Complex
 * thread is confirmed on this machine's real Complex entries. Its Daily
 * entries that may take complex work count only when the source allows a
 * Daily fallback, this machine's own switch is on and it has no Complex entry.
 */
import { describe, expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type ModelSelection,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
  ThreadId,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { projectFixture } from "../project/ProjectWorkspace.testkit.ts";
import type { PeerCheckRequest } from "./handoffPlan.ts";
import { HandoffRefusal, type ReceiverCaller } from "./HandoffReceiver.ts";
import { makeAccountRefusal, makePeerCheck } from "./handoffPlanReceiver.ts";
import { EMPTY_HANDOFF_DOCUMENT } from "./handoffState.ts";
import {
  HANDOFF_APP_VERSION,
  HANDOFF_CAPABILITIES,
  HANDOFF_PROTOCOL_VERSION,
} from "./handoffWire.ts";

const SOURCE = EnvironmentId.make("env-source");
const projectId = ProjectId.make("project:handoff-peer");
const claude = ProviderInstanceId.make("claudeAgent");
const fable: ModelSelection = { instanceId: claude, model: "claude-fable-5-2" };
const opus: ModelSelection = { instanceId: claude, model: "claude-opus-5-5" };

const plan: ServerProvider = {
  instanceId: claude,
  driver: ProviderDriverKind.make("claudeAgent"),
  enabled: true,
  installed: true,
  version: "test",
  status: "ready",
  auth: { status: "authenticated", type: "max" },
  checkedAt: "2026-12-18T00:00:00.000Z",
  models: [
    { slug: "claude-fable-5-2", name: "Claude Fable 5.2", isCustom: false, capabilities: null },
    { slug: "claude-opus-5-5", name: "Claude Opus 5.5", isCustom: false, capabilities: null },
  ],
  slashCommands: [],
  skills: [],
};

const codex = ProviderInstanceId.make("codex");
const luna: ModelSelection = { instanceId: codex, model: "gpt-6-luna" };
const freeOnly: ServerProvider = {
  ...plan,
  instanceId: codex,
  driver: ProviderDriverKind.make("codex"),
  auth: { status: "authenticated", type: "chatgpt" },
  models: [{ slug: "gpt-6-luna", name: "GPT-6 Luna", isCustom: false, capabilities: null }],
};

const peerCheck = (
  modelLanes: ServerSettings["modelLanes"],
  providers: ReadonlyArray<ServerProvider> = [plan],
) =>
  makePeerCheck({
    label: "Mini",
    at: (message) => `Mini: ${message}`,
    environmentId: "env-mini",
    sameSource: () => Effect.void,
    document: Effect.succeed(EMPTY_HANDOFF_DOCUMENT),
    localProject: () => Effect.succeed(projectFixture(projectId)),
    inGrant: () => true,
    accountRefusal: makeAccountRefusal((message) => `Mini: ${message}`),
    getProviders: Effect.succeed(providers),
    getSettings: Effect.succeed({
      ...DEFAULT_SERVER_SETTINGS,
      modelLanes,
      projectSettingsOverrides: { [projectId]: { threadModelMode: "tracks" } },
    } as ServerSettings),
    refuse: (status, code, message) => new HandoffRefusal({ status, code, message }),
  });

const caller: ReceiverCaller = { sourceEnvironmentId: SOURCE, grant: null };

const complexThread = (
  modelSelection: ModelSelection,
  allowDailyFallback?: boolean,
): PeerCheckRequest => ({
  sourceEnvironmentId: SOURCE,
  sourceLabel: "M4",
  protocolVersion: HANDOFF_PROTOCOL_VERSION,
  appVersion: HANDOFF_APP_VERSION,
  capabilities: HANDOFF_CAPABILITIES,
  start: "manual",
  thresholdPercent: null,
  threads: [
    {
      sourceThreadId: ThreadId.make("thread:hard"),
      sourceProjectId: projectId,
      modelSelection,
      track: "complex",
      driverKind: "claudeAgent",
      accountFingerprints: [],
      ...(allowDailyFallback === undefined ? {} : { allowDailyFallback }),
    },
  ],
});

const noComplex = { check: "model", message: "Mini: nothing on the Complex track is set up here" };

describe("makePeerCheck on a Complex thread (1934)", () => {
  it.effect("never answers with its Daily entries when its Complex was emptied", () =>
    Effect.gen(function* () {
      // Switch on (the default): this machine would start its own complex work on Daily,
      // but a Complex thread from another machine is no Daily thread here.
      for (const modelLanes of [
        { complex: [], routine: [opus], complexEmpty: true },
        { complex: [], routine: [opus], complexEmpty: true, complexFallsBackToDaily: false },
      ]) {
        const answer = yield* peerCheck(modelLanes)(caller, complexThread(fable));
        const [result] = answer.results;
        expect(result?.evidence).toBeNull();
        expect(result?.failures).toEqual([noComplex]);
      }
    }),
  );

  it.effect(
    "answers with its Daily entries when the source allows it and its own switch is on",
    () =>
      Effect.gen(function* () {
        const emptied = { complex: [], routine: [opus], complexEmpty: true };
        const answer = yield* peerCheck(emptied)(caller, complexThread(fable, true));
        expect(answer.results[0]?.failures).toEqual([]);
        expect(answer.results[0]?.evidence?.modelSelection).toEqual(opus);
        // An explicit false from the source is the same as no flag.
        const refused = yield* peerCheck(emptied)(caller, complexThread(fable, false));
        expect(refused.results[0]?.evidence).toBeNull();
        expect(refused.results[0]?.failures).toEqual([noComplex]);
      }),
  );

  it.effect("keeps to Complex when its own switch is off, whatever the source allows", () =>
    Effect.gen(function* () {
      const answer = yield* peerCheck({
        complex: [],
        routine: [opus],
        complexEmpty: true,
        complexFallsBackToDaily: false,
      })(caller, complexThread(fable, true));
      expect(answer.results[0]?.evidence).toBeNull();
      expect(answer.results[0]?.failures).toEqual([noComplex]);
    }),
  );

  it.effect("answers with a real Complex entry before any Daily one, even when allowed", () =>
    Effect.gen(function* () {
      const answer = yield* peerCheck({ complex: [fable], routine: [opus] })(
        caller,
        complexThread(opus, true),
      );
      expect(answer.results[0]?.failures).toEqual([]);
      expect(answer.results[0]?.evidence?.modelSelection).toEqual(fable);
    }),
  );

  it.effect("answers with a free Daily model when allowed and Complex is empty", () =>
    Effect.gen(function* () {
      const answer = yield* peerCheck({ complex: [], routine: [luna], complexEmpty: true }, [
        freeOnly,
      ])(caller, complexThread(fable, true));
      expect(answer.results[0]?.failures).toEqual([]);
      expect(answer.results[0]?.evidence?.modelSelection).toEqual(luna);
    }),
  );

  it.effect("confirms its real Complex entry", () =>
    Effect.gen(function* () {
      const answer = yield* peerCheck({ complex: [fable], routine: [opus] })(
        caller,
        complexThread(fable),
      );
      expect(answer.results[0]?.failures).toEqual([]);
      expect(answer.results[0]?.evidence?.modelSelection).toEqual(fable);
    }),
  );
});
