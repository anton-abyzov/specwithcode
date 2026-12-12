// @effect-diagnostics nodeBuiltinImport:off - the test seeds a real profile tree on disk.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, describe, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { HostProcessEnvironment, HostProcessPlatform } from "@specweave-studio/shared/hostProcess";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  UsageDay,
  type UsageSummaryInput,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerConfig from "../config.ts";
import { resolveAntigravityInstanceDirectories } from "../provider/antigravityAuthSupport.ts";
import { CursorAccess } from "../provider/cursorDesktopToken.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as UsageService from "./UsageService.ts";

const WINDOW: UsageSummaryInput = {
  timeZone: "UTC",
  sinceDay: UsageDay.make("2026-07-31"),
  untilDay: UsageDay.make("2026-08-02"),
};

describe("UsageService Antigravity roots", () => {
  it.live("reads both launchers' data folders in an Antigravity instance profile", () =>
    Effect.gen(function* () {
      const home = yield* Effect.promise(() =>
        NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "usage-service-antigravity-")),
      );
      yield* Effect.addFinalizer(() =>
        Effect.promise(() => NodeFSP.rm(home, { recursive: true, force: true })),
      );
      const instanceId = ProviderInstanceId.make("antigravity-work");
      const layer = ServerConfig.layerTest(process.cwd(), {
        prefix: "usage-service-antigravity-cli-test",
      }).pipe(
        Layer.provideMerge(NodeServices.layer),
        // Never the real Keychain or Cursor's servers.
        Layer.provideMerge(
          Layer.succeed(CursorAccess, {
            keychainToken: async () => null,
            desktopSignIn: () => null,
            fetch: async () => new Response("unauthorized", { status: 401 }),
          }),
        ),
        Layer.provideMerge(Layer.succeed(HostProcessPlatform, "linux")),
        Layer.provideMerge(
          ServerSettings.layerTest({
            providers: {
              claudeAgent: { homePath: NodePath.join(home, "claude") },
              codex: { homePath: NodePath.join(home, "codex") },
            },
            providerInstances: {
              [instanceId]: { driver: ProviderDriverKind.make("antigravity") },
            },
          }),
        ),
        Layer.provideMerge(
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(HttpClientResponse.fromWeb(request, Response.json({}))),
            ),
          ),
        ),
        Layer.provideMerge(
          Layer.succeed(HostProcessEnvironment, {
            HOME: home,
            GROK_HOME: NodePath.join(home, "grok"),
            OPENCODE_DATA_DIR: NodePath.join(home, "opencode"),
            ANTIGRAVITY_DATA_DIR: NodePath.join(home, "antigravity"),
            XDG_CONFIG_HOME: NodePath.join(home, "config"),
            APPDATA: NodePath.join(home, "config"),
          }),
        ),
      );
      yield* Effect.gen(function* () {
        const { stateDir } = yield* ServerConfig.ServerConfig;
        const { profile } = yield* resolveAntigravityInstanceDirectories(stateDir, instanceId);
        const cliConversations = NodePath.join(profile, "antigravity-cli", "conversations");
        yield* Effect.promise(() => NodeFSP.mkdir(cliConversations, { recursive: true }));
        const service = yield* UsageService.make;
        const summary = yield* service.readSummary(WINDOW);
        const homes = summary.sources
          .filter((source) => source.fingerprint.provider === "antigravity")
          .map((source) => source.fingerprint.resolvedHomePath);
        assert.include(homes, yield* Effect.promise(() => NodeFSP.realpath(cliConversations)));
        assert.include(homes, NodePath.join(profile, "antigravity-acp"));
      }).pipe(Effect.provide(layer));
    }).pipe(Effect.scoped),
  );
});
