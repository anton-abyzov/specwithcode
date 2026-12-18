import { WS_METHODS } from "@specweave-studio/contracts";
import type * as Crypto from "effect/Crypto";
import type { Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentGuardedRpcQueryAtomFamily,
} from "./runtime.ts";

export function createShareBundleAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Crypto.Crypto | R, E>,
) {
  return {
    preview: createEnvironmentRpcCommand(runtime, {
      label: "share:preview",
      tag: WS_METHODS.shareBundlesPreview,
    }),
    freeze: createEnvironmentRpcCommand(runtime, {
      label: "share:freeze",
      tag: WS_METHODS.shareBundlesFreeze,
    }),
    open: createEnvironmentRpcCommand(runtime, {
      label: "share:open",
      tag: WS_METHODS.shareBundlesOpen,
    }),
    exportZip: createEnvironmentRpcCommand(runtime, {
      label: "share:zip",
      tag: WS_METHODS.shareBundlesExportZip,
    }),
    readBoard: createEnvironmentRpcCommand(runtime, {
      label: "share:board",
      tag: WS_METHODS.projectsReadFile,
    }),
    list: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "share:list",
      tag: WS_METHODS.shareBundlesList,
      staleTimeMs: 0,
      idleTtlMs: 30000,
    }),
    get: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "share:get",
      tag: WS_METHODS.shareBundlesGet,
      staleTimeMs: 0,
      idleTtlMs: 30000,
    }),
  };
}
