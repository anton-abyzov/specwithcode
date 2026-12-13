import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerConfig } from "../config.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { UsageLimitHistory } from "./UsageLimitHistory.ts";
import { UsageService } from "./UsageService.ts";
import { make } from "./UsageMachineReport.ts";

import {
  CLAUDE_SESSION_OWNERS_FILE,
  decodeSessionOwnersFile,
  emptySessionOwnerState,
  encodeSessionOwnersFile,
  learnOwnersFromVotes,
  learnSignedInOwner,
  observeSignedInOwner,
  ownerAccountOf,
  ownerHash,
  parseSessionOwner,
  signedInOwnerOf,
} from "./claudeSessionOwners.ts";

const A = "claudeAgent:a@example.com";
const B = "claudeAgent:b@example.com";
const UUID = "11111111-2222-3333-4444-555555555555";

const ownerLine = (sessionId: string, accountUuid = UUID) =>
  JSON.stringify({ type: "session-owner", accountUuid, organizationUuid: "org", sessionId });

describe("parseSessionOwner", () => {
  it("reads the owner line at the top of a session file", () => {
    const head = `${ownerLine("s1")}\n{"type":"user","sessionId":"s1"}\n{"type":"assi`;
    expect(parseSessionOwner(head)).toEqual({ sessionId: "s1", owner: ownerHash(UUID) });
  });

  it("finds it a line or two down", () => {
    const head = `{"type":"summary"}\n${ownerLine("s2")}\n`;
    expect(parseSessionOwner(head)?.sessionId).toBe("s2");
  });

  it("says null for a file from an older Claude Code, undefined when the head is cut short", () => {
    expect(parseSessionOwner(`{"type":"user","sessionId":"s"}\n{"type":"x"}\n`)).toBeNull();
    expect(parseSessionOwner(ownerLine("s3").slice(0, 40))).toBeUndefined();
    expect(parseSessionOwner("")).toBeUndefined();
  });

  it("never keeps the account id itself", () => {
    const parsed = parseSessionOwner(`${ownerLine("s1")}\n`);
    expect(parsed?.owner).not.toContain(UUID);
    expect(parsed?.owner).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("signedInOwnerOf", () => {
  it("reads the signed-in account of .claude.json", () => {
    const raw = JSON.stringify({
      oauthAccount: { accountUuid: UUID, emailAddress: "A@Example.com", planDisplayName: "Max" },
    });
    expect(signedInOwnerOf(raw)).toEqual({ owner: ownerHash(UUID), email: "a@example.com" });
  });

  it("names nobody without a sign-in", () => {
    expect(signedInOwnerOf("{}")).toBeNull();
    expect(signedInOwnerOf("{nope")).toBeNull();
    expect(signedInOwnerOf(JSON.stringify({ oauthAccount: { accountUuid: UUID } }))).toBeNull();
  });
});

describe("learning owners", () => {
  it("ties an owner to the account most of its named requests went to", () => {
    const state = emptySessionOwnerState();
    const votes = new Map([
      [
        "o1",
        new Map([
          [A, 9],
          [B, 1],
        ]),
      ],
      [
        "o2",
        new Map([
          [A, 5],
          [B, 5],
        ]),
      ],
    ]);
    expect(learnOwnersFromVotes(state, votes)).toBe(true);
    expect(ownerAccountOf(state, "o1")).toBe(A);
    // A tie names nobody: never a guess between accounts.
    expect(ownerAccountOf(state, "o2")).toBeNull();
    expect(learnOwnersFromVotes(state, votes)).toBe(false);
  });

  it("lets a sign-in win over sessions, and keeps it", () => {
    const state = emptySessionOwnerState();
    learnOwnersFromVotes(state, new Map([["o1", new Map([[B, 3]])]]));
    expect(learnSignedInOwner(state, "o1", A)).toBe(true);
    expect(learnSignedInOwner(state, "o1", A)).toBe(false);
    learnOwnersFromVotes(state, new Map([["o1", new Map([[B, 30]])]]));
    expect(ownerAccountOf(state, "o1")).toBe(A);
    expect(ownerAccountOf(state, null)).toBeNull();
  });
});

describe("owners file", () => {
  it("round-trips, keeping files with no owner line", () => {
    const state = emptySessionOwnerState();
    state.files.set("/h/projects/p/s1.jsonl", "o1");
    state.files.set("/h/projects/p/s0.jsonl", null);
    learnSignedInOwner(state, "o1", A);
    learnOwnersFromVotes(state, new Map([["o2", new Map([[B, 2]])]]));
    expect(decodeSessionOwnersFile(encodeSessionOwnersFile(state))).toEqual(state);
  });

  it("reads a missing, damaged or newer file as empty", () => {
    expect(decodeSessionOwnersFile("").files.size).toBe(0);
    expect(decodeSessionOwnersFile("{x").owners.size).toBe(0);
    expect(
      decodeSessionOwnersFile(JSON.stringify({ version: 2, files: { a: "o" } })).files.size,
    ).toBe(0);
  });
});

it("remembers a matching sign-in across restarts without any session or report", () => {
  const state = emptySessionOwnerState();
  const account = signedInOwnerOf(
    JSON.stringify({ oauthAccount: { accountUuid: UUID, emailAddress: "a@example.com" } }),
  );
  expect(observeSignedInOwner(state, account, "b@example.com", B)).toBe(false);
  expect(state.owners.size).toBe(0);
  expect(observeSignedInOwner(state, account, "A@example.com", A)).toBe(true);
  const restored = decodeSessionOwnersFile(encodeSessionOwnersFile(state));
  expect(restored.owners.get(ownerHash(UUID))).toEqual({ accountKey: A, source: "signedIn" });
  expect(restored.files.size).toBe(0);
});

it.effect("a registry sighting saves the configured home's owner without a report request", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stateDir = yield* fs.makeTempDirectoryScoped();
    const home = path.join(stateDir, ".claude");
    yield* fs.makeDirectory(home);
    const account = (accountUuid: string) =>
      JSON.stringify({ oauthAccount: { accountUuid, emailAddress: "a@example.com" } });
    yield* fs.writeFileString(path.join(stateDir, ".claude.json"), account("other-owner"));
    yield* fs.writeFileString(path.join(home, ".claude.json"), account(UUID));
    const seen = yield* Deferred.make<void>();
    const registry = {
      getProviders: Effect.succeed([
        {
          instanceId: "claudeAgent",
          driver: "claudeAgent",
          auth: { status: "authenticated", email: "a@example.com" },
        },
      ]),
      // The seed sighting finishes before the registry subscribes for updates.
      streamChanges: Stream.fromEffect(Deferred.succeed(seen, undefined)).pipe(Stream.drain),
    } as unknown as ProviderRegistry["Service"];
    yield* make.pipe(
      Effect.provideService(ServerConfig, { stateDir } as ServerConfig["Service"]),
      Effect.provideService(ProviderRegistry, registry),
      Effect.provideService(ServerSettingsService, {
        getSettings: Effect.succeed({
          providerInstances: {},
          providers: { claudeAgent: { homePath: home } },
        }),
      } as unknown as ServerSettingsService["Service"]),
      Effect.provideService(UsageLimitHistory, {} as UsageLimitHistory["Service"]),
      Effect.provideService(UsageService, {} as UsageService["Service"]),
      Effect.provideService(SqlClient.SqlClient, {} as SqlClient.SqlClient),
    );
    yield* Deferred.await(seen);
    const raw = yield* fs.readFileString(path.join(stateDir, CLAUDE_SESSION_OWNERS_FILE));
    expect([...decodeSessionOwnersFile(raw).owners]).toEqual([
      [ownerHash(UUID), { accountKey: A, source: "signedIn" }],
    ]);
  }).pipe(Effect.provide(NodeServices.layer)),
);
