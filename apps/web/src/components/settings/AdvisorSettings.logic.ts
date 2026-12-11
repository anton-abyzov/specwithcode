export interface AdvisorCapableEnvironment {
  readonly serverConfig: {
    readonly environment?: { readonly capabilities: { readonly advisor?: boolean | undefined } };
  } | null;
}

/**
 * The section shows only when every selected machine reads the `advisor`
 * setting, so a save never reaches a server that would drop it.
 */
export function advisorSettingsAvailable(
  environments: readonly AdvisorCapableEnvironment[],
): boolean {
  return (
    environments.length > 0 &&
    environments.every(
      (environment) => environment.serverConfig?.environment?.capabilities.advisor === true,
    )
  );
}
