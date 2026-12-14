import { DesktopUpdateChannelSchema } from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";

import * as DesktopAppSettings from "../settings/DesktopAppSettings.ts";

export class DesktopUpdateActionInProgressError extends Schema.TaggedError<DesktopUpdateActionInProgressError>()(
  "DesktopUpdateActionInProgressError",
  {
    action: Schema.Literals(["check", "download", "install", "channel"]),
    requestedChannel: DesktopUpdateChannelSchema,
  },
) {
  override get message(): string {
    return `Cannot change the desktop update channel to ${this.requestedChannel} while an update ${this.action} action is in progress.`;
  }
}

export class DesktopUpdateChannelPersistenceError extends Schema.TaggedError<DesktopUpdateChannelPersistenceError>()(
  "DesktopUpdateChannelPersistenceError",
  {
    channel: DesktopUpdateChannelSchema,
    cause: Schema.instanceOf(DesktopAppSettings.DesktopSettingsWriteError),
  },
) {
  override get message(): string {
    return `Failed to persist the ${this.channel} desktop update channel.`;
  }
}

export class DesktopUpdatePollerError extends Schema.TaggedError<DesktopUpdatePollerError>()(
  "DesktopUpdatePollerError",
  {
    poller: Schema.Literals(["startup", "poll", "stale"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Desktop update ${this.poller} poller failed.`;
  }
}

export class DesktopUpdateEventHandlingError extends Schema.TaggedError<DesktopUpdateEventHandlingError>()(
  "DesktopUpdateEventHandlingError",
  {
    event: Schema.Literals(["update-available", "download-progress", "update-downloaded"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to handle desktop update ${this.event} event.`;
  }
}

/** Removes tokens and URL credentials from text that reaches the UI, logs and telemetry. */
export function scrubUpdateText(text: string): string {
  return text
    .replace(/\/\/[^/\s@]+@/g, "//[credentials]@")
    .replace(/\b(gh[a-z]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)\b/g, "[token]")
    .replace(/\b(Bearer|token)\s+\S+/gi, "$1 [token]")
    .replace(/([?&](?:[a-z_]*token|key|secret|password|sig)=)[^&\s]+/gi, "$1[removed]");
}

/**
 * The first line of a failed install's error, so it says why instead of only that it happened.
 * Other update failures keep their generic text, whose raw HTTP errors stay out of the UI.
 */
export function updaterFailureReason(cause: unknown): string | null {
  const text = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
  const line = text.split("\n").find((candidate) => candidate.trim().length > 0);
  if (line === undefined) return null;
  const reason = scrubUpdateText(line.trim()).slice(0, 400);
  return /^Command pkexec exited with code 127\b/.test(reason)
    ? `${reason}. If no password prompt appeared, quit Persi completely, reopen it and retry. If that does not help, check that this desktop has a polkit agent running.`
    : reason;
}

/**
 * The HTTP status behind an update failure: electron-updater's HttpError carries `statusCode`,
 * the release feed's GitHubFeedError `status`. Follows `cause` a few levels, then reads the
 * "HttpError: 401 ..." text electron-updater's private provider folds into its own error
 * (ERR_UPDATER_LATEST_VERSION_NOT_FOUND). Null when the failure was not an HTTP answer.
 */
export function updaterFailureStatus(cause: unknown): number | null {
  let current: unknown = cause;
  for (let depth = 0; depth < 4 && current !== null && typeof current === "object"; depth += 1) {
    const record = current as Record<string, unknown>;
    for (const key of ["statusCode", "status"]) {
      const value = record[key];
      if (typeof value === "number" && Number.isInteger(value) && value >= 100 && value < 600) {
        return value;
      }
    }
    const message = typeof record.message === "string" ? record.message : "";
    const match = /\bHttpError: ([1-5]\d{2})\b/.exec(message);
    if (match?.[1] !== undefined) return Number(match[1]);
    current = record.cause;
  }
  return null;
}

/** GitHub refused the sign-in the check sent: a revoked, expired or under-scoped token. */
export function isTokenRejection(cause: unknown): boolean {
  const status = updaterFailureStatus(cause);
  return status === 401 || status === 403;
}

/**
 * The HTTP status and the first line of an update failure's cause (with a nested cause, without
 * query strings, tokens or URL credentials), for logs. The check error's own message names only
 * the channel, so without this a trace shows the error tag and nothing about why.
 */
export function updaterFailureDetail(cause: unknown): {
  readonly status: number | null;
  readonly reason: string | null;
} {
  return { status: updaterFailureStatus(cause), reason: describeUpdaterCause(cause) };
}

export class DesktopUpdaterReportedError extends Schema.TaggedError<DesktopUpdaterReportedError>()(
  "DesktopUpdaterReportedError",
  {
    operation: Schema.Literals(["check", "download", "install", "channel", "background"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Desktop updater ${this.operation} operation reported an error.`;
  }
}

export class DesktopUpdateUnexpectedActionError extends Schema.TaggedError<DesktopUpdateUnexpectedActionError>()(
  "DesktopUpdateUnexpectedActionError",
  {
    action: Schema.Literals(["download", "install"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Desktop update ${this.action} action failed unexpectedly.`;
  }
}

export type DesktopUpdateConfigureError = never;

export const DesktopUpdateSetChannelError = Schema.Union([
  DesktopUpdateActionInProgressError,
  DesktopUpdateChannelPersistenceError,
]);
export type DesktopUpdateSetChannelError = typeof DesktopUpdateSetChannelError.Type;

/**
 * The underlying error's own words, so a failed download says why. Keeps the
 * first line, adds a nested cause (e.g. ECONNRESET under "fetch failed") and
 * drops URL query strings, which can carry signed download parameters.
 */
export function describeUpdaterCause(cause: unknown): string | null {
  const firstLine = (error: unknown) =>
    error instanceof Error ? (error.message.split("\n")[0] ?? "").trim() : "";
  const own = firstLine(cause);
  if (own.length === 0) return null;
  const nested = cause instanceof Error ? firstLine(cause.cause) : "";
  // Scrubbed before it is cut, so a credential that straddles the cut cannot slip through.
  const text = scrubUpdateText(
    (nested.length > 0 && nested !== own ? `${own} (${nested})` : own).replace(/\?[^\s"')]*/g, ""),
  );
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}
