import type { ServerProvider } from "@specweave-studio/contracts";

export type ReadinessStepState = "done" | "action" | "waiting";

export interface ReadinessStep {
  readonly label: string;
  readonly detail: string;
  readonly state: ReadinessStepState;
}

/**
 * Installed, Sign in, Models ready: one strip that says what is done and the
 * single step left, read from the machine's own snapshot.
 */
export function providerReadinessSteps(
  provider:
    | Pick<ServerProvider, "installed" | "version" | "status" | "auth" | "models">
    | undefined,
): ReadonlyArray<ReadinessStep> {
  const installed = provider?.installed === true;
  const version = provider?.version?.replace(/^v/u, "");
  const realModels = (provider?.models ?? []).filter(
    (model) => !model.isCustom && !(model.slug === "default" && model.name === "Default"),
  );
  const modelsReady = installed && provider?.status === "ready" && realModels.length > 0;
  const auth = provider?.auth.status;
  const signedIn = auth === "authenticated" || (auth === "unknown" && modelsReady);
  return [
    {
      label: "Installed",
      detail: installed ? (version ? `v${version}` : "Yes") : "Action needed",
      state: installed ? "done" : "action",
    },
    {
      label: "Sign in",
      detail: !installed
        ? "After install"
        : signedIn
          ? "Done"
          : auth === "unauthenticated"
            ? "Action needed"
            : "Not verified",
      state: !installed ? "waiting" : signedIn ? "done" : "action",
    },
    {
      label: "Models ready",
      detail: modelsReady
        ? `${realModels.length} model${realModels.length === 1 ? "" : "s"}`
        : installed && signedIn
          ? "Checking"
          : "After sign-in",
      state: modelsReady ? "done" : "waiting",
    },
  ];
}
