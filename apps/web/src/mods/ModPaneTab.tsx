/**
 * Mod panes beside the chat: each pane a running mod opened is a tab in the
 * open thread's right panel. Where there is no room for the panel (a narrow
 * window) or no thread is open, panes keep the dialog in `ModPanes`.
 * `useModPanePlacement` is the one place that decides which.
 */
import {
  parseScopedThreadKey,
  scopedThreadKey,
} from "@specweave-studio/client-runtime/environment";
import type { ScopedThreadRef } from "@specweave-studio/contracts";
import { useParams } from "@tanstack/react-router";
import { PuzzleIcon } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";

import { useMediaQuery } from "../hooks/useMediaQuery";
import { RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY } from "../rightPanelLayout";
import {
  type ModPaneSurface,
  type ModPaneTarget,
  modPaneSurfaceId,
  useRightPanelStore,
} from "../rightPanelStore";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { ModTree } from "./ModPanes";
import { useModsStore } from "./modsStore";

export type ModPanePlacement =
  | { readonly kind: "tab"; readonly threadRef: ScopedThreadRef }
  | { readonly kind: "dialog" };

/** Pure form of `useModPanePlacement`, for tests. */
export function modPanePlacement(input: {
  readonly threadRef: ScopedThreadRef | null;
  readonly narrow: boolean;
}): ModPanePlacement {
  return input.threadRef === null || input.narrow
    ? { kind: "dialog" }
    : { kind: "tab", threadRef: input.threadRef };
}

/** Where mod panes show right now: a tab beside the open thread, or the dialog. */
export function useModPanePlacement(): ModPanePlacement {
  const params = useParams({ strict: false });
  const target = resolveThreadRouteTarget(params);
  const threadRef = target?.kind === "server" ? target.threadRef : null;
  const threadKey = threadRef === null ? null : scopedThreadKey(threadRef);
  const narrow = useMediaQuery(RIGHT_PANEL_INLINE_LAYOUT_MEDIA_QUERY);
  // From the key, not the ref: the route hands out a new ref object on every render.
  return useMemo(
    () =>
      modPanePlacement({
        threadRef: threadKey === null ? null : parseScopedThreadKey(threadKey),
        narrow,
      }),
    [threadKey, narrow],
  );
}

/** What changes to make so a thread's mod pane tabs follow the running mods' panes. */
export function planModPaneSync(input: {
  readonly panes: ReadonlyArray<ModPaneTarget>;
  /** The thread's mod pane tab ids now. */
  readonly surfaceIds: ReadonlySet<string>;
  /** Tab ids this window already gave this thread. */
  readonly given: ReadonlySet<string>;
  /** Pane tab ids this window shows now, in whichever thread is open. */
  readonly seen: ReadonlySet<string>;
}): {
  /** Panes whose tab the person closed: the mod is told its pane closed. */
  readonly closed: ReadonlyArray<ModPaneTarget>;
  /** The panes the thread's tabs should equal. */
  readonly keep: ReadonlyArray<ModPaneTarget>;
  /** A pane no thread shows yet: the panel opens on it. */
  readonly revealId: string | null;
  /**
   * What `seen` becomes: only the panes that are open now. A pane that closed
   * (its tab, its mod stopping or restarting after an edit) is forgotten, so
   * opening it again opens the panel again.
   */
  readonly seen: ReadonlySet<string>;
} {
  const closed = input.panes.filter((pane) => {
    const id = modPaneSurfaceId(pane);
    return input.given.has(id) && !input.surfaceIds.has(id);
  });
  const keep = input.panes.filter((pane) => !closed.includes(pane));
  const fresh = keep.findLast((pane) => !input.seen.has(modPaneSurfaceId(pane)));
  return {
    closed,
    keep,
    revealId: fresh === undefined ? null : modPaneSurfaceId(fresh),
    seen: new Set(keep.map(modPaneSurfaceId)),
  };
}

/**
 * Keeps the open thread's mod pane tabs equal to the running mods' panes. A
 * pane opening for the first time opens the panel on it; moving to another
 * thread brings the tabs along without opening anything. Closing a tab closes
 * the pane, as closing the dialog does.
 */
export function ModPaneTabsSync({ threadRef }: { threadRef: ScopedThreadRef }) {
  const panes = useModsStore((state) => state.panes);
  // Effects follow the key: the ref is a new object whenever the route renders.
  const threadKey = scopedThreadKey(threadRef);
  const surfaceIdsKey = useRightPanelStore((state) =>
    (state.byThreadKey[threadKey]?.surfaces ?? [])
      .flatMap((surface) => (surface.kind === "mod-pane" ? [surface.id] : []))
      .join("\n"),
  );
  const givenRef = useRef(new Map<string, Set<string>>());
  const seenRef = useRef<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const ref = parseScopedThreadKey(threadKey);
    if (ref === null) return;
    const given = givenRef.current.get(threadKey) ?? new Set<string>();
    givenRef.current.set(threadKey, given);
    const plan = planModPaneSync({
      panes,
      surfaceIds: new Set(surfaceIdsKey === "" ? [] : surfaceIdsKey.split("\n")),
      given,
      seen: seenRef.current,
    });
    if (plan.closed.length > 0) {
      const { channels } = useModsStore.getState();
      for (const pane of plan.closed) {
        given.delete(modPaneSurfaceId(pane));
        channels[pane.mod]?.closePane(pane.id);
      }
      // Closing changed the panes; the next run settles the tabs.
      return;
    }
    const wanted = plan.seen;
    for (const id of given) if (!wanted.has(id)) given.delete(id);
    for (const id of wanted) given.add(id);
    seenRef.current = wanted;
    useRightPanelStore.getState().syncModPanes(ref, plan.keep, plan.revealId);
  }, [panes, surfaceIdsKey, threadKey]);

  // Leaving the thread, or the tab placement, takes the tabs along: a pane
  // shows in one place at a time.
  useEffect(() => {
    const given = givenRef.current;
    return () => {
      given.delete(threadKey);
      const ref = parseScopedThreadKey(threadKey);
      if (ref !== null) useRightPanelStore.getState().syncModPanes(ref, []);
    };
  }, [threadKey]);

  return null;
}

/** Shows a pane to the person who asked for it, wherever panes show now. */
export function revealModPane(placement: ModPanePlacement, pane: ModPaneTarget): void {
  if (placement.kind === "tab") {
    useRightPanelStore.getState().revealModPane(placement.threadRef, pane);
    return;
  }
  useModsStore.getState().raisePane(pane.mod, pane.id);
}

export const modPaneSurfaceTitle = (surface: ModPaneSurface): string => surface.title;

export function ModPaneSurfaceIcon() {
  return <PuzzleIcon className="size-3 shrink-0" />;
}

/** A mod pane as the content of its right-panel tab. */
export function ModPaneTabContent({ surface }: { surface: ModPaneSurface }) {
  const pane = useModsStore((state) =>
    state.panes.find((entry) => entry.mod === surface.mod && entry.id === surface.paneId),
  );
  const channel = useModsStore((state) => state.channels[surface.mod]);
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4"
      data-mod-pane={surface.id}
    >
      <span className="text-muted-foreground text-xs">From the {surface.mod} mod</span>
      {pane === undefined ? (
        <span className="text-muted-foreground text-sm">This pane has closed.</span>
      ) : pane.tree === null ? (
        <span className="text-muted-foreground text-sm">Nothing to show yet.</span>
      ) : (
        <ModTree node={pane.tree} onPress={(handler) => channel?.press(pane.id, handler)} />
      )}
    </div>
  );
}
