import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId, ProviderSessionId, ThreadId } from "@specweave-studio/contracts";
import { HostProcessEnvironment } from "@specweave-studio/shared/hostProcess";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";
import * as AcpRegistrySupport from "../../provider/acp/AcpRegistrySupport.ts";
import * as ProviderEventLoggers from "../../provider/ProviderEventLoggers.ts";
import * as IdAllocator from "../IdAllocator.ts";
import { ProviderAdapterV2RuntimePolicy } from "../ProviderAdapter.ts";
import { AcpRegistryAdapterV2Driver } from "./AcpRegistryAdapterV2.ts";

const decodeSettings = Schema.decodeUnknownEffect(AcpRegistryAdapterV2Driver.configSchema);

/** The environment the adapter hands the catalog when it starts an agent. */
const environmentAtResolve = (config: Record<string, unknown>) =>
  Effect.gen(function* () {
    const seen: Array<NodeJS.ProcessEnv | undefined> = [];
    const catalog = Layer.succeed(AcpRegistrySupport.AcpRegistryCatalog, {
      resolve: (_settings: unknown, _cwd: unknown, environment?: NodeJS.ProcessEnv) => {
        seen.push(environment);
        return Effect.fail(
          new AcpRegistrySupport.AcpRegistryError({
            reason: "agent_not_configured",
            detail: "fixture stops here",
          }),
        );
      },
    } as unknown as AcpRegistrySupport.AcpRegistryCatalog["Service"]);
    const instanceId = ProviderInstanceId.make("acp-copilot-skill-dirs");
    const adapter = yield* AcpRegistryAdapterV2Driver.create({
      instanceId,
      displayName: undefined,
      enabled: true,
      environment: [{ name: "COPILOT_HOME", value: "/srv/copilot-work", sensitive: false }],
      config: yield* decodeSettings(config),
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          catalog,
          Layer.succeed(
            ProviderEventLoggers.ProviderEventLoggers,
            ProviderEventLoggers.NoOpProviderEventLoggers,
          ),
        ),
      ),
      Effect.provideService(HostProcessEnvironment, { HOME: "/home/tester", PATH: "/bin" }),
    );
    yield* Effect.exit(
      adapter.openSession({
        threadId: ThreadId.make("thread-acp-copilot-skill-dirs"),
        providerSessionId: ProviderSessionId.make("provider-session-acp-copilot-skill-dirs"),
        modelSelection: { instanceId, model: "default" },
        runtimePolicy: ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd: process.cwd(),
        }),
      }),
    );
    return seen;
  });

const layerTest = Layer.mergeAll(
  NodeServices.layer,
  IdAllocator.layer,
  ServerConfig.layerTest(process.cwd(), { prefix: "studio-acp-copilot-skill-dirs-" }).pipe(
    Layer.provide(NodeServices.layer),
  ),
);

describe("AcpRegistryAdapterV2Driver and Copilot personal skills", () => {
  it.effect("starts a Copilot instance with its own home with the personal skill folders", () =>
    Effect.gen(function* () {
      const personal = "/home/tester/.agents/skills,/home/tester/.copilot/skills";
      const registry = yield* environmentAtResolve({
        source: "registry",
        agentId: "github-copilot-cli",
      });
      assert.lengthOf(registry, 1);
      assert.strictEqual(registry[0]?.COPILOT_SKILLS_DIRS, personal);
      assert.strictEqual(registry[0]?.COPILOT_HOME, "/srv/copilot-work");

      const local = yield* environmentAtResolve({
        source: "local",
        agentId: "github-copilot-cli",
        commandPath: "/usr/local/bin/copilot",
      });
      assert.strictEqual(local[0]?.COPILOT_SKILLS_DIRS, personal);

      const other = yield* environmentAtResolve({ source: "registry", agentId: "fixture-agent" });
      assert.isUndefined(other[0]?.COPILOT_SKILLS_DIRS);
    }).pipe(Effect.provide(layerTest), Effect.scoped),
  );
});
