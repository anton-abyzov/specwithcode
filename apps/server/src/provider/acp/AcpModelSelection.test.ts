import { describe, expect, it } from "@effect/vitest";
import type { SessionConfigOption } from "@specweave-studio/effect-acp/compat";
import { AcpRequestError } from "@specweave-studio/effect-acp/errors";
import * as Effect from "effect/Effect";
import { applyAcpModelSelection, resetAcpModelSelection } from "./AcpModelSelection.ts";
import type { AcpSessionRuntime, AcpSessionRuntimeStartResult } from "./AcpSessionRuntime.ts";
import { ProviderInstanceId } from "@specweave-studio/contracts";
import * as ProviderAdapter from "../../orchestration-v2/ProviderAdapter.ts";
import {
  innermostCauseMessage,
  makeProviderFailure,
} from "../../orchestration-v2/ProviderFailure.ts";

const instanceId = ProviderInstanceId.make("acpRegistry_copilot");

const modelOption = (values: readonly string[], grouped = false): SessionConfigOption => ({
  id: "model",
  name: "Model",
  category: "model",
  type: "select",
  currentValue: values[0] ?? "auto",
  options: grouped
    ? [
        {
          groupId: "models",
          name: "Models",
          options: values.map((value) => ({ value, name: value })),
        },
      ]
    : values.map((value) => ({ value, name: value })),
});

const started = (agentName = "Copilot"): AcpSessionRuntimeStartResult => ({
  sessionId: "test-session",
  initializeResult: { protocolVersion: 1, agentInfo: { name: agentName, version: "1.0.97" } },
  sessionSetupResult: { sessionId: "test-session" },
  modelConfigId: "model",
});

const selectionRuntime = (options: readonly SessionConfigOption[]) => {
  const calls: Array<{ method: string; model: string }> = [];
  const runtime: Pick<
    AcpSessionRuntime["Service"],
    "getConfigOptions" | "setModel" | "setSessionModel"
  > = {
    getConfigOptions: Effect.succeed(options),
    setModel: (model) =>
      Effect.sync(() => {
        calls.push({ method: "config", model });
      }),
    setSessionModel: (model) =>
      Effect.sync(() => {
        calls.push({ method: "legacy", model });
        return {};
      }),
  };
  return { runtime, calls };
};

describe("ACP model selection", () => {
  for (const grouped of [false, true]) {
    it.effect(
      `forwards the exact custom model with ${grouped ? "grouped" : "flat"} duplicate auto values`,
      () =>
        Effect.gen(function* () {
          const { runtime, calls } = selectionRuntime([modelOption(["auto", "auto"], grouped)]);
          expect(
            yield* applyAcpModelSelection(runtime, started(), "claude-opus-5.5", instanceId),
          ).toBe("claude-opus-5.5");
          expect(calls).toEqual([{ method: "legacy", model: "claude-opus-5.5" }]);
        }),
    );
  }

  for (const { name, agent, values, requested } of [
    { name: "advertised auto", agent: "Copilot", values: ["auto", "auto"], requested: "auto" },
    {
      name: "advertised custom model",
      agent: "Copilot",
      values: ["auto", "claude-opus-5.5"],
      requested: "claude-opus-5.5",
    },
    {
      name: "unadvertised model in a real catalog",
      agent: "Copilot",
      values: ["auto", "other-model"],
      requested: "claude-opus-5.5",
    },
    { name: "empty config catalog", agent: "Copilot", values: [], requested: "claude-opus-5.5" },
    {
      name: "another agent's auto-only catalog",
      agent: "Other Agent",
      values: ["auto"],
      requested: "claude-opus-5.5",
    },
  ]) {
    it.effect(`preserves config selection for ${name}`, () =>
      Effect.gen(function* () {
        const { runtime, calls } = selectionRuntime([modelOption(values)]);
        yield* applyAcpModelSelection(runtime, started(agent), requested, instanceId);
        expect(calls).toEqual([{ method: "config", model: requested }]);
      }),
    );
  }

  it.effect(
    "does not fall back to auto or config when session/set_model rejects the custom ID",
    () =>
      Effect.gen(function* () {
        const { runtime, calls } = selectionRuntime([modelOption(["auto"])]);
        const error = new AcpRequestError({
          method: "session/set_model",
          code: -32602,
          errorMessage: "Model unavailable",
        });
        const result = yield* applyAcpModelSelection(
          {
            ...runtime,
            setSessionModel: (model) =>
              Effect.sync(() => {
                calls.push({ method: "legacy", model });
              }).pipe(Effect.andThen(Effect.fail(error))),
          },
          started(),
          "unavailable-model",
          instanceId,
        ).pipe(Effect.result);
        expect(result).toMatchObject({
          _tag: "Failure",
          failure: { _tag: "AcpRequestError", code: -32602, cause: { cause: error } },
        });
        expect(calls).toEqual([{ method: "legacy", model: "unavailable-model" }]);
      }),
  );

  const refusal = (code = -32602) =>
    new AcpRequestError({
      method: "session/set_model",
      code,
      errorMessage: "Invalid modelId 'claude-opus-5.5': not one of this session's models.",
    });
  const refusing = (options: readonly SessionConfigOption[], error: AcpRequestError) => ({
    ...selectionRuntime(options).runtime,
    setModel: () => Effect.fail(error),
    setSessionModel: () => Effect.fail(error),
  });
  const failureOf = (
    options: readonly SessionConfigOption[],
    error: AcpRequestError,
    session = started(),
  ) =>
    applyAcpModelSelection(refusing(options, error), session, "claude-opus-5.5", instanceId).pipe(
      Effect.flip,
    );

  it.effect("says the account does not offer a model an auto-only session refuses", () =>
    Effect.gen(function* () {
      const error = refusal();
      const failure = yield* failureOf([modelOption(["auto", "auto"])], error);
      expect(failure).toMatchObject({
        _tag: "AcpRequestError",
        code: -32602,
        method: "session/set_model",
        cause: { _tag: "ProviderSetupError", instanceId, cause: error },
      });
      expect(failure.message).toBe(
        "Copilot refused the model 'claude-opus-5.5': it is not offered to the signed-in account. This session offers: auto. Pick one of them, or sign Copilot in to an account whose plan includes 'claude-opus-5.5'. A model added by hand in Settings > Providers is sent as typed and is not checked against the account. Copilot said: Invalid modelId 'claude-opus-5.5': not one of this session's models.",
      );
    }),
  );

  it.effect("reaches the thread's failure message on a session open and on a later turn", () =>
    Effect.gen(function* () {
      const failure = yield* failureOf([modelOption(["auto", "auto"])], refusal());
      const opening = new ProviderAdapter.ProviderAdapterOpenSessionError({
        driver: "acpRegistry" as never,
        providerSessionId: "provider-session:1" as never,
        cause: failure,
      });
      expect(ProviderAdapter.providerSetupFailureDetail(opening)).toBe(failure.message);
      expect(innermostCauseMessage(opening)).toBe(failure.message);
      const setup = ProviderAdapter.providerSetupFailure(opening);
      // Still an ordinary open failure: not a limit, and not an unavailable provider.
      expect(setup?.usageLimit).toBeUndefined();
      expect(setup?.unavailable).toBeUndefined();
      for (const cause of [
        opening,
        new ProviderAdapter.ProviderAdapterTurnStartError({
          driver: "acpRegistry" as never,
          threadId: "thread:1" as never,
          providerThreadId: "provider-thread:1" as never,
          runId: "run:1" as never,
          cause: failure,
        }),
      ]) {
        const built = makeProviderFailure({ cause, class: "provider_error" });
        expect(built.class).toBe("provider_error");
        expect(built.message).toMatch(
          /^Copilot refused the model 'claude-opus-5\.5': it is not offered to the signed-in account\./u,
        );
      }
    }),
  );

  it.effect("explains a refusal through the model option of a real catalog", () =>
    Effect.gen(function* () {
      const values = Array.from({ length: 10 }, (_, index) => `model-${index}`);
      const failure = yield* failureOf([modelOption(values)], refusal());
      expect(failure.message).toContain(
        "This session offers: model-0, model-1, model-2, model-3, model-4, model-5, model-6, model-7 and 2 more.",
      );
    }),
  );

  it.effect("reads the legacy catalog when the session has no model option", () =>
    Effect.gen(function* () {
      const session = started();
      const failure = yield* failureOf([], refusal(), {
        ...session,
        sessionSetupResult: {
          ...session.sessionSetupResult,
          models: {
            currentModelId: "auto",
            availableModels: [{ modelId: "auto", name: "Auto" }],
          },
        },
      });
      expect(failure.message).toContain("This session offers: auto.");
    }),
  );

  it.effect("says so when the session lists nothing", () =>
    Effect.gen(function* () {
      const failure = yield* failureOf([], refusal());
      expect(failure.message).toContain(
        "This session lists no models. Sign Copilot in to an account whose plan includes 'claude-opus-5.5'. A model",
      );
      expect(failure.message).not.toContain("Pick one of them");
    }),
  );

  it.effect("keeps the agent's words when it refuses a model it lists", () =>
    Effect.gen(function* () {
      const error = refusal();
      expect(yield* failureOf([modelOption(["auto", "claude-opus-5.5"])], error)).toBe(error);
    }),
  );

  it.effect("keeps the agent's words for another error code", () =>
    Effect.gen(function* () {
      const error = refusal(-32603);
      expect(yield* failureOf([modelOption(["auto"])], error)).toBe(error);
    }),
  );

  it.effect("resets an auto-only Copilot session after explicit selection of default", () =>
    Effect.gen(function* () {
      const { runtime, calls } = selectionRuntime([modelOption(["auto", "auto"], true)]);
      expect(yield* resetAcpModelSelection(runtime, started())).toBe(true);
      expect(calls).toEqual([{ method: "legacy", model: "auto" }]);
    }),
  );

  for (const { agent, values } of [
    { agent: "Copilot", values: ["auto", "claude-opus-5.5"] },
    { agent: "Copilot", values: [] },
    { agent: "Other Agent", values: ["auto"] },
  ]) {
    it.effect(
      `does not reset ${agent}'s ${JSON.stringify(values)} config through legacy selection`,
      () =>
        Effect.gen(function* () {
          const { runtime, calls } = selectionRuntime([modelOption(values)]);
          expect(yield* resetAcpModelSelection(runtime, started(agent))).toBe(false);
          expect(calls).toEqual([]);
        }),
    );
  }
});
