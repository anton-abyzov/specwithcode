import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Layer from "effect/Layer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as BundleService from "./BundleService.ts";
import * as BundleStore from "./BundleStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { SensitivePathsHomeDirectory } from "../workspace/WorkspaceSensitivePaths.ts";
import { ProjectStoreV2 } from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreV2 } from "../orchestration-v2/ProjectionStore.ts";
import { expect, it } from "@effect/vitest";
import { ProjectId, ShareBundleId } from "@specweave-studio/contracts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as SqlClient from "effect/sql/SqlClient";
import { runMigrations } from "../persistence/Migrations.ts";
import migrate from "../persistence/Migrations/082_ShareGrantsAndEvents.ts";
import {
  CLOUD_ENDPOINT_RUNTIME_CONFIG,
  CLOUD_LINKED_USER_ID,
  persistConnectOrigin,
} from "../cloud/config.ts";
import { ServerSecretStore, layer as secretsLayer } from "../auth/ServerSecretStore.ts";
import { clientKey, dayMs, shareEvents, storedClientKey } from "./ShareEvents.ts";

const secret = Buffer.alloc(32, 23);
const address = "2001:db8::1";
const bundleId = ShareBundleId.make("c".repeat(32));
const grantId = "a".repeat(32);
const target = { bundleId, grantId };
const key = clientKey(secret, grantId, address, 0);
it("groups IPv6 by /64 and separates grants, UTC days and secrets", () => {
  expect(key).toMatch(/^[0-9a-f]{16}$/);
  expect(clientKey(secret, grantId, "2001:0DB8:0:0:5:6:7:8", dayMs - 1)).toBe(key);
  expect(clientKey(secret, grantId, "2001:db8:0:1::1", 0)).not.toBe(key);
  expect(clientKey(secret, grantId, address, dayMs)).not.toBe(key);
  expect(clientKey(secret, "b".repeat(32), address, 0)).not.toBe(key);
  expect(clientKey(Buffer.alloc(32), grantId, address, 0)).not.toBe(key);
});
it.effect("derives the same key after reopening the stored secret", () =>
  Effect.gen(function* () {
    const first = yield* storedClientKey;
    const second = yield* storedClientKey;
    expect(first(grantId, address, 0)).toBe(key);
    expect(second(grantId, address, 0)).toBe(key);
  }).pipe(
    Effect.provide(
      Layer.mock(ServerSecretStore)({
        getOrCreateRandom: (name, size) => {
          expect(name).toBe("share-access-v1");
          expect(size).toBe(32);
          return Effect.succeed(secret);
        },
      }),
    ),
  ),
);
const memory = NodeSqliteClient.layer({ filename: ":memory:" });
it.effect("appends first access once per client per day and updates hourly counters", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* migrate;
    const log = shareEvents(sql);
    for (const kind of ["open", "file", "open", "zip", "bytes"] as const)
      yield* log.recordAccess(target, key, 2, kind, 5);
    expect(yield* sql`SELECT opens,files,zip_starts,bytes_sent FROM share_access_rollup`).toEqual([
      { opens: 2, files: 1, zip_starts: 1, bytes_sent: 25 },
    ]);
    const first = yield* log.list({ grantId });
    expect(first).toHaveLength(1);
    yield* log.recordAccess(target, key, 3600000, "open");
    yield* log.recordAccess(target, clientKey(secret, grantId, "192.0.2.1", 0), 0, "open");
    yield* log.recordAccess(target, clientKey(secret, grantId, address, dayMs), dayMs, "open", 3);
    expect(yield* log.dailyBytes(grantId, 0)).toBe(25);
    expect(yield* log.dailyBytes(grantId, dayMs)).toBe(3);
    const events = yield* log.list({ grantId });
    expect(events).toHaveLength(3);
    expect(events[2]).toEqual(first[0]);
    for (const kind of ["refused", "passcode_failed", "passcode_locked"] as const)
      yield* log.append({ ...target, kind, clientKey: key, outcome: "denied" });
    expect(JSON.stringify(yield* log.list({}))).not.toContain(address);
    expect(JSON.stringify(yield* sql`SELECT * FROM share_access_rollup`)).not.toContain(address);
  }).pipe(Effect.provide(memory)),
);
it.effect("keeps history for 90 days from deletion and preserves re-imports", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* migrate;
    const log = shareEvents(sql);
    for (const kind of ["made", "exported", "imported", "added_to_project"] as const)
      yield* log.append({ kind, bundleId });
    yield* log.recordAccess(target, key, 0, "open", 10);
    yield* TestClock.setTime(120 * dayMs);
    yield* sql`UPDATE share_access_rollup SET deleted_at=${120 * dayMs} WHERE bundle_id=${bundleId}`;
    yield* log.append({ kind: "deleted", bundleId });
    yield* log.append({ ...target, kind: "refused", clientKey: key, outcome: "denied" });
    yield* log.append({ kind: "imported", bundleId });
    yield* log.prune(210 * dayMs - 1);
    expect(yield* log.list({ bundleId })).toHaveLength(8);
    expect(yield* log.dailyBytes(grantId, 0)).toBe(10);
    yield* log.prune(210 * dayMs);
    expect((yield* log.list({ bundleId })).map((r) => r.kind)).toEqual(["imported"]);
    expect(yield* log.dailyBytes(grantId, 0)).toBe(0);
  }).pipe(Effect.provide(memory)),
);
it.effect.each([false, true])(
  "protects the latest toggle during eviction and pruning (clock reversed: %s)",
  (reversed) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* migrate;
      const events = shareEvents(sql);
      yield* events.insertInTransaction(
        { kind: "web_links_toggled", outcome: "on", source: "person" },
        2000,
      );
      if (reversed)
        yield* events.insertInTransaction(
          { kind: "web_links_toggled", outcome: "off", source: "person" },
          1000,
        );
      yield* sql`WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<${reversed ? 99998 : 99999})
      INSERT INTO share_events(kind,at) SELECT 'made',n+3000 FROM ids`;
      yield* events.insertInTransaction({ kind: "made", bundleId }, 150000);
      yield* events.prune(100 * dayMs);
      expect(yield* sql`SELECT count(*) AS n FROM share_events`).toEqual([{ n: 100000 }]);
      expect(yield* events.lastToggle).toBe(reversed ? null : 1);
      expect(yield* sql`SELECT outcome FROM share_events WHERE kind='web_links_toggled'`).toEqual([
        { outcome: reversed ? "off" : "on" },
      ]);
    }).pipe(Effect.provide(memory)),
);

it.effect("evicts the oldest access event before owner actions at 100000 rows", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* migrate;
    yield* sql`WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n<100000)
 INSERT INTO share_events(kind,at) SELECT CASE WHEN n IN (9,10) THEN 'refused' ELSE 'made' END,n FROM ids`;
    yield* shareEvents(sql).append({ kind: "deleted", bundleId });
    expect(yield* sql`SELECT count(*) AS n FROM share_events`).toEqual([{ n: 100000 }]);
    expect(yield* sql`SELECT id FROM share_events WHERE kind='refused'`).toEqual([{ id: 10 }]);
  }).pipe(Effect.provide(memory)),
);

it.effect.each([false, true])(
  "checks Connect and Web links and preserves committed actions with failing audit writes: %s",
  (failAudit) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const project = yield* fs.makeTempDirectoryScoped().pipe(Effect.flatMap(fs.realPath));
      const projectId = ProjectId.make("fixture");
      yield* fs.writeFileString(path.join(project, "index.html"), "example");
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 82 });
      const service = yield* BundleService.BundleService.pipe(
        Effect.provide(
          BundleService.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                BundleStore.layer,
                Layer.mock(ServerEnvironment)({}),
                Layer.succeed(SensitivePathsHomeDirectory, project),
                Layer.mock(ProjectStoreV2)({
                  get: () =>
                    Effect.succeedSome({
                      workspaceRoot: project,
                      deletedAt: null,
                      workspaceSettings: { kind: "code" },
                    } as never),
                }),
                Layer.mock(ProjectionStoreV2)({}),
              ),
            ),
          ),
        ),
      );
      if (failAudit)
        yield* sql`CREATE TRIGGER reject_post_commit BEFORE INSERT ON share_events
      WHEN NEW.kind IN ('made','exported','deleted','imported','added_to_project')
      BEGIN SELECT RAISE(ABORT,'fixture'); END`;
      const selection = {
        projectId,
        title: "Book",
        items: [{ kind: "path", relativePath: "index.html" }],
      } as const;
      const { digest } = yield* service.preview(selection);
      const {
        manifest: { id, rootHash },
      } = yield* service.freeze({ ...selection, digest });
      const input = {
        bundleId: id,
        rootHash,
        channel: "private-link",
        permission: "view",
      } as const;
      expect(yield* service.sharing!.grant(input).pipe(Effect.flip)).toMatchObject({
        code: "not-available",
      });
      const settings = yield* ServerSettings.ServerSettingsService;
      const toggle = (shareWebLinks: boolean) =>
        settings
          .updateSettings({ shareWebLinks })
          .pipe(Effect.provideService(ServerSettings.WebLinksPerson, true));
      yield* toggle(true);
      // A person's approval alone cannot enable an unlinked machine.
      expect(yield* service.sharing!.grant(input).pipe(Effect.flip)).toMatchObject({
        code: "not-available",
      });
      const secrets = yield* ServerSecretStore;
      yield* secrets.set(CLOUD_LINKED_USER_ID, Buffer.from("fixture"));
      yield* secrets.set(
        CLOUD_ENDPOINT_RUNTIME_CONFIG,
        Buffer.from(
          JSON.stringify({
            providerKind: "cloudflare_tunnel",
            connectorToken: "fixture",
          }),
        ),
      );
      expect(
        yield* persistConnectOrigin("https://prod-0123456789abcdef.spec-weave.com", "link"),
      ).toBe(true);
      yield* toggle(false);
      expect(yield* service.sharing!.grant(input).pipe(Effect.flip)).toMatchObject({
        code: "not-available",
      });
      yield* toggle(true);
      const { grant } = yield* service.sharing!.grant(input);
      expect(grant.channel).toBe("private-link");
      const output = path.join(project, "book.zip");
      yield* service.exportZip({ id, path: output });
      yield* service.delete({ id });
      expect((yield* service.sharing!.get(grant.grantId)).revokedAt).not.toBeNull();
      expect(yield* sql`SELECT deleted_at IS NOT NULL AS marked FROM share_grants`).toEqual([
        { marked: 1 },
      ]);
      yield* service.importZip({ path: output });
      yield* service.sharing!.grant({ ...input, channel: "file" }).pipe(Effect.flip);
      const copy = { projectId, id, folder: "copy", settings: [] };
      yield* service.addToProject({ ...copy, dryRun: true });
      yield* service.addToProject({ ...copy, dryRun: false });
      expect(
        (yield* shareEvents(sql).list({ bundleId: id })).map((e) => e.kind).toReversed(),
      ).toEqual(
        failAudit
          ? ["granted", "revoked"]
          : ["made", "granted", "exported", "revoked", "deleted", "imported", "added_to_project"],
      );
    }).pipe(
      Effect.provide(
        ServerSettings.layer.pipe(
          Layer.provideMerge(Layer.merge(memory, secretsLayer)),
          Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "bundle-audit-" })),
          Layer.provideMerge(NodeServices.layer),
        ),
      ),
    ),
);
