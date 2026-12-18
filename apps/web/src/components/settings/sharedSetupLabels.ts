/** What the shared model setup card (1711) calls each section, list, field and reason. */
import type {
  EnvironmentId,
  MachineSetupSection,
  ServerProvider,
  ServerSettings,
} from "@specweave-studio/contracts";

import type { RowProblem, SetupFieldKey, SetupListKey } from "./machineSetupDiff";

/** A machine as the card reads it: its own settings and catalog, when connected. */
export interface SetupEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly connection: { readonly phase: string };
  readonly serverConfig: {
    readonly settings: ServerSettings;
    readonly providers: ReadonlyArray<ServerProvider>;
  } | null;
}

export const SECTION_LABELS: Readonly<Record<MachineSetupSection, string>> = {
  tracks: "Tracks and Sources order",
  review: "Review",
  advisor: "Advisor",
  fallback: "Fallback order and exclusions",
};

export const LIST_LABELS: Readonly<Record<SetupListKey, string>> = {
  daily: "Daily",
  complex: "Complex",
  sources: "Sources order",
  review: "Review",
  fallback: "Fallback order",
  excluded: "Never continue on",
  advisor: "Advisor model",
};

export const FIELD_LABELS: Readonly<Record<SetupFieldKey, string>> = {
  "review.tier": "Review tier",
  "review.autoOnFeatureComplete": "Review finished work automatically",
  "tracks.complexEmpty": "Complex track has no models",
  "tracks.complexFallsBackToDaily": "Use Daily when Complex has no model",
  "advisor.enabled": "Advisor",
  "advisor.model": "Advisor model",
  "advisor.longWaitFallback": "Fallback for long quota waits",
  "advisor.claudeBuiltIn": "Claude's own advisor",
  "advisor.builtInContextLimit": "Advisor context limit",
  "advisor.maxConsultsPerRun": "Advisor consults per run",
  "advisor.briefTokenBudget": "Advisor brief budget",
};

export const PROBLEMS: Readonly<Record<RowProblem, string>> = {
  "no-source": "its source is not set up here",
  "not-listed": "its source here does not list this model",
  "per-token": "billed per token here",
  "unknown-billing": "its billing is unknown here",
  "signed-out": "signed out here",
  "not-installed": "not installed here",
  "no-ultracode": "runs without Ultracode here",
};

/** The same reasons without "here", for a line that names the machine itself. */
export const PROBLEMS_THERE: Readonly<Record<RowProblem, string>> = {
  "no-source": "its source is not set up",
  "not-listed": "its source does not list this model",
  "per-token": "billed per token",
  "unknown-billing": "its billing is unknown",
  "signed-out": "signed out",
  "not-installed": "not installed",
  "no-ultracode": "runs without Ultracode",
};
