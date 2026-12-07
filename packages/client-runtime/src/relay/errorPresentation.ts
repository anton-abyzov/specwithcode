import type { DpopFailureReason } from "@specweave-studio/contracts";
import type {
  RelayEnvironmentStatusResponse,
  RelayProtectedError,
} from "@specweave-studio/contracts/relay";

export const DPOP_CLOCK_HINT =
  "Hint: Check that automatic date and time is enabled on both devices, then try again.";

/** Older servers omit the DPoP category, but newer servers can also omit it for
 * a credential failure that happens after proof verification. */
export const DPOP_UNKNOWN_HINT =
  "Hint: Try again. If it still fails, clock skew may be the cause; check that automatic date and time is enabled on both devices.";

export const DPOP_RETRY_HINT = "Hint: Try again. If the problem continues, copy the trace ID.";

function dpopFailureHint(reason: DpopFailureReason | undefined): string {
  if (reason === "time_window") return DPOP_CLOCK_HINT;
  if (reason === undefined) return DPOP_UNKNOWN_HINT;
  return DPOP_RETRY_HINT;
}

export function dpopFailureMessage(message: string, reason: DpopFailureReason | undefined): string {
  return `${message} ${dpopFailureHint(reason)}`;
}

/**
 * Checkout for an extra managed link runs on the web, never in the app, and
 * stays off until the owner approves a payment flow (1649 D-05). While it is
 * off the at-limit choices do not mention buying a link.
 */
export const CONNECT_EXTRA_LINK_CHECKOUT_ENABLED = false;

export interface ConnectAtLimitChoice {
  readonly id: "own_route" | "unlink" | "extra_link";
  readonly label: string;
  readonly detail: string;
}

/** What a person can do when their account is at its managed link limit. */
export function connectAtLimitChoices(
  options: { readonly checkoutEnabled?: boolean } = {},
): ReadonlyArray<ConnectAtLimitChoice> {
  const choices: Array<ConnectAtLimitChoice> = [
    {
      id: "own_route",
      label: "Use your own route",
      detail:
        "Link the machine with Tailscale or your own Cloudflare tunnel; it takes no managed link. Tailscale's free Personal plan is for non-commercial use, and your own tunnel needs a domain you control.",
    },
    {
      id: "unlink",
      label: "Unlink a machine",
      detail: "Unlink a machine you no longer use to free its managed link.",
    },
  ];
  if (options.checkoutEnabled ?? CONNECT_EXTRA_LINK_CHECKOUT_ENABLED) {
    choices.push({
      id: "extra_link",
      label: "Get an extra link",
      detail: "$8 a month or $80 a year per extra managed link, bought on the web.",
    });
  }
  return choices;
}

type LinkLimitError = Extract<
  RelayProtectedError,
  { readonly _tag: "RelayEnvironmentLinkLimitExceededError" }
>;

function connectLinkLimitMessage(error: LinkLimitError): string {
  switch (error.detail) {
    case "links_disabled":
      return "SpecWithCode Connect is not taking new machines right now. Machines already linked keep working. You can still link this one with your own route, such as Tailscale.";
    case "free_pool_full":
      return "All free SpecWithCode Connect links are in use right now, so new free links wait. Machines already linked keep working. Link this one with your own route, such as Tailscale or your own Cloudflare tunnel, or try again later.";
    case "email_unverified":
      return "SpecWithCode Connect needs a verified email address on your account before it gives you a managed link. Verify your email, then try again.";
    case "second_free_account":
      return "This computer already has free managed links under another SpecWithCode account. Sign in with that account, or link this machine with your own route.";
    case undefined:
      break;
  }
  if (error.reason === "service_capacity") {
    return "SpecWithCode Connect is at capacity and is not accepting new machines right now. Machines already linked keep working. Try again later.";
  }
  const choices = connectAtLimitChoices()
    .map((choice) => `${choice.label}: ${choice.detail}`)
    .join(" ");
  return `This account already has its maximum of ${error.maxTunnels} managed tunnels. ${choices}`;
}

export function relayProtectedErrorMessage(error: RelayProtectedError): string {
  switch (error._tag) {
    case "RelayAuthInvalidError":
      switch (error.reason) {
        case "missing_bearer":
        case "invalid_bearer":
          return "Relay rejected the cloud session token.";
        case "invalid_dpop":
          return dpopFailureMessage("Relay rejected the DPoP proof.", error.dpopFailureReason);
        case "not_authorized":
          return "Relay rejected the authenticated request.";
      }
    case "RelayEnvironmentLinkProofExpiredError":
      return "Relay rejected an expired environment link proof.";
    case "RelayEnvironmentLinkProofInvalidError":
      return `Relay rejected the environment link proof (${error.reason}).`;
    case "RelayEnvironmentConnectNotAuthorizedError":
      // "Not authorized" covers non-auth causes too; surface the reason so a
      // missing link does not read as a credential problem.
      if (error.reason === "environment_link_not_found") {
        return "Relay has no active link for this environment. The environment server may not have re-established its link yet.";
      }
      return error.reason
        ? `Relay rejected the environment connection request (${error.reason}).`
        : "Relay rejected the environment connection request.";
    case "RelayEnvironmentEndpointUnavailableError":
      return `Relay could not reach the environment endpoint (${error.reason}).`;
    case "RelayEnvironmentEndpointTimedOutError":
      return "Relay timed out while contacting the environment endpoint.";
    case "RelayEnvironmentLinkFailedError":
      return `Relay could not link the environment (${error.reason}).`;
    case "RelayEnvironmentLinkUnavailableError":
      return `Relay cannot provision the managed endpoint (${error.reason}).`;
    case "RelayEnvironmentLinkLimitExceededError":
      return connectLinkLimitMessage(error);
    case "RelayAgentActivityPublishProofExpiredError":
      return "Relay rejected an expired agent activity publish proof.";
    case "RelayAgentActivityPublishProofInvalidError":
      return `Relay rejected the agent activity publish proof (${error.reason}).`;
    case "RelayInternalError":
      return `Relay encountered an internal error (${error.reason}).`;
  }
}

/**
 * Why deregistering a machine did not finish, in words for the person who
 * pressed the button. Reads a failure by its shape, so the phone and the
 * desktop say the same thing. The caller reads the list again either way: the
 * account can lose the machine before a later step fails.
 */
export function deregisterFailureMessage(cause: unknown): string {
  const failure =
    typeof cause === "object" && cause !== null
      ? (cause as {
          readonly _tag?: unknown;
          readonly transportFailed?: unknown;
          readonly relayError?: RelayProtectedError | undefined;
        })
      : {};
  const tag = typeof failure._tag === "string" ? failure._tag : "";
  if (tag === "ManagedRelayRequestTimeoutError") {
    return "SpecWithCode Connect did not answer in time. Check this device's connection and try again.";
  }
  if (tag === "ManagedRelayRequestFailedError") {
    const relayError = failure.relayError;
    if (relayError?._tag === "RelayInternalError") {
      switch (relayError.reason) {
        // The service gives this reason both before and after the account lost the
        // machine, so the text does not claim either; the caller reads the list again.
        case "upstream_unavailable":
          return "SpecWithCode Connect could not finish removing the machine. If it is still in the list, try again in a minute. If it is gone, nothing more is needed.";
        case "database_unavailable":
        case "persistence_failed":
          return "SpecWithCode Connect could not save the change. Try again in a minute.";
        case "internal_error":
          return "SpecWithCode Connect ran into a problem. Try again in a minute.";
      }
    }
    if (relayError?._tag === "RelayAuthInvalidError") {
      switch (relayError.reason) {
        case "missing_bearer":
        case "invalid_bearer":
          return "Your SpecWithCode Connect sign-in has run out. Sign out, sign in again, then try again.";
        case "invalid_dpop":
          return dpopFailureMessage(
            "SpecWithCode Connect did not accept this device's proof of identity.",
            relayError.dpopFailureReason,
          );
        case "not_authorized":
          return "This account may not deregister that machine. Sign in with the account that linked it.";
        case "device_removed":
          return "This device was removed from your account. Sign in to SpecWithCode Connect again on this device, then try again.";
      }
    }
    if (failure.transportFailed === true) {
      return "This device could not reach SpecWithCode Connect. Check the connection and try again.";
    }
    return "SpecWithCode Connect sent an answer this app did not expect. Try again in a minute.";
  }
  if (tag.startsWith("ManagedRelay")) {
    return "This device could not sign the request. Sign out, sign in again, then try again.";
  }
  return cause instanceof Error && cause.message.trim() !== ""
    ? cause.message
    : "Deregistering failed, and the reason is not known.";
}

// A host with a current build gets a new tunnel on its own within minutes of
// coming back, which clears this reason. While it is still reported, the host
// is either still off or running a build too old to do that.
export const RELAY_TUNNEL_RELEASED_MESSAGE =
  "Offline for a while, so its SpecWithCode Connect tunnel was removed. Start SpecWithCode on that computer and update it to the latest version to reconnect.";

/** User-facing text for an offline status, or null when the relay gave no known reason. */
export function relayOfflineReasonMessage(
  status: Pick<RelayEnvironmentStatusResponse, "offlineReason">,
): string | null {
  switch (status.offlineReason) {
    case "tunnel_released":
      return RELAY_TUNNEL_RELEASED_MESSAGE;
    case undefined:
      return null;
  }
}
