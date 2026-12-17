interface MachineCandidate {
  readonly environmentId: string;
  readonly connection: { readonly phase: string };
  readonly serverConfig: unknown;
}

/**
 * Which machine Live Processes shows. `?machine` wins; without it, this window's machine,
 * then the first connected one, then any known one, as Settings diagnostics chose.
 * `picker` lists the connected machines, plus the shown one when it is not connected,
 * so the picker always names it and can move to a connected machine.
 */
export function resolveLiveProcessesMachine<T extends MachineCandidate>(
  environments: readonly T[],
  machine: string | undefined,
  primaryEnvironmentId: string | null,
): { readonly environment: T | null; readonly picker: readonly T[]; readonly unknown: boolean } {
  const connected = environments.filter(
    (candidate) => candidate.connection.phase === "connected" && candidate.serverConfig !== null,
  );
  const byId = (id: string | null | undefined) =>
    id == null ? undefined : environments.find((candidate) => candidate.environmentId === id);
  const environment =
    machine !== undefined
      ? (byId(machine) ?? null)
      : (byId(primaryEnvironmentId) ?? connected[0] ?? environments[0] ?? null);
  const picker =
    environment !== null && !connected.includes(environment)
      ? [...connected, environment]
      : connected;
  return { environment, picker, unknown: machine !== undefined && environment === null };
}
