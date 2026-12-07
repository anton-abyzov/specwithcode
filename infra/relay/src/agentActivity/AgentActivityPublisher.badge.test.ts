import type {
  RelayAgentActivityState,
  RelayDeliveryResult,
} from "@specweave-studio/contracts/relay";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as AgentActivityPublisher from "./AgentActivityPublisher.ts";
import * as AgentActivityRows from "./AgentActivityRows.ts";
import * as ApnsDeliveries from "./ApnsDeliveries.ts";
import * as FcmDeliveries from "./FcmDeliveries.ts";
import * as LiveActivities from "./LiveActivities.ts";
import * as EnvironmentLinks from "../environments/EnvironmentLinks.ts";

function state(phase: RelayAgentActivityState["phase"]): RelayAgentActivityState {
  return {
    environmentId: "env" as RelayAgentActivityState["environmentId"],
    threadId: "thread" as RelayAgentActivityState["threadId"],
    projectTitle: "Project",
    threadTitle: "Thread",
    modelTitle: "model",
    phase,
    headline: "Headline",
    updatedAt: "1970-01-01T00:00:00.000Z",
    deepLink: "/",
  };
}

const iphone: LiveActivities.TargetRow = {
  user_id: "dev:alice",
  device_id: "iphone",
  platform: "ios",
  ios_major_version: 26,
  app_version: "1.0.0",
  bundle_id: null,
  aps_environment: null,
  push_token: "push-token",
  push_to_start_token: null,
  preferences_json: "{}",
  activity_push_token: null,
  remote_start_queued_at: null,
  remote_started_at: null,
  ended_at: null,
  last_aggregate_json: null,
  last_live_activity_delivery_at: null,
};

const pushResult: RelayDeliveryResult = {
  deviceId: "iphone",
  kind: "push_notification",
  ok: true,
  apnsStatus: null,
  apnsReason: null,
  apnsId: null,
};

function publishWith(input: {
  readonly previous: RelayAgentActivityState | null;
  readonly next: RelayAgentActivityState | null;
  readonly alerted?: boolean;
}) {
  const badges: Array<string> = [];
  const run = Effect.gen(function* () {
    const publisher = yield* AgentActivityPublisher.AgentActivityPublisher;
    yield* publisher.publish({
      environmentId: "env",
      environmentPublicKey: "key",
      threadId: "thread",
      state: input.next,
    });
    return badges;
  }).pipe(
    Effect.provide(
      AgentActivityPublisher.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(AgentActivityRows.AgentActivityRows, {
              upsert: () => Effect.void,
              remove: () => Effect.void,
              pruneTerminal: () => Effect.void,
              listForUser: () => Effect.succeed([]),
              getForUserThread: () => Effect.succeed(null),
              get: () => Effect.succeed(input.previous),
              listLinkedForUser: () => Effect.succeed([]),
            }),
            Layer.mock(EnvironmentLinks.EnvironmentLinks, {
              listDeliveryUsersForEnvironment: () =>
                Effect.succeed([
                  { userId: "dev:alice", notificationsEnabled: true, liveActivitiesEnabled: false },
                ]),
            }),
            Layer.mock(LiveActivities.LiveActivities, {
              listTargets: () => Effect.succeed([iphone]),
            }),
            Layer.succeed(ApnsDeliveries.ApnsDeliveries, {
              sendForTarget: () => Effect.succeed(null),
              sendPushNotificationForTarget: () =>
                Effect.succeed(input.alerted === true ? pushResult : null),
              sendBadgeForTarget: (badge) =>
                Effect.sync(() => {
                  badges.push(badge.threadId);
                  return null;
                }),
              sendLiveActivity: () => Effect.die("unused"),
              sendPushNotification: () => Effect.die("unused"),
              processSignedJob: () => Effect.die("unused"),
            }),
            Layer.succeed(FcmDeliveries.FcmDeliveries, {
              enqueue: () => Effect.succeed(null),
              process: () => Effect.void,
            }),
          ),
        ),
      ),
    ),
  );
  return run;
}

describe("AgentActivityPublisher app badge", () => {
  it.effect("pushes the badge when a thread stops waiting without an alert", () =>
    Effect.gen(function* () {
      expect(
        yield* publishWith({ previous: state("waiting_for_input"), next: state("running") }),
      ).toEqual(["thread"]);
    }),
  );

  it.effect("pushes the badge when a waiting thread is deleted", () =>
    Effect.gen(function* () {
      expect(yield* publishWith({ previous: state("waiting_for_approval"), next: null })).toEqual([
        "thread",
      ]);
    }),
  );

  it.effect("pushes the badge even when an alert was queued, which may still be skipped", () =>
    Effect.gen(function* () {
      expect(
        yield* publishWith({
          previous: state("running"),
          next: state("waiting_for_input"),
          alerted: true,
        }),
      ).toEqual(["thread"]);
    }),
  );

  it.effect("sends no badge push when the waiting state did not change", () =>
    Effect.gen(function* () {
      expect(yield* publishWith({ previous: state("running"), next: state("completed") })).toEqual(
        [],
      );
      expect(
        yield* publishWith({
          previous: state("waiting_for_input"),
          next: { ...state("waiting_for_input"), headline: "Still asking" },
        }),
      ).toEqual([]);
    }),
  );

  it.effect("treats a quiet waiting thread as not waiting", () =>
    Effect.gen(function* () {
      expect(
        yield* publishWith({
          previous: state("running"),
          next: { ...state("waiting_for_input"), quiet: true },
        }),
      ).toEqual([]);
    }),
  );
});
