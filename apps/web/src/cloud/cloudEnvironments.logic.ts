import type {
  CloudCatalog,
  CloudEnvironment,
  CloudEnvironmentState,
  CloudEnvironmentsSnapshot,
  CloudSlotUse,
} from "@specweave-studio/contracts";

/**
 * Words and gates for Settings > Machines > Cloud environments (1648). Kept apart
 * from the component so the rules (when Create is allowed, what the card says
 * about money and links) are tested without rendering.
 */

export const HETZNER_TOKEN_GUIDE =
  "In the Hetzner Cloud Console, create a project only for SpecWithCode, then open Security > API tokens and generate a Read & Write token. The token stays on this machine, in the macOS Keychain or, on Linux, the server's private secret store. It is never sent to SpecWithCode servers, logs or agents.";

export const OWN_ROUTE_HINT =
  "Your Connect machine limit is reached. Free a slot (sleep or unlink another machine), or give the VM your own route: Tailscale or your own Cloudflare tunnel.";

const STATE_TEXT: Record<CloudEnvironmentState, string> = {
  creating: "Creating",
  linking: "Waiting to link",
  running: "Running",
  going_to_sleep: "Going to sleep",
  sleeping: "Sleeping",
  waking: "Waking",
  destroying: "Destroying",
  failed: "Stopped",
};

export function cloudStateText(state: CloudEnvironmentState): string {
  return STATE_TEXT[state];
}

/** States that change by themselves, so the list is read again soon. */
export function isCloudStateMoving(state: CloudEnvironmentState): boolean {
  return (
    state === "creating" ||
    state === "linking" ||
    state === "going_to_sleep" ||
    state === "waking" ||
    state === "destroying"
  );
}

/**
 * A Connect token is useful to the server: a VM or a host set up over SSH (1647)
 * waits to link, or slots wait to be freed.
 */
export function needsWindowToken(snapshot: CloudEnvironmentsSnapshot): boolean {
  return (
    snapshot.pendingUnlinks > 0 ||
    (snapshot.sshHosts ?? []).some(
      (host) => host.state === "installing" || host.state === "linking",
    ) ||
    snapshot.environments.some(
      (environment) =>
        environment.state === "linking" ||
        environment.state === "creating" ||
        environment.state === "waking",
    )
  );
}

export function slotUseText(slots: CloudSlotUse | null): string | null {
  if (slots === null) return null;
  return slots.max === null
    ? `Connect links: ${slots.used} in use, no limit`
    : `Connect links: ${slots.used} of ${slots.max} in use`;
}

export function isSlotLimitReached(slots: CloudSlotUse | null): boolean {
  return slots !== null && slots.max !== null && slots.used >= slots.max;
}

const money = (currency: string, value: number, digits = 2) =>
  `${currency === "EUR" ? "€" : `${currency} `}${value.toFixed(digits)}`;

/** "€0.0080 an hour while running, at most €4.99 a month" and the asleep cost. */
export function cloudCostLines(environment: CloudEnvironment): ReadonlyArray<string> {
  const cost = environment.cost;
  if (cost === null) return [];
  const lines = [
    `${money(cost.currency, cost.hourlyNet, 4)} an hour while running, at most ${money(cost.currency, cost.monthlyNet)} a month (net).`,
    `IPv4 ${money(cost.currency, cost.ipv4MonthlyNet)} a month while running, released with the server.`,
  ];
  if (cost.snapshotGb !== null && cost.snapshotMonthlyNet !== null) {
    lines.push(
      `Asleep: snapshot ${cost.snapshotGb.toFixed(1)} GB, ${money(cost.currency, cost.snapshotMonthlyNet)} a month.`,
    );
  } else {
    lines.push("Asleep: only its snapshot is billed, about €0.014 per GB a month.");
  }
  return lines;
}

export function routeText(environment: CloudEnvironment): string {
  if (environment.route === "own") return "Route: your own (Tailscale or tunnel)";
  if (environment.route === "connect")
    return environment.slotHeld
      ? "Route: Connect link (uses 1 slot)"
      : "Route: Connect link (slot freed)";
  return "Route: not linked yet";
}

/** Why Create is off, or null when it may be pressed. */
export function createBlockedReason(input: {
  readonly canWrite: boolean;
  readonly snapshot: CloudEnvironmentsSnapshot;
  readonly slots: CloudSlotUse | null;
  readonly label: string;
  readonly sizeId: string;
  readonly location: string;
}): string | null {
  if (!input.canWrite) return "This connection cannot change this machine's settings.";
  if (!input.snapshot.tokenStored) return "Save a Hetzner token first.";
  if (input.snapshot.brokerAddress === null)
    return "Turn on Connect on this machine first: a new environment links through it.";
  if (isSlotLimitReached(input.slots)) return OWN_ROUTE_HINT;
  if (input.label.trim() === "") return "Give it a name.";
  if (input.sizeId === "" || input.location === "") return "Pick a size and a location.";
  return null;
}

/** "CPX22 · 3 vCPU, 4 GB, 80 GB · €0.0128/h" for the size picker, priced in one location. */
export function sizeOptionLabel(
  size: CloudCatalog["sizes"][number],
  location: string,
  currency: string,
): string {
  const price = size.prices.find((entry) => entry.location === location);
  const priced =
    price === undefined ? "not offered here" : `${money(currency, price.hourlyNet, 4)}/h`;
  return `${size.id.toUpperCase()} · ${size.cores} vCPU, ${size.memoryGb} GB, ${size.diskGb} GB · ${priced}`;
}

/** The picker's line for a fleet machine that is a cloud environment, or null. */
export function cloudPickerText(environment: CloudEnvironment): string | null {
  if (environment.state === "running") return null;
  if (environment.state === "sleeping")
    return "Cloud environment, sleeping. Work sent to it wakes it.";
  return `Cloud environment, ${cloudStateText(environment.state).toLowerCase()}.`;
}
