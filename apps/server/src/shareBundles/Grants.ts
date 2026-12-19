// @effect-diagnostics nodeBuiltinImport:off -- independent 128-bit grant identifiers.
import * as NodeCrypto from "node:crypto";
import {
  ShareBundleError,
  type ShareBundleId,
  type ShareGrant,
  type ShareGrantInput,
  type ShareChannel,
  type ShareMoveGrantInput,
  type ShareEventsInput,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import type * as SqlClient from "effect/sql/SqlClient";
import type { VerifiedLayouts } from "./BundleViewHttp.ts";
import type { BundleStore } from "./BundleStore.ts";
import * as Schema from "effect/Schema";
import { shareLink } from "@specweave-studio/shared/shareLink";
import type { StreamGate } from "./streamGate.ts";
import type { linkSigner } from "./linkSigning.ts";
import { shareEvents } from "./ShareEvents.ts";
import { generatePasscode } from "./passcode.ts";

const sharingAllowed = (_channel: ShareChannel) => true;
const refuse = (message: string, code: ShareBundleError["code"] = "invalid") =>
  new ShareBundleError({ code, message });
const isBundleError = Schema.is(ShareBundleError);
// Bind each set as one SQLite parameter even for large access histories.
const encodeRowIds = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.Number)));
const failure = (cause: unknown) =>
  isBundleError(cause) ? cause : refuse("Persi could not update sharing history.", "failed");
type Target = Pick<ShareGrantInput, "bundleId" | "rootHash" | "confirmedTitle">;

export function makeGrants(
  sql: SqlClient.SqlClient,
  store: Pick<BundleStore["Service"], "get">,
  links: {
    origin: Effect.Effect<string | null>;
    signer: Effect.Effect<ReturnType<typeof linkSigner> | null>;
    gate: StreamGate;
  },
  allowed = sharingAllowed,
  bundleFolders?: Effect.Effect<ReadonlySet<string>, ShareBundleError>,
) {
  const events = shareEvents(sql);
  const zipLayouts: VerifiedLayouts = new Map();
  // Import/reconcile is outermost. Deletion never holds the grant permit
  // and the store writer together. Revocation needs only the grant permit.
  const withImportPermit = Semaphore.makeUnsafe(1).withPermits(1);
  const exclusive = Semaphore.makeUnsafe(1).withPermits(1);
  const withBothPermits = <A, E, R>(work: Effect.Effect<A, E, R>) =>
    withImportPermit(exclusive(work));
  // Store removal owns its writer until the blob sweep finishes. While it
  // runs, fence only this bundle and remember late stamps for compensation.
  const deleting = new Map<ShareBundleId, { at: number; late: number[] }>();
  const access = {
    ...events,
    recordAccess: (...args: Parameters<typeof events.recordAccess>) =>
      exclusive(
        sql.withTransaction(
          Effect.gen(function* () {
            const [{ grantId, bundleId }, key, at, kind] = args;
            const [row] = yield* sql<{
              deleted_at: number | null;
            }>`SELECT deleted_at FROM share_grants WHERE grant_id=${grantId} AND bundle_id=${bundleId}`;
            const pending = deleting.get(bundleId);
            // Count accesses already in flight during removal. The deletion
            // stamp follows the same rollback path as late bytes.
            if (
              kind !== "bytes" &&
              row?.deleted_at !== null &&
              !(pending && row && (kind === "open" || kind === "file" || kind === "zip"))
            )
              return undefined;
            yield* events.recordAccess(...args);
            if (row?.deleted_at !== null) {
              const deleted =
                row?.deleted_at ??
                pending?.at ??
                (yield* sql<{ at: number }>`
                SELECT at FROM (SELECT kind,at FROM share_events WHERE bundle_id=${bundleId}
                AND kind IN ('made','imported','deleted') ORDER BY id DESC LIMIT 1) WHERE kind='deleted'`)[0]
                  ?.at;
              if (deleted !== undefined) {
                const changed = yield* sql<{
                  key: number;
                }>`UPDATE share_access_rollup SET deleted_at=${deleted}
                  WHERE grant_id=${grantId} AND bundle_id=${bundleId} AND client_key=${key}
                  AND hour=${Math.floor(at / 3600000) * 3600000} AND deleted_at IS NULL RETURNING rowid AS key`;
                for (const entry of changed) pending?.late.push(entry.key);
              }
            }
            return undefined;
          }),
        ),
      ),
  };
  const rows = (bundleId?: ShareBundleId, grantId?: string) => sql<ShareGrant>`
 SELECT g.grant_id AS grantId,g.bundle_id AS bundleId,g.root_hash AS rootHash,g.channel,g.permission,
 g.created_at AS createdAt,g.expires_at AS expiresAt,g.revoked_at AS revokedAt,g.expired_at AS expiredAt,
 max(r.last_opened_at) AS lastOpenedAt,coalesce(sum(r.opens),0) AS opens,coalesce(sum(r.bytes_sent),0) AS bytesSent
 FROM share_grants g LEFT JOIN share_access_rollup r ON g.grant_id=r.grant_id
 WHERE ${bundleId ? sql`g.bundle_id=${bundleId}` : sql`1`} AND ${grantId ? sql`g.grant_id=${grantId}` : sql`1`}
 GROUP BY g.grant_id ORDER BY g.created_at DESC`;
  const get = (grantId: string) =>
    Effect.gen(function* () {
      const [row] = yield* rows(undefined, grantId);
      if (!row) return yield* refuse("That grant does not exist.", "not_found");
      return row;
    }).pipe(Effect.mapError(failure));
  const validate = (input: Target, channel: ShareChannel) =>
    Effect.gen(function* () {
      if (deleting.has(input.bundleId))
        return yield* refuse("That bundle is being deleted.", "not_found");
      if (!allowed(channel)) return yield* refuse("Sharing is unavailable.", "not-available");
      const link = channel === "public-link" || channel === "private-link";
      const origin = link ? yield* links.origin : null;
      if (link && !origin)
        return yield* refuse(
          "Enable Web links and link this machine to Connect first.",
          "not-available",
        );
      const { manifest, local } = yield* store.get(input.bundleId);
      if (local.origin !== "own")
        return yield* refuse("A received bundle cannot be shared onward.");
      if (manifest.rootHash !== input.rootHash)
        return yield* refuse("Preview this bundle again.", "preview_mismatch");
      if (channel === "public-link" && input.confirmedTitle !== manifest.title)
        return yield* refuse("Type the exact bundle title to confirm a public link.");
      return { manifest, origin };
    });
  const create = (input: ShareGrantInput, principal: string | null) =>
    exclusive(
      Effect.gen(function* () {
        const seconds = input.expiresInSeconds === undefined ? 604800 : input.expiresInSeconds;
        if (!Number.isSafeInteger(seconds) || seconds < 3600 || seconds > 90 * 86400)
          return yield* refuse("Choose an expiry between one hour and 90 days.");
        const { origin } = yield* validate(input, input.channel);
        const grantId = NodeCrypto.randomBytes(16).toString("hex");
        const signer = origin ? yield* links.signer : null;
        if (origin && !signer) return yield* refuse("Sharing is unavailable.", "not-available");
        const url = origin && signer ? shareLink(origin, signer.token(grantId)) : undefined;
        const verifier =
          input.channel === "private-link"
            ? yield* Effect.tryPromise({ try: generatePasscode, catch: failure })
            : undefined;
        return yield* sql.withTransaction(
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            yield* sql`INSERT INTO share_grants(grant_id,bundle_id,root_hash,channel,permission,principal_ref,created_at,expires_at,passcode_hash)
 VALUES(${grantId},${input.bundleId},${input.rootHash},${input.channel},${input.permission},${principal},${now},${now + seconds * 1000},${verifier?.hash ?? null})`;
            yield* events.insertInTransaction(
              { kind: "granted", grantId, bundleId: input.bundleId },
              now,
            );
            return {
              grant: yield* get(grantId),
              ...(url ? { url } : {}),
              ...(verifier ? { passcode: verifier.passcode } : {}),
            };
          }),
        );
      }).pipe(Effect.mapError(failure)),
    );
  const grant = (input: ShareGrantInput) =>
    input.channel === "account"
      ? Effect.fail(refuse("Sharing with a person is not available yet.", "not-available"))
      : create(input, null);
  const recordAccountGrant = (
    bundle: Target,
    principalRef: string,
    permission: ShareGrant["permission"],
    expiresInSeconds: number,
  ) => {
    if (!principalRef.trim()) return Effect.fail(refuse("A recipient is required."));
    return create({ ...bundle, channel: "account", permission, expiresInSeconds }, principalRef);
  };
  const moveGrant = (input: ShareMoveGrantInput) =>
    exclusive(
      Effect.gen(function* () {
        const old = yield* get(input.grantId);
        const { manifest } = yield* validate(input, old.channel);
        if (manifest.replaces !== old.bundleId)
          return yield* refuse("Choose a replacement for the shared bundle.");
        return yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const now = yield* Clock.currentTimeMillis;
              const changed =
                yield* sql`UPDATE share_grants SET bundle_id=${input.bundleId},root_hash=${input.rootHash}
 WHERE grant_id=${input.grantId} AND bundle_id=${old.bundleId} AND revoked_at IS NULL AND expired_at IS NULL AND expires_at>${now} RETURNING grant_id`;
              if (!changed.length) return yield* refuse("This grant is no longer active.");
              yield* events.insertInTransaction(
                {
                  kind: "grant_moved",
                  grantId: input.grantId,
                  bundleId: input.bundleId,
                },
                now,
              );
              return yield* get(input.grantId);
            }),
          )
          .pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                zipLayouts.delete(old.bundleId);
                zipLayouts.delete(input.bundleId);
                links.gate.invalidate(input.grantId);
              }),
            ),
            Effect.uninterruptible,
          );
      }).pipe(Effect.mapError(failure)),
    );
  const finish = (grantId?: string, bundleId?: ShareBundleId) =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis;
          // Retain exactly the rows changed by this attempt. Re-imported bundles
          // can share both an id and a deletion timestamp with an older copy.
          const stamped =
            bundleId === undefined
              ? undefined
              : {
                  at: now,
                  grants: yield* sql<{ key: number }>`UPDATE share_grants SET deleted_at=${now}
              WHERE bundle_id=${bundleId} AND deleted_at IS NULL RETURNING rowid AS key`,
                  rollups: yield* sql<{
                    key: number;
                  }>`UPDATE share_access_rollup SET deleted_at=${now}
              WHERE bundle_id=${bundleId} AND deleted_at IS NULL RETURNING rowid AS key`,
                };
          const expiring = !grantId && !bundleId;
          const targets = yield* sql<{
            grant_id: string;
            bundle_id: ShareBundleId;
            expires_at: number;
          }>`
 UPDATE share_grants SET expired_at=CASE WHEN expires_at<=${now} THEN ${now} END,
 revoked_at=CASE WHEN expires_at>${now} THEN ${now} END,passcode_hash=NULL
 WHERE revoked_at IS NULL AND expired_at IS NULL
 AND ${expiring ? sql`expires_at<=${now}` : grantId ? sql`grant_id=${grantId}` : sql`bundle_id=${bundleId!}`}
 RETURNING grant_id,bundle_id,expires_at`;
          for (const row of targets) {
            yield* sql`DELETE FROM share_link_misses WHERE grant_id=${row.grant_id}`;
            yield* events.insertInTransaction(
              {
                kind: row.expires_at <= now ? "expired" : "revoked",
                grantId: row.grant_id,
                bundleId: row.bundle_id,
              },
              now,
            );
          }
          return { stamped, targets };
        }),
      )
      .pipe(
        Effect.map(({ stamped, targets }) => {
          if (bundleId) zipLayouts.delete(bundleId);
          for (const row of targets) links.gate.invalidate(row.grant_id);
          return stamped;
        }),
        Effect.mapError(failure),
        Effect.uninterruptible,
      );
  const audit = (
    kind: "made" | "exported" | "imported" | "added_to_project" | "deleted",
    bundleId: ShareBundleId,
  ) => events.afterCommit({ kind, bundleId });
  // The filesystem rename cannot share a transaction with SQLite. Recover
  // deletion receipts after a crash, counting damaged folders as present too.
  const reconcile = Effect.gen(function* () {
    if (!bundleFolders) return;
    const candidates = yield* sql<{ bundle_id: ShareBundleId }>`
      SELECT bundle_id FROM share_grants WHERE deleted_at IS NULL
      UNION SELECT bundle_id FROM share_access_rollup WHERE deleted_at IS NULL
      UNION SELECT bundle_id FROM share_events WHERE kind IN ('made','imported','deleted')
        GROUP BY bundle_id HAVING max(id) = max(CASE WHEN kind!='deleted' THEN id END)`;
    if (!candidates.length) return;
    const folders = yield* bundleFolders;
    for (const { bundle_id } of candidates) {
      if (!folders.has(bundle_id)) {
        yield* finish(undefined, bundle_id);
        yield* audit("deleted", bundle_id);
      }
    }
  });
  return {
    zipLayouts,
    grant,
    access,
    links,
    get,
    // History reads retain expired rows. A link lookup must recheck the local
    // record because an imported archive can reuse a deleted bundle id.
    resolveLink: (grantId: string) =>
      Effect.gen(function* () {
        const origin = yield* links.origin;
        const grant = yield* get(grantId);
        if (
          (grant.channel !== "private-link" && grant.channel !== "public-link") ||
          grant.revokedAt !== null ||
          grant.expiredAt !== null ||
          grant.expiresAt <= (yield* Clock.currentTimeMillis) ||
          !origin
        )
          return null;
        const bundle = yield* store.get(grant.bundleId);
        return bundle.local.origin === "own" && bundle.manifest.rootHash === grant.rootHash
          ? { grant, bundle, origin }
          : null;
      }).pipe(Effect.orElseSucceed(() => null)),
    moveGrant,
    // Keep publication and its import receipt together relative to reconciliation.
    withImportPermit,
    recordAccountGrant,
    audit,
    revoke: (grantId: string) => exclusive(finish(grantId).pipe(Effect.andThen(get(grantId)))),
    remove: (id: ShareBundleId, remove: BundleStore["Service"]["remove"]) =>
      withImportPermit(
        Effect.gen(function* () {
          const stamped = yield* exclusive(
            finish(undefined, id).pipe(
              Effect.tap((rows) =>
                Effect.sync(() => {
                  if (rows) deleting.set(id, { at: rows.at, late: [] });
                }),
              ),
            ),
          );
          const result = yield* Effect.exit(Effect.suspend(() => remove(id)));
          yield* exclusive(
            Effect.gen(function* () {
              if (result._tag === "Success") return yield* audit("deleted", id);
              const error = Option.getOrUndefined(Cause.findErrorOption(result.cause));
              if (error?.code !== "not_found" && stamped) {
                const rollups = [
                  ...stamped.rollups.map((row) => row.key),
                  ...(deleting.get(id)?.late ?? []),
                ];
                yield* sql
                  .withTransaction(
                    Effect.gen(function* () {
                      yield* sql`UPDATE share_grants SET deleted_at=NULL WHERE bundle_id=${id}
              AND rowid IN (SELECT value FROM json_each(${encodeRowIds(stamped.grants.map((row) => row.key))}))`;
                      yield* sql`UPDATE share_access_rollup SET deleted_at=NULL WHERE bundle_id=${id}
              AND rowid IN (SELECT value FROM json_each(${encodeRowIds(rollups)}))`;
                    }),
                  )
                  .pipe(Effect.mapError(failure));
              }
              return yield* Effect.failCause(result.cause);
            }).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  deleting.delete(id);
                }),
              ),
            ),
          );
        }).pipe(Effect.uninterruptible),
      ),
    sweep: withBothPermits(
      finish().pipe(
        Effect.andThen(reconcile),
        Effect.andThen(Clock.currentTimeMillis),
        Effect.flatMap(events.prune),
        Effect.mapError(failure),
      ),
    ),
    grants: (bundleId?: ShareBundleId) =>
      rows(bundleId).pipe(
        Effect.map((grants) => ({ grants })),
        Effect.mapError(failure),
      ),
    events: (input: ShareEventsInput) =>
      events.list(input).pipe(
        Effect.map((events) => ({ events })),
        Effect.mapError(failure),
      ),
  };
}
export type Grants = ReturnType<typeof makeGrants>;
