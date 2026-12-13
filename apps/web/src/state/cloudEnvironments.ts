import { createCloudEnvironmentAtoms } from "@specweave-studio/client-runtime/state/cloudEnvironments";
import { connectionAtomRuntime } from "../connection/runtime";
export const cloudEnvironments = createCloudEnvironmentAtoms(connectionAtomRuntime);
