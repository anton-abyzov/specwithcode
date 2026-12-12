import {
  ArtifactSnapshotError,
  type CardAnswerProvenance,
  WS_METHODS,
  WsArtifactSnapshotsRpcGroup,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import { mintView } from "./SnapshotViewHttp.ts";
import * as Effect from "effect/Effect";

import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import { SnapshotService } from "./SnapshotService.ts";

/**
 * Runs `effect` only when this connection is a person (1747 AC-03), asked
 * again on each call so a device removed a moment ago is refused at once.
 * Anything else is refused: code (the CLI, an agent, another machine's key),
 * the app's own responders and an answer with no provenance at all.
 */
const requirePerson =
  (session: Effect.Effect<CardAnswerProvenance | undefined>, method: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | ArtifactSnapshotError, R> =>
    Effect.flatMap(session, (by): Effect.Effect<A, E | ArtifactSnapshotError, R> =>
      by?.presence === "person"
        ? effect
        : Effect.logWarning("artifactSnapshots.refused", {
            method,
            presence: by?.presence ?? "none",
            route: by?.route ?? "none",
          }).pipe(
            Effect.andThen(
              Effect.fail(
                new ArtifactSnapshotError({
                  code: "person_only",
                  message:
                    "Only a person using Persi on this machine can run scripts, make, delete or copy a snapshot.",
                }),
              ),
            ),
          ),
    );

/**
 * The `artifactSnapshots.*` handlers. `session` is who this connection is,
 * classified per call (the provenance a card answer gets).
 */
export const layerRpcHandlers = (session: Effect.Effect<CardAnswerProvenance | undefined>) =>
  WsArtifactSnapshotsRpcGroup.middleware(RpcInstrumentation).toLayer(
    Effect.gen(function* () {
      const snapshots = yield* SnapshotService;
      return {
        [WS_METHODS.artifactSnapshotsCreate]: (input) =>
          snapshots.create(input).pipe(requirePerson(session, WS_METHODS.artifactSnapshotsCreate)),
        [WS_METHODS.artifactSnapshotsOpen]: (input) => {
          const open = Effect.gen(function* () {
            const { manifest } = yield* snapshots.read({ id: input.id });
            return mintView(
              manifest.id,
              manifest.origin === "own" || input.runScripts,
              yield* Clock.currentTimeMillis,
            );
          });
          return input.runScripts
            ? open.pipe(requirePerson(session, WS_METHODS.artifactSnapshotsOpen))
            : open;
        },
        [WS_METHODS.artifactSnapshotsList]: () => snapshots.list,
        [WS_METHODS.artifactSnapshotsRead]: (input) => snapshots.read(input),
        [WS_METHODS.artifactSnapshotsDelete]: (input) =>
          snapshots.delete(input).pipe(requirePerson(session, WS_METHODS.artifactSnapshotsDelete)),
        [WS_METHODS.artifactSnapshotsCopyToProject]: (input) =>
          snapshots
            .copyToProject(input)
            .pipe(requirePerson(session, WS_METHODS.artifactSnapshotsCopyToProject)),
      };
    }),
  );
