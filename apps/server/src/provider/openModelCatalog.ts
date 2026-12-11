/**
 * Lists an open-model vendor's models with the key the person typed, on this
 * machine, for the Add open model dialog (increment 1775).
 *
 * Keyed vendors are always asked at their own host, so a key never goes to an
 * address the client chose. Local runtimes are asked at the address the
 * person typed, else the preset's default. Every failure becomes a result:
 * a refused key gives `keyStatus: "invalid"` with the bundled list, anything
 * else gives the bundled list with a message. The key never appears in a
 * message, a log or the result.
 *
 * @module provider/openModelCatalog
 */
import type {
  OpenModelKeyStatus,
  OpenModelListEntry,
  OpenModelListInput,
  OpenModelListResult,
} from "@specweave-studio/contracts";
import {
  type OpenModelPreset,
  openModelPresetById,
} from "@specweave-studio/shared/openModelPresets";

const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_ID_LENGTH = 256;
const MAX_NAME_LENGTH = 256;
const MAX_MESSAGE_LENGTH = 1_024;

const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
const OPENROUTER_KEY_URL = "https://openrouter.ai/api/v1/key";
const DEEPSEEK_MODELS_URL = "https://api.deepseek.com/models";
const KIMI_MODELS_URL = "https://api.moonshot.ai/v1/models";

export interface OpenModelCatalogDeps {
  readonly fetch?: typeof globalThis.fetch;
  readonly timeoutMs?: number;
}

interface Context {
  readonly fetch: typeof globalThis.fetch;
  readonly timeoutMs: number;
}

/** What one request gave: a parsed body, a status the vendor answered with, or no answer. */
type Reply =
  | { readonly kind: "ok"; readonly body: unknown }
  | { readonly kind: "status"; readonly status: number }
  | { readonly kind: "failed"; readonly reason: string };

async function request(context: Context, url: string, key?: string): Promise<Reply> {
  try {
    const response = await context.fetch(url, {
      headers: {
        accept: "application/json",
        ...(key ? { authorization: `Bearer ${key}` } : {}),
      },
      signal: AbortSignal.timeout(context.timeoutMs),
    });
    if (!response.ok) return { kind: "status", status: response.status };
    try {
      return { kind: "ok", body: await response.json() };
    } catch {
      return { kind: "failed", reason: "unreadable reply" };
    }
  } catch (error) {
    // Fixed words only: an error's own text could carry request details.
    const timedOut =
      error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    return { kind: "failed", reason: timedOut ? "timed out" : "no connection" };
  }
}

const refused = (reply: Reply) =>
  reply.kind === "status" && (reply.status === 401 || reply.status === 403);

const reasonOf = (reply: Reply) =>
  reply.kind === "status" ? `HTTP ${reply.status}` : reply.kind === "failed" ? reply.reason : "";

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const listOf = (body: unknown, field: string): ReadonlyArray<Record<string, unknown>> => {
  const items = record(body)?.[field];
  if (!Array.isArray(items)) return [];
  return items.map(record).filter((item): item is Record<string, unknown> => item !== undefined);
};

const positiveNumber = (value: unknown): number | undefined => {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

/** OpenRouter prices are USD per token as strings; free is "0", variable is "-1". */
const perMillion = (value: unknown): number | undefined => {
  if (typeof value === "string" && value.trim() === "") return undefined;
  const parsed = typeof value === "string" ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isFinite(parsed) || parsed < 0) return undefined;
  return Number((parsed * 1_000_000).toPrecision(4));
};

function entry(fields: {
  readonly id: unknown;
  readonly name?: unknown;
  readonly contextLength?: unknown;
  readonly inputPricePerMillion?: number | undefined;
  readonly outputPricePerMillion?: number | undefined;
}): OpenModelListEntry | undefined {
  const id = typeof fields.id === "string" ? fields.id.trim() : "";
  if (id.length === 0 || id.length > MAX_ID_LENGTH) return undefined;
  const name =
    typeof fields.name === "string" ? fields.name.trim().slice(0, MAX_NAME_LENGTH) : undefined;
  const contextLength = positiveNumber(fields.contextLength);
  return {
    id,
    ...(name ? { name } : {}),
    ...(contextLength !== undefined ? { contextLength } : {}),
    ...(fields.inputPricePerMillion !== undefined
      ? { inputPricePerMillion: fields.inputPricePerMillion }
      : {}),
    ...(fields.outputPricePerMillion !== undefined
      ? { outputPricePerMillion: fields.outputPricePerMillion }
      : {}),
  };
}

const defined = <T>(value: T | undefined): value is T => value !== undefined;

function parseOpenRouter(body: unknown): ReadonlyArray<OpenModelListEntry> {
  return listOf(body, "data")
    .filter((model) => {
      // A missing field keeps the model, so a change in OpenRouter's shape cannot empty the list.
      const outputs = record(model.architecture)?.output_modalities;
      if (Array.isArray(outputs) && !outputs.includes("text")) return false;
      const parameters = model.supported_parameters;
      return !Array.isArray(parameters) || parameters.includes("tools");
    })
    .map((model) => {
      const pricing = record(model.pricing);
      return entry({
        id: model.id,
        name: model.name,
        contextLength: model.context_length,
        inputPricePerMillion: perMillion(pricing?.prompt),
        outputPricePerMillion: perMillion(pricing?.completion),
      });
    })
    .filter(defined);
}

const parseDeepSeek = (body: unknown) =>
  listOf(body, "data")
    .map((model) => entry({ id: model.id, name: model.name, contextLength: model.context_window }))
    .filter(defined);

const parseKimi = (body: unknown) =>
  listOf(body, "data")
    .map((model) => entry({ id: model.id, contextLength: model.context_length }))
    .filter(defined);

const parseOllama = (body: unknown) =>
  listOf(body, "models")
    .map((model) => entry({ id: model.name, name: model.name }))
    .filter(defined);

const parseLmStudioV0 = (body: unknown) =>
  listOf(body, "data")
    .filter((model) => model.type !== "embeddings")
    .map((model) => entry({ id: model.id, contextLength: model.max_context_length }))
    .filter(defined);

const parseOpenAiList = (body: unknown) =>
  listOf(body, "data")
    .map((model) => entry({ id: model.id }))
    .filter(defined);

/** The vendor's suggested models first, in their order, then the rest by name. */
function sortForPreset(
  preset: OpenModelPreset,
  models: ReadonlyArray<OpenModelListEntry>,
): ReadonlyArray<OpenModelListEntry> {
  const first = [...(preset.preferredModels ?? []), ...(preset.models ? [preset.models.main] : [])];
  const rank = (id: string) => {
    const index = first.indexOf(id);
    return index === -1 ? first.length : index;
  };
  const unique = [...new Map(models.map((model) => [model.id, model])).values()];
  return unique.toSorted(
    (left, right) =>
      rank(left.id) - rank(right.id) ||
      (left.name ?? left.id).localeCompare(right.name ?? right.id),
  );
}

const bundledModels = (preset: OpenModelPreset): ReadonlyArray<OpenModelListEntry> =>
  (preset.knownModels ?? []).map((known) => ({
    id: known.id,
    name: known.name,
    ...(known.contextLength !== undefined ? { contextLength: known.contextLength } : {}),
  }));

function bundled(
  preset: OpenModelPreset,
  keyStatus: OpenModelKeyStatus,
  message?: string,
): OpenModelListResult {
  return {
    source: "bundled",
    keyStatus,
    ...(message ? { message } : {}),
    models: bundledModels(preset),
  };
}

/** A live list, or the bundled one when the vendor's reply held no model Persi could read. */
function live(
  preset: OpenModelPreset,
  keyStatus: OpenModelKeyStatus,
  models: ReadonlyArray<OpenModelListEntry>,
): OpenModelListResult {
  return models.length > 0
    ? { source: "live", keyStatus, models: sortForPreset(preset, models) }
    : bundled(
        preset,
        keyStatus,
        `${preset.label}'s model list came back empty. Showing the models Persi knows.`,
      );
}

/** The bundled result for a reply that gave no list. */
function fallback(preset: OpenModelPreset, reply: Reply): OpenModelListResult {
  return refused(reply)
    ? bundled(preset, "invalid", `${preset.label} refused this key.`)
    : bundled(
        preset,
        "unverified",
        `Could not load ${preset.label}'s model list (${reasonOf(reply)}). Showing the models Persi knows.`,
      );
}

async function listOpenRouter(
  context: Context,
  preset: OpenModelPreset,
  key: string,
): Promise<OpenModelListResult> {
  const [models, keyCheck] = await Promise.all([
    request(context, OPENROUTER_MODELS_URL, key || undefined),
    key ? request(context, OPENROUTER_KEY_URL, key) : Promise.resolve(undefined),
  ]);
  if (keyCheck !== undefined && refused(keyCheck)) return fallback(preset, keyCheck);
  const keyStatus: OpenModelKeyStatus = keyCheck?.kind === "ok" ? "valid" : "unverified";
  // The list is public, so only the key check can say the key was refused.
  if (models.kind !== "ok") {
    const result = refused(models)
      ? bundled(
          preset,
          keyStatus,
          `Could not load ${preset.label}'s model list. Showing the models Persi knows.`,
        )
      : fallback(preset, models);
    return { ...result, keyStatus };
  }
  return live(preset, keyStatus, parseOpenRouter(models.body));
}

async function listKeyed(
  context: Context,
  preset: OpenModelPreset,
  key: string,
  url: string,
  parse: (body: unknown) => ReadonlyArray<OpenModelListEntry>,
): Promise<OpenModelListResult> {
  if (!key) return bundled(preset, "unverified");
  const reply = await request(context, url, key);
  if (reply.kind !== "ok") return fallback(preset, reply);
  return live(preset, "valid", parse(reply.body));
}

/** `http://host:port` from what the person typed: a scheme added, `/v1` and trailing slashes dropped. */
function localBase(preset: OpenModelPreset, typed: string | undefined): string {
  const trimmed = (typed?.trim() || preset.baseUrl).replace(/\/+$/, "").replace(/\/v1$/, "");
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
}

async function listLocal(
  context: Context,
  preset: OpenModelPreset,
  typedBaseUrl: string | undefined,
): Promise<OpenModelListResult> {
  const base = localBase(preset, typedBaseUrl);
  let models: ReadonlyArray<OpenModelListEntry> | undefined;
  if (preset.id === "ollama") {
    const reply = await request(context, `${base}/api/tags`);
    if (reply.kind === "ok") models = parseOllama(reply.body);
  } else {
    const v0 = await request(context, `${base}/api/v0/models`);
    if (v0.kind === "ok") models = parseLmStudioV0(v0.body);
    else {
      const v1 = await request(context, `${base}/v1/models`);
      if (v1.kind === "ok") models = parseOpenAiList(v1.body);
    }
  }
  return models === undefined
    ? {
        source: "bundled",
        keyStatus: "unverified",
        message: `${preset.label} did not answer at ${base}. Start it, or type a model ID.`,
        models: [],
      }
    : { source: "live", keyStatus: "unverified", models };
}

/** Cuts the message to the contract's length and removes the key if it ever got in. */
function safeResult(result: OpenModelListResult, key: string): OpenModelListResult {
  if (result.message === undefined) return result;
  const scrubbed = key ? result.message.split(key).join("[key]") : result.message;
  return { ...result, message: scrubbed.slice(0, MAX_MESSAGE_LENGTH) };
}

async function listFor(
  context: Context,
  preset: OpenModelPreset,
  input: OpenModelListInput,
  key: string,
): Promise<OpenModelListResult> {
  switch (preset.id) {
    case "openrouter":
      return listOpenRouter(context, preset, key);
    case "deepseek":
      return listKeyed(context, preset, key, DEEPSEEK_MODELS_URL, parseDeepSeek);
    case "kimi":
      return listKeyed(context, preset, key, KIMI_MODELS_URL, parseKimi);
    case "zai":
      // Z.ai publishes no model list, and Coding Plan keys differ from its API keys (D-02).
      return bundled(
        preset,
        "unverified",
        "Z.ai does not publish a model list, so these are the models Persi knows.",
      );
    case "ollama":
    case "lmstudio":
      return listLocal(context, preset, input.baseUrl);
  }
}

/** Lists a preset's models for the Add open model dialog. Never throws. */
export async function listOpenModels(
  input: OpenModelListInput,
  deps: OpenModelCatalogDeps = {},
): Promise<OpenModelListResult> {
  const key = input.key?.trim() ?? "";
  const preset = openModelPresetById(input.presetId);
  if (preset === undefined) {
    return {
      source: "bundled",
      keyStatus: "unverified",
      message: "Persi does not know this open-model vendor.",
      models: [],
    };
  }
  const context: Context = {
    fetch: deps.fetch ?? globalThis.fetch,
    timeoutMs: deps.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  };
  try {
    return safeResult(await listFor(context, preset, input, key), key);
  } catch {
    return bundled(preset, "unverified", `Could not load ${preset.label}'s model list.`);
  }
}
