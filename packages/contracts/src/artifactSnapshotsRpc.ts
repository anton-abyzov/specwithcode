import { Rpc } from "effect/rpc";
import * as Schema from "effect/Schema";

import {
  ArtifactSnapshotCopyToProjectInput,
  ArtifactSnapshotCopyToProjectResult,
  ArtifactSnapshotCreateInput,
  ArtifactSnapshotDeleteResult,
  ArtifactSnapshotError,
  ArtifactSnapshotIdInput,
  ArtifactSnapshotId,
  ArtifactSnapshotList,
  ArtifactSnapshotListInput,
  ArtifactSnapshotManifest,
} from "./artifactSnapshots.ts";
import { EnvironmentAuthorizationError } from "./auth.ts";

export const ARTIFACT_SNAPSHOTS_RPC_METHODS = {
  artifactSnapshotsCreate: "artifactSnapshots.create",
  artifactSnapshotsList: "artifactSnapshots.list",
  artifactSnapshotsOpen: "artifactSnapshots.open",
  artifactSnapshotsRead: "artifactSnapshots.read",
  artifactSnapshotsDelete: "artifactSnapshots.delete",
  artifactSnapshotsCopyToProject: "artifactSnapshots.copyToProject",
} as const;

const M = ARTIFACT_SNAPSHOTS_RPC_METHODS;
const error = Schema.Union([ArtifactSnapshotError, EnvironmentAuthorizationError]);

/** Artifact snapshots (1747), registered as their own group (see `WsArtifactSnapshotsRpcGroup`). */
export const artifactSnapshotsRpcs = [
  Rpc.make(M.artifactSnapshotsCreate, {
    payload: ArtifactSnapshotCreateInput,
    success: ArtifactSnapshotManifest,
    error,
  }),
  Rpc.make(M.artifactSnapshotsOpen, {
    payload: Schema.Struct({ id: ArtifactSnapshotId, runScripts: Schema.Boolean }),
    success: Schema.Struct({
      relativeUrl: Schema.String,
      scripts: Schema.Boolean,
      expiresAt: Schema.Number,
    }),
    error,
  }),
  Rpc.make(M.artifactSnapshotsList, {
    payload: ArtifactSnapshotListInput,
    success: ArtifactSnapshotList,
    error,
  }),
  // A verified thumbnail source. Never navigate to or execute the excerpt.
  Rpc.make(M.artifactSnapshotsRead, {
    payload: ArtifactSnapshotIdInput,
    success: Schema.Struct({ manifest: ArtifactSnapshotManifest, excerpt: Schema.String }),
    error,
  }),
  Rpc.make(M.artifactSnapshotsDelete, {
    payload: ArtifactSnapshotIdInput,
    success: ArtifactSnapshotDeleteResult,
    error,
  }),
  Rpc.make(M.artifactSnapshotsCopyToProject, {
    payload: ArtifactSnapshotCopyToProjectInput,
    success: ArtifactSnapshotCopyToProjectResult,
    error,
  }),
] as const;
