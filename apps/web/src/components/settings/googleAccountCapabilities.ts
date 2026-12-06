/**
 * Plain-language capability metadata, OAuth scope descriptions, security
 * boundaries, and dependency helpers for Settings > Google account.
 *
 * Wire IDs (`gmail`, `calendar`, `drive`, `gmailDrafts`) stay unchanged so
 * older and newer machines interoperate.
 *
 * @module googleAccountCapabilities
 */
import {
  GOOGLE_READ_SERVICES,
  GOOGLE_SERVICES,
  type GoogleService,
} from "@specweave-studio/contracts";

export interface GoogleCapabilityInfo {
  readonly id: GoogleService;
  /** Primary user-facing name shown in capability cards and headers. */
  readonly label: string;
  /** Compact name used beside switches and in effective-access summaries. */
  readonly shortLabel: string;
  /** What agents can do when this capability is granted and switched on. */
  readonly summary: string;
  /** Short Google OAuth scope identifier. */
  readonly scope: string;
  /** Full Google OAuth scope URI. */
  readonly scopeUrl: string;
  /** Optional clarification when Google's scope is broader than what SpecWithCode allows. */
  readonly scopeNote?: string;
  /** Capabilities that must also be enabled for this one to work. */
  readonly requires?: ReadonlyArray<GoogleService>;
  readonly accessKind: "read-only" | "draft-with-approval";
}

export const GOOGLE_CAPABILITIES: Readonly<Record<GoogleService, GoogleCapabilityInfo>> = {
  gmail: {
    id: "gmail",
    label: "Read mail",
    shortLabel: "Read mail",
    summary: "Search and read messages and threads. Cannot send, edit, or delete mail.",
    scope: "gmail.readonly",
    scopeUrl: "https://www.googleapis.com/auth/gmail.readonly",
    accessKind: "read-only",
  },
  calendar: {
    id: "calendar",
    label: "Read calendar",
    shortLabel: "Read calendar",
    summary:
      "Read events, times, attendees, and meeting links. Cannot create, edit, or delete events.",
    scope: "calendar.readonly",
    scopeUrl: "https://www.googleapis.com/auth/calendar.readonly",
    accessKind: "read-only",
  },
  drive: {
    id: "drive",
    label: "Read Drive",
    shortLabel: "Read Drive",
    summary:
      "Search and read Docs, Sheets, Slides, and text files. Cannot create, edit, or delete files.",
    scope: "drive.readonly",
    scopeUrl: "https://www.googleapis.com/auth/drive.readonly",
    accessKind: "read-only",
  },
  gmailDrafts: {
    id: "gmailDrafts",
    label: "Draft replies (you send)",
    shortLabel: "Draft replies",
    summary:
      "Save reply drafts to existing messages. Sending only happens after a person clicks Send on a reply card; the original draft stays in Gmail.",
    scope: "gmail.compose",
    scopeUrl: "https://www.googleapis.com/auth/gmail.compose",
    scopeNote:
      "Google has no draft-only scope, so this requests gmail.compose. SpecWithCode limits agents to saving reply drafts and requires a person to click Send.",
    requires: ["gmail"],
    accessKind: "draft-with-approval",
  },
};

/** Ordered list of capabilities for display. */
export const GOOGLE_CAPABILITY_LIST: ReadonlyArray<GoogleCapabilityInfo> = GOOGLE_SERVICES.map(
  (service) => GOOGLE_CAPABILITIES[service],
);

/** Two-part security boundary: what Google does not grant vs what SpecWithCode blocks. */
export const GOOGLE_SECURITY_BOUNDARIES = {
  notGrantedByGoogle:
    "Read-only permissions cannot delete mail, edit or delete Calendar events, or edit or delete Drive files.",
  blockedByApp:
    "Even when Draft replies (gmail.compose) is granted, SpecWithCode blocks sending without a person clicking Send on a reply card (agent or automated answers are refused) and never deletes drafts.",
  staysLocal:
    "Your Google sign-in token and these access switches stay on this machine and are never synced.",
} as const;

/** Canonical ordering helper. */
export function orderGoogleServices(services: Iterable<GoogleService>): GoogleService[] {
  const set = new Set(services);
  return GOOGLE_SERVICES.filter((service) => set.has(service));
}

/**
 * Toggles a capability while maintaining dependencies:
 * - Enabling `gmailDrafts` also enables `gmail` (reply drafts need an existing message).
 * - Disabling `gmail` also disables `gmailDrafts`.
 */
export function toggleServiceWithDependencies(
  current: ReadonlyArray<GoogleService>,
  service: GoogleService,
  on: boolean,
): GoogleService[] {
  const next = new Set(current);
  if (on) {
    next.add(service);
    for (const required of GOOGLE_CAPABILITIES[service].requires ?? []) {
      next.add(required);
    }
  } else {
    next.delete(service);
    for (const candidate of GOOGLE_SERVICES) {
      if (GOOGLE_CAPABILITIES[candidate].requires?.includes(service)) {
        next.delete(candidate);
      }
    }
  }
  return orderGoogleServices(next);
}

/**
 * Computes the OAuth scopes to request on next sign-in or reconnect, preserving
 * user checkbox overrides and enforcing capability dependencies.
 */
export function wantedServicesWithDependencies(
  choices: ReadonlyMap<GoogleService, boolean>,
  base: ReadonlyArray<GoogleService>,
): Set<GoogleService> {
  const selected = new Set<GoogleService>();
  for (const service of GOOGLE_SERVICES) {
    const explicit = choices.get(service);
    const on = explicit ?? (base.includes(service) || GOOGLE_READ_SERVICES.includes(service));
    if (on) selected.add(service);
  }
  for (const service of GOOGLE_SERVICES) {
    if (!selected.has(service)) continue;
    for (const required of GOOGLE_CAPABILITIES[service].requires ?? []) {
      selected.add(required);
    }
  }
  return new Set(orderGoogleServices(selected));
}

/**
 * Services to request when clicking an inline "Grant in Google" action for an
 * ungranted capability: keeps everything already granted on the account and adds
 * the requested capability plus any dependency (such as Read mail for Draft replies).
 */
export function servicesToGrantFor(
  granted: ReadonlyArray<GoogleService>,
  service: GoogleService,
): GoogleService[] {
  return toggleServiceWithDependencies(granted, service, true);
}

/** Effective capabilities active for a project or Percy on an account. */
export function effectiveProjectServices(
  granted: ReadonlyArray<GoogleService>,
  enabled: ReadonlyArray<GoogleService>,
): GoogleService[] {
  const grantedSet = new Set(granted);
  const intersection = new Set(enabled.filter((service) => grantedSet.has(service)));
  for (const service of intersection) {
    const reqs = GOOGLE_CAPABILITIES[service].requires;
    if (reqs !== undefined && reqs.some((required) => !intersection.has(required))) {
      intersection.delete(service);
    }
  }
  return orderGoogleServices([...intersection]);
}

/**
 * Capabilities ticked in the account-level permission checkboxes that Google
 * has not granted yet on the selected account.
 */
export function pendingGoogleGrants(
  granted: ReadonlyArray<GoogleService>,
  wanted: ReadonlySet<GoogleService>,
): GoogleService[] {
  const grantedSet = new Set(granted);
  return GOOGLE_SERVICES.filter((service) => wanted.has(service) && !grantedSet.has(service));
}

export interface DisabledGoogleToggleInfo {
  readonly reason: string;
  readonly actionLabel: string | null;
}

/**
 * Explains why a per-project or Percy capability switch is disabled and how to
 * enable it, or returns `null` when the switch can be toggled right away.
 */
export function disabledGoogleToggleReason(input: {
  readonly isGranted: boolean;
  readonly canWrite: boolean;
  readonly teamRulesLocked: boolean;
}): DisabledGoogleToggleInfo | null {
  if (input.teamRulesLocked) {
    return { reason: "Blocked by team rules", actionLabel: null };
  }
  if (!input.canWrite) {
    return { reason: "Read-only session", actionLabel: null };
  }
  if (!input.isGranted) {
    return { reason: "Not granted in Google", actionLabel: "Grant in Google" };
  }
  return null;
}

/** Formats a list of capabilities using their short labels. */
export function formatCapabilityList(
  services: ReadonlyArray<GoogleService>,
  useFullLabel = false,
): string {
  return orderGoogleServices(services)
    .map((service) =>
      useFullLabel ? GOOGLE_CAPABILITIES[service].label : GOOGLE_CAPABILITIES[service].shortLabel,
    )
    .join(", ");
}

/**
 * Concise effective-access summary for a single project row on a selected account,
 * naming the blocking gate when switches are on but Google has not granted the scope.
 */
export function describeEffectiveAccess(
  granted: ReadonlyArray<GoogleService>,
  enabled: ReadonlyArray<GoogleService>,
): {
  readonly active: ReadonlyArray<GoogleService>;
  readonly blockedByGoogle: ReadonlyArray<GoogleService>;
  readonly text: string;
} {
  const grantedSet = new Set(granted);
  const active = effectiveProjectServices(granted, enabled);
  const blockedByGoogle = orderGoogleServices(
    enabled.filter((service) => !grantedSet.has(service)),
  );
  if (active.length === 0 && blockedByGoogle.length === 0) {
    return { active, blockedByGoogle, text: "No access" };
  }
  if (active.length === 0) {
    return {
      active,
      blockedByGoogle,
      text: `Off: ${formatCapabilityList(blockedByGoogle)} not granted in Google`,
    };
  }
  if (blockedByGoogle.length > 0) {
    return {
      active,
      blockedByGoogle,
      text: `${formatCapabilityList(active)} (${formatCapabilityList(blockedByGoogle)} not granted in Google)`,
    };
  }
  return { active, blockedByGoogle, text: formatCapabilityList(active) };
}
