import { type ProviderInstanceId, ProviderSetupError } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import type { SessionConfigOption } from "@specweave-studio/effect-acp/compat";
import { type AcpError, AcpRequestError } from "@specweave-studio/effect-acp/errors";
import { collectSessionConfigOptionValues } from "./AcpRuntimeModel.ts";
import type { AcpSessionRuntime, AcpSessionRuntimeStartResult } from "./AcpSessionRuntime.ts";

/**
 * Copilot CLI 1.0.95 omits its model catalog; 1.0.97 can expose only `auto`.
 * Forward custom IDs through its legacy model method in these cases. Acceptance
 * of an ID alone does not establish entitlement or the effective inference model.
 */
const acceptsUnadvertisedSetModel = (started: AcpSessionRuntimeStartResult) =>
  started.initializeResult.agentInfo?.name === "Copilot";

const isAutoOnlyModelConfig = (option: SessionConfigOption) => {
  const values = collectSessionConfigOptionValues(option);
  return values.length > 0 && values.every((value) => value === "auto");
};

const LISTED_MODELS_SHOWN = 8;

/** The models this session lists, from its model option and its legacy catalog. */
const listedSessionModels = (
  started: AcpSessionRuntimeStartResult,
  modelOption: SessionConfigOption | undefined,
): ReadonlyArray<string> => [
  ...new Set([
    ...(modelOption === undefined ? [] : collectSessionConfigOptionValues(modelOption)),
    ...(started.sessionSetupResult.models?.availableModels ?? []).map((model) => model.modelId),
  ]),
];

/**
 * An agent's refusal of a model its session does not list reads as protocol
 * text ("Invalid modelId ..."). The usual cause is a model added by hand that
 * the signed-in account's plan does not include, so say that, with what the
 * session does offer. Any other refusal keeps the agent's own words.
 */
export function unlistedModelRefusal(
  error: AcpError,
  started: AcpSessionRuntimeStartResult,
  modelOption: SessionConfigOption | undefined,
  requestedModel: string,
  instanceId: ProviderInstanceId,
): AcpError {
  if (error._tag !== "AcpRequestError" || error.code !== -32602) return error;
  const listed = listedSessionModels(started, modelOption);
  if (listed.includes(requestedModel)) return error;
  const agent = started.initializeResult.agentInfo?.name?.trim() || "The agent";
  const shown = listed.slice(0, LISTED_MODELS_SHOWN).join(", ");
  const more = listed.length - LISTED_MODELS_SHOWN;
  const signIn = `ign ${agent} in to an account whose plan includes '${requestedModel}'`;
  const offers =
    listed.length === 0
      ? `This session lists no models. S${signIn}.`
      : `This session offers: ${shown}${more > 0 ? ` and ${more} more` : ""}. Pick one of them, or s${signIn}.`;
  const detail = `${agent} refused the model '${requestedModel}': it is not offered to the signed-in account. ${offers} A model added by hand in Settings > Providers is sent as typed and is not checked against the account. ${agent} said: ${error.errorMessage}`;
  return new AcpRequestError({
    code: error.code,
    ...(error.method === undefined ? {} : { method: error.method }),
    errorMessage: detail,
    // Thread failures read a setup error's detail (ProviderFailure.ts); a bare
    // request error would lose this text to the agent's own innermost message.
    cause: new ProviderSetupError({
      instanceId,
      operation: "model-selection",
      detail,
      cause: error,
    }),
  });
}

/** Config options are live; legacy model metadata declares session/set_model support. */
export const applyAcpModelSelection = Effect.fn("applyAcpModelSelection")(function* (
  runtime: Pick<AcpSessionRuntime["Service"], "getConfigOptions" | "setModel" | "setSessionModel">,
  started: AcpSessionRuntimeStartResult,
  requestedModel: string,
  instanceId: ProviderInstanceId,
) {
  const options = yield* runtime.getConfigOptions;
  const modelOption = options.find((option) => option.category === "model");
  const explain = Effect.mapError((error: AcpError) =>
    unlistedModelRefusal(error, started, modelOption, requestedModel, instanceId),
  );
  if (
    modelOption !== undefined &&
    requestedModel !== "auto" &&
    acceptsUnadvertisedSetModel(started) &&
    isAutoOnlyModelConfig(modelOption)
  ) {
    yield* runtime.setSessionModel(requestedModel).pipe(explain);
  } else if (modelOption !== undefined) {
    yield* runtime.setModel(requestedModel).pipe(explain);
  } else if (started.sessionSetupResult.models != null || acceptsUnadvertisedSetModel(started)) {
    // Let the provider validate custom IDs; its catalog need not be exhaustive.
    yield* runtime.setSessionModel(requestedModel).pipe(explain);
  } else {
    return yield* new AcpRequestError({
      method: "session/set_model",
      code: -32601,
      errorMessage: "The ACP agent does not advertise model selection. Select its default model.",
    });
  }
  return requestedModel;
});

/**
 * Leaving a forwarded custom model for the default entry must tell the agent,
 * or the session keeps running, and billing, the custom model. Returns whether
 * a reset was sent.
 */
export const resetAcpModelSelection = Effect.fn("resetAcpModelSelection")(function* (
  runtime: Pick<AcpSessionRuntime["Service"], "getConfigOptions" | "setSessionModel">,
  started: AcpSessionRuntimeStartResult,
) {
  if (started.sessionSetupResult.models != null || !acceptsUnadvertisedSetModel(started)) {
    return false;
  }
  const options = yield* runtime.getConfigOptions;
  const modelOption = options.find((option) => option.category === "model");
  if (modelOption !== undefined && !isAutoOnlyModelConfig(modelOption)) {
    return false;
  }
  yield* runtime.setSessionModel("auto");
  return true;
});
