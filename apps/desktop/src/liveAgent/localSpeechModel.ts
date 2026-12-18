// @effect-diagnostics nodeBuiltinImport:off -- Called from the session, outside any Effect fiber.
/**
 * Where the local speech model lives for Persi Jarvis, resolved in the desktop's main process.
 *
 * The server downloads it to `<baseDir>/voice/parakeet-tdt-0.6b-v3-int8` (`SpeechModelService`),
 * where `baseDir` is the home of the server this app talks to. The helper gets that folder in
 * `hello`; when it cannot load the files, this app leaves a `load-failed` marker there, and the
 * server reads it on the next status to show the model's own error in Settings.
 *
 * The folder and marker names repeat `apps/server/src/speechModel/speechModelDownload.ts`
 * (`PARAKEET_V3_FOLDER`, `SPEECH_MODEL_LOAD_FAILED_MARKER`): the desktop cannot import server code.
 */
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

export const LOCAL_SPEECH_MODEL_FOLDER = "parakeet-tdt-0.6b-v3-int8";
export const LOCAL_SPEECH_LOAD_FAILED_MARKER = "load-failed";

/** The model folder under a server home. Absolute, as `hello` requires. */
export function localSpeechModelFolder(baseDir: string): string {
  return NodePath.resolve(baseDir, "voice", LOCAL_SPEECH_MODEL_FOLDER);
}

/**
 * Leaves the `load-failed` marker in the model folder. Never creates the folder (a missing model
 * has nothing to report) and never throws: a session must not end over a note for Settings.
 */
export async function markLocalSpeechLoadFailed(folder: string): Promise<boolean> {
  try {
    if (!(await NodeFSP.stat(folder)).isDirectory()) return false;
    await NodeFSP.writeFile(NodePath.join(folder, LOCAL_SPEECH_LOAD_FAILED_MARKER), "", {
      mode: 0o600,
    });
    return true;
  } catch {
    return false;
  }
}
