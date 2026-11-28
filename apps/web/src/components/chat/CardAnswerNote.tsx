import { EnvironmentId, ThreadId, type CardAnswerProvenance } from "@specweave-studio/contracts";
import { scopeThreadRef } from "@specweave-studio/client-runtime/environment";
import * as Option from "effect/Option";
import { createContext, use, useMemo, type ReactNode } from "react";

import { useTx } from "../../i18n";
import { cn } from "~/lib/utils";
import { useThreadShell } from "../../state/entities";
import { useEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentCardAnswerPresence, usePreparedConnection } from "../../state/session";
import { ActionMachineContext, type ActionMachine } from "../../studio/actionMachine";
import { cardAnswerLine, personOnlyAcceptBlocked, personOnlyTailnetNote } from "./cardAnswerLine";

/**
 * The card's machine by name when this window reaches it over a fleet-paired
 * tailnet route, where that machine refuses a person-only accept (1550 AC-06);
 * null everywhere else, so cards outside a provider behave as before. The
 * machine itself says whether this window's session counts as a person there.
 */
export const PersonOnlyAnswerContext = createContext<string | null>(null);

/** A thread view's cards: the machine they act on, and where accept is unavailable. */
export function ThreadAnswerContexts(props: {
  readonly actionMachine: ActionMachine | null;
  readonly personOnlyAnswerMachine: string | null;
  readonly children: ReactNode;
}) {
  return (
    <ActionMachineContext value={props.actionMachine}>
      <PersonOnlyAnswerContext value={props.personOnlyAnswerMachine}>
        {props.children}
      </PersonOnlyAnswerContext>
    </ActionMachineContext>
  );
}

/** The machine a person-only card cannot be accepted on from here, or null. */
export function usePersonOnlyAcceptBlock(): string | null {
  return use(PersonOnlyAnswerContext);
}

/**
 * {@link PersonOnlyAnswerContext}'s value for the environment a thread's
 * answers go to. `machineName` is null on the window's own machine, which
 * never blocks.
 */
export function usePersonOnlyAnswerMachine(
  environmentId: EnvironmentId | null,
  machineName: string | null,
): string | null {
  const prepared = usePreparedConnection(environmentId);
  const environment = useEnvironment(environmentId);
  // The machine's own word on this session; unknown until its session state loads.
  const sessionPresence = useEnvironmentCardAnswerPresence(
    machineName === null ? null : environmentId,
  );
  const activeTarget = Option.isSome(prepared) ? prepared.value.target : null;
  const entry = environment?.entry ?? null;
  return useMemo(
    () =>
      machineName !== null && personOnlyAcceptBlocked({ activeTarget, entry, sessionPresence })
        ? machineName
        : null,
    [activeTarget, entry, machineName, sessionPresence],
  );
}

/** {@link usePersonOnlyAnswerMachine} for a card outside the composer, by the environment it answers. */
export function usePersonOnlyAcceptBlockFor(environmentId: EnvironmentId | null): string | null {
  const windowEnvironmentId = usePrimaryEnvironmentId();
  const environment = useEnvironment(environmentId);
  const elsewhere =
    environmentId !== null && windowEnvironmentId !== null && environmentId !== windowEnvironmentId;
  return usePersonOnlyAnswerMachine(environmentId, elsewhere ? (environment?.label ?? null) : null);
}

/** "Answer this over SpecWithCode Connect or in {machine}'s own app." under a blocked card. */
export function PersonOnlyTailnetNote(props: {
  readonly machine: string;
  readonly className?: string;
}) {
  const tx = useTx();
  return (
    <span
      role="note"
      data-person-only-tailnet-note=""
      className={cn("text-xs text-muted-foreground", props.className)}
    >
      {personOnlyTailnetNote(tx, props.machine)}
    </span>
  );
}

/**
 * The line a resolved card shows about who answered it (AC-09), or null. It
 * names the answering thread when this window knows it, and the card's
 * machine when the record names none.
 */
export function useCardAnswerLine(
  answeredBy: CardAnswerProvenance | undefined,
  accepted: boolean,
  /** The environment that holds the card. */
  environmentId: EnvironmentId | null,
): string | null {
  const tx = useTx();
  const environment = useEnvironment(environmentId);
  // An agent's thread lives on the machine its credential came from.
  const machineId = answeredBy?.machineId;
  const threadId = answeredBy?.threadId;
  const threadRef = useMemo(() => {
    const threadEnvironmentId =
      machineId === undefined ? environmentId : EnvironmentId.make(machineId);
    return threadId === undefined || threadEnvironmentId === null
      ? null
      : scopeThreadRef(threadEnvironmentId, ThreadId.make(threadId));
  }, [environmentId, machineId, threadId]);
  const thread = useThreadShell(threadRef);
  return cardAnswerLine(tx, answeredBy, {
    accepted,
    machineName: environment?.label,
    threadTitle: thread?.title,
  });
}

/** {@link useCardAnswerLine} as a muted line, or nothing. */
export function CardAnswerLineText(props: {
  readonly answeredBy: CardAnswerProvenance | undefined;
  readonly accepted: boolean;
  readonly environmentId: EnvironmentId | null;
  readonly className?: string;
}) {
  const text = useCardAnswerLine(props.answeredBy, props.accepted, props.environmentId);
  if (text === null) return null;
  return (
    <span data-card-answer-line="" className={cn("text-xs text-muted-foreground", props.className)}>
      {text}
    </span>
  );
}
