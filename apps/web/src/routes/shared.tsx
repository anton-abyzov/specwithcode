import { createFileRoute, redirect } from "@tanstack/react-router";
import { EnvironmentId, ShareBundleId } from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { BundleViewer } from "../components/shareBundles/BundleViewer";
export const Route = createFileRoute("/shared")({
  validateSearch: (raw) => {
    if (!Schema.is(EnvironmentId)(raw.machine) || !Schema.is(ShareBundleId)(raw.bundle))
      throw redirect({ to: "/settings/integrations/sharing" });
    return { machine: raw.machine, bundle: raw.bundle };
  },
  component: Shared,
});
function Shared() {
  const { machine, bundle } = Route.useSearch();
  return (
    <BundleViewer key={JSON.stringify([machine, bundle])} environmentId={machine} id={bundle} />
  );
}
