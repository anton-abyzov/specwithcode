import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EnvironmentId, OrchestratorMcpFailure } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as PersonalDataAccess from "./PersonalDataAccess.ts";
import {
  actsAsOwner,
  allowedPersonalDataSources,
  personalDataSourceOfTool,
  requirePersonalData,
} from "./personalDataGate.ts";

const m4 = { environmentId: EnvironmentId.make("env-m4"), label: "m4" };
const m1 = { environmentId: EnvironmentId.make("env-m1"), label: "m1" };
const gmailSearch = { source: "gmail" as const, tool: "studio_google_gmail_search" };

/** Builds the service again over the same state folder, as a restart does. */
const withService = <A, E>(
  body: (service: PersonalDataAccess.PersonalDataAccessShape) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    return yield* body(yield* PersonalDataAccess.PersonalDataAccess);
  }).pipe(Effect.provide(PersonalDataAccess.layer));

const withStateDir = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "studio-personal-data-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  );

const teamGrant = (machine: typeof m4) => ({
  grant: { coordinatorEnvironmentId: machine.environmentId, kind: "team" as const },
  coordinatorLabel: machine.label,
});

it.effect("allows nothing by default and keeps one request per machine and source", () =>
  withStateDir(
    withService((service) =>
      Effect.gen(function* () {
        assert.isFalse(yield* service.check({ ...m4, ...gmailSearch }));
        assert.isFalse(yield* service.check({ ...m4, ...gmailSearch }));
        const status = yield* service.status([m4, m1]);
        assert.deepEqual(
          status.machines.map((machine) => [machine.label, machine.sources, machine.requested]),
          [
            ["m4", [], ["gmail"]],
            ["m1", [], []],
          ],
        );
        // The repeat within ten minutes is one log line.
        assert.deepEqual(
          status.log.map((entry) => [entry.label, entry.source, entry.action, entry.tool]),
          [["m4", "gmail", "refused", "studio_google_gmail_search"]],
        );
      }),
    ),
  ),
);

it.effect(
  "allowing one source opens only that source for that machine and clears its request",
  () =>
    withStateDir(
      withService((service) =>
        Effect.gen(function* () {
          yield* service.check({ ...m4, ...gmailSearch });
          yield* service.set(
            { environmentId: m4.environmentId, source: "gmail", change: "allow" },
            "m4",
          );
          assert.isTrue(yield* service.check({ ...m4, ...gmailSearch }));
          assert.isFalse(
            yield* service.check({ ...m4, source: "drive", tool: "studio_google_drive_search" }),
          );
          assert.isFalse(yield* service.check({ ...m1, ...gmailSearch }));
          const m4Status = (yield* service.status([m4])).machines.find(
            (machine) => machine.environmentId === m4.environmentId,
          );
          assert.deepEqual(m4Status?.sources, ["gmail"]);
          assert.deepEqual(m4Status?.requested, ["drive"]);
        }),
      ),
    ),
);

it.effect("revoking refuses again, and dismissing clears a request without allowing", () =>
  withStateDir(
    withService((service) =>
      Effect.gen(function* () {
        const gmail = { environmentId: m4.environmentId, source: "gmail" as const };
        yield* service.set({ ...gmail, change: "allow" }, "m4");
        yield* service.set({ ...gmail, change: "revoke" }, "m4");
        assert.isFalse(yield* service.check({ ...m4, ...gmailSearch }));
        yield* service.set({ ...gmail, change: "dismiss" }, "m4");
        const status = yield* service.status([m4]);
        assert.deepEqual(status.machines[0]?.sources, []);
        assert.deepEqual(status.machines[0]?.requested, []);
        assert.deepEqual(
          status.log.map((entry) => entry.action),
          ["dismissed", "refused", "revoked", "granted"],
        );
      }),
    ),
  ),
);

it.effect("grants, requests and the log survive a restart", () =>
  withStateDir(
    Effect.gen(function* () {
      yield* withService((service) =>
        Effect.gen(function* () {
          yield* service.set(
            { environmentId: m4.environmentId, source: "calendar", change: "allow" },
            "m4",
          );
          yield* service.check({ ...m1, ...gmailSearch });
        }),
      );
      yield* withService((service) =>
        Effect.gen(function* () {
          assert.isTrue(
            yield* service.check({
              ...m4,
              source: "calendar",
              tool: "studio_google_calendar_events",
            }),
          );
          // A machine that no longer runs work here still shows what it holds or asked.
          const status = yield* service.status([]);
          assert.deepEqual(
            status.machines.map((machine) => [machine.label, machine.sources, machine.requested]),
            [
              ["m4", ["calendar"], []],
              ["m1", [], ["gmail"]],
            ],
          );
          assert.deepEqual(
            status.log.map((entry) => entry.action),
            ["used", "refused", "granted"],
          );
        }),
      );
    }),
  ),
);

it.effect("logs a repeated read again after ten minutes and caps the log", () =>
  withStateDir(
    withService((service) =>
      Effect.gen(function* () {
        yield* service.set(
          { environmentId: m4.environmentId, source: "gmail", change: "allow" },
          "m4",
        );
        for (let index = 0; index < PersonalDataAccess.PERSONAL_DATA_LOG_LIMIT + 20; index += 1) {
          yield* service.check({ ...m4, ...gmailSearch });
          yield* TestClock.adjust(PersonalDataAccess.PERSONAL_DATA_LOG_REPEAT_MS + 1);
        }
        const { log } = yield* service.status([m4]);
        assert.equal(log.length, PersonalDataAccess.PERSONAL_DATA_LOG_LIMIT);
        assert.isTrue(log.every((entry) => entry.action === "used"));
      }),
    ),
  ),
);

it.effect("without the layer nothing is allowed", () =>
  Effect.gen(function* () {
    const service = yield* PersonalDataAccess.PersonalDataAccess;
    assert.isFalse(yield* service.check({ ...m4, ...gmailSearch }));
  }),
);

it.effect("a file a newer server wrote keeps every grant this server knows", () =>
  withStateDir(
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      yield* fs.writeFileString(
        path.join(config.stateDir, PersonalDataAccess.PERSONAL_DATA_ACCESS_FILE),
        JSON.stringify({
          version: 1,
          grants: { "env-m4": ["gmail", "teams"], "env-m1": ["teams"] },
          requests: { "env-m1": ["slack", "teams"] },
          log: [
            {
              at: "2026-12-10T10:00:00.000Z",
              environmentId: "env-m4",
              label: "m4",
              source: "teams",
              action: "used",
            },
            {
              at: "2026-12-10T10:01:00.000Z",
              environmentId: "env-m4",
              label: "m4",
              source: "gmail",
              action: "granted",
            },
          ],
        }),
      );
      yield* withService((service) =>
        Effect.gen(function* () {
          assert.isTrue(yield* service.check({ ...m4, ...gmailSearch }));
          const status = yield* service.status([m4, m1]);
          assert.deepEqual(
            status.machines.map((machine) => [machine.label, machine.sources, machine.requested]),
            [
              ["m4", ["gmail"], []],
              ["m1", [], ["slack"]],
            ],
          );
          assert.deepEqual(
            status.log.map((entry) => [entry.source, entry.action]),
            [
              ["gmail", "used"],
              ["gmail", "granted"],
            ],
          );
        }),
      );
    }),
  ),
);

it.effect("a save keeps a newer server's sources and log lines in the file unchanged", () =>
  withStateDir(
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const filePath = path.join(config.stateDir, PersonalDataAccess.PERSONAL_DATA_ACCESS_FILE);
      const teamsUsed = {
        at: "2026-12-10T10:00:00.000Z",
        environmentId: "env-m4",
        label: "m4",
        source: "teams",
        action: "used",
      };
      yield* fs.writeFileString(
        filePath,
        JSON.stringify({
          version: 1,
          grants: { "env-m4": ["gmail", "teams"], "env-m1": ["teams"] },
          requests: { "env-m1": ["teams"] },
          log: [teamsUsed],
        }),
      );
      yield* withService((service) =>
        Effect.gen(function* () {
          // A source this server does not know never opens a known one.
          assert.isFalse(
            yield* service.check({ ...m1, source: "slack", tool: "studio_slack_search" }),
          );
          yield* service.set(
            { environmentId: m4.environmentId, source: "gmail", change: "revoke" },
            "m4",
          );
          // A machine holding only an unknown source is not listed.
          assert.deepEqual(
            (yield* service.status([])).machines.map((machine) => machine.label),
            ["m1"],
          );
        }),
      );
      const saved = JSON.parse(yield* fs.readFileString(filePath));
      assert.deepEqual(saved.grants, { "env-m4": ["teams"], "env-m1": ["teams"] });
      assert.deepEqual(saved.requests, { "env-m1": ["teams", "slack"] });
      assert.deepEqual(saved.log[0], teamsUsed);
      assert.deepEqual(
        saved.log.map((entry: { source: string; action: string }) => [entry.source, entry.action]),
        [
          ["teams", "used"],
          ["slack", "refused"],
          ["gmail", "revoked"],
        ],
      );
    }),
  ),
);

it("maps each Slack tool to Slack, except its status", () => {
  assert.equal(personalDataSourceOfTool("studio_slack_search"), "slack");
  assert.equal(personalDataSourceOfTool("studio_slack_read_channel"), "slack");
  assert.equal(personalDataSourceOfTool("studio_slack_read_thread"), "slack");
  assert.equal(personalDataSourceOfTool("studio_slack_propose_send"), "slack");
  assert.equal(personalDataSourceOfTool("studio_slack_send_message"), "slack");
  // Like Google's, the status reads no messages and reports the missing grant itself.
  assert.isUndefined(personalDataSourceOfTool("studio_slack_status"));
});

it.effect("Slack reads follow the machine's grant, and other machines never send", () =>
  withStateDir(
    Effect.gen(function* () {
      const refused = yield* requirePersonalData(teamGrant(m4), "studio_slack_search").pipe(
        Effect.flip,
      );
      assert.equal(refused.code, "capability_denied");
      assert.include(refused.message, "Slack");
      assert.include(refused.message, "Settings > Integrations > Slack > Other machines");

      const service = yield* PersonalDataAccess.PersonalDataAccess;
      yield* service.set(
        { environmentId: m4.environmentId, source: "slack", change: "allow" },
        "m4",
      );
      yield* requirePersonalData(teamGrant(m4), "studio_slack_read_channel");
      for (const tool of ["studio_slack_propose_send", "studio_slack_send_message"]) {
        const write = yield* requirePersonalData(teamGrant(m4), tool).pipe(Effect.flip);
        assert.instanceOf(write, OrchestratorMcpFailure);
        assert.equal(write.code, "capability_denied");
        assert.notInclude(write.message, "Gmail");
        assert.include(write.message, "Settings > Integrations > Slack > Other machines");
      }
      // Gmail stays closed: a Slack grant is for Slack only.
      assert.isTrue(
        yield* requirePersonalData(teamGrant(m4), "studio_google_gmail_read").pipe(
          Effect.isFailure,
        ),
      );
      // The owner's own machine sends as the owner.
      yield* requirePersonalData(
        {
          grant: { coordinatorEnvironmentId: m1.environmentId, kind: "own" },
          coordinatorLabel: "m1",
        },
        "studio_slack_send_message",
      );
    }).pipe(Effect.provide(PersonalDataAccess.layer)),
  ),
);

it.effect("the writing style is gated and never opens to another person's machine", () =>
  withStateDir(
    Effect.gen(function* () {
      assert.equal(personalDataSourceOfTool("studio_writing_style_read"), "gmail");
      const service = yield* PersonalDataAccess.PersonalDataAccess;
      yield* service.set(
        { environmentId: m4.environmentId, source: "gmail", change: "allow" },
        "m4",
      );
      yield* service.set(
        { environmentId: m4.environmentId, source: "slack", change: "allow" },
        "m4",
      );
      // A Gmail and Slack read grant opens Gmail, never the style learned from it.
      yield* requirePersonalData(teamGrant(m4), "studio_google_gmail_read");
      const refused = yield* requirePersonalData(teamGrant(m4), "studio_writing_style_read").pipe(
        Effect.flip,
      );
      assert.equal(refused.code, "capability_denied");
      assert.include(refused.message, "writing style");
      // The owner's own machine reads it.
      yield* requirePersonalData(
        {
          grant: { coordinatorEnvironmentId: m1.environmentId, kind: "own" },
          coordinatorLabel: "m1",
        },
        "studio_writing_style_read",
      );
    }).pipe(Effect.provide(PersonalDataAccess.layer)),
  ),
);

it("maps each Google tool to its source", () => {
  assert.equal(personalDataSourceOfTool("studio_google_gmail_send_draft"), "gmail");
  assert.equal(personalDataSourceOfTool("studio_google_calendar_events"), "calendar");
  assert.equal(personalDataSourceOfTool("studio_google_drive_read"), "drive");
  assert.isUndefined(personalDataSourceOfTool("studio_google_status"));
  assert.isTrue(actsAsOwner({ kind: "own" }));
  assert.isFalse(actsAsOwner({ kind: "team", legacy: true }));
  assert.isFalse(actsAsOwner({ kind: "team" }));
  assert.isFalse(actsAsOwner({}));
});

it.effect("the owner's own thread reads without a grant and leaves no trace", () =>
  withStateDir(
    Effect.gen(function* () {
      yield* requirePersonalData(undefined, "studio_google_gmail_search");
      const service = yield* PersonalDataAccess.PersonalDataAccess;
      assert.deepEqual((yield* service.status([])).log, []);
    }).pipe(Effect.provide(PersonalDataAccess.layer)),
  ),
);

it.effect("another machine's work is refused by name until its source is allowed", () =>
  withStateDir(
    Effect.gen(function* () {
      const refused = yield* requirePersonalData(teamGrant(m4), "studio_google_gmail_read").pipe(
        Effect.flip,
      );
      assert.instanceOf(refused, OrchestratorMcpFailure);
      assert.equal(refused.code, "capability_denied");
      assert.include(refused.message, "Gmail");
      assert.include(refused.message, "m4");
      assert.include(refused.message, "Settings > Persi > Google account > Other machines");

      const service = yield* PersonalDataAccess.PersonalDataAccess;
      yield* service.set(
        { environmentId: m4.environmentId, source: "gmail", change: "allow" },
        "m4",
      );
      yield* requirePersonalData(teamGrant(m4), "studio_google_gmail_read");
      // Calendar and Drive stay closed, and so does every other machine.
      assert.isTrue(
        yield* requirePersonalData(teamGrant(m4), "studio_google_calendar_events").pipe(
          Effect.isFailure,
        ),
      );
      assert.isTrue(
        yield* requirePersonalData(teamGrant(m4), "studio_google_drive_search").pipe(
          Effect.isFailure,
        ),
      );
      assert.isTrue(
        yield* requirePersonalData(teamGrant(m1), "studio_google_gmail_read").pipe(
          Effect.isFailure,
        ),
      );

      yield* service.set(
        { environmentId: m4.environmentId, source: "gmail", change: "revoke" },
        "m4",
      );
      assert.isTrue(
        yield* requirePersonalData(teamGrant(m4), "studio_google_gmail_read").pipe(
          Effect.isFailure,
        ),
      );
    }).pipe(Effect.provide(PersonalDataAccess.layer)),
  ),
);

it.effect("the owner's own machine reads as the owner, and the read is logged", () =>
  withStateDir(
    Effect.gen(function* () {
      yield* requirePersonalData(
        {
          grant: { coordinatorEnvironmentId: m1.environmentId, kind: "own" },
          coordinatorLabel: "m1",
        },
        "studio_google_drive_read",
      );
      const service = yield* PersonalDataAccess.PersonalDataAccess;
      const status = yield* service.status([{ ...m1, ownMachine: true }]);
      assert.isTrue(status.machines[0]?.ownMachine);
      assert.deepEqual(
        status.log.map((entry) => [entry.label, entry.source, entry.action]),
        [["m1", "drive", "used"]],
      );
    }).pipe(Effect.provide(PersonalDataAccess.layer)),
  ),
);

it.effect("a non-own machine cannot create drafts or send mail even with Gmail read access", () =>
  withStateDir(
    Effect.gen(function* () {
      const service = yield* PersonalDataAccess.PersonalDataAccess;
      yield* service.set(
        { environmentId: m4.environmentId, source: "gmail", change: "allow" },
        "m4",
      );
      yield* service.set(
        { environmentId: m4.environmentId, source: "calendar", change: "allow" },
        "m4",
      );
      for (const tool of [
        "studio_google_gmail_create_draft",
        "studio_google_gmail_propose_send",
        "studio_google_gmail_send_draft",
      ]) {
        const refused = yield* requirePersonalData(teamGrant(m4), tool).pipe(Effect.flip);
        assert.instanceOf(refused, OrchestratorMcpFailure);
        assert.equal(refused.code, "capability_denied");
      }
      assert.deepEqual(yield* allowedPersonalDataSources(teamGrant(m4)), ["gmail", "calendar"]);
      assert.isUndefined(yield* allowedPersonalDataSources(undefined));
    }).pipe(Effect.provide(PersonalDataAccess.layer)),
  ),
);

it.effect("a legacy grant never bypasses personal-data checks even if classified as own", () =>
  withStateDir(
    Effect.gen(function* () {
      const legacyOwn = {
        grant: { coordinatorEnvironmentId: m1.environmentId, kind: "own" as const, legacy: true },
        coordinatorLabel: "m1",
      };
      const refused = yield* requirePersonalData(legacyOwn, "studio_google_gmail_read").pipe(
        Effect.flip,
      );
      assert.instanceOf(refused, OrchestratorMcpFailure);
      assert.equal(refused.code, "capability_denied");
      const draftRefused = yield* requirePersonalData(
        legacyOwn,
        "studio_google_gmail_create_draft",
      ).pipe(Effect.flip);
      assert.instanceOf(draftRefused, OrchestratorMcpFailure);
      assert.equal(draftRefused.code, "capability_denied");
      assert.deepEqual(yield* allowedPersonalDataSources(legacyOwn), []);
    }).pipe(Effect.provide(PersonalDataAccess.layer)),
  ),
);
