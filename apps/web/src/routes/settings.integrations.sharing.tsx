import { createFileRoute } from "@tanstack/react-router";
import { SharingSettings } from "../components/shareBundles/SharingSettings";
export const Route = createFileRoute("/settings/integrations/sharing")({
  component: SharingSettings,
});
