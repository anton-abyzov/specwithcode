import {
  AuthSettingsWriteScope,
  formatStorageFreeSpace,
  type EnvironmentId,
  type StorageReclaimCategory,
  type StorageReclaimOffer,
  type StorageReclaimRunInput,
} from "@specweave-studio/contracts";

import { requestConfirmDialog } from "../../confirmDialog";
import { useTx } from "../../i18n";
import {
  describeStorageReclaimOffer,
  describeStorageReclaimRun,
  describeStorageReclaimSafe,
  STORAGE_RECLAIM_NO_SCOPE,
  storageReclaimCategoryTitle,
  storageReclaimShown,
  useStorageReclaim,
} from "../../lib/storageReclaim";
import { useEnvironmentScope, useEnvironmentScopeAccess } from "../../state/session";
import { Button } from "../ui/button";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";

/** The hash id the app folder status and the low disk notice link to. */
export const STORAGE_RECLAIM_TARGET_ID = "storage-reclaim";

/**
 * Settings > Machines > Storage, machine scope: what each kind of data the app keeps
 * holds, what is safe to remove now, and the scratch folders kept for a person to
 * decide on. Shown only for a machine whose app folder is over its warning size.
 */
export function StorageReclaimSection() {
  const tx = useTx();
  const { connectedEnvironments } = useSettingsScope();
  const machines = connectedEnvironments.filter(storageReclaimShown);
  if (machines.length === 0) return null;
  return (
    <SettingsSection id={STORAGE_RECLAIM_TARGET_ID} title={tx("Reclaim space")}>
      {machines.map((environment) => (
        <StorageReclaimMachine
          key={environment.environmentId}
          environmentId={environment.environmentId}
          // Named whenever several machines are selected, even if only one is over its
          // size: the buttons delete files, so the row must say on which machine.
          label={connectedEnvironments.length > 1 ? environment.label : null}
        />
      ))}
    </SettingsSection>
  );
}

function StorageReclaimMachine({
  environmentId,
  label,
}: {
  environmentId: EnvironmentId;
  /** The machine's name when several are selected; null names nothing. */
  label: string | null;
}) {
  const tx = useTx();
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  // Loading or signed out is not a missing permission: the view still asks nothing,
  // but the permission line is kept for a real denial.
  const access = useEnvironmentScopeAccess(environmentId, AuthSettingsWriteScope);
  const { state, check, run } = useStorageReclaim(environmentId, canWrite);
  // Without the scope nothing is asked, so the view never sits in "checking".
  const checking = canWrite && state.status === "checking";
  const busy = checking || state.status === "running";
  const reclaim = state.reclaim;

  const removeOffer = async (offer: StorageReclaimOffer) => {
    // Fail closed: no mounted confirm host, or anything but Confirm, removes nothing.
    const confirmed = await requestConfirmDialog(
      tx("Remove {label}?\nIt holds {size}: {reasons}. It is deleted, not moved to the Trash.", {
        label: offer.label,
        size: formatStorageFreeSpace(offer.bytes),
        reasons: describeStorageReclaimOffer(offer, tx),
      }),
      { variant: "destructive", confirmLabel: tx("Remove") },
    );
    if (confirmed !== true) return;
    await run({ category: "scratch", offeredPath: offer.path });
  };

  return (
    <SettingsRow
      title={label ?? "The app folder is over its warning size"}
      literal={label !== null}
      description="What each kind of data holds and what can go now. Each button removes only what is safe at the moment you press it."
      serverScoped
      data-storage-reclaim={environmentId}
      control={
        <Button
          size="sm"
          variant="outline"
          disabled={!canWrite || busy}
          onClick={() => void check()}
          data-storage-reclaim-check=""
        >
          {checking ? tx("Checking…") : reclaim === null ? tx("Check") : tx("Check again")}
        </Button>
      }
    >
      <div className="space-y-3 pb-3 text-xs">
        {!canWrite && access === "denied" ? (
          <p className="text-muted-foreground" data-storage-reclaim-no-scope="">
            {tx(STORAGE_RECLAIM_NO_SCOPE)}
          </p>
        ) : null}
        {state.status === "ran" ? (
          <p role="status" className="text-success-foreground">
            {describeStorageReclaimRun(state.result, tx)}
          </p>
        ) : null}
        {state.status === "error" ? (
          <p role="alert" className="text-destructive-foreground">
            {state.message}
          </p>
        ) : null}
        {checking && reclaim === null ? (
          <p className="text-muted-foreground">{tx("Checking…")}</p>
        ) : null}
        {reclaim === null ? null : (
          <ul className="divide-y divide-border rounded-md border border-border">
            {reclaim.categories.map((category) => (
              <StorageReclaimCategoryRow
                key={category.key}
                category={category}
                disabled={!canWrite || busy}
                running={state.status === "running" ? state.input : null}
                onRun={() => void run({ category: category.key })}
                onRemoveOffer={(offer) => void removeOffer(offer)}
              />
            ))}
          </ul>
        )}
      </div>
    </SettingsRow>
  );
}

function StorageReclaimCategoryRow({
  category,
  disabled,
  running,
  onRun,
  onRemoveOffer,
}: {
  category: StorageReclaimCategory;
  disabled: boolean;
  /** The run in flight on this machine, if any. */
  running: StorageReclaimRunInput | null;
  onRun: () => void;
  onRemoveOffer: (offer: StorageReclaimOffer) => void;
}) {
  const tx = useTx();
  const safeSize = formatStorageFreeSpace(category.safeBytes);
  const hasSafe = category.available && category.safeCount > 0;
  const runningHere =
    running !== null && running.category === category.key && running.offeredPath === undefined;
  return (
    <li className="space-y-1.5 px-2.5 py-2" data-reclaim-category={category.key}>
      <div className="flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="text-foreground">{tx(storageReclaimCategoryTitle(category.key))}</p>
          {category.available ? (
            <>
              <p className="text-muted-foreground" data-held="">
                {category.heldBytes === null
                  ? tx("Not measured on its own.")
                  : tx("Holds {size}.", { size: formatStorageFreeSpace(category.heldBytes) })}
              </p>
              <p className="text-muted-foreground" data-safe="">
                {describeStorageReclaimSafe(category, tx)}
              </p>
            </>
          ) : (
            <p className="text-muted-foreground" data-unavailable="">
              {tx("Not available on this machine.")}
            </p>
          )}
        </div>
        {hasSafe ? (
          <Button
            size="xs"
            variant="outline"
            className="shrink-0"
            disabled={disabled}
            onClick={onRun}
            data-reclaim-run={category.key}
          >
            {runningHere ? tx("Removing…") : tx("Remove {size}", { size: safeSize })}
          </Button>
        ) : null}
      </div>
      {category.note === null ? null : (
        <p className="text-warning-foreground" data-reclaim-note="">
          {category.note}
        </p>
      )}
      {category.offered.length === 0 ? null : (
        <section aria-label={tx("Kept for you to decide")} className="space-y-1">
          <p className="text-muted-foreground">{tx("Kept for you to decide")}</p>
          <ul className="divide-y divide-border rounded-md border border-border">
            {category.offered.map((offer) => (
              <li
                key={offer.path}
                className="flex min-w-0 items-start justify-between gap-3 px-2.5 py-1.5"
                data-path={offer.path}
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="min-w-0 truncate text-foreground">{offer.label}</p>
                  <p className="text-muted-foreground" data-reasons="">
                    {describeStorageReclaimOffer(offer, tx)}
                  </p>
                </div>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="text-muted-foreground tabular-nums">
                    {formatStorageFreeSpace(offer.bytes)}
                  </span>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => onRemoveOffer(offer)}
                    data-reclaim-offer={offer.path}
                  >
                    {running?.offeredPath === offer.path ? tx("Removing…") : tx("Remove")}
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </li>
  );
}
