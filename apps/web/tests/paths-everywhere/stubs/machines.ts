/* The two machines, their names and which one is offline (?offline=1). */
import { MACHINE_NAMES, OFFLINE, THIS_MAC } from "../hostFiles";

type Reach = { readonly offline: boolean };

const STATES = new Map<string, Reach>(
  Object.keys(MACHINE_NAMES).map((id) => [id, { offline: OFFLINE.has(id) }]),
);

export const useMachineReachStates = () => STATES;
export const isEnvironmentUnreachable = (state: Reach) => state.offline;
const resolve = (id: string) => ({ name: MACHINE_NAMES[id] ?? id });
export const useMachineIdentities = () => resolve;
export const usePrimaryEnvironmentId = () => THIS_MAC;
