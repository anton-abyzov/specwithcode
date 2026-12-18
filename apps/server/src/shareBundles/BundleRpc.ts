import {
  type CardAnswerProvenance,
  ShareBundleError,
  WS_METHODS,
  WsShareBundlesRpcGroup,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import { receiveLink } from "./ReceiveLink.ts";
import { mintView } from "./BundleViewHttp.ts";
import * as Effect from "effect/Effect";

import { requirePerson } from "../auth/requirePerson.ts";
import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import { BundleService } from "./BundleService.ts";

/**
 * The `shareBundles.*` handlers (1930 AC-18). A preview reads the picked
 * files, a freeze keeps a copy of them and a delete removes one: only a person
 * does those. The list and one bundle's record are open to any reader of this
 * machine. `session` is who this connection is, classified per call.
 */
export const layerRpcHandlers = (session: Effect.Effect<CardAnswerProvenance | undefined>) =>
  WsShareBundlesRpcGroup.middleware(RpcInstrumentation).toLayer(
    Effect.gen(function* () {
      const bundles = yield* BundleService;
      const sharing = Effect.suspend(() =>
        bundles.sharing
          ? Effect.succeed(bundles.sharing)
          : Effect.fail(
              new ShareBundleError({ code: "not-available", message: "Sharing is unavailable." }),
            ),
      );
      const hostPath = (method: string) =>
        method === WS_METHODS.shareBundlesImportZip || method === WS_METHODS.shareBundlesExportZip;
      const personOnly = (method: string) =>
        requirePerson(
          hostPath(method) || method === WS_METHODS.shareBundlesReceiveLink
            ? session.pipe(Effect.map((by) => (by?.route === "own-app" ? by : undefined)))
            : session,
          {
            method,
            log: "shareBundles.refused",
            refusal: () =>
              new ShareBundleError({
                code: "person_only",
                message: hostPath(method)
                  ? "Only a person using the Persi desktop app on this machine can choose a zip path."
                  : "Only a person using Persi on this machine can do this.",
              }),
          },
        );
      return {
        [WS_METHODS.shareBundlesGrant]: (input) =>
          sharing.pipe(
            Effect.flatMap((s) => s.grant(input)),
            personOnly(WS_METHODS.shareBundlesGrant),
          ),
        [WS_METHODS.shareBundlesRevoke]: (input) =>
          sharing.pipe(
            Effect.flatMap((s) => s.revoke(input.grantId)),
            personOnly(WS_METHODS.shareBundlesRevoke),
          ),
        [WS_METHODS.shareBundlesMoveGrant]: (input) =>
          sharing.pipe(
            Effect.flatMap((s) => s.moveGrant(input)),
            personOnly(WS_METHODS.shareBundlesMoveGrant),
          ),
        [WS_METHODS.shareBundlesGrants]: (input) =>
          sharing.pipe(Effect.flatMap((s) => s.grants(input.bundleId))),
        [WS_METHODS.shareBundlesEvents]: (input) =>
          sharing.pipe(Effect.flatMap((s) => s.events(input))),
        [WS_METHODS.shareBundlesOpen]: (input) =>
          Effect.gen(function* () {
            const { manifest, local } = yield* bundles.get(input);
            if (local.origin === "received" && input.runScripts)
              yield* Effect.void.pipe(personOnly(WS_METHODS.shareBundlesOpen));
            return mintView(
              manifest,
              local.origin,
              input.runScripts === true,
              yield* Clock.currentTimeMillis,
            );
          }),
        [WS_METHODS.shareBundlesPreview]: (input) =>
          bundles.preview(input).pipe(personOnly(WS_METHODS.shareBundlesPreview)),
        [WS_METHODS.shareBundlesFreeze]: (input) =>
          bundles.freeze(input).pipe(personOnly(WS_METHODS.shareBundlesFreeze)),
        [WS_METHODS.shareBundlesList]: () => bundles.list,
        [WS_METHODS.shareBundlesGet]: (input) => bundles.get(input),
        [WS_METHODS.shareBundlesExportZip]: (input) =>
          bundles.exportZip(input).pipe(personOnly(WS_METHODS.shareBundlesExportZip)),
        [WS_METHODS.shareBundlesReceiveLink]: (input) =>
          receiveLink(input, bundles.importZip).pipe(
            personOnly(WS_METHODS.shareBundlesReceiveLink),
            Effect.withTracerEnabled(false),
          ),
        [WS_METHODS.shareBundlesImportZip]: (input) =>
          bundles.importZip(input).pipe(personOnly(WS_METHODS.shareBundlesImportZip)),
        [WS_METHODS.shareBundlesAddToProject]: (input) =>
          bundles.addToProject(input).pipe(personOnly(WS_METHODS.shareBundlesAddToProject)),
        [WS_METHODS.shareBundlesDelete]: (input) =>
          bundles.delete(input).pipe(personOnly(WS_METHODS.shareBundlesDelete)),
      };
    }),
  );
