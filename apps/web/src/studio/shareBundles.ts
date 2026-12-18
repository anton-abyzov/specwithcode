import { createShareBundleAtoms } from "@specweave-studio/client-runtime/state/share-bundles";
import { connectionAtomRuntime } from "../connection/runtime";
export const shareBundles = createShareBundleAtoms(connectionAtomRuntime);
