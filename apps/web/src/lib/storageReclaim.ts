import {
  AuthSettingsWriteScope,
  formatStorageFreeSpace,
  type EnvironmentId,
  type StorageReclaim,
  type StorageReclaimCategory,
  type StorageReclaimCategoryKey,
  type StorageReclaimOffer,
  type StorageReclaimRunInput,
  type StorageReclaimRunResult,
} from "@specweave-studio/contracts";
import * as Cause from "effect/Cause";
import { useCallback, useEffect, useState } from "react";

import { englishPhrase, useTx, type TranslatePhrase } from "../i18n";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";

/**
 * Each category's name. A `Record` over the contract's keys, so a category added on
 * the server is a type error here until it has words.
 */
const CATEGORY_TITLES: Readonly<Record<StorageReclaimCategoryKey, string>> = {
  worktrees: "Finished worktrees",
  dependencies: "Dependency installs in idle worktrees",
  backups: "Database copies made before updates",
  scratch: "Scratch folders",
};

/** Why an offered scratch folder waits for a person, in plain words. */
const OFFER_REASONS: Readonly<Record<string, string>> = {
  media: "Holds media",
  large: "Large files",
  "git-work": "Unsaved Git work",
  "check-failed": "Could not be checked",
};

/** The English name of a category; callers translate it with `tx`. */
export function storageReclaimCategoryTitle(key: StorageReclaimCategoryKey): string {
  return CATEGORY_TITLES[key];
}

/**
 * An offered folder's reasons, "Holds media · Large files". A reason this client has
 * no words for falls back to the server's own sentences, so nothing reads as safe
 * just because it is new.
 */
export function describeStorageReclaimOffer(
  offer: Pick<StorageReclaimOffer, "reasons" | "detail">,
  tx: TranslatePhrase = englishPhrase,
): string {
  const known = offer.reasons.map((reason) => OFFER_REASONS[reason]);
  if (known.length === 0 || known.some((words) => words === undefined)) {
    const detail = offer.detail.trim();
    return detail === "" ? tx("Could not be checked") : detail;
  }
  return known.map((words) => tx(words as string)).join(" · ");
}

/**
 * Where a link to one machine's Reclaim view goes. The machine is always named:
 * without it, Settings keeps whichever machine it showed last, and the view for
 * the machine the link is about may not be on the page.
 */
export function storageReclaimLink(environmentId: EnvironmentId) {
  return {
    to: "/settings/storage",
    search: { machine: environmentId },
    hash: "storage-reclaim",
    hashScrollIntoView: false,
    state: { settingsTargetHighlight: true },
  } as const;
}

/**
 * Whether a machine gets the Reclaim view: its app folder is over the warning size,
 * and its server answers the reclaim requests, so an older server never sees one.
 */
export function storageReclaimShown(environment: {
  readonly serverConfig?:
    | {
        readonly environment: { readonly capabilities: { readonly storageReclaim?: boolean } };
        readonly storage?: { readonly homeUsage?: { readonly level: string } } | undefined;
      }
    | null
    | undefined;
}): boolean {
  const config = environment.serverConfig;
  return (
    config?.environment.capabilities.storageReclaim === true &&
    config.storage?.homeUsage?.level === "large"
  );
}

/** What a category could free now, "Safe to remove now: 12 GB in 3 items." */
export function describeStorageReclaimSafe(
  category: Pick<StorageReclaimCategory, "safeBytes" | "safeCount">,
  tx: TranslatePhrase = englishPhrase,
): string {
  const size = formatStorageFreeSpace(category.safeBytes);
  if (category.safeCount === 0) return tx("Nothing safe to remove right now.");
  if (category.safeCount === 1) return tx("Safe to remove now: {size} in 1 item.", { size });
  return tx("Safe to remove now: {size} in {count} items.", { size, count: category.safeCount });
}

/** What one run removed. Bytes are a lower bound, and an estimate for dependency installs. */
export function describeStorageReclaimRun(
  result: Pick<StorageReclaimRunResult, "removedCount" | "removedBytes">,
  tx: TranslatePhrase = englishPhrase,
): string {
  const size = formatStorageFreeSpace(result.removedBytes);
  if (result.removedCount === 0) return tx("Nothing was removed.");
  if (result.removedCount === 1) return tx("Removed 1 item, at least {size}.", { size });
  return tx("Removed {count} items, at least {size}.", { count: result.removedCount, size });
}

export type StorageReclaimState =
  | { readonly status: "checking"; readonly reclaim: StorageReclaim | null }
  | { readonly status: "ready"; readonly reclaim: StorageReclaim }
  | {
      readonly status: "running";
      readonly reclaim: StorageReclaim;
      readonly input: StorageReclaimRunInput;
    }
  | {
      readonly status: "ran";
      readonly reclaim: StorageReclaim;
      readonly result: StorageReclaimRunResult;
    }
  | {
      readonly status: "error";
      readonly message: string;
      /** The view shown before the failure, kept so the rows do not vanish. */
      readonly reclaim: StorageReclaim | null;
    };

/** Why a connection without the settings scope sees no Reclaim view. */
export const STORAGE_RECLAIM_NO_SCOPE = "This connection cannot change this machine's storage.";

/**
 * The Reclaim view of one machine. It loads when shown, and only for a connection
 * with the settings scope: the view names folders and branches, so the server answers
 * it only to that scope. A load can ask the Git host about a finished worktree whose
 * pull request answer is not cached. A run names one category, or one offered
 * folder, and the server decides again what is safe before it removes anything.
 */
export function useStorageReclaim(environmentId: EnvironmentId, canWrite: boolean) {
  const tx = useTx();
  const getReclaim = useAtomCommand(serverEnvironment.getStorageReclaim, {
    reportFailure: false,
  });
  const runReclaim = useAtomCommand(serverEnvironment.runStorageReclaim, {
    reportFailure: false,
  });
  const [state, setState] = useState<StorageReclaimState>({ status: "checking", reclaim: null });

  // The first load needs no "checking" step: the view starts in it.
  const load = useCallback(async () => {
    const result = await getReclaim({ environmentId, input: {} });
    setState((current) =>
      result._tag === "Failure"
        ? { status: "error", message: String(Cause.squash(result.cause)), reclaim: current.reclaim }
        : { status: "ready", reclaim: result.value },
    );
  }, [environmentId, getReclaim]);

  useEffect(() => {
    // Without the scope the server refuses the view: ask nothing, so no error shows.
    if (!canWrite) return;
    // oxlint-disable-next-line react/set-state-in-effect -- state is set only after the server answers.
    void load();
  }, [canWrite, load]);

  const check = async () => {
    if (!canWrite) return;
    setState((current) => ({ status: "checking", reclaim: current.reclaim }));
    await load();
  };

  const run = async (input: StorageReclaimRunInput) => {
    const shown = state.reclaim;
    if (shown === null || state.status === "running" || state.status === "checking") return;
    // Read again at the moment of the run: the scope can be lost after the view loaded.
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) {
      setState({ status: "error", message: tx(STORAGE_RECLAIM_NO_SCOPE), reclaim: shown });
      return;
    }
    setState({ status: "running", reclaim: shown, input });
    const result = await runReclaim({ environmentId, input });
    setState(
      result._tag === "Failure"
        ? { status: "error", message: String(Cause.squash(result.cause)), reclaim: shown }
        : { status: "ran", reclaim: result.value.reclaim, result: result.value },
    );
  };

  return { state, check, run };
}
