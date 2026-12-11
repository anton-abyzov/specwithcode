/**
 * Reads an atom only while the page that holds the component is shown (1748).
 *
 * A project page that was left stays mounted under a hidden Activity
 * (KeptProjectPages). React stops its effects, so nothing there keeps an atom
 * subscribed, but a context change still re-renders it, and every render read
 * the thread detail atoms. With no subscriber and no idle time, each read
 * built the thread's state, subscribed to the server and was torn down a few
 * milliseconds later: on a busy machine, hundreds of full thread
 * subscriptions an hour for pages nobody was looking at, until the window ran
 * out of memory. A hidden page now keeps the value it last showed and reads
 * nothing; it reads again when it is shown.
 *
 * @module state/shownPage
 */
import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { createContext, useContext, useRef } from "react";

/** True inside a page that is mounted but hidden. */
export const PageHiddenContext = createContext(false);

const PAUSED_ATOM = Atom.make<unknown>(undefined).pipe(
  Atom.keepAlive,
  Atom.withLabel("web-shown-page:paused"),
);
const identity = (value: unknown) => value;

export function useAtomValueWhileShown<A>(atom: Atom.Atom<A>, fallback: A): A;
export function useAtomValueWhileShown<A, B>(
  atom: Atom.Atom<A>,
  fallback: B,
  select: (value: A) => B,
): B;
export function useAtomValueWhileShown<A, B>(
  atom: Atom.Atom<A>,
  fallback: A | B,
  select?: (value: A) => B,
): A | B {
  const hidden = useContext(PageHiddenContext);
  const live = useAtomValue(
    (hidden ? PAUSED_ATOM : atom) as Atom.Atom<A>,
    (hidden || select === undefined ? identity : select) as (value: A) => A | B,
  );
  const last = useRef<{ readonly value: A | B } | null>(null);
  if (hidden) return last.current === null ? fallback : last.current.value;
  last.current = { value: live };
  return live;
}
