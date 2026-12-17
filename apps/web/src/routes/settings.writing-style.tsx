import { createFileRoute } from "@tanstack/react-router";
import { WritingStyleSettingsPanel } from "../components/settings/WritingStyleSettings";

export const Route = createFileRoute("/settings/writing-style")({
  component: WritingStyleSettingsPanel,
});
