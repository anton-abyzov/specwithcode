// @effect-diagnostics nodeBuiltinImport:off globalRandom:off - Exclusive, no-follow creation and hard links, which effect/FileSystem cannot express.
/**
 * The `persi` command beside an existing launcher of ours. The launchers install.sh and the fleet
 * installer write pass the name they run as (STUDIO_CLI_NAME from `$0`), so the very same bytes
 * under the name `persi` answer as persi. Creation is best effort and never replaces anything:
 * whatever already holds the name (another program's persi, a link, a folder) stays as it is.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

export const PERSI_CLI_NAME = "persi";

/** Only the launcher format that passes its own name answers as persi; the older two do not. */
export const passesItsOwnName = (text: string): boolean =>
  text.includes(' "STUDIO_CLI_NAME=${0##*/}" ');

/**
 * Creates `persi` in the launcher's folder holding `text` in `mode`, only while nothing is at that
 * name. The text goes to a fresh private name first, then a hard link puts it at `persi`; a link
 * never replaces an existing entry and never follows one. Returns the new path, or undefined when
 * nothing was created (the name is taken, or the folder cannot be written).
 */
export const createPersiBeside = async (
  launcher: string,
  text: string,
  mode: number,
): Promise<string | undefined> => {
  const directory = NodePath.dirname(launcher);
  const persi = NodePath.join(directory, PERSI_CLI_NAME);
  if (NodePath.basename(launcher) === PERSI_CLI_NAME || !passesItsOwnName(text)) return undefined;
  const taken = await NodeFSP.lstat(persi).then(
    () => true,
    (error: NodeJS.ErrnoException) => error.code !== "ENOENT",
  );
  if (taken) return undefined;
  const temporary = NodePath.join(directory, `.persi.create-${NodeCrypto.randomUUID()}`);
  const handle = await NodeFSP.open(
    temporary,
    NodeFS.constants.O_WRONLY |
      NodeFS.constants.O_CREAT |
      NodeFS.constants.O_EXCL |
      NodeFS.constants.O_NOFOLLOW,
    0o600,
  ).catch(() => undefined);
  if (handle === undefined) return undefined;
  let created: NodeFS.Stats | undefined;
  try {
    created = await handle.stat();
    await handle.writeFile(text);
    await handle.chmod(mode & 0o777);
    await handle.sync();
    await handle.close();
    await NodeFSP.link(temporary, persi);
    return persi;
  } catch {
    return undefined;
  } finally {
    await handle.close().catch(() => undefined);
    if (created !== undefined) {
      const left = await NodeFSP.lstat(temporary).catch(() => undefined);
      if (left !== undefined && left.dev === created.dev && left.ino === created.ino) {
        await NodeFSP.unlink(temporary).catch(() => undefined);
      }
    }
  }
};
