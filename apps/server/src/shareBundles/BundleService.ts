// @effect-diagnostics nodeBuiltinImport:off -- a rendered page is measured with lstat; the machine's home and user come from node:os.
/**
 * Share bundles (1930 AC-01 to AC-04): the preview of a selection, and the
 * freeze of a confirmed preview into the store. Both run the same walk, read
 * and scan (`Selection.ts`); a freeze streams each file into the store while it
 * is read, then refuses unless what it saw has the digest the owner confirmed.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import {
  type ProjectId,
  type ShareBundleDetail,
  type ShareBundleEntry,
  ShareBundleError,
  type ShareBundleId,
  type ShareBundleIdInput,
  type ShareBundleList,
  type ShareBundleManifest,
  type ShareBundleSummary,
  type ShareFreezeInput,
  type SharePreview,
  type SharePreviewInput,
  type SharePreviewPage,
  type ShareSelectionItem,
  shareEntryTypeOf,
} from "@specweave-studio/contracts";
import { isPersonalAssistantProject } from "@specweave-studio/shared/personalAssistant";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import {
  parseAttachmentFileExtension,
  parseThreadSegmentFromAttachmentId,
  toSafeThreadAttachmentSegment,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as WorkspaceSensitivePaths from "../workspace/WorkspaceSensitivePaths.ts";
import * as BundleStore from "./BundleStore.ts";
import type { ScanIdentity, ScanLimits } from "./contentScan.ts";
import {
  assemblePreview,
  type BundleLimits,
  NO_CHOICES,
  planSelection,
  readSelection,
  type SelectionOptions,
  SelectionRefusal,
} from "./Selection.ts";

const isBundleError = Schema.is(ShareBundleError);

const refuse = (code: ShareBundleError["code"], message: string, path?: string) =>
  new ShareBundleError({ code, message, ...(path === undefined ? {} : { path }) });

/** A refusal thrown inside the walk or a read, or a failure nobody named. */
const refusalOf = (cause: unknown): ShareBundleError => {
  if (isBundleError(cause)) return cause;
  if (cause instanceof SelectionRefusal) return refuse(cause.code, cause.message, cause.path);
  return refuse("failed", "The selection could not be read.");
};

const summaryOf = ({ manifest, local }: ShareBundleDetail): ShareBundleSummary => ({
  id: manifest.id,
  title: manifest.title,
  createdAt: manifest.createdAt,
  origin: local.origin,
  entryCount: manifest.entries.length,
  totalBytes: manifest.entries.reduce((total, entry) => total + entry.size, 0),
  rootHash: manifest.rootHash,
  ...(local.origin === "own" ? { projectId: local.source.projectId } : {}),
  ...(manifest.replaces === undefined ? {} : { replaces: manifest.replaces }),
});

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
   * manifest. Until bundles are signed nothing is stored under that name.
   */
  readonly sign?: (manifest: ShareBundleManifest) => Promise<Uint8Array>;
  /**
   * Grants seam (T-08): ends every grant of a bundle before its folder is
   * removed. Grants do not exist yet, so there is nothing to end.
   */
  readonly revokeGrants?: (id: ShareBundleId) => Effect.Effect<void, ShareBundleError>;
}

export class BundleService extends Context.Service<
  BundleService,
  {
    /** The exact files that would leave, what is left out and why, and what the scan flagged. Writes nothing. */
    readonly preview: (input: SharePreviewInput) => Effect.Effect<SharePreview, ShareBundleError>;
    /** Keeps the previewed files as a bundle; refused when they no longer match the confirmed digest. */
    readonly freeze: (
      input: ShareFreezeInput,
    ) => Effect.Effect<ShareBundleDetail, ShareBundleError>;
    readonly list: Effect.Effect<ShareBundleList, ShareBundleError>;
    readonly get: (input: ShareBundleIdInput) => Effect.Effect<ShareBundleDetail, ShareBundleError>;
    readonly delete: (
      input: ShareBundleIdInput,
    ) => Effect.Effect<{ readonly id: ShareBundleId }, ShareBundleError>;
  }
>()("specweave-studio/shareBundles/BundleService") {}

export const make = (options: BundleServiceOptions) =>
  Effect.gen(function* () {
    const store = yield* BundleStore.BundleStore;
    const config = yield* ServerConfig.ServerConfig;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const guard = yield* WorkspaceSensitivePaths.sensitivePathGuard;

    const projectRoot = (projectId: ProjectId) =>
      projects.get(projectId).pipe(
        Effect.mapError(() => refuse("failed", "The project list could not be read.")),
        Effect.flatMap((row) => {
          if (
            Option.isNone(row) ||
            row.value.deletedAt !== null ||
            row.value.workspaceRoot === null
          )
            return Effect.fail(refuse("not_found", "That project is not on this machine."));
          if (isPersonalAssistantProject(row.value))
            return Effect.fail(
              refuse("personal_project", "Files of your personal Persi cannot be shared."),
            );
          return Effect.succeed(row.value.workspaceRoot);
        }),
      );

    /** The rendered pages of a selection: each must be a stored page of a thread of this project. */
    const pagesOf = (projectId: ProjectId, items: ReadonlyArray<ShareSelectionItem>) =>
      Effect.gen(function* () {
        const pages = new Map<string, SharePreviewPage>();
        for (const item of items) {
          if (item.kind !== "html-render") continue;
          const gone = () => refuse("not_found", "That page is not in a thread of this project.");
          const shell = yield* projections
            .getThreadShell(item.threadId)
            .pipe(Effect.mapError(() => refuse("failed", "The thread could not be read.")));
          if (shell === null || shell.projectId !== projectId) return yield* gone();
          const segment = toSafeThreadAttachmentSegment(item.threadId);
          const filePath =
            segment !== null &&
            parseThreadSegmentFromAttachmentId(item.attachmentId) === segment &&
            parseAttachmentFileExtension(item.attachmentId) === "html"
              ? resolveAttachmentRelativePath({
                  attachmentsDir: config.attachmentsDir,
                  relativePath: `${item.attachmentId}.html`,
                })
              : null;
          if (filePath === null) return yield* gone();
          const stat = yield* Effect.tryPromise({
            try: () => NodeFSP.lstat(filePath),
            catch: gone,
          });
          if (!stat.isFile()) return yield* gone();
          pages.set(item.attachmentId, {
            threadId: item.threadId,
            attachmentId: item.attachmentId,
            size: stat.size,
          });
        }
        return [...pages.values()];
      });

    const selectionOptions = (pages: ReadonlyArray<SharePreviewPage>): SelectionOptions => ({
      guard,
      identity: options.identity,
      ...(options.limits === undefined ? {} : { limits: options.limits }),
      ...(options.scanLimits === undefined ? {} : { scanLimits: options.scanLimits }),
      ...(options.onOpened === undefined ? {} : { onOpened: options.onOpened }),
      // What the freeze will add to the picked files counts toward a bundle's limits.
      generated: {
        entries: pages.length,
        bytes: pages.reduce((total, page) => total + page.size, 0),
      },
    });

    const preview = Effect.fn("BundleService.preview")(function* (input: SharePreviewInput) {
      const root = yield* projectRoot(input.projectId);
      const pages = yield* pagesOf(input.projectId, input.items);
      const choices = input.choices ?? NO_CHOICES;
      const selection = selectionOptions(pages);
      return yield* Effect.tryPromise({
        try: async () => {
          const plan = await planSelection(root, input.items, choices, selection);
          const readings = await readSelection(plan, choices, selection);
          return assemblePreview({
            projectId: input.projectId,
            items: input.items,
            choices,
            plan,
            readings,
            pages,
          });
        },
        catch: refusalOf,
      });
    });

    const freeze = Effect.fn("BundleService.freeze")(function* (input: ShareFreezeInput) {
      if (input.items.some((item) => item.kind === "html-render"))
        return yield* refuse(
          "not-yet-supported",
          "A rendered page cannot be put in a bundle yet. Remove it from the selection to share the files.",
        );
      const title = input.title.trim();
      if (title.length === 0) return yield* refuse("invalid", "A bundle needs a title.");
      const root = yield* projectRoot(input.projectId);
      if (input.replaces !== undefined) yield* store.get(input.replaces);
      const choices = input.choices ?? NO_CHOICES;
      const selection = selectionOptions([]);
      return yield* store.put((writer) =>
        Effect.tryPromise({
          try: async (): Promise<BundleStore.BundleDraft> => {
            const plan = await planSelection(root, input.items, choices, selection);
            // Each file is opened once: the bytes scanned are the bytes hashed and stored.
            const readings = await readSelection(plan, choices, selection, () => writer.openBlob());
            const seen = assemblePreview({
              projectId: input.projectId,
              items: input.items,
              choices,
              plan,
              readings,
              pages: [],
            });
            if (seen.digest !== input.digest)
              throw refuse(
                "preview_mismatch",
                "The files changed after the preview, so nothing was shared. Preview again and confirm the new list.",
              );
            if (seen.conflict !== null)
              throw refuse(
                "path_conflict",
                seen.conflict.kind === "same-name"
                  ? `${seen.conflict.first} and ${seen.conflict.second} are one file on a disk that ignores case. Remove one of them.`
                  : `${seen.conflict.first} is a file and also a folder of ${seen.conflict.second}. Remove one of them.`,
                seen.conflict.second,
              );
            const entries: Array<ShareBundleEntry> = readings.flatMap((reading) =>
              reading.outcome === "included" && reading.stored !== null
                ? [
                    {
                      path: reading.file.path,
                      size: reading.stored.size,
                      sha256: reading.stored.sha256,
                      crc32: reading.stored.crc32,
                      type: shareEntryTypeOf(reading.file.path),
                      role: "original" as const,
                    },
                  ]
                : [],
            );
            if (entries.length === 0)
              throw refuse("invalid", "Nothing in this selection can be shared.");
            return {
              title,
              entries,
              ...(entries.some((entry) => entry.path === "index.html")
                ? { startPage: "index.html" }
                : {}),
              ...(input.replaces === undefined ? {} : { replaces: input.replaces }),
              local: {
                origin: "own",
                source: { projectId: input.projectId, items: input.items, choices },
                exclusions: countBy(seen.excluded, (entry) => entry.reason),
                scan: seen.scan,
                findings: countBy(seen.findings, (entry) => entry.finding),
              },
              ...(options.sign === undefined ? {} : { sign: options.sign }),
            };
          },
          catch: refusalOf,
        }),
      );
    });

    const remove = Effect.fn("BundleService.delete")(function* (input: ShareBundleIdInput) {
      yield* Effect.annotateCurrentSpan({ "share_bundle.id": input.id });
      yield* store.get(input.id);
      // Its grants end first, so no link serves a bundle that is being removed (AC-04).
      if (options.revokeGrants !== undefined) yield* options.revokeGrants(input.id);
      yield* store.remove(input.id);
      return { id: input.id };
    });

    return BundleService.of({
      preview,
      freeze,
      list: store.list.pipe(Effect.map((bundles) => ({ bundles: bundles.map(summaryOf) }))),
      get: (input) => store.get(input.id),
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

export const layer = Layer.effect(BundleService, make({ identity: machineIdentity() }));
