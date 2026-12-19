import { renderRich } from "../../i18n/rich";
import { useTx } from "../../i18n";
import {
  ACCESS_REQUEST_FOOTNOTE,
  accessRequestAnswerInput,
  accessRequestDisplay,
  accessRequestFailureMessage,
  accessRequestHeadline,
  accessRequestNote,
  accessSubjectGlyph,
  accessSubjectIconUrl,
  accessSubjectTag,
  isPermissionRequest,
  isSignInRequest,
  signInRequestIdOf,
  type AccessRequestItem,
  type AccessSubjectGlyph,
} from "@specweave-studio/client-runtime/access-request";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@specweave-studio/client-runtime/state/runtime";
import {
  PROVIDER_DISPLAY_NAMES,
  type AccessRequestScope,
  type AccessRequestSubject,
  appBundleIdOfGrantKey,
  type EnvironmentId,
  type OrchestrationV2ProjectedTurnItem,
  type ServerProvider,
} from "@specweave-studio/contracts";
import {
  AppWindowIcon,
  CheckIcon,
  KeyRoundIcon,
  FolderIcon,
  HardDriveIcon,
  LaptopIcon,
  MinusIcon,
  ShieldIcon,
  SmartphoneIcon,
  TabletIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { WorkLogRow } from "./WorkLog";
import {
  CardAnswerLineText,
  PersonOnlyTailnetNote,
  usePersonOnlyAcceptBlockFor,
} from "./CardAnswerNote";
import {
  ActionMachineName,
  OnActionMachine,
  useActionMachineFor,
  type ActionMachine,
} from "../../studio/actionMachine";
import {
  FULL_DISK_ACCESS_DOCS_URL,
  useCanOpenSettingsFor,
  useFullDiskAccess,
} from "../access/FullDiskAccess";
import {
  ACCESS_CARD_CLASS,
  ACCESS_SUBJECT_LIST_CLASS,
  AccessCardTile,
  AccessCardHeader,
  AccessChip,
  AccessChipTag,
  ACCESS_SECONDARY_BUTTON_CLASS,
  ACCESS_PRIMARY_BUTTON_CLASS,
  ACCESS_BUTTON_ROW_CLASS,
} from "./AccessCardChrome";
import { openSignInViewer } from "../signIn/SignInViewer";

export {
  ACCESS_CARD_CLASS,
  ACCESS_SUBJECT_LIST_CLASS,
  AccessCardTile,
  AccessCardHeader,
  AccessChip,
  AccessChipTag,
  ACCESS_SECONDARY_BUTTON_CLASS,
  ACCESS_PRIMARY_BUTTON_CLASS,
  ACCESS_BUTTON_ROW_CLASS,
};

export type AccessRequestAnswer =
  | { readonly type: "allow"; readonly scope: AccessRequestScope }
  | { readonly type: "deny" };

/** Resolves with null on success, or the message to show under the buttons. */
export type AccessRequestAnswerHandler = (answer: AccessRequestAnswer) => Promise<string | null>;

/**
 * Who is asking, as the card names it: the provider's brand ("Claude",
 * "Codex"), or an ACP agent's own name. Null lets the copy say "The agent".
 */
export function accessAgentLabel(
  provider: Pick<ServerProvider, "driver" | "displayName"> | null | undefined,
): string | null {
  if (!provider) return null;
  const brand = PROVIDER_DISPLAY_NAMES[provider.driver];
  if (brand !== undefined && brand !== "ACP Registry") return brand;
  return provider.displayName?.trim() || null;
}

// ── The access request card ─────────────────────────────────────────────

const SUBJECT_GLYPHS: Record<AccessSubjectGlyph, LucideIcon> = {
  app: AppWindowIcon,
  phone: SmartphoneIcon,
  tablet: TabletIcon,
  android: SmartphoneIcon,
  machine: LaptopIcon,
  folder: FolderIcon,
  permission: HardDriveIcon,
  "sign-in": KeyRoundIcon,
};

/**
 * The timeline row for an access request. A pending one is answered on the
 * card above the composer, so the timeline only notes the wait; answered ones
 * keep their one-line outcome.
 */
export function AccessRequestCard(props: {
  readonly item: AccessRequestItem;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
  readonly agentLabel?: string | null;
  /** The environment that holds the card, for the resolved card's line (1550 AC-09). */
  readonly environmentId?: EnvironmentId | null;
}) {
  return (
    <AccessRequestCardView
      item={props.item}
      visibility={props.visibility}
      agentLabel={props.agentLabel ?? null}
      environmentId={props.environmentId ?? null}
    />
  );
}

/**
 * The pending card above the composer: apps, devices or machines an agent
 * asked to use. One answer covers every subject on it.
 */
export function PendingAccessRequestPanel(props: {
  readonly environmentId: EnvironmentId;
  readonly item: AccessRequestItem;
  readonly agentLabel: string | null;
  /** A viewer who cannot operate the thread sees the card but cannot answer it. */
  readonly disabled?: boolean;
}) {
  // The answer goes to props.environmentId, which stores an Always grant, so the card names it.
  const machine = useActionMachineFor(props.environmentId);
  // Over a fleet-paired tailnet route the machine refuses Allow (1550 AC-06).
  const acceptBlockedOn = usePersonOnlyAcceptBlockFor(props.environmentId);
  const answer = useAtomCommand(serverEnvironment.answerAccessRequest, {
    label: "answer access request",
    reportFailure: false,
    reportDefect: false,
  });
  const onAnswer: AccessRequestAnswerHandler = async (reply) => {
    const result = await answer({
      environmentId: props.environmentId,
      input: accessRequestAnswerInput(props.item, reply),
    });
    if (result._tag === "Success" || isAtomCommandInterrupted(result)) return null;
    return accessRequestFailureMessage(squashAtomCommandFailure(result));
  };
  // A macOS permission is granted in System Settings on the thread's own machine.
  const permission = isPermissionRequest(props.item.subjects);
  const fullDiskAccess = useFullDiskAccess(props.environmentId, permission);
  const local = useCanOpenSettingsFor(props.environmentId);
  // A sign-in card opens the live view on the thread's machine once Allow is recorded (1488).
  const signInSubject = props.item.subjects.find((subject) => subject.kind === "sign-in");
  const signInRequestId = signInSubject ? signInRequestIdOf(signInSubject) : null;
  const onSignIn =
    signInSubject && signInRequestId !== null
      ? () =>
          openSignInViewer({
            environmentId: props.environmentId,
            requestId: signInRequestId,
            machine: signInSubject.hostLabel ?? "this machine",
            site: signInSubject.label,
          })
      : undefined;
  return (
    <AccessRequestPrompt
      key={props.item.id}
      item={props.item}
      agentLabel={props.agentLabel}
      onAnswer={onAnswer}
      disabled={props.disabled === true}
      acceptBlockedOn={acceptBlockedOn}
      machine={machine}
      {...(permission && local ? { onOpenSystemSettings: fullDiskAccess.openSettings } : {})}
      {...(onSignIn ? { onSignIn } : {})}
    />
  );
}

/** The one-line timeline row, without its RPC, so fixtures and tests can render every state. */
export function AccessRequestCardView(props: {
  readonly item: AccessRequestItem;
  readonly visibility: OrchestrationV2ProjectedTurnItem["visibility"];
  readonly agentLabel?: string | null;
  readonly environmentId?: EnvironmentId | null;
}) {
  const { item } = props;
  const display = accessRequestDisplay(item, props.visibility);
  const Icon =
    display.kind === "answered"
      ? display.outcome === "allowed"
        ? CheckIcon
        : MinusIcon
      : ShieldIcon;
  const label =
    display.kind === "pending"
      ? `Waiting for your answer: ${accessRequestHeadline(props.agentLabel, item.subjects)}`
      : `${display.label}: ${item.accessTitle}`;
  return (
    <WorkLogRow
      data-v2-item-type={item.type}
      data-access-status={item.accessStatus}
      icon={<Icon className="size-3.5 text-icon-muted" aria-hidden />}
      label={label}
      trailing={
        // Who answered it (1550 AC-09); a card closed by the app or a provider shows none.
        display.kind === "answered" ? (
          <CardAnswerLineText
            answeredBy={item.answeredBy}
            accepted={display.outcome === "allowed"}
            environmentId={props.environmentId ?? null}
            className="ms-auto min-w-0 truncate"
          />
        ) : null
      }
    />
  );
}

/** The pending card itself, without its RPC. */
export function AccessRequestPrompt(props: {
  readonly item: AccessRequestItem;
  readonly agentLabel: string | null;
  readonly onAnswer: AccessRequestAnswerHandler;
  readonly disabled?: boolean;
  /**
   * The machine that refuses Allow from this window (a fleet-paired tailnet
   * route, 1550 AC-06), or null. Deny stays available.
   */
  readonly acceptBlockedOn?: string | null;
  /** For a macOS permission on this Mac: opens System Settings with the drag helper. */
  readonly onOpenSystemSettings?: () => Promise<void>;
  /** The machine the answer applies to, when it is not the window's own. */
  readonly machine?: ActionMachine | null | undefined;
  /** For a sign-in card: opens the live view once Allow is recorded. */
  readonly onSignIn?: () => void;
}) {
  const tx = useTx();
  const { item } = props;
  const permission = isPermissionRequest(item.subjects);
  const signIn = isSignInRequest(item.subjects);
  const titleId = useId();
  const headline = accessRequestHeadline(props.agentLabel, item.subjects);
  // Filled after mount, so screen readers announce the card when it appears.
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    setAnnouncement(`Access request: ${headline}`);
  }, [headline]);
  const errorId = useId();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A double click can run twice before a re-render; this guard is synchronous.
  const inFlight = useRef(false);

  const send = async (reply: AccessRequestAnswer, onAnswered?: () => void) => {
    if (inFlight.current || props.disabled) return;
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    try {
      // The card goes away once the item updates.
      const failed = await props.onAnswer(reply);
      setError(failed);
      if (failed === null) onAnswered?.();
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };
  const describedBy = error !== null ? errorId : undefined;
  const buttonsDisabled = submitting || props.disabled === true;
  const acceptBlockedOn = props.acceptBlockedOn ?? null;
  const allowDisabled = buttonsDisabled || acceptBlockedOn !== null;

  return (
    <section
      role="region"
      data-v2-item-type={item.type}
      data-access-request-card
      aria-labelledby={titleId}
      aria-busy={submitting || undefined}
      className={ACCESS_CARD_CLASS}
    >
      <p className="sr-only" role="status" aria-live="polite" data-access-request-announcement>
        {announcement}
      </p>
      <AccessCardHeader
        titleId={titleId}
        title={headline}
        reason={item.reason.trim() ? item.reason : undefined}
      />
      {props.machine ? (
        <p className="text-xs text-muted-foreground">
          <OnActionMachine machine={props.machine} />
        </p>
      ) : null}

      <ul aria-label={tx("Asked for")} className={ACCESS_SUBJECT_LIST_CLASS}>
        {item.subjects.map((subject) => (
          <AccessSubjectChip key={subject.key} subject={subject} />
        ))}
      </ul>

      <p
        className={
          permission
            ? "rounded-md border-l-2 border-warning bg-warning/10 px-2 py-1.5 text-xs/5 text-foreground"
            : "text-xs/5 text-muted-foreground"
        }
        data-access-request-note
      >
        {accessRequestNote(item.subjects)}
      </p>

      {signIn ? (
        <div className={ACCESS_BUTTON_ROW_CLASS}>
          <button
            type="button"
            className={ACCESS_SECONDARY_BUTTON_CLASS}
            disabled={buttonsDisabled}
            data-access-decision="deny"
            aria-describedby={describedBy}
            onClick={() => void send({ type: "deny" })}
          >
            {tx("Not now")}
          </button>
          <button
            type="button"
            className={ACCESS_PRIMARY_BUTTON_CLASS}
            disabled={allowDisabled || props.onSignIn === undefined}
            data-access-decision="sign-in"
            aria-describedby={describedBy}
            onClick={() => void send({ type: "allow", scope: "thread" }, () => props.onSignIn?.())}
          >
            {renderRich(tx("Sign in on {machine}"), {
              machine:
                item.subjects.find((subject) => subject.kind === "sign-in")?.hostLabel ??
                tx("this machine"),
            })}
          </button>
        </div>
      ) : permission ? (
        <PermissionButtons
          disabled={buttonsDisabled}
          describedBy={describedBy}
          onDecline={() => void send({ type: "deny" })}
          onOpenSystemSettings={props.onOpenSystemSettings}
        />
      ) : (
        <div className={ACCESS_BUTTON_ROW_CLASS}>
          <button
            type="button"
            className={ACCESS_SECONDARY_BUTTON_CLASS}
            disabled={buttonsDisabled}
            data-access-decision="deny"
            aria-describedby={describedBy}
            onClick={() => void send({ type: "deny" })}
          >
            {tx("Deny")}
          </button>
          <button
            type="button"
            className={ACCESS_PRIMARY_BUTTON_CLASS}
            disabled={allowDisabled}
            data-access-decision="allow"
            data-access-scope="thread"
            aria-describedby={describedBy}
            onClick={() => void send({ type: "allow", scope: "thread" })}
          >
            {tx("Allow for this session")}
          </button>
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="cursor-pointer rounded-sm text-xs text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
                  disabled={allowDisabled}
                  data-access-decision="allow-machine"
                  data-access-scope="machine"
                  aria-description={ACCESS_REQUEST_FOOTNOTE}
                  aria-describedby={describedBy}
                  onClick={() => void send({ type: "allow", scope: "machine" })}
                />
              }
            >
              {props.machine
                ? renderRich(tx("Always allow on {machine}"), {
                    machine: <ActionMachineName machine={props.machine} />,
                  })
                : tx("Always allow on this machine")}
            </TooltipTrigger>
            <TooltipPopup>{ACCESS_REQUEST_FOOTNOTE}</TooltipPopup>
          </Tooltip>
        </div>
      )}
      {acceptBlockedOn !== null && !permission ? (
        <PersonOnlyTailnetNote machine={acceptBlockedOn} />
      ) : null}
      {error !== null ? (
        <p id={errorId} role="alert" className="text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/**
 * A macOS permission card has no "this session" or "always": macOS grants it
 * to the whole machine, in System Settings. The card closes by itself once
 * the service sees it; Not now declines it.
 */
function PermissionButtons(props: {
  readonly disabled: boolean;
  readonly describedBy: string | undefined;
  readonly onDecline: () => void;
  readonly onOpenSystemSettings: (() => Promise<void>) | undefined;
}) {
  const tx = useTx();
  const [opened, setOpened] = useState(false);
  return (
    <div className="space-y-2">
      <div className={ACCESS_BUTTON_ROW_CLASS}>
        <button
          type="button"
          className={ACCESS_SECONDARY_BUTTON_CLASS}
          disabled={props.disabled}
          data-access-decision="deny"
          aria-describedby={props.describedBy}
          onClick={props.onDecline}
        >
          {tx("Not now")}
        </button>
        {props.onOpenSystemSettings !== undefined ? (
          <button
            type="button"
            className={ACCESS_PRIMARY_BUTTON_CLASS}
            disabled={props.disabled}
            data-access-decision="open-system-settings"
            aria-describedby={props.describedBy}
            onClick={() => {
              setOpened(true);
              void props.onOpenSystemSettings?.();
            }}
          >
            {tx("Open System Settings")}
          </button>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground" data-access-permission-hint>
        {props.onOpenSystemSettings === undefined
          ? tx(
              "Turn it on in System Settings › Privacy & Security › Full Disk Access on that Mac. This card closes by itself once it is on.",
            )
          : opened
            ? tx(
                "Drag the item into the Full Disk Access list and turn it on. This card closes by itself once agents can read the files.",
              )
            : tx("macOS asks you, not Persi, so this is a switch in System Settings.")}{" "}
        <a
          className="underline underline-offset-2"
          href={FULL_DISK_ACCESS_DOCS_URL}
          target="_blank"
          rel="noreferrer"
        >
          {tx("Learn more")}
        </a>
      </p>
    </div>
  );
}

function AccessSubjectChip({ subject }: { readonly subject: AccessRequestSubject }) {
  const tx = useTx();
  const iconUrl = accessSubjectIconUrl(subject);
  const Glyph = SUBJECT_GLYPHS[accessSubjectGlyph(subject)];
  const detail = subject.detail.trim();
  // An app's detail stays a tooltip; a device, folder or machine shows it, often a path or model.
  const showDetail = subject.kind !== "app" && detail.length > 0;
  // An app shows the bundle id its grant is kept under, so a renamed app is told apart at a glance.
  const bundleId = subject.kind === "app" ? appBundleIdOfGrantKey(subject.key) : undefined;
  return (
    <AccessChip
      data-access-subject={subject.key}
      title={subject.kind === "app" ? detail || undefined : undefined}
      icon={
        iconUrl !== null ? (
          <img src={iconUrl} alt="" className="size-5 rounded-sm object-contain" />
        ) : (
          <span className="flex size-5 items-center justify-center rounded-sm bg-card text-muted-foreground shadow-xs ring-1 ring-border/70 dark:bg-white/[0.08] dark:ring-white/10">
            <Glyph className="size-3" />
          </span>
        )
      }
      label={
        <span className="min-w-0">
          {subject.label}
          {subject.hostLabel && subject.kind !== "app" ? (
            <span className="font-normal text-muted-foreground">
              {" "}
              {renderRich(tx("on {hostLabel}"), { hostLabel: subject.hostLabel })}
            </span>
          ) : null}
          {bundleId === undefined ? null : (
            <span
              className="block text-xs font-normal text-muted-foreground wrap-anywhere"
              data-access-subject-bundle-id
            >
              {bundleId}
            </span>
          )}
          {showDetail ? (
            <span
              className="block text-xs font-normal text-muted-foreground wrap-anywhere"
              data-access-subject-detail
            >
              {detail}
            </span>
          ) : null}
        </span>
      }
      trailing={<AccessChipTag>{accessSubjectTag(subject)}</AccessChipTag>}
    />
  );
}
