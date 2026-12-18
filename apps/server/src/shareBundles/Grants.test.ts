import { linkSigner } from "./linkSigning.ts";
import { makeStreamGate } from "./streamGate.ts";
import { describe, expect, it } from "@effect/vitest";
import {
  AuthSettingsWriteScope,
  AuthFilesystemReadScope,
  ShareBundleId,
  ShareBundleError,
  type ShareBundleDetail,
  type CardAnswerProvenance,
  WsShareBundlesRpcGroup,
  WS_METHODS,
} from "@specweave-studio/contracts";
import * as NodeSqliteClient from "@specweave-studio/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as RpcTest from "effect/rpc/RpcTest";
import * as RpcAuthorization from "../auth/RpcAuthorization.ts";
import { rpcInstrumentationLayer } from "../observability/RpcInstrumentation.ts";
import migrate from "../persistence/Migrations/082_ShareGrantsAndEvents.ts";
import { BundleService } from "./BundleService.ts";
import { layerRpcHandlers } from "./BundleRpc.ts";
import { makeGrants, type Grants } from "./Grants.ts";
import { dayMs, shareEvents } from "./ShareEvents.ts";
import { matchesPasscode } from "./passcode.ts";

const id = ShareBundleId.make("a".repeat(32));
const next = ShareBundleId.make("b".repeat(32));
const received = ShareBundleId.make("c".repeat(32));
const input = {
  bundleId: id,
  rootHash: "0".repeat(64),
  channel: "private-link",
  permission: "view",
} as const;
const target = { bundleId: next, rootHash: "1".repeat(64) };
const store = {
  get: (key: ShareBundleId) =>
    Effect.succeed({
      manifest: {
        id: key,
        title: "Book",
        rootHash: key === next ? target.rootHash : input.rootHash,
        ...(key === next ? { replaces: id } : {}),
      },
      local: { origin: key === received ? "received" : "own" },
    } as ShareBundleDetail),
};
const testLinks = (enabled = true) => ({
  origin: Effect.succeed(enabled ? "https://prod-0123456789abcdef.spec-weave.com" : null),
  signer: Effect.succeed(linkSigner(Buffer.alloc(32, 42))),
  gate: makeStreamGate(),
});
const fixture = Effect.gen(function* () {
  const db = yield* Layer.build(NodeSqliteClient.layer({ filename: ":memory:" }));
  const sql = Context.get(db, SqlClient.SqlClient);
  yield* migrate.pipe(Effect.provide(db));
  return { sql, sharing: makeGrants(sql, store, testLinks()) };
});
const clientFor = (sharing: Grants, by: CardAnswerProvenance) =>
  RpcTest.makeClient(WsShareBundlesRpcGroup).pipe(
    Effect.provide(
      Layer.mergeAll(
        layerRpcHandlers(Effect.succeed(by)),
        RpcAuthorization.layer([AuthSettingsWriteScope, AuthFilesystemReadScope]),
      ).pipe(
        Layer.provide(rpcInstrumentationLayer),
        Layer.provide(Layer.mock(BundleService)({ sharing })),
      ),
    ),
  );
const person = { presence: "person", route: "own-app" } as const;
describe("grant history", () => {
  it.effect("shows a private code once, stores only the verifier and returns access totals", () =>
    Effect.gen(function* () {
      const { sql, sharing } = yield* fixture;
      const { grant, passcode } = yield* sharing.grant(input);
      expect(grant.expiresAt - grant.createdAt).toBe(7 * dayMs);
      expect(grant.grantId).toMatch(/^[a-f0-9]{32}$/);
      const [row] = yield* sql<{
        passcode_hash: string;
      }>`SELECT * FROM share_grants WHERE grant_id=${grant.grantId}`;
      expect(JSON.stringify(row)).not.toContain(passcode!);
      expect(yield* Effect.promise(() => matchesPasscode(passcode!, row!.passcode_hash))).toBe(
        true,
      );
      yield* shareEvents(sql).recordAccess(grant, "a".repeat(16), 10, "open", 12);
      const saved = yield* sharing.get(grant.grantId);
      expect(saved).toEqual({ ...grant, opens: 1, bytesSent: 12, lastOpenedAt: 10 });
      expect(JSON.stringify(yield* sharing.grants())).not.toContain(row!.passcode_hash);
    }),
  );
  it.effect(
    "checks ownership, confirmation, policy, expiry bounds and replacement before moving",
    () =>
      Effect.gen(function* () {
        const { sql, sharing } = yield* fixture;
        const pub = { ...input, channel: "public-link" } as const;
        const confirmed = { ...pub, confirmedTitle: "Book" };
        for (const invalid of [
          pub,
          { ...pub, confirmedTitle: "book" },
          { ...input, bundleId: received },

          ...[0, 3599, 86400 * 90 + 1, Infinity].map((expiresInSeconds) => ({
            ...confirmed,
            expiresInSeconds,
          })),
        ])
          expect(yield* sharing.grant(invalid).pipe(Effect.flip)).toMatchObject({
            code: "invalid",
          });
        expect(
          yield* sharing.grant({ ...input, rootHash: target.rootHash }).pipe(Effect.flip),
        ).toMatchObject({ code: "preview_mismatch" });
        expect(
          yield* makeGrants(sql, store, testLinks(), () => false)
            .grant(confirmed)
            .pipe(Effect.flip),
        ).toMatchObject({ code: "not-available" });
        const { grant } = yield* sharing.grant({ ...confirmed, expiresInSeconds: 90 * 86400 });
        const grantId = grant.grantId;
        expect(grant.expiresAt - grant.createdAt).toBe(90 * dayMs);
        const move = { ...target, grantId, confirmedTitle: "Book" };
        const ticket = yield* sharing.links.gate.register(grantId);
        for (const change of [
          { ...move, rootHash: input.rootHash },
          { ...target, grantId },
          { ...confirmed, grantId },
          { ...confirmed, grantId, bundleId: received },
        ])
          yield* sharing.moveGrant(change).pipe(Effect.flip);
        expect(yield* sharing.get(grantId)).toEqual(grant);
        expect(ticket.stopped).toBe(false);
        expect(yield* sharing.moveGrant(move)).toEqual({ ...grant, ...target });
        expect(ticket.stopped).toBe(true);
        expect((yield* sharing.resolveLink(grantId))?.bundle.manifest.id).toBe(next);
        const replacement = yield* sharing.links.gate.register(grantId);
        yield* sharing.revoke(grantId);
        expect(replacement.stopped).toBe(true);
        yield* sharing.revoke(grantId);
        expect((yield* sharing.events({ grantId })).events.map((e) => e.kind)).toEqual([
          "revoked",
          "grant_moved",
          "granted",
        ]);
      }),
  );
  it.effect("revokes and timestamps both tables even if the bundle folder is already gone", () =>
    Effect.gen(function* () {
      const { sql, sharing } = yield* fixture;
      const { grant } = yield* sharing.grant(input);
      yield* shareEvents(sql).recordAccess(grant, "a".repeat(16), 0, "open");
      yield* TestClock.adjust("1 hour");
      const pending = yield* sharing.links.gate.register(grant.grantId);
      const missing = new ShareBundleError({ code: "not_found", message: "Missing bundle." });
      expect(yield* sharing.remove(id, () => Effect.fail(missing)).pipe(Effect.flip)).toBe(missing);
      expect(pending.stopped).toBe(true);
      expect((yield* sharing.get(grant.grantId)).revokedAt).toBe(3600000);
      expect(
        yield* sql`SELECT deleted_at FROM share_grants UNION ALL SELECT deleted_at FROM share_access_rollup`,
      ).toEqual([{ deleted_at: 3600000 }, { deleted_at: 3600000 }]);
    }),
  );
  it.effect("keeps revoked history beyond 90 days when removal fails", () =>
    Effect.gen(function* () {
      const { sharing, sql } = yield* fixture;
      const { grant } = yield* sharing.grant(input);
      yield* shareEvents(sql).recordAccess(grant, "a".repeat(16), 0, "open");
      const failed = new ShareBundleError({ code: "failed", message: "Rename failed." });
      expect(yield* sharing.remove(id, () => Effect.fail(failed)).pipe(Effect.flip)).toBe(failed);
      yield* sharing.access.recordAccess(grant, "a".repeat(16), 0, "bytes", 37);
      yield* shareEvents(sql).prune(91 * dayMs);
      expect(yield* sharing.get(grant.grantId)).toMatchObject({
        revokedAt: 0,
        opens: 1,
        bytesSent: 37,
      });
    }),
  );
  it.effect("undoes only the failed deletion when incarnations share a timestamp", () =>
    Effect.gen(function* () {
      const { sharing, sql } = yield* fixture;
      const events = shareEvents(sql);
      const makeHistory = Effect.gen(function* () {
        const { grant } = yield* sharing.grant({ ...input, channel: "file" });
        yield* events.recordAccess(grant, "a".repeat(16), 0, "open");
        return grant.grantId;
      });
      const prior = yield* makeHistory;
      yield* sharing.remove(id, () => Effect.void);
      yield* sharing.audit("imported", id);
      const current = yield* makeHistory;
      const failed = new ShareBundleError({ code: "failed", message: "Rename failed." });
      expect(yield* sharing.remove(id, () => Effect.fail(failed)).pipe(Effect.flip)).toBe(failed);
      const marks = (key: string) => sql`SELECT deleted_at FROM share_grants WHERE grant_id=${key}
        UNION ALL SELECT deleted_at FROM share_access_rollup WHERE grant_id=${key}`;
      expect(yield* marks(prior)).toEqual([{ deleted_at: 0 }, { deleted_at: 0 }]);
      expect(yield* marks(current)).toEqual([{ deleted_at: null }, { deleted_at: null }]);
      yield* events.prune(91 * dayMs);
      expect(yield* marks(prior)).toEqual([]);
      expect(yield* sharing.get(current)).toMatchObject({ revokedAt: 0, opens: 1 });
    }),
  );
  it.effect("commits revocation during a paused import ahead of queued sweep and delete", () =>
    Effect.gen(function* () {
      const { sharing, sql } = yield* fixture;
      const { grant } = yield* sharing.grant(input);
      const started = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const importing = yield* Effect.forkChild(
        sharing.withImportPermit(
          Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined);
            yield* Deferred.await(release);
            yield* sharing.audit("imported", next);
          }),
        ),
      );
      yield* Deferred.await(started);
      const sweep = yield* Effect.forkChild(sharing.sweep, { startImmediately: true });
      const deletion = yield* Effect.forkChild(
        sharing.remove(next, () => Effect.void),
        { startImmediately: true },
      );
      const revoked = yield* sharing.revoke(grant.grantId);
      expect(revoked.revokedAt).toBe(0);
      expect(yield* sql`SELECT kind FROM share_events ORDER BY id`).toEqual([
        { kind: "granted" },
        { kind: "revoked" },
      ]);
      expect(importing.pollUnsafe()).toBeUndefined();
      expect(sweep.pollUnsafe()).toBeUndefined();
      expect(deletion.pollUnsafe()).toBeUndefined();
      yield* Deferred.succeed(release, undefined);
      yield* Fiber.join(importing);
      yield* Fiber.join(sweep);
      yield* Fiber.join(deletion);
      expect((yield* sharing.events({ bundleId: next })).events.map((event) => event.kind)).toEqual(
        ["deleted", "imported"],
      );
    }),
  );
  it.effect("returns unknown for inactive, non-link, disabled and missing grants", () =>
    Effect.gen(function* () {
      const { sharing, sql } = yield* fixture;
      const { grant } = yield* sharing.grant(input);
      const file = yield* sharing.grant({ ...input, channel: "file" });
      const account = yield* sharing.recordAccountGrant(input, "fixture", "view", 3600);
      expect(yield* makeGrants(sql, store, testLinks(false)).resolveLink(grant.grantId)).toBeNull();
      yield* sharing.revoke(grant.grantId);
      for (const key of [grant.grantId, file.grant.grantId, account.grant.grantId, "f".repeat(32)])
        expect(yield* sharing.resolveLink(key)).toBeNull();
      const timed = yield* sharing.grant({ ...input, expiresInSeconds: 3600 });
      yield* TestClock.adjust("1 hour");
      expect(yield* sharing.resolveLink(timed.grant.grantId)).toBeNull();
      yield* sharing.sweep;
      yield* TestClock.setTime(0);
      expect(yield* sharing.resolveLink(timed.grant.grantId)).toBeNull();
    }),
  );
  it.effect("orders re-import after an in-flight missing-folder reconciliation", () =>
    Effect.gen(function* () {
      const { sql } = yield* fixture;
      const scanned = yield* Deferred.make<void>();
      const resume = yield* Deferred.make<void>();
      const sharing = makeGrants(
        sql,
        store,
        testLinks(),
        undefined,
        Effect.gen(function* () {
          yield* Deferred.succeed(scanned, undefined);
          yield* Deferred.await(resume);
          return new Set<string>();
        }),
      );
      yield* sharing.audit("made", id);
      const sweep = yield* Effect.forkChild(sharing.sweep);
      yield* Deferred.await(scanned);
      const publish = yield* Effect.forkChild(
        sharing.withImportPermit(sharing.audit("imported", id)),
        { startImmediately: true },
      );
      yield* Deferred.succeed(resume, undefined);
      yield* Fiber.join(sweep);
      yield* Fiber.join(publish);
      yield* shareEvents(sql).prune(91 * dayMs);
      expect((yield* sharing.events({ bundleId: id })).events.map((e) => e.kind)).toEqual([
        "imported",
      ]);
    }),
  );
  it.effect("resolves only the original own content, even when the id is re-imported", () =>
    Effect.gen(function* () {
      const { sql } = yield* fixture;
      let current = yield* store.get(id);
      const sharing = makeGrants(
        sql,
        { get: () => Effect.suspend(() => Effect.succeed(current)) },
        testLinks(),
      );
      const { grant } = yield* sharing.grant(input);
      const lookup = sharing.resolveLink(grant.grantId);
      expect((yield* lookup)?.bundle).toEqual(current);
      const original = current;
      current = { ...original, manifest: { ...original.manifest, rootHash: target.rootHash } };
      expect(yield* lookup).toBeNull();
      current = {
        ...original,
        local: {
          origin: "received",
          signerFingerprint: "fixture",
          importedAt: "2026-12-18T00:00:00.000Z",
        },
      };
      expect(yield* lookup).toBeNull();
    }),
  );
  it.effect("rolls back a grant, move and revocation if the event cannot commit", () =>
    Effect.gen(function* () {
      const { sql, sharing } = yield* fixture;
      const pub = { ...input, channel: "public-link", confirmedTitle: "Book" } as const;
      const { grant } = yield* sharing.grant(pub);
      yield* sql`CREATE TRIGGER reject_events BEFORE INSERT ON share_events BEGIN SELECT RAISE(ABORT,'fixture'); END`;
      yield* sharing.grant(pub).pipe(Effect.flip);
      yield* sharing
        .moveGrant({ ...target, grantId: grant.grantId, confirmedTitle: "Book" })
        .pipe(Effect.flip);
      yield* sharing.revoke(grant.grantId).pipe(Effect.flip);
      expect((yield* sharing.grants()).grants).toEqual([grant]);
    }),
  );
  it.effect("recovers a missing deletion receipt without treating damaged folders as deleted", () =>
    Effect.gen(function* () {
      const { sql } = yield* fixture;
      const folders = new Set<string>([id]);
      const service = makeGrants(
        sql,
        store,
        testLinks(),
        undefined,
        Effect.sync(() => folders),
      );
      const { grant } = yield* service.grant({ ...input, channel: "file" });
      yield* service.revoke(grant.grantId);
      yield* service.sweep;
      expect((yield* service.get(grant.grantId)).revokedAt).not.toBeNull();
      expect((yield* service.events({ bundleId: id })).events[0]?.kind).toBe("revoked");
      folders.delete(id);
      yield* service.sweep;
      yield* service.sweep;
      expect(
        (yield* service.events({ bundleId: id })).events.filter((e) => e.kind === "deleted"),
      ).toHaveLength(1);
      yield* TestClock.adjust("90 days");
      yield* service.sweep;
      yield* service.get(grant.grantId).pipe(Effect.flip);
    }),
  );
  it.effect("removes inactive miss buckets without dropping a live block", () =>
    Effect.gen(function* () {
      const { sql, sharing } = yield* fixture;
      const {
        grant: { grantId },
      } = yield* sharing.grant(input);
      yield* sql`INSERT INTO share_link_misses VALUES
      (${grantId},'0000000000000001',0,5,4000000),
      (${grantId},'0000000000000002',0,1,0),
      ('orphan','0000000000000003',0,1,4000000)`;
      yield* TestClock.adjust("1 hour");
      yield* sharing.sweep;
      expect(yield* sql`SELECT client_key FROM share_link_misses`).toEqual([
        { client_key: "0000000000000001" },
      ]);
      yield* sharing.revoke(grantId);
      expect(yield* sql`SELECT * FROM share_link_misses`).toEqual([]);
    }),
  );
  it.effect("refuses moves after revocation and at expiry before the sweep", () =>
    Effect.gen(function* () {
      const { sharing } = yield* fixture;
      for (const revoked of [true, false]) {
        const {
          grant: { grantId },
        } = yield* sharing.grant({ ...input, expiresInSeconds: 3600 });
        if (revoked) yield* sharing.revoke(grantId);
        else yield* TestClock.adjust("1 hour");
        expect(yield* sharing.moveGrant({ ...target, grantId }).pipe(Effect.flip)).toMatchObject({
          code: "invalid",
          message: "This grant is no longer active.",
        });
        expect(yield* sharing.get(grantId)).toMatchObject({ bundleId: id, expiredAt: null });
      }
    }),
  );
  it.effect("expires once and revokes before removing a bundle", () =>
    Effect.gen(function* () {
      const { sharing } = yield* fixture;
      const { grant } = yield* sharing.grant({ ...input, channel: "file", expiresInSeconds: 3600 });
      yield* TestClock.adjust("1 hour");
      yield* sharing.sweep;
      yield* sharing.sweep;
      expect((yield* sharing.events({ grantId: grant.grantId })).events.map((e) => e.kind)).toEqual(
        ["expired", "granted"],
      );
      yield* TestClock.setTime(0);
      expect(
        yield* sharing.moveGrant({ ...target, grantId: grant.grantId }).pipe(Effect.flip),
      ).toMatchObject({ code: "invalid", message: "This grant is no longer active." });
      expect((yield* sharing.get(grant.grantId)).expiredAt).toBe(3600000);
      const active = yield* sharing.grant({ ...input, channel: "file" });
      yield* sharing.remove(id, () =>
        Effect.gen(function* () {
          expect((yield* sharing.get(active.grant.grantId)).revokedAt).not.toBeNull();
        }),
      );
      expect((yield* sharing.events({ bundleId: id })).events[0]?.kind).toBe("deleted");
    }),
  );
  it.effect(
    "allows account recording internally only and refuses both link channels when disabled",
    () =>
      Effect.gen(function* () {
        const { sharing, sql } = yield* fixture;
        const enabled = yield* clientFor(sharing, person);
        expect(
          yield* enabled[WS_METHODS.shareBundlesGrant]({ ...input, channel: "account" }).pipe(
            Effect.flip,
          ),
        ).toMatchObject({ code: "not-available" });
        const client = yield* clientFor(makeGrants(sql, store, testLinks(false)), person);
        for (const channel of ["account", "private-link", "public-link"] as const) {
          expect(
            yield* client[WS_METHODS.shareBundlesGrant]({
              ...input,
              channel,
              confirmedTitle: "Book",
            }).pipe(Effect.flip),
          ).toMatchObject({ code: "not-available" });
        }
        const { grant } = yield* sharing.recordAccountGrant(input, "fixture", "copy", 3600);
        expect(grant.channel).toBe("account");
        expect(
          yield* sql`SELECT principal_ref FROM share_grants WHERE grant_id=${grant.grantId}`,
        ).toEqual([{ principal_ref: "fixture" }]);
        yield* sharing
          .recordAccountGrant({ ...input, bundleId: received }, "fixture", "view", 3600)
          .pipe(Effect.flip);
      }).pipe(Effect.scoped),
  );
  it.effect("gates each RPC mutation on person provenance while leaving reads available", () =>
    Effect.gen(function* () {
      const { sharing } = yield* fixture;
      const owner = yield* clientFor(sharing, person);
      const issued = yield* owner[WS_METHODS.shareBundlesGrant](input);
      expect(issued.url).toContain("/s/" + issued.grant.grantId + ".");
      expect(issued.passcode).toBeTruthy();
      expect((yield* owner[WS_METHODS.shareBundlesGrants]({})).grants[0]).not.toHaveProperty("url");
      const {
        grant: { grantId },
      } = yield* owner[WS_METHODS.shareBundlesGrant]({ ...input, channel: "file" });
      for (const route of [
        "server",
        "local-cli",
        "worker-grant",
        "management-key",
        "mcp-client",
      ] as const) {
        const client = yield* clientFor(sharing, {
          presence: route === "server" ? "system" : "code",
          route,
        });
        expect(yield* client[WS_METHODS.shareBundlesGrant](input).pipe(Effect.flip)).toMatchObject({
          code: "person_only",
        });
        expect(
          yield* client[WS_METHODS.shareBundlesMoveGrant]({ ...target, grantId }).pipe(Effect.flip),
        ).toMatchObject({ code: "person_only" });
        expect(
          yield* client[WS_METHODS.shareBundlesRevoke]({ grantId }).pipe(Effect.flip),
        ).toMatchObject({ code: "person_only" });
        expect((yield* client[WS_METHODS.shareBundlesGrants]({})).grants.length).toBeGreaterThan(0);
        expect((yield* client[WS_METHODS.shareBundlesEvents]({ grantId })).events).toHaveLength(1);
      }
    }).pipe(Effect.scoped),
  );
});

it.effect(
  "issues a URL only once from one origin read and refuses a missing key before insert",
  () =>
    Effect.gen(function* () {
      const { sql } = yield* fixture;
      const links = testLinks();
      let reads = 0;
      const service = makeGrants(sql, store, {
        ...links,
        origin: Effect.sync(() => (++reads === 1 ? "https://example.test" : null)),
      });
      const pub = { ...input, channel: "public-link", confirmedTitle: "Book" } as const;
      expect(
        yield* makeGrants(sql, store, { ...links, signer: Effect.succeed(null) })
          .grant(pub)
          .pipe(Effect.flip),
      ).toMatchObject({ code: "not-available" });
      expect((yield* service.grants()).grants).toHaveLength(0);
      const result = yield* service.grant(pub);
      expect(reads).toBe(1);
      expect(result.url).toBe(
        "https://example.test/s/" + (yield* links.signer).token(result.grant.grantId) + "/",
      );
      expect(JSON.stringify([yield* service.grants(), yield* service.events({})])).not.toContain(
        "https:",
      );
      expect(yield* service.grant({ ...input, channel: "file" })).not.toHaveProperty("url");
    }),
);
it.effect("stops pending link requests on missing-folder reconciliation", () =>
  Effect.gen(function* () {
    const { sql } = yield* fixture;
    const links = testLinks();
    const sharing = makeGrants(sql, store, links, undefined, Effect.succeed(new Set<string>()));
    const { grant } = yield* sharing.grant(input);
    const ticket = yield* links.gate.register(grant.grantId);
    yield* sharing.sweep;
    expect(ticket.stopped).toBe(true);
  }),
);

it.effect.each([true, false])("stamps late bytes without a second deletion after move=%s", (move) =>
  Effect.gen(function* () {
    const { sql } = yield* fixture;
    const sharing = makeGrants(
      sql,
      store,
      testLinks(),
      undefined,
      Effect.succeed(new Set<string>([next])),
    );
    const { grant } = yield* sharing.grant(input);
    if (move) yield* sharing.moveGrant({ ...target, grantId: grant.grantId });
    yield* sharing.remove(id, () => Effect.void);
    yield* sharing.access.recordAccess(grant, "a".repeat(16), 3600000, "bytes", 37);
    yield* sharing.access.recordAccess(grant, "a".repeat(16), 3600000, "file");
    yield* sharing.sweep;
    expect(
      yield* sql`SELECT bundle_id,deleted_at,bytes_sent,files FROM share_access_rollup`,
    ).toEqual([{ bundle_id: id, deleted_at: 0, bytes_sent: 37, files: 0 }]);
    expect(yield* sql`SELECT * FROM share_events WHERE kind='deleted'`).toHaveLength(1);
  }),
);

it.effect.each([true, false])(
  "settles bytes during removal while unrelated access continues, success=%s",
  (success) =>
    Effect.gen(function* () {
      const { sharing, sql } = yield* fixture;
      const { grant } = yield* sharing.grant(input);
      const other = (yield* sharing.grant({ ...input, ...target })).grant;
      const entered = yield* Deferred.make<void>(),
        resume = yield* Deferred.make<void>();
      const removing = yield* Effect.forkChild(
        sharing
          .remove(id, () =>
            Effect.gen(function* () {
              yield* Deferred.succeed(entered, undefined);
              yield* Deferred.await(resume);
              if (!success)
                return yield* new ShareBundleError({ code: "failed", message: "Rename failed." });
            }),
          )
          .pipe(Effect.result),
      );
      yield* Deferred.await(entered);
      const late = yield* Effect.forkChild(
        sharing.access.recordAccess(grant, "a".repeat(16), 0, "bytes", 43),
      );
      yield* sharing.access.recordAccess(other, "a".repeat(16), 0, "file");
      yield* Fiber.join(late);
      if (!success) {
        yield* sharing.access.recordAccess(grant, "a".repeat(16), 0, "open");
        yield* sharing.access.recordAccess(grant, "b".repeat(16), 0, "file");
        yield* sharing.access.recordAccess(grant, "b".repeat(16), 0, "zip");
      }
      expect((yield* sharing.grant(input).pipe(Effect.flip)).code).toBe("not_found");
      yield* Deferred.succeed(resume, undefined);
      expect((yield* Fiber.join(removing))._tag).toBe(success ? "Success" : "Failure");
      expect(
        yield* sql`SELECT deleted_at,bytes_sent,opens,files,zip_starts FROM share_access_rollup WHERE bundle_id=${id} ORDER BY client_key`,
      ).toEqual(
        success
          ? [{ deleted_at: 0, bytes_sent: 43, opens: 0, files: 0, zip_starts: 0 }]
          : [
              { deleted_at: null, bytes_sent: 43, opens: 1, files: 0, zip_starts: 0 },
              { deleted_at: null, bytes_sent: 0, opens: 0, files: 1, zip_starts: 1 },
            ],
      );
      expect(yield* sql`SELECT * FROM share_events WHERE kind='deleted'`).toHaveLength(
        success ? 1 : 0,
      );
    }),
);
it.effect("keeps a moved grant's late bytes live after the source was re-imported", () =>
  Effect.gen(function* () {
    const { sharing, sql } = yield* fixture;
    yield* sharing.audit("deleted", id);
    yield* sharing.audit("imported", id);
    const { grant } = yield* sharing.grant(input);
    yield* sharing.moveGrant({ ...target, grantId: grant.grantId });
    yield* sharing.access.recordAccess(grant, "b".repeat(16), 0, "bytes", 11);
    expect(yield* sql`SELECT deleted_at,bytes_sent FROM share_access_rollup`).toEqual([
      { deleted_at: null, bytes_sent: 11 },
    ]);
  }),
);
it.effect("restores stamps and releases the bundle fence on a removal defect", () =>
  Effect.gen(function* () {
    const { sharing, sql } = yield* fixture;
    const { grant } = yield* sharing.grant(input);
    const result = yield* Effect.exit(sharing.remove(id, () => Effect.die("filesystem failure")));
    yield* sharing.access.recordAccess(grant, "a".repeat(16), 0, "bytes", 37);
    expect(yield* sql`SELECT deleted_at,bytes_sent FROM share_access_rollup`).toEqual([
      { deleted_at: null, bytes_sent: 37 },
    ]);
    expect(result._tag).toBe("Failure");
    expect(yield* sql`SELECT deleted_at FROM share_grants`).toEqual([{ deleted_at: null }]);
    expect((yield* sharing.grant(input)).grant.bundleId).toBe(id);
  }),
);
