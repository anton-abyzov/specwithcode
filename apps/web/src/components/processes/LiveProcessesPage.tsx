import { useNavigate, useSearch } from "@tanstack/react-router";

import { isElectron } from "../../env";
import { useEscapeToGoBack } from "../../hooks/useNavigateBack";
import { useTx } from "../../i18n";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { LiveProcessesPanel } from "../settings/DiagnosticsSettings";
import { useNamedEnvironments } from "../settings/useNamedEnvironments";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";

/**
 * Live Processes: CPU, memory, the process tree and resource history for one machine,
 * as a screen of its own. Settings diagnostics links here; both read the same panel.
 */
export function LiveProcessesPage() {
  useEscapeToGoBack();
  const tx = useTx();
  const { machine } = useSearch({ from: "/processes" });
  const navigate = useNavigate({ from: "/processes" });
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useNamedEnvironments();
  const connected = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" && environment.serverConfig !== null,
  );
  const selectedId = machine ?? primaryEnvironmentId;
  const environment =
    environments.find((candidate) => candidate.environmentId === selectedId) ?? null;
  const machineItems = Object.fromEntries(
    connected.map((candidate) => [candidate.environmentId, candidate.label]),
  );

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none isolate">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        <WorkspacePageHeader electron={isElectron}>
          <WorkspaceBreadcrumb ariaLabel={tx("Live Processes breadcrumb")} className="min-w-0">
            <WorkspaceBreadcrumbItem current>
              <h1>{tx("Live Processes")}</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {connected.length > 1 && environment !== null ? (
            <Select
              value={environment.environmentId}
              items={machineItems}
              onValueChange={(value) => {
                if (typeof value !== "string") return;
                void navigate({ search: { machine: value }, replace: true });
              }}
            >
              <SelectTrigger
                size="xs"
                aria-label={tx("Machine")}
                className="ml-auto w-auto min-w-0 max-w-56"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {connected.map((candidate) => (
                  <SelectItem key={candidate.environmentId} value={candidate.environmentId}>
                    {candidate.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
        </WorkspacePageHeader>
        <ScrollArea className="min-h-0 flex-1">
          <WorkspacePageContainer width="expanded" className="gap-10">
            {environment === null && machine !== undefined ? (
              <p className="text-sm text-muted-foreground">
                {tx("This machine is not connected to this window.")}
              </p>
            ) : (
              // Keyed so a machine switch starts clean: no stale rows or signal in flight.
              <LiveProcessesPanel
                key={environment?.environmentId ?? "none"}
                environmentId={environment?.environmentId ?? null}
                connectionPhase={environment?.connection.phase ?? null}
              />
            )}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </SidebarInset>
  );
}
