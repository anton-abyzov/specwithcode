import * as NodeEvents from "node:events";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";
import { vi } from "vite-plus/test";

import { makeKeychainToken } from "./keychainToken.ts";

const { spawn } = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", async (original) => ({
  ...(await original<typeof import("node:child_process")>()),
  spawn,
}));
// The CI host has no login Keychain folder; this test is about the `security` pipe.
vi.mock("../auth/loginKeychain.ts", () => ({ loginKeychainReachable: () => true }));

it.effect("survives a security process that exits before accepting input", () =>
  Effect.gen(function* () {
    const stdinModes: string[] = [];
    spawn.mockImplementation((_command, _args, { stdio }) => {
      stdinModes.push(stdio[0]);
      const pipe = new NodeEvents.EventEmitter();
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
      const child = Object.assign(new NodeEvents.EventEmitter(), { stdin, stdout: null });
      setImmediate(() => child.emit("close", 44));
      return child;
    });
    const keychain = makeKeychainToken("test-account", "darwin");
    expect(yield* keychain.get).toBeNull();
    expect(yield* keychain.clear).toBe(true);
    expect(yield* keychain.set("x".repeat(64))).toBe(false);
    expect(stdinModes).toEqual(["ignore", "ignore", "pipe", "ignore"]);
  }),
);
