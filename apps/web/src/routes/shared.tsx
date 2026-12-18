import { createFileRoute, redirect } from "@tanstack/react-router";
import { EnvironmentId, ShareBundleId } from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { BundleViewer } from "../components/shareBundles/BundleViewer";
const isMachine = Schema.is(EnvironmentId);
const isBundle = Schema.is(ShareBundleId);
export const Route = createFileRoute("/shared")({
  validateSearch: (raw) => {
    if (!isMachine(raw.machine) || !isBundle(raw.bundle))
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
