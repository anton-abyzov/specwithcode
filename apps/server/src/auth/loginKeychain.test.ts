// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import * as Effect from "effect/Effect";

import { makeKeychainToken } from "../cloudEnvironments/keychainToken.ts";
import { makeGoogleKeychainStore } from "../integrations/google/googleKeychainStore.ts";
import { loginKeychainReachable } from "./loginKeychain.ts";

describe("login Keychain reachability (1791)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is reachable on macOS when the home folder has Library/Keychains", () => {
    const seen: Array<string> = [];
    const reachable = loginKeychainReachable({
      platform: "darwin",
      home: "/Users/someone",
      exists: (path) => {
        seen.push(path);
        return true;
      },
    });
    expect(reachable).toBe(true);
    expect(seen).toEqual(["/Users/someone/Library/Keychains"]);
  });

  it("is unreachable off macOS, with no home folder, or when the check throws", () => {
    expect(loginKeychainReachable({ platform: "linux", home: "/home/x", exists: () => true })).toBe(
      false,
    );
    expect(loginKeychainReachable({ platform: "darwin", home: "", exists: () => true })).toBe(
      false,
    );
    expect(
      loginKeychainReachable({
        platform: "darwin",
        home: "/Users/someone",
        exists: () => {
          throw new Error("EACCES");
        },
      }),
    ).toBe(false);
  });

  it("a home folder with Library/Keychains keeps both stores on the Keychain", () => {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-1791-mac-"));
    try {
      NodeFS.mkdirSync(NodePath.join(home, "Library", "Keychains"), { recursive: true });
      vi.stubEnv("HOME", home);
      expect(makeKeychainToken("/state", "darwin").available).toBe(true);
      expect(makeGoogleKeychainStore("/state", "darwin").available).toBe(true);
      // The unsafe-account guards still decide on their own.
      expect(makeKeychainToken('/state"x', "darwin").available).toBe(false);
      expect(makeGoogleKeychainStore('/state"x', "darwin").available).toBe(false);
    } finally {
      NodeFS.rmSync(home, { recursive: true, force: true });
    }
  });

  it("a server whose HOME is a temporary folder gets no Keychain store, so `security` never runs", async () => {
    const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "studio-1791-home-"));
    try {
      vi.stubEnv("HOME", home);
      expect(loginKeychainReachable({ platform: "darwin" })).toBe(false);

      const token = makeKeychainToken(NodePath.join(home, "data"), "darwin");
      expect(token.available).toBe(false);
      expect(await Effect.runPromise(token.set("a".repeat(64)))).toBe(false);
      // Not "missing": a Keychain that cannot be read must never look like a removed key.
      expect(await Effect.runPromise(token.lookup)).toEqual({ type: "unknown" });
      expect(await Effect.runPromise(token.clear)).toBe(false);

      const google = makeGoogleKeychainStore(NodePath.join(home, "data"), "darwin");
      expect(google.available).toBe(false);
      expect(await Effect.runPromise(google.set("google-refresh-token", "value"))).toBe(false);
      expect(await Effect.runPromise(google.get("google-refresh-token"))).toBeNull();
    } finally {
      NodeFS.rmSync(home, { recursive: true, force: true });
    }
  });
});
