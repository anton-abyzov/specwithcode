/**
 * The access gate in front of computer and device tools: what each subject is
 * called on the card, and asking only for what the thread may not use yet.
 *
 * @module accessGate
 */
import {
  type AccessRequestSubject,
  accessGrantKey,
  appFullName,
  type DeviceSummary,
} from "@specweave-studio/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import * as ComputerUseBroker from "../computerUse/ComputerUseBroker.ts";
import { thisMachineLabel } from "../environment/thisMachineLabel.ts";
import type { McpInvocationScope } from "../mcp/McpInvocationContext.ts";
import * as OrchestratorMcpService from "../mcp/OrchestratorMcpService.ts";
import * as AccessRequests from "./AccessRequests.ts";

export const APP_ACCESS_DETAIL = "See and control its windows";
export const DEVICE_ACCESS_DETAIL = "See its screen, tap, type and install apps";

/** How long an implicit card (raised by a tool, not request_access) waits. */
export const IMPLICIT_ACCESS_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * What agents are told when they aim input at Persi: the access card
 * is answered there, so an agent that could click in it could allow itself.
 */
export const SELF_CONTROL_REFUSAL =
  "Agents cannot click or type in Persi itself, so they cannot answer their own access requests.";

/**
 * Names the desktop app goes by: "Persi", stage builds such as "Persi
 * (Nightly)", and the earlier "SpecWithCode" and "SpecWeave Studio" builds,
 * which a machine still runs until it updates or the bundle renames itself
 * (see apps/desktop DesktopEnvironment, macBundleName and electron-launcher).
 */
const SELF_APP_NAME =
  /^(persi|specwithcode|specweave studio)(\s*\([^)]*\)|\s+(dev|nightly|alpha|beta|preview|desktop))?$/;

/** Whether an app name is the app itself (Persi, under any name it has had), in any of its builds. */
export function isSpecWithCodeApp(name: string): boolean {
  return SELF_APP_NAME.test(
    name
      .trim()
      .toLowerCase()
      .replace(/\.app$/, ""),
  );
}

/**
 * What the card calls an app: its running name, the one the grant covers,
 * then its full name when that differs and is plain text, "Code (Visual
 * Studio Code)". The running name comes first, so a long full name cannot
 * push it out of view; an unsafe one is dropped (`appFullName`). Persi under
 * any name keeps the name that marks it, so the self-control check refuses it.
 */
function appLabel(name: string, displayName: string | undefined): string {
  if (isSpecWithCodeApp(name)) return name;
  const full = appFullName(name, displayName);
  return full === undefined ? name : `${name} (${full})`;
}

/** The grant key an app name maps to, before any lookup. */
export const appGrantKey = (name: string) => accessGrantKey("app", name);

const APP_SUBJECT_TTL_MS = 10 * 60 * 1000;
const APP_SUBJECT_CACHE_MAX = 100;
const appSubjectCache = new Map<
  string,
  { readonly at: number; readonly subject: AppSubject; readonly name: string }
>();

type AppSubject = AccessRequestSubject & { readonly kind: "app" };

/** Forgets looked-up apps; for tests. */
export function clearAppSubjectCache(): void {
  appSubjectCache.clear();
}

/**
 * An app's card subject and its running name, the name the grant covers and
 * the one an agent passes to the computer tools. The desktop app reports the
 * name macOS uses (the same name it reports as frontmost), the app's full name
 * and its icon; without it the name is used as given and the card draws a
 * generic app glyph. Found apps are remembered for ten minutes, so repeated
 * asks skip the lookup.
 */
export const appTarget = (name: string) =>
  Effect.gen(function* () {
    const cacheKey = name.trim().toLowerCase();
    const now = yield* Clock.currentTimeMillis;
    const cached = appSubjectCache.get(cacheKey);
    // The app is on this machine; cards on another machine's window name it (1427 AC-07).
    const hostLabel = yield* thisMachineLabel;
    const onThisMachine = (subject: AppSubject): AppSubject =>
      hostLabel === undefined ? subject : { ...subject, hostLabel };
    if (cached !== undefined && now - cached.at < APP_SUBJECT_TTL_MS)
      return { subject: onThisMachine(cached.subject), name: cached.name };
    const broker = yield* ComputerUseBroker.ComputerUseBroker;
    const application = yield* broker.invoke({ kind: "appInfo", application: name }).pipe(
      Effect.map((result) => result.application),
      Effect.orElseSucceed(() => undefined),
    );
    // The grant is keyed by the running name, the one the gate later sees.
    const keyName = application?.name ?? name.trim();
    const subject: AppSubject = {
      kind: "app",
      key: accessGrantKey("app", keyName),
      label: appLabel(keyName, application?.displayName),
      detail: APP_ACCESS_DETAIL,
      ...(application?.icon === undefined ? {} : { icon: application.icon }),
    };
    // A failed lookup (no desktop app), or one that found no installed app or
    // ran out of time and so knows only the name, is asked again next time.
    if (
      application?.bundleId !== undefined ||
      application?.icon !== undefined ||
      application?.displayName !== undefined
    ) {
      appSubjectCache.delete(cacheKey);
      if (appSubjectCache.size >= APP_SUBJECT_CACHE_MAX) {
        const oldest = appSubjectCache.keys().next();
        if (oldest.done !== true) appSubjectCache.delete(oldest.value);
      }
      appSubjectCache.set(cacheKey, { at: now, subject, name: keyName });
    }
    return { subject: onThisMachine(subject), name: keyName };
  });

/** An app as the card shows it; `appTarget` without the running name. */
export const appSubject = (name: string) =>
  appTarget(name).pipe(Effect.map((target) => target.subject));

/** This machine as the person knows it; its own module, so AccessRequests reads it without a cycle. */
export { thisMachineLabel };

/** The grant key of one device on one host. */
export const deviceGrantKey = (hostId: string, deviceId: string) =>
  accessGrantKey("device", `${hostId}/${deviceId}`);

export const deviceSubject = (device: DeviceSummary): AccessRequestSubject => ({
  kind: "device",
  key: deviceGrantKey(device.hostId, device.id),
  label: device.name,
  detail: DEVICE_ACCESS_DETAIL,
  platform: device.platform,
  ...(device.hostId === "local" ? {} : { hostLabel: device.hostId }),
});

/** "Notes", "Notes and Mail", "Notes, Mail and Calendar". */
export const joinNames = (names: ReadonlyArray<string>) =>
  names.length <= 1
    ? (names[0] ?? "")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** "Use System Settings and Notes", "Control iPhone 17 Pro", or both. */
export function accessTitle(subjects: ReadonlyArray<AccessRequestSubject>): string {
  const apps = subjects.filter((subject) => subject.kind !== "device").map((s) => s.label);
  const devices = subjects.filter((subject) => subject.kind === "device").map((s) => s.label);
  const parts = [
    ...(apps.length > 0 ? [`Use ${joinNames(apps)}`] : []),
    ...(devices.length > 0
      ? [`${apps.length > 0 ? "control" : "Control"} ${joinNames(devices)}`]
      : []),
  ];
  return parts.join(" and ");
}

export type AccessGateResult =
  | { readonly status: "allowed"; readonly asked: boolean; readonly scope?: "thread" | "machine" }
  | { readonly status: "denied" | "cancelled" | "timed_out"; readonly asked: true };

/**
 * Asks the user for the subjects this thread may not use yet, in one card.
 * Nothing to ask means allowed without a card.
 */
export const ensureAccess = (input: {
  readonly scope: McpInvocationScope & { readonly thread: { readonly threadId: string } };
  readonly subjects: ReadonlyArray<AccessRequestSubject>;
  readonly reason: string;
  readonly timeoutMs?: number | undefined;
  readonly clientRequestId?: string | undefined;
}) =>
  Effect.gen(function* () {
    const access = yield* AccessRequests.AccessRequests;
    const threadId = input.scope.thread.threadId as Parameters<typeof access.isAllowed>[0];
    const missing: Array<AccessRequestSubject> = [];
    for (const subject of input.subjects) {
      if (missing.some((other) => other.key === subject.key)) continue;
      if (!(yield* access.isAllowed(threadId, subject.key))) missing.push(subject);
    }
    if (missing.length === 0) return { status: "allowed", asked: false } as AccessGateResult;
    const service = yield* OrchestratorMcpService.OrchestratorMcpService;
    const result = yield* service.requestAccess(input.scope, {
      accessTitle: accessTitle(missing),
      reason: input.reason,
      subjects: missing,
      timeoutMs: input.timeoutMs,
      clientRequestId: input.clientRequestId,
    });
    return result.status === "allowed"
      ? ({
          status: "allowed",
          asked: true,
          ...(result.scope === undefined ? {} : { scope: result.scope }),
        } as AccessGateResult)
      : ({ status: result.status, asked: true } as AccessGateResult);
  });

/** What a tool tells the agent when the card did not end in Allow. */
export function accessRefusal(status: "denied" | "cancelled" | "timed_out", title: string): string {
  switch (status) {
    case "denied":
      return `The user did not allow this (${title}). Do not try again in this turn; tell the user what you needed it for, or carry on without it.`;
    case "timed_out":
      return `The user did not answer the access request (${title}) in time. Tell the user what you need and ask again with request_access when they are back.`;
    case "cancelled":
      return `The access request (${title}) ended before the user answered.`;
  }
}
