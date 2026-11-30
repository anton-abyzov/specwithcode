// @effect-diagnostics nodeBuiltinImport:off -- a pure path comparison, also run where no Effect Path service exists.
/**
 * A chat started without a project lives in the data folder's Scratch project
 * ("No project"), in a folder of its own. That project is a container, not a
 * project: chats in it share no goal, instructions, memory or knowledge, so two
 * unrelated chats never read each other's notes.
 *
 * @module scratchProject
 */
import { canonicalStudioPath } from "@specweave-studio/shared/studioIdentity";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

/** The Scratch folder's name under the data folder (see ManagedProjectFolders). */
export const SCRATCH_FOLDER = "scratch";

const realPath = (folder: string): string | null => {
  try {
    return NodeFS.realpathSync.native(folder);
  } catch {
    return null;
  }
};

/**
 * Whether a project root is the data folder's Scratch folder, also under a migrated legacy
 * root, and when either side names the same folder through a link (Scratch may be linked
 * onto another disk, and a root may be stored as the link's target).
 */
export const isScratchWorkspaceRoot = (baseDir: string, workspaceRoot: string): boolean => {
  const scratch = NodePath.resolve(baseDir, SCRATCH_FOLDER);
  const root = NodePath.resolve(workspaceRoot);
  if (root === scratch || canonicalStudioPath(root, NodeOS.homedir()) === scratch) return true;
  const realScratch = realPath(scratch);
  return realScratch !== null && realPath(root) === realScratch;
};

/**
 * The same check for a list of stored roots: the Scratch folder is resolved once and the roots
 * are compared as stored, so reading the projects never touches a root's disk, which can be a
 * network mount that does not answer.
 */
export const storedScratchRootMatcher = (baseDir: string) => {
  const scratch = NodePath.resolve(baseDir, SCRATCH_FOLDER);
  const realScratch = realPath(scratch);
  const home = NodeOS.homedir();
  return (workspaceRoot: string): boolean => {
    const root = NodePath.resolve(workspaceRoot);
    return root === scratch || root === realScratch || canonicalStudioPath(root, home) === scratch;
  };
};

/** Why the Scratch project's folder never changes. */
export const CHAT_FOLDER_REFUSAL =
  "Nothing changed: chats without a project keep their own folder, so they never share context. To work in another folder, move a chat into a project (Move to project…).";

/**
 * A Scratch project as its chats may see it: the goal and instructions an older build could
 * save for it stay stored, and no chat or agent reads them.
 */
export const withoutChatContext = <
  P extends {
    readonly workspaceSettings?:
      | { readonly goal: string; readonly instructions: string }
      | undefined;
  },
>(
  project: P,
): P =>
  project.workspaceSettings === undefined
    ? project
    : {
        ...project,
        workspaceSettings: { ...project.workspaceSettings, goal: "", instructions: "" },
      };

/** What a chat's agent is told in place of a project's context. */
export const CHAT_CONTEXT_ROLE =
  "This is a chat without a project. Nothing in it is shared with other chats: there is no project goal, instructions, memory or knowledge, and its folder is its own. Do not save project memory here. If the user wants this work to share context, they can move the chat into a project (Move to project… keeps the conversation and folder); lasting facts about the user belong with their personal assistant.";

/** Why a chat cannot write project memory. */
export const CHAT_MEMORY_REFUSAL =
  "This chat has no project, so it has no project memory: nothing written here would be private to it. Keep notes in the chat's own folder, or ask the user to move the chat into a project with Move to project….";
