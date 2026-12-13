// @effect-diagnostics nodeBuiltinImport:off -- the relay's tools are plain async code; node:path matches the guard's path operations.
/**
 * Which host files `chrome_upload` may hand to a page. The page can read them
 * back, so the app's credential stores (and folders, which could hold them)
 * are refused, whatever rules the agent runs under. The same check as
 * `preview_upload` in ServerBrowser.
 */
import * as NodePath from "node:path";

import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";

import {
  type AgentProtectedPaths,
  makeAgentPathGuard,
  resolveAgentPath,
} from "../provider/AgentProtectedPaths.ts";

/**
 * The link-resolved paths to read, in the order given, or why the upload is
 * refused. Reading the resolved paths keeps a link retargeted after the check
 * from changing what is read.
 */
export type UploadPathCheck = (
  paths: ReadonlyArray<string>,
) => Promise<{ readonly paths: ReadonlyArray<string> } | { readonly refusal: string }>;

/** A check for `paths`; `run` carries the server's context, or runs plain in tests. */
export function makeUploadPathCheck(
  fileSystem: FileSystem.FileSystem,
  protectedPaths: AgentProtectedPaths,
  run: <A>(effect: Effect.Effect<A>) => Promise<A> = Effect.runPromise,
): UploadPathCheck {
  const guard = makeAgentPathGuard(fileSystem, NodePath, protectedPaths);
  const check = Effect.fn("BrowserExtension.checkUpload")(function* (paths: ReadonlyArray<string>) {
    const resolved: Array<string> = [];
    for (const path of paths) {
      const real = yield* resolveAgentPath(fileSystem, NodePath, path);
      // A folder could hold a store; agents have no need to upload one whole.
      const info = yield* fileSystem.stat(real).pipe(Effect.option);
      if (info._tag === "Some" && info.value.type === "Directory")
        return { refusal: `${path} is a folder; upload the files themselves.` } as const;
      resolved.push(real);
    }
    const exposing = yield* guard.firstExposing([...paths, ...resolved]);
    if (exposing === undefined) return { paths: resolved } as const;
    const named = paths[resolved.indexOf(exposing)] ?? exposing;
    return {
      refusal: `${named} is in the app's credential store and cannot be uploaded.`,
    } as const;
  });
  return (paths) => run(check(paths));
}
