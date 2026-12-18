import { AuthSettingsWriteScope, type EnvironmentId } from "@specweave-studio/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useState } from "react";

import { useTx } from "../../i18n";
import { useDesktopUpdateState } from "../../state/desktopUpdate";
import { serverEnvironment } from "../../state/server";
import { type EnvironmentScopeAccess, useEnvironmentScopeAccess } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Switch } from "../ui/switch";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { searchableSetting } from "./settingsSearch";

export interface UpdatePrereleaseViewProps {
  readonly machineLabel: string;
  /** This machine's own card: the one settings search lands on. */
  readonly local: boolean;
  readonly checked: boolean;
  readonly reachable: boolean;
  /** Reachable but its settings have not arrived, or a save is under way. */
  readonly readOnly: boolean;
  /** That machine's release predates the setting: it has no value to show. */
  readonly unsupported: boolean;
  /** This connection's settings access there; only "granted" enables the switch. */
  readonly writeAccess: EnvironmentScopeAccess;
  /** This machine's app runs a build GitHub still lists as a pre-release. */
  readonly runningPrerelease: string | null;
  /** The update this machine's app found or downloaded is a pre-release. */
  readonly foundPrerelease: string | null;
  readonly onCheckedChange: (checked: boolean) => void;
}

export function UpdatePrereleaseView(props: UpdatePrereleaseViewProps) {
  const tx = useTx();
  const anchor = props.local ? searchableSetting("include-prereleases") : null;
  return (
    <div
      {...(anchor ? { id: anchor.id } : {})}
      className="flex items-start justify-between gap-3 border-t border-border/60 pt-2"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <span className="font-medium">{tx("Include pre-releases")}</span>
        <p className="text-muted-foreground">
          {tx(
            "Install new Persi builds as soon as they are published, before they become the Latest release. Pre-releases arrive earlier and may be unstable or incomplete on some platforms. Turning this off never installs an older build.",
          )}
        </p>
        {props.runningPrerelease !== null && (
          <p role="note" className="border-l-2 border-border pl-2 text-muted-foreground">
            {tx(
              "This machine runs {version}, a pre-release. It stays on it until a newer release is out.",
              { version: props.runningPrerelease },
            )}
          </p>
        )}
        {props.foundPrerelease !== null && (
          <p role="note" className="border-l-2 border-border pl-2 text-muted-foreground">
            {tx("Update {version} is a pre-release.", { version: props.foundPrerelease })}
          </p>
        )}
        {props.unsupported ? (
          <p className="text-muted-foreground">
            {tx("{machine} runs a Persi version without this setting. Update {machine} first.", {
              machine: props.machineLabel,
            })}
          </p>
        ) : !props.reachable ? (
          <p className="text-muted-foreground">
            {tx("{machine} is unreachable, so this setting cannot be changed now.", {
              machine: props.machineLabel,
            })}
          </p>
        ) : props.writeAccess === "denied" ? (
          <p className="text-muted-foreground">
            {tx("This connection cannot change settings on {machine}.", {
              machine: props.machineLabel,
            })}
          </p>
        ) : null}
      </div>
      <Switch
        size="sm"
        checked={props.checked && !props.unsupported}
        disabled={
          !props.reachable || props.readOnly || props.unsupported || props.writeAccess !== "granted"
        }
        onCheckedChange={(checked) => props.onCheckedChange(Boolean(checked))}
        aria-label={tx("Include pre-releases")}
      />
    </div>
  );
}

/** `version` when the feed lists it as not promoted yet, else null. */
function listed(
  version: string | null | undefined,
  prereleaseVersions: ReadonlyArray<string>,
): string | null {
  return version && prereleaseVersions.includes(version) ? version : null;
}

/**
 * The machine's own "Include pre-releases" choice on its update card. Like the
 * pause choice it lives in that machine's server settings and is written to
 * that machine only, where its app, its service agent and `specweave-studio
 * update` all read it.
 */
export function UpdatePrereleaseRow({
  environmentId,
  label,
  reachable,
  local,
}: {
  environmentId: EnvironmentId;
  label: string;
  reachable: boolean;
  local: boolean;
}) {
  const tx = useTx();
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const writeAccess = useEnvironmentScopeAccess(environmentId, AuthSettingsWriteScope);
  const persist = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  // Only this machine's own app reports its update state; another machine's card has no note.
  const desktopUpdate = useDesktopUpdateState();
  const settings = config?.settings ?? null;
  // An older release drops the key, and the client's own default would show "off".
  const unsupported =
    config !== null &&
    config !== undefined &&
    config.environment.capabilities.prereleaseUpdateSetting !== true;
  const saved = settings?.includePrereleases === true;
  const [shown, setShown] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (shown !== null && !saving && shown === saved) setShown(null);
  }, [saved, saving, shown]);

  const prereleaseVersions = (local ? desktopUpdate?.prereleaseVersions : null) ?? [];
  const runningPrerelease = listed(desktopUpdate?.currentVersion, prereleaseVersions);
  const foundPrerelease =
    listed(desktopUpdate?.downloadedVersion, prereleaseVersions) ??
    listed(desktopUpdate?.availableVersion, prereleaseVersions);

  const change = async (checked: boolean) => {
    if (saving || !reachable || settings === null || unsupported || writeAccess !== "granted")
      return;
    setShown(checked);
    setSaving(true);
    let failed = false;
    // A machine on a release older than the setting accepts the save and drops the key.
    let unknownThere = false;
    try {
      const result = await persist({
        environmentId,
        input: { patch: { includePrereleases: checked } },
      });
      failed = result._tag === "Failure";
      unknownThere = result._tag === "Success" && result.value.includePrereleases !== checked;
    } catch {
      failed = true;
    } finally {
      setSaving(false);
    }
    if (failed || unknownThere) {
      setShown(null);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: tx("Could not save update settings"),
          description: unknownThere
            ? tx("{machine} runs a Persi version without this setting. Update {machine} first.", {
                machine: label,
              })
            : tx(
                "The change could not be confirmed on {machine}. The switch shows what {machine} reports.",
                { machine: label },
              ),
        }),
      );
      return;
    }
    // This machine checks again now, so on finds a pre-release and off drops a
    // downloaded one at once; another machine applies it at its next check.
    const bridge = local && typeof window !== "undefined" ? window.desktopBridge : undefined;
    if (!bridge) return;
    const quietly = (start: () => Promise<unknown> | undefined) => {
      try {
        void start()?.catch(() => undefined);
      } catch {
        // A check that cannot start now runs at the next scheduled one.
      }
    };
    quietly(() => bridge.checkForUpdate?.());
    quietly(() => bridge.checkServiceUpdate?.());
  };

  return (
    <UpdatePrereleaseView
      machineLabel={label}
      local={local}
      checked={shown ?? saved}
      reachable={reachable}
      readOnly={settings === null || saving}
      unsupported={unsupported}
      writeAccess={writeAccess}
      runningPrerelease={runningPrerelease}
      foundPrerelease={foundPrerelease}
      onCheckedChange={(checked) => void change(checked)}
    />
  );
}
