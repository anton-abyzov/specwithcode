import { createFileRoute } from "@tanstack/react-router";

import { LiveProcessesPage } from "../components/processes/LiveProcessesPage";

export interface LiveProcessesSearch {
  /** The environment to inspect; this window's machine when absent. */
  machine?: string | undefined;
}

export const Route = createFileRoute("/processes")({
  validateSearch: (search: Record<string, unknown>): LiveProcessesSearch =>
    typeof search.machine === "string" && search.machine.length > 0
      ? { machine: search.machine }
      : {},
  component: LiveProcessesPage,
});
