import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import {
  PERSONAL_ASSISTANT_LABEL,
  resolveEnvironmentMachineKind,
} from "@specweave-studio/contracts";
import { useLocation } from "@tanstack/react-router";
import { ChevronDownIcon, LayersIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useServerConfigs } from "../../state/entities";
import { ineligibleProjectLabel, isAssistantGroup } from "../../studio/projectListVisibility";
import { type EnvironmentPresentation } from "../../state/environments";
import { isThisMachineTarget } from "../../connection/desktopLocal";
import { isElectron } from "../../env";
import { machineStatus } from "../../lib/machineStatus";
import { INTEGRATIONS_PREVIEW_TAB_PATH } from "./integrations/integrationsTabs";
import { useNamedEnvironments } from "./useNamedEnvironments";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { ProjectFavicon } from "../ProjectFavicon";
import { InlineButton } from "../ui/button";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { settingsPageScope, settingsPageScopeOptions } from "./settingsPageScope";
import { resolveSettingsScope, type SettingsScopeSearch } from "./settingsScope";
import {
  ALL_ENVIRONMENTS_VALUE,
  ALL_PROJECTS_VALUE,
  environmentAxisValue,
  projectAxisValue,
  selectEnvironmentAxis,
  selectProjectAxis,
  settingsScopeEnvironmentLabel,
  settingsScopeProjectChoices,
} from "./settingsScopeAxis";
import { cn } from "../../lib/utils";

/** Pages whose every row is saved on this client; they have no scope to pick. */
export const SETTINGS_DEVICE_ONLY_PATHS: ReadonlySet<string> = new Set([
  "/settings/appearance",
  "/settings/snap-shot",
  "/settings/quick-ask",
  "/settings/connections",
  "/settings/machines",
  "/settings/chrome",
  "/settings/connect-admin",
  INTEGRATIONS_PREVIEW_TAB_PATH,
]);

interface SettingsScopeMenuProps {
  readonly value: SettingsScopeSearch;
  readonly groups: readonly SidebarProjectSnapshot[];
  readonly environments: readonly EnvironmentPresentation[];
  readonly singleEnvironment: boolean;
  /** Per-machine pages say "machine", never "environment". */
  readonly machineWording?: boolean;
  readonly onChange: (next: SettingsScopeSearch) => void;
}

/**
 * The target line at the top of a settings page. Global pages have none: they
 * apply to every project on every machine. Machine pages name the machine
 * once there is more than one. Only the Project pages pick a project.
 */
export function SettingsScopeSentence() {
  const tx = useTx();
  const scope = useOptionalSettingsScope();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { environments } = useNamedEnvironments();
  if (scope === null) return null;
  if (pathname === INTEGRATIONS_PREVIEW_TAB_PATH) {
    // The browser client has no preview settings to save; the tab says so itself.
    if (!isElectron) return null;
    return (
      <div className="space-y-1 px-3 sm:px-4" data-testid="settings-scope-app-window">
        <p className="text-base text-muted-foreground">{tx("Only in this app window")}</p>
        <p className="text-xs text-muted-foreground">
          {tx("Saved in the app on this computer. Other machines and your phone keep their own.")}
        </p>
      </div>
    );
  }
  if (SETTINGS_DEVICE_ONLY_PATHS.has(pathname)) return null;
  const pageScope = settingsPageScope(pathname);
  if (pageScope === "global") return null;
  const wording = settingsPageScopeOptions(pathname).wording;
  // A page set up machine by machine names its machine even when there is one.
  if (pageScope === "machine" && environments.length < 2 && wording !== "set-up-machine")
    return null;
  // With no machine at all there is nothing to name.
  if (wording === "set-up-machine" && environments.length === 0) return null;
  const props: SettingsScopeMenuProps = {
    value: scope.search,
    singleEnvironment: scope.singleEnvironment,
    groups: scope.groups,
    environments,
    onChange: scope.selectScope,
  };
  if (wording === "set-up" || wording === "set-up-machine") {
    const machineId =
      scope.search.machine ?? (scope.scope.kind === "checkout" ? scope.scope.environmentId : null);
    const machine = environments.find((environment) => environment.environmentId === machineId);
    // Setting up another machine than the one in front of you is easy to miss.
    // The primary server can be another computer (a page opened over the
    // tailnet), so only a server reached on this device names your seat.
    const here = environments.find((environment) => isThisMachineTarget(environment.entry));
    return (
      <div className="space-y-1 px-3 sm:px-4">
        <p
          className={cn(
            "flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-base text-muted-foreground",
            // The one control of a page set up machine by machine: a 32 px target.
            wording === "set-up-machine" && "[&_button]:min-h-8",
          )}
        >
          {wording === "set-up"
            ? renderRich(tx("Set up for {project} on {machine}"), {
                project: <ProjectScopeMenu {...props} machineWording />,
                machine: <EnvironmentScopeMenu {...props} machineWording />,
              })
            : renderRich(tx("Set up on {machine}"), {
                machine:
                  machine && environments.length < 2 ? (
                    <span className="font-medium text-foreground">
                      {settingsScopeEnvironmentLabel(machine, environments)}
                    </span>
                  ) : (
                    <EnvironmentScopeMenu {...props} machineWording />
                  ),
              })}
          {wording === "set-up-machine" && machine ? (
            <span className="text-xs" data-testid="settings-scope-status">
              {tx(
                machineStatus(machine.connection, true, isThisMachineTarget(machine.entry)).short,
              )}
            </span>
          ) : null}
        </p>
        {here && machine && here.environmentId !== machine.environmentId ? (
          <p className="text-xs font-medium text-foreground" data-testid="settings-scope-seat">
            {tx("You are on {machine}", {
              machine: settingsScopeEnvironmentLabel(here, environments),
            })}
          </p>
        ) : null}
        {machine ? (
          <p className="text-xs text-muted-foreground" data-testid="settings-scope-caption">
            {tx("Each machine keeps its own. Changes here only affect {machine}.", {
              machine: settingsScopeEnvironmentLabel(machine, environments),
            })}
          </p>
        ) : null}
      </div>
    );
  }
  const connective =
    // A legacy checkout link names one environment without `machine`.
    scope.search.machine || scope.scope.kind === "checkout" ? "on" : "across";
  if (pageScope === "machine") {
    return (
      <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 px-3 text-base text-muted-foreground sm:px-4">
        <span className="shrink-0">
          {renderRich(tx("Applying settings {connective}"), { connective: connective })}
        </span>
        <EnvironmentScopeMenu {...props} />
      </p>
    );
  }
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 px-3 text-base text-muted-foreground sm:px-4">
      {/* Each connective stays with its picker so a wrap never strands "on". */}
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="shrink-0">{tx("Applying settings for")}</span>
        <ProjectScopeMenu {...props} />
      </span>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="shrink-0">{connective}</span>
        <EnvironmentScopeMenu {...props} />
      </span>
    </p>
  );
}

function ScopeMenu({
  ariaLabel,
  icon,
  label,
  children,
}: {
  ariaLabel: string;
  icon: ReactNode;
  label: string;
  children: ReactNode;
}) {
  return (
    <Menu>
      <MenuTrigger
        aria-label={`${ariaLabel}: ${label}`}
        render={<InlineButton tone="picker" />}
        className="min-w-0 max-w-72"
      >
        {icon}
        <span className="min-w-0 truncate">{label}</span>
        <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </MenuTrigger>
      <MenuPopup align="start">{children}</MenuPopup>
    </Menu>
  );
}

function EnvironmentScopeMenu({
  value,
  groups,
  environments,
  onChange,
  singleEnvironment,
  machineWording,
}: SettingsScopeMenuProps) {
  const tx = useTx();
  const resolved = resolveSettingsScope(value, groups, environments);
  const environmentValue = environmentAxisValue(
    value,
    resolved.kind === "checkout" ? resolved.environmentId : null,
  );
  const selected = environments.find(
    (environment) => environment.environmentId === environmentValue,
  );
  // A picked project only has settings on the environments that check it out.
  const projectEnvironmentIds = value.project
    ? new Set(
        groups
          .find((group) => group.projectKey === value.project)
          ?.memberProjects.map((member) => member.environmentId),
      )
    : null;
  return (
    <ScopeMenu
      ariaLabel={machineWording ? tx("Machine") : "Environment scope"}
      icon={
        selected ? (
          <EnvironmentMachineIcon
            aria-hidden
            kind={resolveEnvironmentMachineKind(selected.serverConfig)}
            className="size-3.5 shrink-0"
          />
        ) : null
      }
      label={
        selected
          ? settingsScopeEnvironmentLabel(selected, environments)
          : environmentValue !== ALL_ENVIRONMENTS_VALUE
            ? machineWording
              ? tx("Unavailable machine")
              : tx("Unavailable environment")
            : singleEnvironment
              ? machineWording
                ? tx("No machines")
                : tx("No environments")
              : tx("All environments")
      }
    >
      <MenuRadioGroup
        value={environmentValue}
        onValueChange={(next) => {
          if (typeof next === "string") onChange(selectEnvironmentAxis(value, next));
        }}
      >
        {!singleEnvironment ? (
          <>
            <MenuRadioItem value={ALL_ENVIRONMENTS_VALUE}>
              <span className="flex min-w-0 items-center gap-2">
                <LayersIcon aria-hidden className="size-3.5" />
                <span className="min-w-0 flex-1 truncate">{tx("All environments")}</span>
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
            <MenuSeparator />
          </>
        ) : null}
        {environments.map((environment) => (
          <MenuRadioItem key={environment.environmentId} value={environment.environmentId}>
            <span className="flex min-w-0 items-center gap-2">
              <EnvironmentMachineIcon
                aria-hidden
                kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                className="size-3.5"
              />
              <span className="min-w-0 flex-1 truncate">
                {settingsScopeEnvironmentLabel(environment, environments)}
              </span>
              {environment.connection.phase !== "connected" ? (
                <span className="shrink-0 text-xs text-muted-foreground">{tx("Offline")}</span>
              ) : projectEnvironmentIds && !projectEnvironmentIds.has(environment.environmentId) ? (
                <span className="shrink-0 text-xs text-muted-foreground">{tx("No checkout")}</span>
              ) : null}
              <MenuRadioItemIndicator />
            </span>
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </ScopeMenu>
  );
}

function ProjectScopeMenu({ value, groups, onChange, machineWording }: SettingsScopeMenuProps) {
  const tx = useTx();
  const configs = useServerConfigs();
  const selected = groups.find((group) => group.projectKey === value.project);
  const { choices, unavailable } = settingsScopeProjectChoices(
    groups,
    (environmentId) => configs.get(environmentId)?.scratchWorkspaceRoot ?? null,
    value.project,
  );
  return (
    <ScopeMenu
      ariaLabel={machineWording ? tx("Project") : "Project scope"}
      icon={selected ? <ProjectFavicon project={selected} className="size-3.5 shrink-0" /> : null}
      label={
        selected?.displayName ?? (value.project ? tx("Unavailable project") : tx("All projects"))
      }
    >
      <MenuRadioGroup
        value={projectAxisValue(value)}
        onValueChange={(next) => {
          if (typeof next === "string") onChange(selectProjectAxis(value, next));
        }}
      >
        <MenuRadioItem value={ALL_PROJECTS_VALUE}>
          <span className="flex min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{tx("All projects")}</span>
            <MenuRadioItemIndicator />
          </span>
        </MenuRadioItem>
        <MenuSeparator />
        {/* The current scope stays visible as context, never as a choice. */}
        {unavailable ? (
          <MenuRadioItem value={unavailable.project.projectKey} disabled>
            <span className="flex min-w-0 items-center gap-2">
              <ProjectFavicon project={unavailable.project} className="size-3.5" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate">{unavailable.project.displayName}</span>
                <span className="truncate text-muted-foreground text-xs">
                  {ineligibleProjectLabel(unavailable.reason)}
                </span>
              </span>
              <MenuRadioItemIndicator />
            </span>
          </MenuRadioItem>
        ) : null}
        {choices.map((group) => (
          <MenuRadioItem key={group.projectKey} value={group.projectKey}>
            <span className="flex min-w-0 items-center gap-2">
              <ProjectFavicon project={group} className="size-3.5" />
              <span className="min-w-0 flex-1 truncate">{group.displayName}</span>
              {isAssistantGroup(group) ? (
                <span className="shrink-0 text-muted-foreground text-xs">
                  {tx(PERSONAL_ASSISTANT_LABEL)}
                </span>
              ) : null}
              <MenuRadioItemIndicator />
            </span>
          </MenuRadioItem>
        ))}
      </MenuRadioGroup>
    </ScopeMenu>
  );
}
