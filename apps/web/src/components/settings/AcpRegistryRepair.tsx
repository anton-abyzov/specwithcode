import { useTx } from "../../i18n";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderInstanceConfig,
  type ProviderInstanceId,
  type ServerProvider,
} from "@specweave-studio/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import { useEffect, useRef, useState } from "react";

import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { SettingsRow } from "./settingsLayout";
import { FEATURED_ACP_AGENT_IDS } from "./FeaturedAcpProviders";
import { acpAgentInstallButton } from "./AcpRegistryRepair.logic";
import { Spinner } from "../ui/spinner";

/** The last result per machine and agent, so a remount after the refresh keeps it on screen. */
const lastResults = new Map<string, { readonly error: boolean; readonly message: string }>();

export function repairableAcpRegistryAgentId(
  instance: ProviderInstanceConfig,
  provider?: Pick<ServerProvider, "installed" | "registryAvailableVersion"> | undefined,
): string | null {
  if (instance.driver !== "acpRegistry" || !instance.config || typeof instance.config !== "object")
    return null;
  const config = instance.config as Record<string, unknown>;
  if (config.source !== undefined && config.source !== "registry") return null;
  if (typeof config.commandPath === "string" && config.commandPath.trim()) return null;
  const agentId = typeof config.agentId === "string" ? config.agentId.trim() : "";
  if (!agentId) return null;
  if (FEATURED_ACP_AGENT_IDS.some((id) => id === agentId)) return agentId;
  // Non-featured official registry agents (e.g. Devin, DeepSeek, Qwen) become
  // updatable/repairable once the server snapshot confirms an installed or
  // registry-advertised version on this machine.
  if (provider?.registryAvailableVersion?.trim() || provider?.installed) return agentId;
  return null;
}

/** Explicit package preparation; opening Settings never installs or changes an account. */
export function AcpRegistryRepair({
  environmentId,
  instanceId,
  instance,
  provider,
  readOnly,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly instance: ProviderInstanceConfig;
  /** This machine's snapshot of the instance, for the button's state. */
  readonly provider?: ServerProvider | undefined;
  readonly readOnly: boolean;
}) {
  const tx = useTx();
  const agentId = repairableAcpRegistryAgentId(instance, provider);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const prepare = useAtomCommand(serverEnvironment.prepareAcpRegistryAgent, {
    reportFailure: false,
  });
  const refresh = useAtomCommand(serverEnvironment.refreshProviders, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const target = `${environmentId}:${instanceId}:${agentId ?? "unmanaged"}`;
  const [result, setStoredResult] = useState<{
    readonly error: boolean;
    readonly message: string;
  } | null>(() => lastResults.get(target) ?? null);
  const setResult = (next: { readonly error: boolean; readonly message: string } | null) => {
    if (next) lastResults.set(target, next);
    else lastResults.delete(target);
    setStoredResult(next);
  };
  const generation = useRef(0);
  const active = useRef(false);
  const button = acpAgentInstallButton(provider, pending);
  const currentTarget = useRef(target);
  currentTarget.current = target;
  useEffect(() => {
    setPending(false);
    setStoredResult(lastResults.get(target) ?? null);
    return () => {
      generation.current += 1;
      active.current = false;
    };
  }, [target]);

  const install = async () => {
    if (!agentId || readOnly || active.current) return;
    // Never a silent click: say why nothing can start.
    if (!readEnvironmentScope(environmentId, AuthProvidersManageScope)) {
      setResult({
        error: true,
        message: "You can't manage providers on this machine, so nothing was installed.",
      });
      return;
    }
    const operation = ++generation.current;
    const isCurrent = () => generation.current === operation && currentTarget.current === target;
    active.current = true;
    setPending(true);
    setResult(null);
    try {
      const prepared = await prepare({ environmentId, input: { agentId } });
      if (!isCurrent()) return;
      if (prepared._tag === "Failure") {
        const error = isAtomCommandInterrupted(prepared)
          ? null
          : squashAtomCommandFailure(prepared);
        setResult({
          error: true,
          message:
            error instanceof Error
              ? error.message
              : "Installation did not finish. Retry Install / update agent.",
        });
        return;
      }
      const refreshed = await refresh({
        environmentId,
        input: { instanceId, refreshModels: true },
      });
      if (!isCurrent()) return;
      if (refreshed._tag === "Failure") {
        setResult({
          error: true,
          message:
            "Agent installed, but provider status could not refresh. Retry Install / update agent or refresh provider status.",
        });
        return;
      }
      const before = provider?.installed ? provider.version?.replace(/^v/u, "") : null;
      const after = prepared.value.version.replace(/^v/u, "");
      setResult({
        error: false,
        message:
          before === after
            ? `Already up to date: v${after} is installed. Sign in under Account if required.`
            : before
              ? `Updated from v${before} to v${after}. Sign in under Account if required.`
              : `Installed v${after}. Sign in under Account if required.`,
      });
    } catch {
      if (isCurrent())
        setResult({
          error: true,
          message: "Installation could not finish. Check the environment connection and retry.",
        });
    } finally {
      if (isCurrent()) {
        active.current = false;
        setPending(false);
      }
    }
  };

  if (!agentId) return null;
  return (
    <div>
      <SettingsRow
        title="Agent installation"
        description={
          button.action === "current"
            ? "The official registry agent is installed and current on this machine. Your provider settings and sign-in are kept."
            : "Install or update the official registry agent on this machine. Your provider settings and sign-in are kept."
        }
        control={
          <Button
            onClick={() => void install()}
            disabled={readOnly || !canManage || button.disabled}
            size="sm"
            variant="outline"
            data-install-action={button.action}
            title={
              !canManage && !readOnly
                ? tx("You can't manage providers on this machine.")
                : undefined
            }
          >
            {pending ? <Spinner className="size-3.5" /> : null}
            {button.label}
          </Button>
        }
      />
      {result ? (
        <p
          role="status"
          className={
            result.error
              ? "px-4 pb-3 text-xs text-destructive-foreground"
              : "px-4 pb-3 text-xs text-muted-foreground"
          }
        >
          {result.message}
        </p>
      ) : null}
    </div>
  );
}
