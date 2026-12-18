// @effect-diagnostics nodeBuiltinImport:off -- read frozen signature bytes and identify this machine’s home folder.
/**
 * Share bundles (1930 AC-01 to AC-04): the preview of a selection, and the
 * freeze of a confirmed preview into the store. Both run the same walk, read
 * and scan (`Selection.ts`); a freeze streams each file into the store while it
 * is read, then refuses unless what it saw has the digest the owner confirmed.
 */
import * as Clock from "effect/Clock";
import * as Schedule from "effect/Schedule";
import * as SqlClient from "effect/sql/SqlClient";
import { readConnectOrigin } from "../cloud/config.ts";
import { ServerEnvironment } from "../environment/ServerEnvironment.ts";
import { ServerSettingsService, webLinksEnabled } from "../serverSettings.ts";
import { storedLinkSigner } from "./linkSigning.ts";
import { makeStreamGate } from "./streamGate.ts";
import { makeGrants, type Grants } from "./Grants.ts";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import {
  ARTIFACT_SNAPSHOT_LIMITS,
  type ProjectId,
  type ShareBundleDetail,
  type ShareExportInput,
  type ShareImportInput,
  type ShareImportResult,
  type ShareAddToProjectInput,
  type ShareAddToProjectResult,
  ShareBundleError,
  type ShareBundleId,
  type ShareBundleIdInput,
  type ShareBundleList,
  type ShareBundleManifest,
  type ShareFreezeInput,
  type SharePreview,
  type SharePreviewInput,
} from "@specweave-studio/contracts";
import { shareBundleConflictMessage } from "@specweave-studio/shared/shareBundlePath";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

import * as NodePath from "node:path";
import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import {
  parseAttachmentFileExtension,
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import { freezePage } from "../artifactSnapshots/SnapshotService.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { bundleSigner } from "./BundleSigning.ts";
import { generator } from "./kinds.ts";
import { importZip } from "./ZipImport.ts";
import { addToProject } from "./addToProject.ts";
import { exportZip } from "./exportPath.ts";
import { canonicalBlobStore, readBlobs } from "./ZipWriter.ts";
import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as WorkspaceSensitivePaths from "../workspace/WorkspaceSensitivePaths.ts";
import * as BundleStore from "./BundleStore.ts";
import type { ScanIdentity, ScanLimits } from "./contentScan.ts";
import {
  type BundleLimits,
  NO_CHOICES,
  type SelectionOptions,
  SelectionRefusal,
} from "./Selection.ts";

const isBundleError = Schema.is(ShareBundleError);

const refuse = (code: ShareBundleError["code"], message: string, path?: string) =>
  new ShareBundleError({ code, message, ...(path === undefined ? {} : { path }) });

const readHtmlRender = (attachmentsDir: string, threadId: string, attachmentId: string) =>
  Effect.gen(function* () {
    const segment = toSafeThreadAttachmentSegment(threadId);
    const filePath =
      segment !== null &&
      parseThreadSegmentFromAttachmentId(attachmentId) === segment &&
      parseAttachmentFileExtension(attachmentId) === "html"
        ? resolveAttachmentRelativePath({
            attachmentsDir,
            relativePath: `${attachmentId}.html`,
          })
        : null;
    if (filePath === null) {
      return yield* refuse("not_found", "That page is not in this thread.");
    }
    return yield* Effect.tryPromise({
      try: async () => {
        const file = await NodeFSP.open(
          filePath,
          NodeFS.constants.O_RDONLY |
            (NodeFS.constants.O_NOFOLLOW ?? 0) |
            (NodeFS.constants.O_NONBLOCK ?? 0),
        );
        try {
          const before = await file.stat({ bigint: true });
          if (!before.isFile() || before.nlink !== 1n)
            throw refuse("not_found", "That page is no longer kept.");
          if (before.size > ARTIFACT_SNAPSHOT_LIMITS.maxPageBytes)
            throw refuse("too_large", "This page is too large to share.");
          const buffer = Buffer.alloc(Number(before.size));
          let offset = 0;
          while (offset < buffer.length) {
            const { bytesRead } = await file.read(buffer, offset, buffer.length - offset);
            if (!bytesRead) break;
            offset += bytesRead;
          }
          const after = await file.stat({ bigint: true });
          if (
            offset !== buffer.length ||
            before.ctimeNs !== after.ctimeNs ||
            before.mtimeNs !== after.mtimeNs ||
            before.size !== after.size
          )
            throw refuse("changed", "That page changed while being read.");
          return buffer.toString("utf8");
        } finally {
          await file.close();
        }
      },
      catch: (cause) => {
        if (isBundleError(cause)) return cause;
        const code = (cause as NodeJS.ErrnoException | null)?.code;
        return code === "ENOENT" || code === "ENOTDIR" || code === "ELOOP"
          ? refuse("not_found", "That page is no longer kept.")
          : refuse("failed", "That page could not be read.");
      },
    });
  });

/** A refusal thrown inside the walk or a read, or a failure nobody named. */
const refusalOf = (cause: unknown): ShareBundleError => {
  if (isBundleError(cause)) return cause;
  if (cause instanceof SelectionRefusal) return refuse(cause.code, cause.message, cause.path);
  return refuse("failed", "The selection could not be read.");
};

const countBy = <T>(values: ReadonlyArray<T>, key: (value: T) => string) => {
  const counts: Record<string, number> = {};
  for (const value of values) counts[key(value)] = (counts[key(value)] ?? 0) + 1;
  return counts;
};

export interface BundleServiceOptions {
  /** This machine's home folders and user names, which the scan flags in text. */
  readonly identity: ScanIdentity;
  readonly limits?: BundleLimits;
  readonly scanLimits?: ScanLimits;
  /** Test seam: runs once a file is open and checked, before its first byte is read. */
  readonly onOpened?: (sourcePath: string) => Promise<void>;
  /**
   * Signing seam (T-04): the exact `persi-share.json` bytes for a finished
   * manifest.
   */
  readonly sign?: (manifest: ShareBundleManifest) => Promise<Uint8Array>;
  readonly sharing?: Grants;
  readonly onExported?: (id: ShareBundleId) => Effect.Effect<void, ShareBundleError>;
  /**
   * Test hook for stores without a database.
   */
  readonly revokeGrants?: (id: ShareBundleId) => Effect.Effect<void, ShareBundleError>;
}

export class BundleService extends Context.Service<
  BundleService,
  {
    readonly sharing?: Grants;
    /** The exact files that would leave, what is left out and why, and what the scan flagged. Writes nothing. */
    readonly preview: (input: SharePreviewInput) => Effect.Effect<SharePreview, ShareBundleError>;
    /** Keeps the previewed files as a bundle; refused when they no longer match the confirmed digest. */
    readonly freeze: (
      input: ShareFreezeInput,
    ) => Effect.Effect<ShareBundleDetail, ShareBundleError>;
    readonly list: Effect.Effect<ShareBundleList, ShareBundleError>;
    readonly get: (input: ShareBundleIdInput) => Effect.Effect<ShareBundleDetail, ShareBundleError>;
    readonly importZip: (
      input: ShareImportInput,
    ) => Effect.Effect<ShareImportResult, ShareBundleError>;
    readonly addToProject: (
      input: ShareAddToProjectInput,
    ) => Effect.Effect<ShareAddToProjectResult, ShareBundleError>;
    readonly exportZip: (
      input: ShareExportInput,
    ) => Effect.Effect<ShareBundleIdInput, ShareBundleError>;
    readonly delete: (
      input: ShareBundleIdInput,
    ) => Effect.Effect<{ readonly id: ShareBundleId }, ShareBundleError>;
  }
>()("specweave-studio/shareBundles/BundleService") {}

export const make = (options: BundleServiceOptions) =>
  Effect.gen(function* () {
    const store = yield* BundleStore.BundleStore;
    const config = yield* ServerConfig.ServerConfig;
    const { blobPath } = yield* Effect.promise(() =>
      canonicalBlobStore(config.shareBundlesDir, store.blobPath),
    );
    const projects = yield* ProjectStore.ProjectStoreV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const guard = yield* WorkspaceSensitivePaths.sensitivePathGuard;
    const home = yield* WorkspaceSensitivePaths.SensitivePathsHomeDirectory;

    const projectRoot = (projectId: ProjectId) =>
      projects.get(projectId).pipe(
        Effect.mapError(() => refuse("failed", "The project list could not be read.")),
        Effect.flatMap((row) => {
          const missing = () =>
            Effect.fail(refuse("not_found", "That project is not on this machine."));
          if (Option.isNone(row) || row.value.deletedAt !== null) return missing();
          if (isPersonalAssistantProject(row.value))
            return Effect.fail(
              refuse("personal_project", "Files of your personal Persi cannot be shared."),
            );
          if (row.value.workspaceRoot === null) return missing();
          return Effect.succeed(row.value.workspaceRoot);
        }),
      );

    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const selection: SelectionOptions = { guard, ...options };
    const collect = (
      input: SharePreviewInput | ShareFreezeInput,
      root: string,
      writer?: BundleStore.BundleWriter,
    ) =>
      Effect.gen(function* () {
        const output = yield* Effect.try({
          try: () => generator(input, selection, writer),
          catch: refusalOf,
        });
        yield* Effect.tryPromise({ try: () => output.prepare(root), catch: refusalOf });
        const seen = new Set<string>();
        for (const item of input.items) {
          if (item.kind !== "html-render") continue;
          const shell = yield* projections
            .getThreadShell(item.threadId)
            .pipe(Effect.mapError(() => refuse("failed", "The thread could not be read.")));
          if (shell === null || shell.deletedAt !== null || shell.projectId !== input.projectId)
            return yield* refuse("not_found", "That page is not in a thread of this project.");
          const key = item.threadId + "\0" + item.attachmentId;
          if (seen.has(key)) continue;
          seen.add(key);
          const { page } = yield* readHtmlRender(
            config.attachmentsDir,
            item.threadId,
            item.attachmentId,
          ).pipe(
            Effect.flatMap((html) => freezePage(html, options.identity.homeDirs)),
            Effect.mapError((error) =>
              refuse(
                error.code === "too_large" || error.code === "failed" || error.code === "changed"
                  ? error.code
                  : "not_found",
                error.message,
              ),
            ),
          );
          yield* Effect.tryPromise({
            try: () =>
              output.page(
                { threadId: item.threadId, attachmentId: item.attachmentId, size: page.length },
                page,
              ),
            catch: refusalOf,
          });
        }
        return yield* Effect.tryPromise({ try: () => output.finish(root), catch: refusalOf });
      });

    const preview = Effect.fn("BundleService.preview")(function* (input: SharePreviewInput) {
      return (yield* collect(input, yield* projectRoot(input.projectId))).preview;
    });
    const freeze = Effect.fn("BundleService.freeze")(function* (input: ShareFreezeInput) {
      const title = input.title.trim();
      if (!title) return yield* refuse("invalid", "A bundle needs a title.");
      const root = yield* projectRoot(input.projectId);
      return yield* store.put((writer) =>
        Effect.gen(function* () {
          const { preview: seen, entries, startPage } = yield* collect(input, root, writer);
          if (seen.digest !== input.digest)
            return yield* refuse(
              "preview_mismatch",
              "The files changed after the preview. Preview again and confirm the new list.",
            );
          if (seen.conflict)
            return yield* refuse(
              "path_conflict",
              shareBundleConflictMessage(seen.conflict),
              seen.conflict.second,
            );
          if (!entries.length)
            return yield* refuse("invalid", "Nothing in this selection can be shared.");
          const sign =
            options.sign ??
            (yield* bundleSigner.pipe(
              Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
              Effect.mapError(() => refuse("failed", "Persi could not load the signing key.")),
            ));
          return {
            title,
            entries,
            startPage,
            sign,
            replaces: input.replaces,
            local: {
              origin: "own" as const,
              source: {
                projectId: input.projectId,
                items: input.items,
                choices: input.choices ?? NO_CHOICES,
              },
              exclusions: countBy(seen.excluded, (e) => e.reason),
              scan: seen.scan,
              findings: countBy(seen.findings, (e) => e.finding),
            },
          };
        }),
      );
    });
    const save = Effect.fn("BundleService.exportZip")(function* (input: ShareExportInput) {
      const { manifest } = yield* store.get(input.id);
      const signed = yield* Effect.tryPromise({
        try: () =>
          NodeFSP.readFile(
            NodePath.join(config.shareBundlesDir, "bundles", manifest.id, "persi-share.json"),
          ),
        catch: () => refuse("integrity", "The signed manifest is missing."),
      });
      yield* exportZip(
        input.path,
        { guard, home, stateDir: config.stateDir },
        manifest,
        signed,
        readBlobs(blobPath),
      );
      if (options.onExported) yield* options.onExported(input.id);
      return { id: input.id };
    });

    const remove = Effect.fn("BundleService.delete")(function* (input: ShareBundleIdInput) {
      yield* Effect.annotateCurrentSpan({ "share_bundle.id": input.id });
      // Revocation needs only the directory id, even if the records are damaged.
      if (options.sharing) yield* options.sharing.remove(input.id, store.remove);
      else yield* store.remove(input.id, options.revokeGrants);
      return { id: input.id };
    });

    return BundleService.of({
      ...(options.sharing ? { sharing: options.sharing } : {}),
      preview,
      freeze: (input) =>
        freeze(input).pipe(
          Effect.tap(({ manifest }) => options.sharing?.audit("made", manifest.id) ?? Effect.void),
        ),
      list: store.list.pipe(Effect.map((bundles) => ({ bundles }))),
      get: (input) => store.get(input.id),
      exportZip: (input) =>
        save(input).pipe(
          Effect.tap(() => options.sharing?.audit("exported", input.id) ?? Effect.void),
        ),
      importZip: (input) => {
        const publish = importZip(input.path, { guard, home, stateDir: config.stateDir }, store);
        const sharing = options.sharing;
        return sharing
          ? sharing.withImportPermit(
              publish.pipe(Effect.tap(({ manifest }) => sharing.audit("imported", manifest.id))),
            )
          : publish;
      },
      addToProject: (input) =>
        Effect.gen(function* () {
          const root = yield* projectRoot(input.projectId);
          const bundle = yield* store.get(input.id);
          return yield* addToProject(
            input,
            root,
            bundle,
            readBlobs(blobPath),
            guard,
            config.stateDir,
          ).pipe(
            Effect.tap(() =>
              input.dryRun
                ? Effect.void
                : (options.sharing?.audit("added_to_project", input.id) ?? Effect.void),
            ),
          );
        }),
      delete: remove,
    });
  });

/** This machine's home folder and user name; a machine without a user entry has no name to flag. */
const machineIdentity = (): ScanIdentity => {
  let userNames: ReadonlyArray<string> = [];
  try {
    userNames = [NodeOS.userInfo().username];
  } catch {
    userNames = [];
  }
  return { homeDirs: [NodeOS.homedir()], userNames };
};

/** Share the settings gate and cache only a verified, generation-stable origin.
 * A failed read denies its caller. Only confirmed unlink/replacement stops peers. */
export function linkAccess(
  settings: ServerSettingsService["Service"],
  secrets: ServerSecretStore.ServerSecretStore["Service"],
  environment: ServerEnvironment["Service"],
  sql: SqlClient.SqlClient,
) {
  const gate = settings.shareStreamGate ?? makeStreamGate();
  let last: string | null = null;
  let cached: { at: number; generation: number; approval: number; value: string } | undefined;
  const origin = Effect.gen(function* () {
    // The CLI can unlink through a different store instance. Bound reuse even
    // when this process has not observed a generation change.
    for (let attempt = 0; attempt < 3; attempt++) {
      const at = yield* Clock.currentTimeMillis;
      const generation = secrets.generation?.();
      const approval = yield* settings.approvedWebLinksEvent ?? Effect.succeed(null);
      if (approval === null) return null;
      if (
        cached &&
        at >= cached.at &&
        at - cached.at < 2000 &&
        cached.generation === generation &&
        cached.approval === approval
      )
        return cached.value;
      if (!(yield* webLinksEnabled(settings, sql))) return null;
      // readConnectOrigin normally treats a read failure like an absent secret.
      // Distinguish that case from an actual unlink, including its fallback path.
      let failed = false;
      const value = yield* readConnectOrigin.pipe(
        Effect.provideService(ServerEnvironment, environment),
        Effect.provideService(ServerSecretStore.ServerSecretStore, {
          ...secrets,
          get: (name) =>
            secrets.get(name).pipe(
              Effect.tapError(() =>
                Effect.sync(() => {
                  failed = true;
                }),
              ),
            ),
        }),
      );
      if (failed || approval !== (yield* settings.approvedWebLinksEvent!)) return null;
      if (generation !== secrets.generation?.()) continue;
      if (!value || (last && last !== value)) gate.invalidate();
      last = value;
      cached =
        value && generation !== undefined && (yield* Clock.currentTimeMillis) - at < 2000
          ? { at, generation, approval, value }
          : undefined;
      return value;
    }
    return null;
  });
  return { gate, origin };
}

export const layer = Layer.effect(
  BundleService,
  Effect.gen(function* () {
    const settings = yield* ServerSettingsService;
    const environment = yield* ServerEnvironment;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const sql = yield* SqlClient.SqlClient;
    const { gate, origin } = linkAccess(settings, secrets, environment, sql);
    const { shareBundlesDir } = yield* ServerConfig.ServerConfig;
    const sharing = makeGrants(
      sql,
      yield* BundleStore.BundleStore,
      {
        origin,
        gate,
        signer: storedLinkSigner.pipe(
          Effect.provideService(ServerSecretStore.ServerSecretStore, secrets),
        ),
      },
      undefined,
      Effect.tryPromise({
        try: async () => new Set(await NodeFSP.readdir(NodePath.join(shareBundlesDir, "bundles"))),
        catch: () => refuse("failed", "The bundle folders could not be listed."),
      }),
    );
    yield* sharing.sweep.pipe(
      Effect.catch(() => Effect.logWarning("shareBundles.sweep.failed")),
      Effect.repeat(Schedule.spaced("1 hour")),
      Effect.forkScoped,
    );
    return yield* make({ identity: machineIdentity(), sharing });
  }),
).pipe(Layer.provide(ServerSecretStore.layer));
