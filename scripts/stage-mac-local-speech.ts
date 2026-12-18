// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - a plain Node command, run before any build.
/**
 * Stages the pinned sherpa-onnx static library for Persi Jarvis local speech in
 * apps/desktop/build/sherpa-onnx (git-ignored), where development builds of
 * persi-live-control and `native/live-control/tests/check.sh localspeech` read it.
 *
 *   node scripts/stage-mac-local-speech.ts
 *
 * Downloads from GitHub once, checks both SHA-256 pins and skips the download when the
 * folder already holds the current pins. Only Apple silicon Macs link it.
 */
import * as NodePath from "node:path";

import { MAC_LOCAL_SPEECH_STAGE_DIRECTORY } from "./lib/mac-live-control.ts";
import { stageMacLocalSpeech } from "./lib/mac-local-speech.ts";

const root = NodePath.dirname(import.meta.dirname);
try {
  const result = await stageMacLocalSpeech({
    destination: NodePath.join(root, MAC_LOCAL_SPEECH_STAGE_DIRECTORY),
    log: (line) => console.log(line),
  });
  console.log(`Header: ${result.header}`);
  console.log(
    `Libraries: ${String(result.libraries.length)} in ${NodePath.dirname(result.libraries[0]!)}`,
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
