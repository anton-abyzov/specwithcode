import { useNavigate, useSearch } from "@tanstack/react-router";
import { Fragment } from "react";

import { isElectron } from "../../env";
import { useEscapeToGoBack } from "../../hooks/useNavigateBack";
import { useTx } from "../../i18n";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { LiveProcessesPanel } from "../settings/DiagnosticsSettings";
import { useNamedEnvironments } from "../settings/useNamedEnvironments";
import { LiveProcessesByWork } from "./LiveProcessesByWork";
import { resolveLiveProcessesMachine } from "./liveProcessesMachine";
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
  const { environment, picker, unknown } = resolveLiveProcessesMachine(
    environments,
    machine,
    primaryEnvironmentId,
  );
  const machineItems = Object.fromEntries(
    picker.map((candidate) => [candidate.environmentId, candidate.label]),
  );
  // Shown when there is a choice, or when the shown machine is offline or unknown.
  const showPicker = picker.length > 1 || (picker.length > 0 && (environment === null || unknown));

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none isolate">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground">
        <WorkspacePageHeader electron={isElectron}>
          <WorkspaceBreadcrumb ariaLabel={tx("Live Processes breadcrumb")} className="min-w-0">
            <WorkspaceBreadcrumbItem current>
              <h1>{tx("Live Processes")}</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {showPicker ? (
            <Select
              value={environment?.environmentId ?? null}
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
                <SelectValue placeholder={tx("Choose a machine")} />
              </SelectTrigger>
              <SelectPopup>
                {picker.map((candidate) => (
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
            {unknown ? (
              <p className="text-sm text-muted-foreground">
                {tx("This machine is not connected to this window.")}
              </p>
            ) : (
              // Keyed so a machine switch starts clean: no stale rows or signal in flight.
              <Fragment key={environment?.environmentId ?? "none"}>
                <LiveProcessesByWork environmentId={environment?.environmentId ?? null} />
                <LiveProcessesPanel
                  environmentId={environment?.environmentId ?? null}
                  connectionPhase={environment?.connection.phase ?? null}
                  intro={
                    <p className="text-sm text-muted-foreground">
                      {tx(
                        "Below: Persi's own server and the processes it started, as its resource monitor sees them.",
                      )}
                    </p>
                  }
                />
              </Fragment>
            )}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </SidebarInset>
  );
}
