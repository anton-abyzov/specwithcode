import {
  createEnvironmentGuardedRpcQueryAtomFamily,
  createEnvironmentRpcCommand,
} from "@specweave-studio/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../../connection/runtime";
import { serverEnvironment } from "../../state/server";
import { Switch } from "../ui/switch";
import { LinkReceipts, LinkActions, useLinkEnvironment } from "./LinkGrantDialog";
import { ReceiveLinkDialog } from "./ReceiveLinkDialog";
import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { usePrimaryEnvironmentId } from "../../state/environments";
import {
  AuthSettingsWriteScope,
  WS_METHODS,
  type ShareGrant,
  type ShareEventsInput,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
  type EnvironmentId,
  type ShareBundleId,
  type ShareBundleList,
  projectDisplayTitle,
} from "@specweave-studio/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useId, useEffect, useRef, useState } from "react";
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
import { unwrap, accessMessage, grantState, eventText, canImport } from "./sharingModel";

const grantsFor = createEnvironmentGuardedRpcQueryAtomFamily(connectionAtomRuntime, {
  tag: WS_METHODS.shareBundlesGrants,
  label: "share:grants",
  staleTimeMs: 0,
  idleTtlMs: 0,
});
const eventsFor = createEnvironmentGuardedRpcQueryAtomFamily(connectionAtomRuntime, {
  tag: WS_METHODS.shareBundlesEvents,
  label: "share:events",
  staleTimeMs: 0,
  idleTtlMs: 0,
});
const revokeGrant = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: WS_METHODS.shareBundlesRevoke,
  label: "share:revoke",
});

export function SharingSettings() {
  const machine = useSettingsScope().environment?.environmentId;
  return (
    <IntegrationsTabPanel tab="sharing">
      <LinkReceipts key={machine}>
        <IntegrationsMachineState changeScope={AuthFilesystemWriteScope} disableRows={false}>
          {machine && <BundleList key={machine} environmentId={machine} />}
        </IntegrationsMachineState>
      </LinkReceipts>
    </IntegrationsTabPanel>
  );
}
type Row = ShareBundleList["bundles"][number];
export function BundleList({ environmentId }: { environmentId: EnvironmentId }) {
  const tx = useTx(),
    locale = useLocale(),
    navigate = useNavigate();
  const projects = useProjects();
  const { environment, linked } = useLinkEnvironment(environmentId);
  const connection = environment?.connection;
  const primary = usePrimaryEnvironmentId();
  const canManage = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [receive, setReceive] = useState(false);
  const [history, setHistory] = useState<{ label: string; filter: ShareEventsInput } | null>(null);
  const [revokeId, setRevoke] = useState<ShareGrant["grantId"] | null>(null);
  const [revokeFailed, setRevokeFailed] = useState(false);
  const revoking = useRef(false);
  const revokeCommand = useAtomCommand(revokeGrant, { reportFailure: false });
  const access = useEnvironmentScopeAccess(environmentId, AuthFilesystemReadScope, connection);
  const problem = accessMessage(access, connection?.phase, tx);
  const read = !problem;
  const deleting = useRef(false);
  const write = useEnvironmentScope(environmentId, AuthFilesystemWriteScope);
  const query = useEnvironmentQuery(read ? shareBundles.list({ environmentId, input: {} }) : null);
  const grants = useEnvironmentQuery(read ? grantsFor({ environmentId, input: {} }) : null);
  const now = useExpiryClock(grants.data?.grants);
  const [pending, setPending] = useState(false);
  const revoke = grants.data?.grants.find(
    (g) => g.grantId === revokeId && grantState(g, now) === "active",
  );
  if (revokeId && !revoke && grants.data && !pending) setRevoke(null);
  async function confirmRevoke() {
    if (!revoke || !canManage || revoking.current || grantState(revoke, now) !== "active") return;
    revoking.current = true;
    setPending(true);
    setRevokeFailed(false);
    try {
      unwrap(await revokeCommand({ environmentId, input: { grantId: revoke.grantId } }));
      setRevoke(null);
      grants.refresh();
    } catch {
      setRevokeFailed(true);
      grants.refresh();
    } finally {
      revoking.current = false;
      setPending(false);
    }
  }
  const remove = useAtomCommand(shareBundles.delete, { reportFailure: false });
  const [target, setTarget] = useState<Row | null>(null);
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
      grants.refresh();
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
  const stamp = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const rows = query.data?.bundles ?? [];
  const byBundle = new Map<ShareBundleId, ShareGrant[]>();
  for (const grant of grants.data?.grants ?? []) {
    const group = byBundle.get(grant.bundleId) ?? [];
    group.push(grant);
    byBundle.set(grant.bundleId, group);
  }
  const channel = (grant: ShareGrant) =>
    grant.channel === "private-link"
      ? tx("Private link")
      : grant.channel === "public-link"
        ? tx("Public link")
        : grant.channel === "file"
          ? tx("Zip file")
          : tx("Share with a person");
  const canReceive = write && canImport(environmentId, primary, isLocalEnvironmentDisabled());
  const [expanded, setExpanded] = useState<ShareBundleId | null>(null);
  const enabled = environment?.serverConfig?.settings.shareWebLinks;
  const groupId = useId();
  const setting = (
    <WebLinksSetting
      environmentId={environmentId}
      enabled={environment?.serverConfig?.settings.shareWebLinks === true}
      disabled={!canManage || !environment?.serverConfig}
    />
  );
  if (problem)
    return (
      <section id="sharing" className="space-y-6">
        {setting}
        <p>{problem}</p>
      </section>
    );
  const titles = new Map(rows.map((row) => [row.id, label(row)]));
  const channels = new Map(grants.data?.grants.map((g) => [g.grantId, channel(g)]));

  return (
    <section id="sharing" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{tx("Sharing")}</h2>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => setHistory({ filter: {}, label: tx("Sharing") })}
          >
            {tx("Activity")}
          </Button>
          {canReceive && (
            <Button variant="outline" onClick={() => setReceive(true)}>
              {tx("Receive from a link")}
            </Button>
          )}
          {write && (
            <ImportBundleDialog
              environmentId={environmentId}
              onImported={query.refresh}
              onView={view}
            />
          )}
        </div>
      </div>
      {setting}
      {canReceive && receive && (
        <ReceiveLinkDialog
          environmentId={environmentId}
          refreshList={query.refresh}
          onClose={() => setReceive(false)}
          onView={view}
        />
      )}
      {grants.isFailure && (
        <div role="alert">
          {tx("Could not load this list.")}{" "}
          <Button variant="outline" onClick={grants.refresh}>
            {tx("Retry")}
          </Button>
        </div>
      )}
      {query.isFailure ? (
        <div role="alert">
          {tx("Could not load this list.")}{" "}
          <Button variant="outline" onClick={query.refresh}>
            {tx("Retry")}
          </Button>
        </div>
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
                  const links = byBundle.get(row.id) ?? [];
                  const past = links.filter((g) => grantState(g, now) !== "active");
                  const showPast = expanded === row.id;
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
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={tx("Activity") + " · " + label(row)}
                        onClick={() =>
                          setHistory({ label: label(row), filter: { bundleId: row.id } })
                        }
                      >
                        {tx("Activity")}
                      </Button>
                      {write && (
                        <Button
                          size="sm"
                          variant="destructive-outline"
                          aria-label={tx("Delete") + " · " + label(row)}
                          onClick={() => {
                            setFailed(false);
                            setTarget(row);
                          }}
                        >
                          {tx("Delete")}
                        </Button>
                      )}
                      {!("damaged" in row) &&
                        row.origin === "own" &&
                        canManage &&
                        environment?.serverConfig?.settings.shareWebLinks && (
                          <div className="flex w-full flex-wrap gap-2">
                            <LinkActions
                              environmentId={environmentId}
                              title={row.title}
                              prepare={async () => ({ bundleId: row.id, rootHash: row.rootHash })}
                              onCreated={grants.refresh}
                              onStale={() => {
                                query.refresh();
                                grants.refresh();
                              }}
                            />
                          </div>
                        )}
                      <div className="contents" id={groupId + row.id}>
                        {links
                          .filter((g) => grantState(g, now) === "active" || showPast)
                          .map((grant) => {
                            const state = grantState(
                              grant,
                              now,
                              enabled === undefined ? undefined : enabled && !!linked,
                            );
                            const name = channel(grant);
                            const context =
                              label(row) + " · " + name + " · " + stamp.format(grant.createdAt);
                            return (
                              <div
                                className="flex w-full flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-3 text-sm"
                                key={grant.grantId}
                              >
                                <div className="min-w-40 flex-1 space-y-1">
                                  <p className="font-medium">
                                    {name} ·{" "}
                                    {grant.permission === "copy"
                                      ? tx("Copies allowed")
                                      : tx("View only")}{" "}
                                    ·{" "}
                                    {state === "active"
                                      ? enabled === undefined && grant.channel.endsWith("-link")
                                        ? tx("Loading…")
                                        : tx("Access active")
                                      : state === "paused"
                                        ? enabled
                                          ? tx("Paused. This machine is not connected.")
                                          : tx("Paused. Web links are off.")
                                        : state === "expired"
                                          ? tx("Link expired")
                                          : tx("Revoked")}
                                  </p>
                                  <p className="text-xs text-muted-foreground">
                                    {grant.revokedAt !== null
                                      ? tx("Revoked {date}", {
                                          date: stamp.format(grant.revokedAt),
                                        })
                                      : state === "expired"
                                        ? tx("Expired {date}", {
                                            date: stamp.format(grant.expiresAt),
                                          })
                                        : tx("Expires {date}", {
                                            date: stamp.format(grant.expiresAt),
                                          })}{" "}
                                    · {tx("Opens: {count}", { count: String(grant.opens) })} ·{" "}
                                    {size(grant.bytesSent)}
                                  </p>
                                  {grant.lastOpenedAt !== null && (
                                    <p className="text-xs text-muted-foreground">
                                      {tx("Last opened {date}", {
                                        date: stamp.format(grant.lastOpenedAt),
                                      })}
                                    </p>
                                  )}
                                </div>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  aria-label={tx("Activity") + " · " + context}
                                  onClick={() =>
                                    setHistory({
                                      label: label(row) + " · " + name,
                                      filter: { grantId: grant.grantId },
                                    })
                                  }
                                >
                                  {tx("Activity")}
                                </Button>
                                {canManage && (state === "active" || state === "paused") && (
                                  <Button
                                    size="sm"
                                    variant="destructive-outline"
                                    aria-label={tx("Revoke") + " · " + context}
                                    onClick={() => {
                                      setRevokeFailed(false);
                                      setRevoke(grant.grantId);
                                    }}
                                  >
                                    {tx("Revoke")}
                                  </Button>
                                )}
                              </div>
                            );
                          })}
                      </div>
                      {past.length > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          aria-expanded={showPast}
                          aria-controls={groupId + row.id}
                          aria-label={
                            (showPast ? tx("Hide past links") : tx("Show past links")) +
                            " · " +
                            label(row)
                          }
                          onClick={() => setExpanded(showPast ? null : row.id)}
                        >
                          {showPast ? tx("Hide past links") : tx("Show past links")}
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
      {history && (
        <Activity
          titles={query.data && !query.isFailure ? titles : undefined}
          channels={channels}
          environmentId={environmentId}
          {...history}
          onClose={() => setHistory(null)}
        />
      )}
      {revoke && canManage && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v && !pending) setRevoke(null);
          }}
        >
          <DialogPopup showCloseButton={!pending}>
            <DialogHeader>
              <DialogTitle>{tx("Revoke access?")}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <p className="break-words">
                <bdi>{titles.get(revoke.bundleId)}</bdi> · {channel(revoke)}
              </p>
              <p>{tx("Expires {date}", { date: stamp.format(revoke.expiresAt) })}</p>
              {revokeFailed && <p role="alert">{tx("Could not revoke access.")}</p>}
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" disabled={pending} onClick={() => setRevoke(null)}>
                {tx("Cancel")}
              </Button>
              <Button
                variant="destructive"
                disabled={pending || grantState(revoke, now) !== "active"}
                onClick={() => void confirmRevoke()}
              >
                {tx("Revoke")}
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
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
              {byBundle
                .get(target.id)
                ?.some((g) => g.channel.endsWith("-link") && grantState(g, now) === "active") && (
                <p>{tx("All active links to this bundle will stop working.")}</p>
              )}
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

function useExpiryClock(grants: readonly ShareGrant[] | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const time = Date.now();
    let next = Infinity;
    for (const grant of grants ?? [])
      if (grantState(grant, now) === "active") next = Math.min(next, grant.expiresAt);
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(next - time, 2147483647));
    return () => clearTimeout(timer);
  }, [grants, now]);
  return now;
}
export function WebLinksSetting({
  environmentId,
  enabled,
  disabled,
}: {
  environmentId: EnvironmentId;
  enabled: boolean;
  disabled: boolean;
}) {
  const tx = useTx();
  const description = useId();
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const [saving, setSaving] = useState(false),
    [failed, setFailed] = useState(false);
  const busy = useRef(false);
  async function toggle(value: boolean) {
    if (disabled || busy.current || value === enabled) return;
    busy.current = true;
    setSaving(true);
    setFailed(false);
    try {
      const saved = unwrap(
        await update({ environmentId, input: { patch: { shareWebLinks: value } } }),
      );
      if (saved.shareWebLinks !== value) setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  return (
    <div className="flex items-center justify-between gap-6 rounded-xl border bg-card p-4 text-sm">
      <div className="space-y-1">
        <h3 className="font-medium">{tx("Web links")}</h3>
        <p id={description} className="text-muted-foreground">
          {tx("Share bundles through Connect. Turning this off stops all links on this machine.")}
        </p>
        {failed && (
          <p role="alert" className="text-destructive-foreground">
            {tx("Could not save Web links.")}
          </p>
        )}
      </div>
      <Switch
        aria-label={tx("Web links")}
        aria-describedby={description}
        checked={enabled}
        disabled={disabled || saving}
        onCheckedChange={(v) => void toggle(v)}
      />
    </div>
  );
}

function Activity({
  titles,
  channels,
  environmentId,
  label,
  filter,
  onClose,
}: {
  environmentId: EnvironmentId;
  label: string;
  titles: ReadonlyMap<ShareBundleId, string> | undefined;
  channels: ReadonlyMap<string, string>;
  filter: ShareEventsInput;
  onClose: () => void;
}) {
  const tx = useTx(),
    locale = useLocale();
  const [pages, setPages] = useState<number[]>([]);
  const beforeId = pages.at(-1);
  const events = useEnvironmentQuery(
    eventsFor({
      environmentId,
      input: { ...filter, ...(beforeId !== undefined ? { beforeId } : {}) },
    }),
  );
  const stamp = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  const rows = events.data?.events;
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{tx("Activity")}</DialogTitle>
          <p className="text-sm break-words text-muted-foreground">
            <bdi>{label}</bdi>
          </p>
        </DialogHeader>
        <DialogPanel>
          {events.isFailure ? (
            <div role="alert">
              {tx("Could not load this list.")}{" "}
              <Button variant="outline" onClick={events.refresh}>
                {tx("Retry")}
              </Button>
            </div>
          ) : !rows ? (
            <p>{tx("Loading…")}</p>
          ) : !rows.length ? (
            <p>{tx("No activity yet.")}</p>
          ) : (
            <ol className="divide-y">
              {rows.map((event) => (
                <li className="flex flex-wrap justify-between gap-2 py-2 text-sm" key={event.id}>
                  <span>
                    {eventText(event, tx)}
                    {!filter.bundleId && !filter.grantId && event.bundleId && titles && (
                      <>
                        {" "}
                        · <bdi>{titles.get(event.bundleId) ?? tx("Deleted bundle")}</bdi>
                      </>
                    )}
                    {!filter.grantId &&
                      event.grantId &&
                      channels.has(event.grantId) &&
                      " · " + channels.get(event.grantId)}
                  </span>
                  <span className="text-muted-foreground">{stamp.format(event.at)}</span>
                </li>
              ))}
            </ol>
          )}
        </DialogPanel>
        <DialogFooter>
          {!!pages.length && (
            <Button variant="outline" onClick={() => setPages((p) => p.slice(0, -1))}>
              {tx("Newer activity")}
            </Button>
          )}
          {rows?.length === 200 && (
            <Button variant="outline" onClick={() => setPages((p) => [...p, rows.at(-1)!.id])}>
              {tx("Older activity")}
            </Button>
          )}
          <Button onClick={onClose}>{tx("Close")}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
