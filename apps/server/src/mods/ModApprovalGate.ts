/**
 * Who may approve a mod.
 *
 * Approving lets a mod's code run in every window of this machine, so only a
 * person's own session does it. A mod's name and the hash of its files are no
 * secret: an agent, a routine, another machine's key, a startup link or the
 * CLI that knows both still approves nothing.
 *
 * @module ModApprovalGate
 */
import {
  type CardAnswerProvenance,
  type ModsApproveInput,
  ModsError,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import type * as StudioMods from "./StudioMods.ts";

/** What a session that is not a person reads when it tries to approve a mod. */
export const MOD_APPROVAL_PERSON_ONLY =
  "Only a person using SpecWithCode can approve a mod. Approve it in Settings > Mods in the app on this machine, in a window or phone paired with it, or over SpecWithCode Connect.";

/**
 * Approves a mod for the session that asked, which must be a person's.
 * `answeredBy` is what the server itself knows about the session (the
 * derivation person-only cards use, `auth/answerProvenance.ts`), never a field
 * of the request. Missing provenance counts as code.
 */
export const approveModAsPerson = (
  mods: Pick<StudioMods.StudioMods["Service"], "approve">,
  input: ModsApproveInput,
  answeredBy: CardAnswerProvenance | undefined,
) =>
  answeredBy?.presence === "person"
    ? mods.approve(input)
    : Effect.logWarning("mods.approve.refused", {
        name: input.name,
        presence: answeredBy?.presence ?? "unknown",
        route: answeredBy?.route ?? "unknown",
      }).pipe(Effect.andThen(Effect.fail(new ModsError({ detail: MOD_APPROVAL_PERSON_ONLY }))));
