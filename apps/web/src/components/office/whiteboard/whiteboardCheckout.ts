import type { SidebarProjectGroupMember } from "../../../sidebarProjectGrouping";

import {
  chooseCoordinatorView,
  coordinatorMachineKey,
} from "../../../studio/projectCoordinatorMachine";
import { ownSeatOfLinkedAssistant } from "../../studio/assistantEntries";

/**
 * Which copy of a project the palette's whiteboard rows are for: on the project's page the copy
 * that page shows, in a thread that thread's copy, elsewhere the copy the page would open on.
 * The rows list that copy's boards and open them there, never another machine's file of the
 * same name.
 */
export function whiteboardCheckout<T extends SidebarProjectGroupMember>(input: {
  readonly members: readonly T[];
  /** On this project's page; its `?checkout=`, if any. */
  readonly page: { readonly checkout: string | null } | null;
  readonly thread: { readonly environmentId: string; readonly projectId: string } | null;
  /** The copy last viewed, as the project page saves it. */
  readonly lastViewed: string | undefined;
  readonly primaryEnvironmentId: string | null;
  readonly unreachable: ReadonlySet<string>;
}): T | undefined {
  const { members, page, thread, primaryEnvironmentId, unreachable } = input;
  const named = page?.checkout
    ? members.find((member) => coordinatorMachineKey(member) === page.checkout)
    : undefined;
  if (named) return named;
  const inThread =
    page === null && thread !== null
      ? members.find(
          (member) =>
            member.environmentId === thread.environmentId && member.id === thread.projectId,
        )
      : undefined;
  if (inThread) return inThread;
  const ownSeat = ownSeatOfLinkedAssistant(members, primaryEnvironmentId);
  return chooseCoordinatorView({
    members,
    lastViewed: ownSeat ? coordinatorMachineKey(ownSeat) : input.lastViewed,
    primaryEnvironmentId,
    unreachable,
  }).member;
}
