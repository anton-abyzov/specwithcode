import type { ServerProvider } from "@specweave-studio/contracts";

export type AcpAgentInstallAction = "install" | "update" | "reinstall" | "current" | "unknown";

export interface AcpAgentInstallButton {
  readonly action: AcpAgentInstallAction;
  readonly label: string;
  readonly disabled: boolean;
}

const bare = (version: string | null | undefined) => version?.replace(/^v/u, "").trim() || null;

/**
 * What Install / update agent offers, read from the machine's own snapshot so
 * it survives a refresh or a remount: Install when missing, Update to vX when
 * the registry lists a newer version, Up to date (vX) and disabled otherwise.
 */
export function acpAgentInstallButton(
  provider:
    | Pick<ServerProvider, "installed" | "version" | "registryAvailableVersion" | "status">
    | undefined,
  pending: boolean,
): AcpAgentInstallButton {
  if (!provider) {
    return pending
      ? { action: "unknown", label: "Installing…", disabled: true }
      : { action: "unknown", label: "Install / update agent", disabled: false };
  }
  if (!provider.installed) {
    return { action: "install", label: pending ? "Installing…" : "Install", disabled: pending };
  }
  const available = bare(provider.registryAvailableVersion);
  if (available) {
    return {
      action: "update",
      label: pending ? `Updating to v${available}…` : `Update to v${available}`,
      disabled: pending,
    };
  }
  const installed = bare(provider.version);
  // An install that reports an error can still be repaired; only a healthy one is "up to date".
  if (provider.status === "error") {
    return {
      action: "reinstall",
      label: pending ? "Reinstalling…" : "Reinstall",
      disabled: pending,
    };
  }
  return {
    action: "current",
    label: installed ? `Up to date (v${installed})` : "Up to date",
    disabled: true,
  };
}
