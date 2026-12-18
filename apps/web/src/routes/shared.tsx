import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { EnvironmentId, ShareBundleId } from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { BundleViewer } from "../components/shareBundles/BundleViewer";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { Button } from "../components/ui/button";
import { isElectron } from "../env";
import { useTx } from "../i18n";

const isMachine = Schema.is(EnvironmentId);
const isBundle = Schema.is(ShareBundleId);
export const Route = createFileRoute("/shared")({
  validateSearch: (raw) => ({
    machine: isMachine(raw.machine) ? raw.machine : undefined,
    bundle: isBundle(raw.bundle) ? raw.bundle : undefined,
  }),
  beforeLoad: ({ search }) => {
    if (!search.machine || !search.bundle)
      throw redirect({ to: "/settings/integrations/sharing", replace: true });
  },
  component: Shared,
});
function Shared() {
  const { machine, bundle } = Route.useSearch();
  const navigate = useNavigate();
  const tx = useTx();
  if (!machine || !bundle) return null;
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <WorkspacePageHeader electron={isElectron} className="border-b border-border">
        <Button
          className="[-webkit-app-region:no-drag]"
          size="sm"
          variant="outline"
          onClick={() =>
            void navigate({ to: "/settings/integrations/sharing", search: { machine } })
          }
        >
          {tx("Sharing")}
        </Button>
      </WorkspacePageHeader>
      <BundleViewer key={JSON.stringify([machine, bundle])} environmentId={machine} id={bundle} />
    </SidebarInset>
  );
}
