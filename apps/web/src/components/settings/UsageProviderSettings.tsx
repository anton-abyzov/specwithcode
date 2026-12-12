import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import {
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type EnvironmentId,
  type LocalUsageHub,
  type UnifiedSettings,
} from "@specweave-studio/contracts";
import { useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { CursorUsageWarningDialog } from "../usage/CursorUsageEnable";
import { AddUsageLimitSourceDialog } from "./AddUsageLimitSourceDialog";
import { searchableSetting } from "./settingsSearch";
import { SettingsRow, SettingsSection } from "./settingsLayout";

/** Hub management follows the selected device and access rules of provider settings. */
export function UsageProviderSettings({
  environmentId,
  environmentLabel,
  sources,
  cursorKeychainUsageEnabled,
  readOnly,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly sources: UnifiedSettings["usageLimitSources"];
  readonly cursorKeychainUsageEnabled: boolean;
  readonly readOnly: boolean;
}) {
  const tx = useTx();
  const navigate = useNavigate();
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const updateCursorSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "update Cursor account usage",
  });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const detectHubs = useAtomCommand(serverEnvironment.detectLocalUsageHubs, {
    reportFailure: false,
  });
  const adoptHub = useAtomCommand(serverEnvironment.adoptLocalUsageHub, {
    label: "add the CLI Proxy on this machine",
  });
  const [adding, setAdding] = useState<false | { readonly url: string }>(false);
  const [localHubs, setLocalHubs] = useState<ReadonlyArray<LocalUsageHub>>([]);
  const [adopting, setAdopting] = useState(false);
  const sourceIds = Object.keys(sources).join("\n");
  // Looked for again whenever the hub list changes, so a removed hub is offered back.
  useEffect(() => {
    if (readOnly) return;
    let current = true;
    void detectHubs({ environmentId, input: {} }).then((result) => {
      if (current && result._tag === "Success") setLocalHubs(result.value.hubs);
    });
    return () => {
      current = false;
    };
  }, [detectHubs, environmentId, readOnly, sourceIds]);
  const offered = readOnly
    ? []
    : localHubs.filter((hub) => !(hub.sourceId && hub.sourceId in sources));
  const stopped = new Set(
    localHubs.flatMap((hub) => (hub.sourceId && !hub.running ? [hub.sourceId as string] : [])),
  );
  const adopt = async (hub: LocalUsageHub) => {
    setAdopting(true);
    try {
      const result = await adoptHub({ environmentId, input: { id: hub.id } });
      if (result._tag === "Success") setLocalHubs(result.value.hubs);
    } finally {
      setAdopting(false);
    }
  };
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [updatingCursor, setUpdatingCursor] = useState(false);
  const [cursorWarning, setCursorWarning] = useState(false);
  const entries = Object.entries(sources);

  const setCursorUsageEnabled = async (enabled: boolean) => {
    if (!readEnvironmentScope(environmentId, AuthSettingsWriteScope)) return;
    setUpdatingCursor(true);
    try {
      const result = await updateCursorSettings({
        environmentId,
        input: { patch: { cursorKeychainUsageEnabled: enabled } },
      });
      if (result._tag === "Success") {
        await refreshProviders({ environmentId, input: {} });
      }
    } finally {
      setUpdatingCursor(false);
    }
  };

  return (
    <>
      <SettingsSection
        {...searchableSetting("usage-providers")}
        headerAction={
          !readOnly ? (
            <Button size="xs" variant="outline" onClick={() => setAdding({ url: "" })}>
              <PlusIcon className="size-3" aria-hidden />
              {tx("Add hub")}
            </Button>
          ) : null
        }
      >
        <SettingsRow
          title="Usage reporting only"
          description="CLIProxyAPI hubs report Codex account quotas and skip Claude accounts. Adding a hub does not connect its models to Persi chats."
          control={
            !readOnly && canManageProviders ? (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) return;
                  void navigate({
                    to: "/settings/providers",
                    search: { environmentId },
                    hash: "providers",
                  });
                }}
              >
                {tx("Set up chat providers")}
              </Button>
            ) : null
          }
        />
        <SettingsRow
          id="cursor-keychain-usage"
          title="Cursor account usage"
          description="Show Cursor plan limits and history by reading this machine's Cursor sign-in. Off by default: Cursor has no public usage API and says calling its private endpoints breaks its terms and can get your account banned."
          control={
            <Switch
              aria-label={tx("Cursor account usage")}
              checked={cursorKeychainUsageEnabled}
              disabled={!canWriteSettings || updatingCursor}
              onCheckedChange={(enabled) =>
                enabled ? setCursorWarning(true) : void setCursorUsageEnabled(false)
              }
            />
          }
        />
        {offered.map((hub) => (
          <SettingsRow
            key={hub.id}
            id={`local-usage-hub-${hub.id}`}
            title={`CLIProxyAPI found on ${environmentLabel}`}
            description={
              <span className="break-all">
                {hub.url} · {hub.running ? tx("Running") : tx("Not running")} · {hub.configPath}
                {hub.keyAvailable
                  ? tx(
                      ". Adding it reads the management key on that machine; the key never reaches this browser.",
                    )
                  : tx(". Its management key is not stored beside it, so paste the key to add it.")}
              </span>
            }
            control={
              hub.keyAvailable ? (
                <Button size="xs" disabled={adopting} onClick={() => void adopt(hub)}>
                  {tx("Add this hub")}
                </Button>
              ) : (
                <Button size="xs" variant="outline" onClick={() => setAdding({ url: hub.url })}>
                  {tx("Add with key")}
                </Button>
              )
            }
          />
        ))}
        {entries.length === 0 ? (
          offered.length === 0 ? (
            <SettingsRow title="No hubs configured." />
          ) : null
        ) : (
          entries.map(([id, source]) => {
            const label = source.label?.trim() || source.url;
            return (
              <SettingsRow
                key={id}
                title={label}
                literal
                description={
                  <span className="break-all">
                    {renderRich(tx("CLIProxyAPI · Usage reporting{value}{value2}{value3}"), {
                      value: source.enabled ? "" : tx(" · Disabled"),
                      value2: stopped.has(id) ? tx(" · Not running") : "",
                      value3: label !== source.url ? ` · ${source.url}` : "",
                    })}
                  </span>
                }
                control={
                  !readOnly ? (
                    <RemoveUsageProviderButton
                      label={label}
                      onConfirm={() => updateSettings({ usageLimitSources: { [id]: null } })}
                    />
                  ) : null
                }
              />
            );
          })
        )}
      </SettingsSection>
      <CursorUsageWarningDialog
        open={cursorWarning}
        onOpenChange={setCursorWarning}
        onConfirm={() => void setCursorUsageEnabled(true)}
        pending={updatingCursor}
      />
      {adding && !readOnly ? (
        <AddUsageLimitSourceDialog
          open
          onOpenChange={(open) => setAdding(open ? adding : false)}
          environmentId={environmentId}
          environmentLabel={environmentLabel}
          initialUrl={adding.url}
        />
      ) : null}
    </>
  );
}

/** Removing a hub deletes its stored management key, so it requires confirmation. */
function RemoveUsageProviderButton({
  label,
  onConfirm,
}: {
  readonly label: string;
  readonly onConfirm: () => void;
}) {
  const tx = useTx();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="xs" variant="destructive-outline" onClick={() => setOpen(true)}>
        {tx("Remove")}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {renderRich(tx("Remove {label}?"), { label: label })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {tx(
                "The hub's management key is deleted from this server. Its accounts leave the Limits view; the hub itself is untouched. Add it again with the URL and key to bring them back.",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              {tx("Cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
            >
              {tx("Remove hub")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}
