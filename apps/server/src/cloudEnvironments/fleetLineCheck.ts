import { decodeFleetJoinCode, isFleetJoinV2 } from "../studioFleetJoin.ts";

/**
 * The broker's fleet step (1648) gets a `swc-machine-…` line from whoever holds
 * the enrolment code. Before this machine contacts any address in it, the line
 * must name the VM that linked with that code and carry only https addresses
 * (its Connect address), so the code cannot pair another machine or point this
 * one at an internal address. Null when it passes, else the reason.
 */
export function cloudFleetLineRefusal(line: string, expectedEnvironmentId: string): string | null {
  let invite;
  try {
    invite = decodeFleetJoinCode(line);
  } catch {
    return "the invitation line could not be read";
  }
  if (invite.environmentId !== expectedEnvironmentId)
    return "the invitation names a different machine than the one that linked";
  const origins =
    isFleetJoinV2(invite) && invite.connectUrl ? [invite.url, invite.connectUrl] : [invite.url];
  for (const origin of origins) {
    try {
      if (new URL(origin).protocol !== "https:")
        return "the invitation carries a non-https address";
    } catch {
      return "the invitation carries an unreadable address";
    }
  }
  return null;
}
