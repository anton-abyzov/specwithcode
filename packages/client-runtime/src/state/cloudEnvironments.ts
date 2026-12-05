import { CLOUD_ENVIRONMENT_RPC_METHODS as M } from "@specweave-studio/contracts";
import type * as Crypto from "effect/Crypto";
import type { Atom } from "effect/reactivity";
import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentGuardedRpcQueryAtomFamily,
  createEnvironmentRpcCommand,
} from "./runtime.ts";

/** Settings > Machines > Cloud environments (1648) and Connect via SSH (1647). The token is write-only. */
export function createCloudEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | Crypto.Crypto | R, E>,
) {
  return {
    list: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "cloud-environments:list",
      tag: M.list,
      staleTimeMs: 0,
      idleTtlMs: 30_000,
    }),
    catalog: createEnvironmentGuardedRpcQueryAtomFamily(runtime, {
      label: "cloud-environments:catalog",
      tag: M.catalog,
      staleTimeMs: 10 * 60_000,
      idleTtlMs: 10 * 60_000,
    }),
    setToken: createEnvironmentRpcCommand(runtime, {
      label: "cloud-environments:setToken",
      tag: M.setToken,
    }),
    clearToken: createEnvironmentRpcCommand(runtime, {
      label: "cloud-environments:clearToken",
      tag: M.clearToken,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "cloud-environments:create",
      tag: M.create,
    }),
    sleep: createEnvironmentRpcCommand(runtime, {
      label: "cloud-environments:sleep",
      tag: M.sleep,
    }),
    wake: createEnvironmentRpcCommand(runtime, { label: "cloud-environments:wake", tag: M.wake }),
    destroy: createEnvironmentRpcCommand(runtime, {
      label: "cloud-environments:destroy",
      tag: M.destroy,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "cloud-environments:update",
      tag: M.update,
    }),
    linkStep: createEnvironmentRpcCommand(runtime, {
      label: "cloud-environments:linkStep",
      tag: M.linkStep,
    }),
    /** Connect via SSH (1647): the plan to read, the run, and taking a host out. */
    sshPlan: createEnvironmentRpcCommand(runtime, {
      label: "cloud-environments:sshPlan",
      tag: M.sshPlan,
    }),
    sshRun: createEnvironmentRpcCommand(runtime, {
      label: "cloud-environments:sshRun",
      tag: M.sshRun,
    }),
    sshRemove: createEnvironmentRpcCommand(runtime, {
      label: "cloud-environments:sshRemove",
      tag: M.sshRemove,
    }),
  };
}
