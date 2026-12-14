import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { isRpcTransportError } from "@specweave-studio/client-runtime/errors";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

const EMPTY_ASYNC_RESULT_ATOM = Atom.make(AsyncResult.initial<never, never>(false)).pipe(
  Atom.withLabel("web-environment-query:empty"),
);

export interface EnvironmentQueryView<A, E = unknown> {
  readonly data: A | null;
  readonly dataUpdatedAt: number;
  readonly error: string | null;
  readonly failure: E | null;
  readonly isPending: boolean;
  readonly isFailure: boolean;
  readonly isSuccess: boolean;
  readonly refresh: () => void;
}

/**
 * The message to show for a failed query, or `null` when the socket under it
 * dropped. A lost socket is the machine's connection state, which the app
 * already shows once; repeating it on every query as a raw socket error (with a
 * Retry that cannot help) is noise. A machine that is not connected or offline
 * keeps its message, as it did before. `failure` still carries the error.
 */
export function formatEnvironmentQueryError(cause: Cause.Cause<unknown>): string | null {
  const error = Cause.squash(cause);
  if (isRpcTransportError(error)) {
    return null;
  }
  const message = errorText(error);
  if (message !== null && isUnreadableAnswer(error, message)) return UNREADABLE_ANSWER;
  return message ?? UNEXPLAINED_FAILURE;
}

/** A reply this build could not decode: a version difference or a server bug, never the person's doing. */
export const UNREADABLE_ANSWER =
  "Persi could not read the machine's answer. Try again; if it repeats, update Persi on that machine.";
/** Said only when a failure carries no text at all. */
export const UNEXPLAINED_FAILURE = "The machine refused the request without saying why. Try again.";

function errorText(error: unknown): string | null {
  if (error instanceof Error && error.message.trim().length > 0) return error.message;
  if (typeof error === "object" && error !== null) {
    const record = error as { readonly message?: unknown; readonly detail?: unknown };
    for (const value of [record.message, record.detail])
      if (typeof value === "string" && value.trim().length > 0) return value;
  }
  return typeof error === "string" && error.trim().length > 0 ? error : null;
}

function isUnreadableAnswer(error: unknown, message: string): boolean {
  const name =
    typeof error === "object" && error !== null
      ? String((error as { readonly _tag?: unknown; readonly name?: unknown })._tag ?? "") +
        String((error as { readonly name?: unknown }).name ?? "")
      : "";
  // Schema decode failures read "Expected <type>\n  at [path]".
  return /Schema|Parse/u.test(name) || /^Expected [^\n]+\n\s*at \[/u.test(message);
}

export function useEnvironmentQuery<A, E>(
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>> | null,
): EnvironmentQueryView<A, E> {
  const selectedAtom = atom ?? EMPTY_ASYNC_RESULT_ATOM;
  const result = useAtomValue(selectedAtom);
  const refresh = useAtomRefresh(selectedAtom);
  return {
    data: Option.getOrNull(AsyncResult.value(result)),
    dataUpdatedAt:
      result._tag === "Success"
        ? result.timestamp
        : result._tag === "Failure"
          ? (Option.getOrNull(result.previousSuccess)?.timestamp ?? 0)
          : 0,
    error: result._tag === "Failure" ? formatEnvironmentQueryError(result.cause) : null,
    failure:
      result._tag === "Failure" ? Option.getOrNull(Cause.findErrorOption(result.cause)) : null,
    isPending: atom !== null && result.waiting,
    isFailure: result._tag === "Failure",
    isSuccess: result._tag === "Success",
    refresh,
  };
}
