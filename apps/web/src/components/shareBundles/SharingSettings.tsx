import { useEnvironment } from "../../state/environments";
import {
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type ShareBundleId,
  type ShareBundleList,
  projectDisplayTitle,
} from "@specweave-studio/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useLocale, useTx } from "../../i18n";
import { useProjects } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope, useEnvironmentScopeAccess } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatLibrarySize } from "../../studio/projectPaneModel";
import { shareBundles } from "../../studio/shareBundles";
import { useSettingsScope } from "../settings/SettingsScopeContext";
import {
  IntegrationsMachineState,
  IntegrationsTabPanel,
} from "../settings/integrations/IntegrationsTabStrip";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
} from "../ui/dialog";
import { ImportBundleDialog } from "./ImportBundleDialog";
import { unwrap, accessMessage } from "./sharingModel";

export function SharingSettings() {
  const machine = useSettingsScope().environment?.environmentId;
  return (
    <IntegrationsTabPanel tab="sharing">
      <IntegrationsMachineState changeScope={AuthFilesystemWriteScope} disableRows={false}>
        {machine && <BundleList key={machine} environmentId={machine} />}
      </IntegrationsMachineState>
    </IntegrationsTabPanel>
  );
}
type Row = ShareBundleList["bundles"][number];
export function BundleList({ environmentId }: { environmentId: EnvironmentId }) {
  const tx = useTx(),
    locale = useLocale(),
    navigate = useNavigate();
  const projects = useProjects();
  const connection = useEnvironment(environmentId)?.connection;
  const access = useEnvironmentScopeAccess(environmentId, AuthFilesystemReadScope, connection);
  const problem = accessMessage(access, connection?.phase, tx);
  const read = !problem;
  const deleting = useRef(false);
  const write = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const query = useEnvironmentQuery(read ? shareBundles.list({ environmentId, input: {} }) : null);
  const remove = useAtomCommand(shareBundles.delete, { reportFailure: false });
  const [target, setTarget] = useState<Row | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const view = (bundle: ShareBundleId) =>
    void navigate({ to: "/shared", search: { machine: environmentId, bundle } });
  const label = (row: Row) =>
    "damaged" in row ? tx("Damaged bundle") + " · " + row.id : row.title;
  async function confirm() {
    if (!target || deleting.current || !write) return;
    deleting.current = true;
    setFailed(false);
    setPending(true);
    try {
      unwrap(await remove({ environmentId, input: { id: target.id } }));
      setTarget(null);
      query.refresh();
    } catch {
      setFailed(true);
    } finally {
      deleting.current = false;
      setPending(false);
    }
  }
  const units: Record<string, string> = {
    bytes: "byte",
    KB: "kilobyte",
    MB: "megabyte",
    GB: "gigabyte",
    TB: "terabyte",
  };
  function size(bytes: number) {
    const [amount, unit] = formatLibrarySize(bytes).split(" ");
    return new Intl.NumberFormat(locale, {
      style: "unit",
      unit: units[unit!]!,
      unitDisplay: unit === "bytes" ? "long" : "short",
      maximumFractionDigits: 1,
    }).format(Number(amount));
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  const rows = query.data?.bundles ?? [];
  if (problem) return <p>{problem}</p>;
  return (
    <section id="sharing" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{tx("Sharing")}</h2>
        {write && (
          <ImportBundleDialog
            environmentId={environmentId}
            onImported={query.refresh}
            onView={view}
          />
        )}
      </div>
      {query.isFailure ? (
        <Button variant="outline" onClick={query.refresh}>
          {tx("Retry")}
        </Button>
      ) : !query.data ? (
        <p>{tx("Loading…")}</p>
      ) : (
        (["own", "received", "damaged"] as const).map((group) => {
          const items = rows.filter((r) => ("damaged" in r ? "damaged" : r.origin) === group);
          if (group === "damaged" && !items.length) return null;
          return (
            <section key={group} className="space-y-2">
              <h3 className="text-sm font-semibold">
                {group === "own"
                  ? tx("Mine")
                  : group === "received"
                    ? tx("Received")
                    : tx("Damaged bundle")}
              </h3>
              {!items.length && (
                <p className="text-sm text-muted-foreground">{tx("No bundles yet.")}</p>
              )}
              <ul className="divide-y">
                {items.map((row) => {
                  const project =
                    "projectId" in row && row.projectId
                      ? projects.find(
                          (p) => p.environmentId === environmentId && p.id === row.projectId,
                        )
                      : null;
                  return (
                    <li key={row.id} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-32 flex-1 text-sm [overflow-wrap:anywhere]">
                        <bdi className="font-medium">{label(row)}</bdi>
                        <p className="text-muted-foreground">
                          {size(row.totalBytes)}
                          {"createdAt" in row && " · " + date.format(new Date(row.createdAt))}
                          {"projectId" in row && row.projectId && (
                            <>
                              {" "}
                              ·{" "}
                              <bdi>
                                {project
                                  ? projectDisplayTitle(project, project.title)
                                  : row.projectId}
                              </bdi>
                            </>
                          )}
                        </p>
                        {"senderKeyChanged" in row && row.senderKeyChanged && (
                          <p className="text-destructive-foreground">
                            {tx(
                              "The sender’s key changed. This bundle is separate from the previous one.",
                            )}
                          </p>
                        )}
                      </div>
                      {!("damaged" in row) && (
                        <Button variant="outline" size="sm" onClick={() => view(row.id)}>
                          {tx("Open bundle")}
                        </Button>
                      )}
                      {write && (
                        <Button
                          size="sm"
                          variant="destructive-outline"
                          onClick={() => {
                            setFailed(false);
                            setTarget(row);
                          }}
                        >
                          {tx("Delete")}
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
      {target && write && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !pending) setTarget(null);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>{tx("Delete bundle?")}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <p className="break-words">
                <bdi>{label(target)}</bdi>
              </p>
              <p>{tx("This removes the stored bundle. Project files stay in place.")}</p>
              {failed && <p role="alert">{tx("Could not delete the bundle.")}</p>}
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" disabled={pending} onClick={() => setTarget(null)}>
                {tx("Cancel")}
              </Button>
              <Button variant="destructive" disabled={pending} onClick={() => void confirm()}>
                {tx("Delete")}
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
    </section>
  );
}
