import type { SidebarProjectGroupMember } from "../../../sidebarProjectGrouping";

import {
  chooseCoordinatorView,
  coordinatorMachineKey,
  pageMachineKey,
  unloadedMachineRef,
} from "../../../studio/projectCoordinatorMachine";
import { ownSeatOfLinkedAssistant } from "../../studio/assistantEntries";

/**
 * Which copy of a project the palette's whiteboard rows are for: on the project's page the copy
 * that page shows, in a thread that thread's copy. The rows list that copy's boards and open
 * them there, never another machine's file of the same name. Undefined when the page shows no
 * copy because this device cannot read the one it names.
 */
export function whiteboardCheckout<T extends SidebarProjectGroupMember>(input: {
  readonly members: readonly T[];
  /** On this project's page; its `?checkout=`, unless its machine answered it has no such copy. */
  readonly page: { readonly checkout: string | null } | null;
  readonly thread: { readonly environmentId: string; readonly projectId: string } | null;
  /** The copy last viewed, as the project page saves it. */
  readonly lastViewed: string | undefined;
  readonly primaryEnvironmentId: string | null;
  readonly unreachable: ReadonlySet<string>;
}): T | undefined {
  const { members, page, thread, primaryEnvironmentId, unreachable } = input;
  const inThread =
    page === null && thread !== null
      ? members.find(
          (member) =>
            member.environmentId === thread.environmentId && member.id === thread.projectId,
        )
      : undefined;
  if (inThread) return inThread;
  // The same steps as ProjectWorkspace, so the rows follow what the page shows.
  const ownSeat = ownSeatOfLinkedAssistant(members, primaryEnvironmentId);
  const ownSeatKey = ownSeat ? coordinatorMachineKey(ownSeat) : null;
  const routeCheckout = page?.checkout ?? null;
  const lastChoice = input.lastViewed;
  if (unloadedMachineRef(members, pageMachineKey({ routeCheckout, ownSeatKey, lastChoice })))
    return undefined;
  return chooseCoordinatorView({
    members,
    checkoutKey: routeCheckout,
    lastViewed: ownSeatKey ?? lastChoice,
    primaryEnvironmentId,
    unreachable,
  }).member;
}
