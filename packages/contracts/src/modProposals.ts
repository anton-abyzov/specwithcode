import * as Schema from "effect/Schema";

import {
  MOD_APPROVE_REQUEST_PREFIX,
  baseCardRequestId,
  isModApprovalCard,
} from "./cardAnswerProvenance.ts";
import { MOD_NAME_PATTERN, ModName } from "./mods.ts";

/**
 * A mod an agent proposed from chat (`mod_propose`). The proposal writes the
 * mod's folder as pending and shows one card in the asking thread. Only a
 * person's Approve on that card approves it, and only at the hash in the
 * card's id.
 */

export { MOD_APPROVE_REQUEST_PREFIX };

/** The one question on a mod approval card. */
export const MOD_APPROVE_QUESTION_ID = "approval";
export const MOD_APPROVE_LABEL = "Approve";
export { MOD_APPROVE_DECLINE } from "./cardAnswerProvenance.ts";

const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const NONCE_PATTERN = /^[A-Za-z0-9-]{1,64}$/u;

/**
 * `mod-approve:<name>:<sha256>:<nonce>`. Request ids are unique on a machine,
 * so the nonce lets the same contents be proposed again, or from another
 * thread. The name and the hash are what an approval is for.
 */
export const modApproveRequestId = (name: string, sha256: string, nonce: string): string =>
  `${MOD_APPROVE_REQUEST_PREFIX}${name}:${sha256}:${nonce}`;

/** The start every card for these exact contents shares. */
export const modApproveRequestFamily = (name: string, sha256: string): string =>
  `${MOD_APPROVE_REQUEST_PREFIX}${name}:${sha256}`;

/** The mod and the exact contents a card asks about, or null for any other id. */
export function parseModApproveRequestId(
  requestId: string,
): { readonly name: string; readonly sha256: string } | null {
  if (!isModApprovalCard(requestId)) return null;
  const [name, sha256, nonce, ...rest] = baseCardRequestId(requestId)
    .slice(MOD_APPROVE_REQUEST_PREFIX.length)
    .split(":");
  if (name === undefined || sha256 === undefined || rest.length > 0) return null;
  if (!MOD_NAME_PATTERN.test(name) || !SHA256_PATTERN.test(sha256)) return null;
  if (nonce !== undefined && !NONCE_PATTERN.test(nonce)) return null;
  return { name, sha256 };
}

/**
 * Each permission in plain words, for the approval card and its question
 * text. A permission this list does not know is shown by its own name, so a
 * card never hides one.
 */
const MOD_PERMISSION_WORDS: Readonly<Record<string, string>> = {
  "threads:read": "See session titles, project names and status on this machine (never messages)",
  "threads:open": "Open a session, only right after you use the mod",
  "specweave:read":
    "See SpecWeave increment titles, acceptance criteria, task titles and progress in this machine's projects (never files, paths or who claimed a task)",
};

export const modPermissionWords = (permission: string): string =>
  MOD_PERMISSION_WORDS[permission] ?? permission;

export const ModsReadInput = Schema.Struct({ name: ModName });
export type ModsReadInput = typeof ModsReadInput.Type;

/**
 * A mod's files for review before approval, all read at one moment. The hash
 * says which contents the rest describes: a reviewer shows the description,
 * permissions and source only under the hash they were read at.
 */
export const ModsReadResult = Schema.Struct({
  name: Schema.String,
  sha256: Schema.NullOr(Schema.String),
  version: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  /** As the manifest lists them; a client shows each one, known to it or not. */
  permissions: Schema.Array(Schema.String),
  source: Schema.NullOr(Schema.String),
  problems: Schema.Array(Schema.String),
});
export type ModsReadResult = typeof ModsReadResult.Type;

/** How many times this machine's mods changed since its service started. */
export const ModsChangeCount = Schema.Number;
export type ModsChangeCount = typeof ModsChangeCount.Type;

/** Where a proposed mod is saved: this machine, or shared in the project's repository. */
export const ModProposalScope = Schema.Literals(["machine", "project"]);
export type ModProposalScope = typeof ModProposalScope.Type;
