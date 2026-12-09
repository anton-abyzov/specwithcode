import { EventEmitter } from "node:events";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";

import { makeKeychainToken } from "./keychainToken.ts";

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn,
}));

it("survives a security process that exits before accepting input", async () => {
  const stdinModes: string[] = [];
  spawn.mockImplementation((_command, _args, { stdio }) => {
    stdinModes.push(stdio[0]);
    const pipe = new EventEmitter();
    const stdin =
      stdio[0] === "pipe"
        ? Object.assign(pipe, {
            end() {
              queueMicrotask(() =>
                pipe.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" })),
              );
            },
          })
        : null;
    const child = Object.assign(new EventEmitter(), { stdin, stdout: null });
    setImmediate(() => child.emit("close", 44));
    return child;
  });
  const keychain = makeKeychainToken("test-account", "darwin");
  expect(await Effect.runPromise(keychain.get)).toBeNull();
  expect(await Effect.runPromise(keychain.clear)).toBe(true);
  expect(await Effect.runPromise(keychain.set("x".repeat(64)))).toBe(false);
  expect(stdinModes).toEqual(["ignore", "ignore", "pipe", "ignore"]);
});
