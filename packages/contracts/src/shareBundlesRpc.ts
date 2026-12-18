import * as Share from "./shareBundles.ts";
import { Rpc } from "effect/rpc";
import * as Schema from "effect/Schema";

import { EnvironmentAuthorizationError } from "./auth.ts";
import {
  ShareBundleDeleteResult,
  ShareBundleDetail,
  ShareBundleOpenInput,
  ShareBundleView,
  ShareBundleError,
  ShareBundleIdInput,
  ShareBundleList,
  ShareBundleListInput,
  ShareFreezeInput,
  ShareExportInput,
  ShareImportInput,
  ShareImportResult,
  ShareAddToProjectInput,
  ShareAddToProjectResult,
  SharePreview,
  SharePreviewInput,
} from "./shareBundles.ts";

export const SHARE_BUNDLES_RPC_METHODS = {
  shareBundlesPreview: "shareBundles.preview",
  shareBundlesFreeze: "shareBundles.freeze",
  shareBundlesList: "shareBundles.list",
  shareBundlesOpen: "shareBundles.open",
  shareBundlesGet: "shareBundles.get",
  shareBundlesExportZip: "shareBundles.exportZip",
  shareBundlesReceiveLink: "shareBundles.receiveLink",
  shareBundlesImportZip: "shareBundles.importZip",
  shareBundlesAddToProject: "shareBundles.addToProject",
  shareBundlesGrant: "shareBundles.grant",
  shareBundlesRevoke: "shareBundles.revoke",
  shareBundlesMoveGrant: "shareBundles.moveGrant",
  shareBundlesGrants: "shareBundles.grants",
  shareBundlesEvents: "shareBundles.events",
  shareBundlesDelete: "shareBundles.delete",
} as const;

const M = SHARE_BUNDLES_RPC_METHODS;
const error = Schema.Union([ShareBundleError, EnvironmentAuthorizationError]);

/** Share bundles (1930), registered as their own group (see `WsShareBundlesRpcGroup`). */
export const shareBundlesRpcs = [
  // Reads the picked files and writes nothing.
  Rpc.make(M.shareBundlesPreview, { payload: SharePreviewInput, success: SharePreview, error }),
  Rpc.make(M.shareBundlesFreeze, { payload: ShareFreezeInput, success: ShareBundleDetail, error }),
  Rpc.make(M.shareBundlesList, { payload: ShareBundleListInput, success: ShareBundleList, error }),
  Rpc.make(M.shareBundlesOpen, { payload: ShareBundleOpenInput, success: ShareBundleView, error }),
  Rpc.make(M.shareBundlesGet, { payload: ShareBundleIdInput, success: ShareBundleDetail, error }),
  Rpc.make(M.shareBundlesExportZip, {
    payload: ShareExportInput,
    success: ShareBundleIdInput,
    error,
  }),
  Rpc.make(M.shareBundlesReceiveLink, {
    payload: Share.ShareReceiveLinkInput,
    success: Share.ShareReceiveLinkResult,
    error,
  }),
  Rpc.make(M.shareBundlesImportZip, {
    payload: ShareImportInput,
    success: ShareImportResult,
    error,
  }),
  Rpc.make(M.shareBundlesAddToProject, {
    payload: ShareAddToProjectInput,
    success: ShareAddToProjectResult,
    error,
  }),
  Rpc.make(M.shareBundlesGrant, {
    payload: Share.ShareGrantInput,
    success: Share.ShareGrantResult,
    error,
  }),
  Rpc.make(M.shareBundlesRevoke, {
    payload: Share.ShareRevokeInput,
    success: Share.ShareRevokeResult,
    error,
  }),
  Rpc.make(M.shareBundlesMoveGrant, {
    payload: Share.ShareMoveGrantInput,
    success: Share.ShareMoveGrantResult,
    error,
  }),
  Rpc.make(M.shareBundlesGrants, {
    payload: Share.ShareGrantsInput,
    success: Share.ShareGrantsResult,
    error,
  }),
  Rpc.make(M.shareBundlesEvents, {
    payload: Share.ShareEventsInput,
    success: Share.ShareEventsResult,
    error,
  }),
  Rpc.make(M.shareBundlesDelete, {
    payload: ShareBundleIdInput,
    success: ShareBundleDeleteResult,
    error,
  }),
] as const;
