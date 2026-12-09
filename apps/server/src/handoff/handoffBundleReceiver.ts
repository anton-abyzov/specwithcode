// @effect-diagnostics nodeBuiltinImport:off - bundles are plain files beside plain Git.
/**
 * The bundle side of a destination (1731): which commits it holds for a
 * repository, found by origin and brought up to date first; the parts of a
 * bundle too large for one frame; and landing a bundle on the incoming ref.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

import {
  applyBundle,
  fetchOrigin,
  type IncomingBundle,
  isEmptyBundle,
  knownCommits,
  locateRepository,
  noCheckoutOf,
  pinCommit,
} from "./bundleGit.ts";
import { makeBundleUploads } from "./bundleParts.ts";
import {
  type BundlePartMeta,
  type BundlePartResponse,
  HANDOFF_CAPABILITIES,
  type NegotiateRequest,
  type NegotiateResponse,
  type ReplicateMeta,
} from "./handoffWire.ts";

/** `fail` words a Git or file failure as this receiver's refusal. */
export function makeBundleReceiver<E>(
  config: { readonly stateDir?: string | undefined },
  fail: (cause: unknown) => E,
) {
  // Under the server's own folder, so what a stopped server left is found and removed.
  const uploads = makeBundleUploads(
    typeof config.stateDir === "string"
      ? { directory: NodePath.join(config.stateDir, "handoff-bundle-parts") }
      : {},
  );
  return {
    /**
     * What this machine holds of the member's repository: its own checkout of
     * the member's origin, wherever it sits in the project folder.
     */
    negotiate: (
      projectRoot: string,
      request: NegotiateRequest,
    ): Effect.Effect<NegotiateResponse, E> =>
      Effect.tryPromise({
        try: async () => {
          const located = await locateRepository({
            projectRoot,
            repositoryPath: request.repositoryPath,
            origin: request.origin,
          });
          let known = await knownCommits(located.root, request.candidates);
          // The base commit is the first candidate. Without it, commits that are
          // already pushed would travel in the bundle: ask this machine's origin first.
          const base = request.candidates[0];
          if (base !== undefined && !known.includes(base) && (await fetchOrigin(located.root))) {
            known = await knownCommits(located.root, request.candidates);
          }
          // A repository here with no origin is the member's only when it holds its history.
          if (request.origin != null && located.origin === null && known.length === 0) {
            throw noCheckoutOf(request.origin);
          }
          return {
            known,
            repositoryPath: located.repositoryPath,
            capabilities: HANDOFF_CAPABILITIES,
          };
        },
        catch: fail,
      }),
    /** Keeps one part of a bundle, outside every repository, until its frame arrives. */
    part: (part: BundlePartMeta, bytes: Uint8Array): Effect.Effect<BundlePartResponse, E> =>
      Effect.tryPromise({
        try: () =>
          uploads.append({
            sourceEnvironmentId: part.sourceEnvironmentId,
            sourceThreadId: part.sourceThreadId,
            id: part.upload,
            offset: part.offset,
            total: part.total,
            bytes,
          }),
        catch: fail,
      }),
    /**
     * The frame's bundle: its own bytes, or the upload it names, verified.
     * An upload is removed when the frame is settled, whatever became of it.
     */
    incoming: (
      sent: ReplicateMeta,
      framed: Uint8Array | null,
    ): Effect.Effect<IncomingBundle | null, E, Scope.Scope> => {
      const upload = sent.bundleUpload;
      if (upload === undefined) return Effect.succeed(framed);
      return Effect.acquireRelease(
        Effect.tryPromise({
          try: () =>
            uploads.take({
              sourceEnvironmentId: sent.sourceEnvironmentId,
              sourceThreadId: sent.sourceThreadId,
              ...upload,
            }),
          catch: fail,
        }),
        (held) => Effect.promise(() => held.dispose()),
      );
    },
    /** Points `targetRef` at the checkpoint: from the bundle, or at a commit already here. */
    land: (input: {
      readonly root: string;
      readonly bundle: IncomingBundle | null;
      readonly commit: string;
      readonly targetRef: string;
    }): Effect.Effect<void, E> =>
      Effect.tryPromise({
        try: async () => {
          const { root, bundle, commit, targetRef } = input;
          if (isEmptyBundle(bundle)) {
            await pinCommit({ root, commit, targetRef });
            return;
          }
          if (!(bundle instanceof Uint8Array)) {
            await applyBundle({ root, bundlePath: bundle.file, commit, targetRef });
            return;
          }
          const scratch = await NodeFSP.mkdtemp(
            NodePath.join(NodeOS.tmpdir(), "swc-handoff-incoming-"),
          );
          try {
            const bundlePath = NodePath.join(scratch, "checkpoint.bundle");
            await NodeFSP.writeFile(bundlePath, bundle, { mode: 0o600 });
            await applyBundle({ root, bundlePath, commit, targetRef });
          } finally {
            await NodeFSP.rm(scratch, { recursive: true, force: true });
          }
        },
        catch: fail,
      }),
  };
}
