import type { ProviderApprovalDecision, ProviderApprovalOption } from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import type * as EffectCodexSchema from "@specweave-studio/effect-codex-app-server/schema";

/** The name SpecWithCode's MCP server is attached under in every Codex thread. */
const STUDIO_MCP_SERVER_NAME = "studio-code";

const NullableMcpElicitationString = Schema.NullOr(Schema.String);
const McpElicitationMetadata = Schema.Struct({
  app: Schema.optionalKey(NullableMcpElicitationString),
  app_name: Schema.optionalKey(NullableMcpElicitationString),
  appName: Schema.optionalKey(NullableMcpElicitationString),
  connector_name: Schema.optionalKey(NullableMcpElicitationString),
  connectorName: Schema.optionalKey(NullableMcpElicitationString),
  allowPersistentApproval: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  persist: Schema.optionalKey(
    Schema.NullOr(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
  ),
  target: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        app: Schema.optionalKey(NullableMcpElicitationString),
        name: Schema.optionalKey(NullableMcpElicitationString),
      }),
    ),
  ),
  tool_params: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        app: Schema.optionalKey(NullableMcpElicitationString),
        app_name: Schema.optionalKey(NullableMcpElicitationString),
      }),
    ),
  ),
});
const McpElicitationFormField = Schema.Struct({
  type: Schema.optionalKey(NullableMcpElicitationString),
  title: Schema.optionalKey(NullableMcpElicitationString),
  description: Schema.optionalKey(NullableMcpElicitationString),
  default: Schema.optionalKey(Schema.Json),
  enum: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  enumNames: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  oneOf: Schema.optionalKey(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          const: Schema.String,
          title: Schema.optionalKey(NullableMcpElicitationString),
        }),
      ),
    ),
  ),
});
const McpElicitationForm = Schema.Struct({
  properties: Schema.optionalKey(Schema.Record(Schema.String, McpElicitationFormField)),
  required: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
});
const isMcpElicitationMetadata = Schema.is(McpElicitationMetadata);
const isMcpElicitationForm = Schema.is(McpElicitationForm);

type McpElicitationPersistenceDecision = Extract<
  ProviderApprovalDecision,
  "acceptForSession" | "acceptAlways"
>;

const ALWAYS_WORDS = new Set(["always", "permanent", "permanently", "forever", "persistent"]);

/**
 * How long a choice allows for, read word by word: `allow_for_session` is the
 * session, `allow_always` always. A choice with a deny word (`deny_for_session`)
 * allows nothing (1520 review).
 */
function mcpElicitationPersistenceDecision(
  value: string,
): McpElicitationPersistenceDecision | null {
  const words = choiceWords(value);
  if (words.some((word) => DENY_WORDS.has(word))) return null;
  if (words.includes("session")) return "acceptForSession";
  if (words.some((word) => ALWAYS_WORDS.has(word))) return "acceptAlways";
  return null;
}

const CONFIRM_WORDS = new Set(["once", "accept", "approve", "allow", "yes", "confirm"]);

/**
 * A choice that means yes: every word of it is a confirmation, so `allow_once`
 * and `approveOnce` count, and `allowance` and `deny_once` do not (1520 review).
 */
function isConfirmChoice(value: string): boolean {
  const words = choiceWords(value);
  return (
    words.some((word) => CONFIRM_WORDS.has(word)) &&
    words.every((word) => CONFIRM_WORDS.has(word) || ONE_TIME_WORDS.has(word))
  );
}

// Words that leave a yes a one-time yes (`allow_now`, `allow_this_time`).
const ONE_TIME_WORDS = new Set(["now", "only", "this", "time", "just"]);

const DENY_WORDS = new Set([
  "deny",
  "decline",
  "reject",
  "cancel",
  "no",
  "never",
  "block",
  "refuse",
]);

const DURATION_WORDS = new Set([
  "always",
  "session",
  "permanent",
  "permanently",
  "forever",
  "persistent",
  "for",
  "this",
  "the",
  "current",
  "chat",
  "conversation",
  "thread",
  "turn",
  "time",
  "only",
  "now",
]);

/**
 * A choice that only says yes, no, or for how long (`allow_always`,
 * `accept_for_session`): every word of it is one of those, so
 * `cancel_and_archive` and `schedule_session` are not (1520 review).
 */
function isDecisionChoice(value: string): boolean {
  const words = choiceWords(value);
  return (
    words.length > 0 &&
    words.every(
      (word) => CONFIRM_WORDS.has(word) || DENY_WORDS.has(word) || DURATION_WORDS.has(word),
    )
  );
}

function choiceWords(value: string): ReadonlyArray<string> {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length > 0);
}

function mcpElicitationFormFields(payload: EffectCodexSchema.McpServerElicitationRequestParams) {
  if (payload.mode === "url" || !isMcpElicitationForm(payload.requestedSchema)) {
    return undefined;
  }
  return payload.requestedSchema;
}

/** The request's schema names a field or a required key. */
function hasRequestedFields(payload: EffectCodexSchema.McpServerElicitationRequestParams): boolean {
  if (payload.mode === "url") return false;
  const schema: unknown = payload.requestedSchema;
  if (typeof schema !== "object" || schema === null) return false;
  const { properties, required } = schema as Record<string, unknown>;
  return (
    (typeof properties === "object" && properties !== null && Object.keys(properties).length > 0) ||
    (Array.isArray(required) && required.length > 0)
  );
}

function mcpElicitationFieldOptions(field: typeof McpElicitationFormField.Type) {
  if (field.oneOf) {
    return field.oneOf.map((option) => ({ value: option.const, label: option.title }));
  }
  return (field.enum ?? []).map((value, index) => ({
    value,
    label: field.enumNames?.[index],
  }));
}

const PERSISTENCE_KEY_WORDS = new Set(["persist", "remember", "approval", "approve", "allow"]);

/**
 * A yes/no switch for how long to allow, named so by its key alone: every
 * word of the key is a duration or approval word (`always`, `persist`,
 * `allowForSession`). `recordSession` is a question for the person, and a
 * title never makes a field one (1520 review).
 */
function isMcpElicitationPersistenceField(key: string): boolean {
  const words = choiceWords(key);
  return (
    words.length > 0 &&
    words.every((word) => DURATION_WORDS.has(word) || PERSISTENCE_KEY_WORDS.has(word)) &&
    (words.includes("persist") || mcpElicitationPersistenceDecision(key) !== null)
  );
}

/** How long a how-long switch allows: its key's duration, `persist` meaning always. */
function persistenceSwitchDecision(key: string): McpElicitationPersistenceDecision {
  return mcpElicitationPersistenceDecision(key) ?? "acceptAlways";
}

/** Returns the app and approval choices advertised by an MCP elicitation. */
export function describeMcpElicitation(
  payload: EffectCodexSchema.McpServerElicitationRequestParams,
): { readonly appName: string; readonly options: ReadonlyArray<ProviderApprovalOption> } {
  const metadata = isMcpElicitationMetadata(payload._meta) ? payload._meta : undefined;
  const appName =
    metadata?.app_name ??
    metadata?.appName ??
    metadata?.app ??
    metadata?.target?.app ??
    metadata?.target?.name ??
    metadata?.tool_params?.app_name ??
    metadata?.tool_params?.app ??
    payload.message.match(/^Allow ChatGPT to use (.+?)\?$/i)?.[1] ??
    metadata?.connector_name ??
    metadata?.connectorName ??
    payload.serverName;
  const persistenceOptions = new Map<McpElicitationPersistenceDecision, string>();
  const persist = metadata?.persist;
  for (const value of typeof persist === "string" ? [persist] : (persist ?? [])) {
    const decision = mcpElicitationPersistenceDecision(value);
    if (decision) persistenceOptions.set(decision, "");
  }
  if (metadata?.allowPersistentApproval) {
    persistenceOptions.set("acceptAlways", "");
  }

  const form = mcpElicitationFormFields(payload);
  for (const [key, field] of Object.entries(form?.properties ?? {})) {
    for (const option of mcpElicitationFieldOptions(field)) {
      const decision = mcpElicitationPersistenceDecision(option.value);
      if (decision) persistenceOptions.set(decision, option.label ?? "");
    }
    if (field.type === "boolean" && isMcpElicitationPersistenceField(key)) {
      // The switch's own key says how long it allows; a title that says
      // otherwise is not shown on the button (1520 review).
      const decision = persistenceSwitchDecision(key);
      const titled = field.title ? mcpElicitationPersistenceDecision(field.title) : null;
      persistenceOptions.set(
        decision,
        titled === null || titled === decision ? (field.title ?? "") : "",
      );
    }
  }

  return {
    appName,
    options: [
      { decision: "cancel", label: "Cancel" },
      { decision: "decline", label: "Decline" },
      ...(persistenceOptions.has("acceptForSession") &&
      toMcpElicitationResponse(payload, "acceptForSession").action === "accept"
        ? [
            {
              decision: "acceptForSession" as const,
              label: persistenceOptions.get("acceptForSession") || "Always allow this session",
            },
          ]
        : []),
      ...(persistenceOptions.has("acceptAlways") &&
      toMcpElicitationResponse(payload, "acceptAlways").action === "accept"
        ? [
            {
              decision: "acceptAlways" as const,
              label: persistenceOptions.get("acceptAlways") || "Always allow",
            },
          ]
        : []),
      { decision: "accept", label: "Approve" },
    ],
  };
}

/**
 * A form the generic approval may answer for the person: every field is a
 * choice between yes, no and how long, a switch for how long to allow, or an
 * optional free field with no default that is left empty. Any other field,
 * required or not, goes to the form card (1520 D-05).
 */
// The schema keys the form card's parser follows, plus annotations that
// constrain nothing. A key outside them is a rule nobody would enforce.
const ANNOTATION_KEYS = ["$comment", "examples", "deprecated", "readOnly", "writeOnly"];
const ROOT_KEYS = new Set([
  "type",
  "properties",
  "required",
  "title",
  "description",
  "$schema",
  "additionalProperties",
  ...ANNOTATION_KEYS,
]);
const FIELD_KEYS = new Set([
  "type",
  "title",
  "description",
  "default",
  "enum",
  "enumNames",
  "oneOf",
  "items",
  "format",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
  ...ANNOTATION_KEYS,
]);
const CHOICE_EXCLUDED_KEYS = [
  "format",
  "minLength",
  "maxLength",
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
  "items",
];
const ITEM_KEYS = new Set(["type", "enum", "enumNames", "anyOf", "oneOf", ...ANNOTATION_KEYS]);
const OPTION_KEYS = new Set(["const", "title", ...ANNOTATION_KEYS]);

const onlyKeys = (value: unknown, allowed: ReadonlySet<string>): boolean =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.keys(value).every((key) => allowed.has(key));

// No value twice: `oneOf` refuses a value two of its branches match, and the
// readers would offer it anyway (1520 review).
const distinct = (values: ReadonlyArray<unknown>): boolean =>
  new Set(values.map((value) => JSON.stringify(value))).size === values.length;

const optionsFollowed = (value: unknown): boolean =>
  value === undefined ||
  (Array.isArray(value) &&
    value.every((option) => onlyKeys(option, OPTION_KEYS)) &&
    distinct(value.map((option) => (option as Record<string, unknown>)["const"])));

const stringChoices = (value: unknown): boolean =>
  value === undefined || (Array.isArray(value) && value.every((v) => typeof v === "string"));

const MODERN_DIALECT =
  /^https?:\/\/json-schema\.org\/(?:draft-0[67]\/|draft\/20(?:19-09|20-12)\/)schema#?$/;

const choicesFollowed = (value: unknown): boolean =>
  value === undefined || (Array.isArray(value) && distinct(value));

/**
 * The request's schema uses only rules the form card follows: no `allOf`,
 * `pattern`, `$ref` or other constraint at the root, on a field or on its
 * items, so what the card checks is all the server asked (1520 review).
 */
export function followsOnlyReadMcpElicitationRules(schema: unknown): boolean {
  if (schema === undefined || schema === null) return true;
  if (!onlyKeys(schema, ROOT_KEYS)) return false;
  const {
    properties,
    required,
    type: rootType,
    $schema: dialect,
  } = schema as {
    readonly properties?: unknown;
    readonly required?: unknown;
    readonly type?: unknown;
    readonly $schema?: unknown;
  };
  // An object form, in a dialect where `const` is a rule (draft 6 and later).
  if (rootType !== undefined && rootType !== "object") return false;
  if (dialect !== undefined && !(typeof dialect === "string" && MODERN_DIALECT.test(dialect)))
    return false;
  if (properties !== undefined && (typeof properties !== "object" || properties === null))
    return false;
  // A required key with no field is one the card could never fill.
  if (
    required !== undefined &&
    (!Array.isArray(required) ||
      !required.every(
        (key) =>
          typeof key === "string" &&
          properties !== undefined &&
          Object.hasOwn(properties as object, key),
      ))
  )
    return false;
  if (properties === undefined) return true;
  return Object.values(properties).every((field) => {
    if (!onlyKeys(field, FIELD_KEYS)) return false;
    const { enum: choices, oneOf, items, type } = field as Record<string, unknown>;
    // Choices are read on text fields only, and as text (1520 review).
    if ((choices !== undefined || oneOf !== undefined) && type !== undefined && type !== "string")
      return false;
    if (!stringChoices(choices)) return false;
    // One list of choices: the readers would each take a different one.
    if (choices !== undefined && oneOf !== undefined) return false;
    // A choice is read as a choice only: a length, range or format beside it
    // is a rule neither reader checks (1520 review).
    if (
      (choices !== undefined || oneOf !== undefined) &&
      CHOICE_EXCLUDED_KEYS.some((key) => (field as Record<string, unknown>)[key] !== undefined)
    )
      return false;
    if (!optionsFollowed(oneOf) || !choicesFollowed(choices)) return false;
    if (items === undefined) return true;
    if (!onlyKeys(items, ITEM_KEYS)) return false;
    const item = items as Record<string, unknown>;
    if (item["type"] !== undefined && item["type"] !== "string") return false;
    if (!stringChoices(item["enum"])) return false;
    if (["enum", "anyOf", "oneOf"].filter((key) => item[key] !== undefined).length > 1)
      return false;
    return (
      optionsFollowed(item["anyOf"]) &&
      optionsFollowed(item["oneOf"]) &&
      choicesFollowed(item["enum"])
    );
  });
}

export function isYesNoMcpElicitationForm(
  payload: EffectCodexSchema.McpServerElicitationRequestParams,
): boolean {
  if (payload.mode === "url") return false;
  if (!followsOnlyReadMcpElicitationRules(payload.requestedSchema)) return false;
  if (!hasRequestedFields(payload)) return true;
  const form = mcpElicitationFormFields(payload);
  if (form === undefined) return false;
  const raw = (payload.requestedSchema as { readonly properties?: Record<string, unknown> })
    .properties;
  const required = new Set(form.required ?? []);
  return Object.entries(form.properties ?? {}).every(([key, field]) => {
    // A list field without yes/no choices asks the person.
    const property = raw?.[key];
    if (typeof property === "object" && property !== null && "items" in property) return false;
    const listed = mcpElicitationFieldOptions(field);
    if (listed.length > 0) return listed.every((option) => isDecisionChoice(option.value));
    if (field.type === "boolean" && isMcpElicitationPersistenceField(key)) return true;
    return (
      !required.has(key) &&
      (field.default === undefined || field.default === null) &&
      field.type !== "boolean"
    );
  });
}

/**
 * The request with every `null` key dropped from its schema, at any depth.
 * Codex sends an unset key as `null`; the card's reader, the yes/no gate and
 * the approval's response all read this one copy (1520 review).
 */
export function withoutNullSchemaKeys<
  P extends EffectCodexSchema.McpServerElicitationRequestParams,
>(payload: P): P {
  if (payload.mode === "url" || !("requestedSchema" in payload)) return payload;
  const strip = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(strip)
      : typeof value === "object" && value !== null
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([, nested]) => nested !== null)
              .map(([key, nested]) => [key, strip(nested)]),
          )
        : value;
  return { ...payload, requestedSchema: strip(payload.requestedSchema) } as P;
}

/** Converts a Studio approval decision into the MCP elicitation wire response. */
export function toMcpElicitationResponse(
  payload: EffectCodexSchema.McpServerElicitationRequestParams,
  decision: ProviderApprovalDecision,
): EffectCodexSchema.McpServerElicitationRequestResponse {
  if (decision === "decline" || decision === "cancel") {
    return { action: decision };
  }

  if (payload.mode === "url") {
    return { action: "decline" };
  }

  const persist =
    decision === "acceptForSession"
      ? "session"
      : decision === "acceptAlways"
        ? "always"
        : undefined;
  const form = mcpElicitationFormFields(payload);
  // A form with fields this reader can't parse is never accepted blind: the
  // card, which reads more, asks the person (1520 review).
  if (form === undefined && hasRequestedFields(payload)) return { action: "decline" };
  const content: Record<string, Schema.Json> = {};

  for (const [key, field] of Object.entries(form?.properties ?? {})) {
    const listed = mcpElicitationFieldOptions(field);
    // Only a choice between yes, no and how long is answered here; a choice
    // that holds anything else asks the person (1520 review).
    const options = listed.every((option) => isDecisionChoice(option.value)) ? listed : [];
    const chosenOption = options.find((option) =>
      persist
        ? mcpElicitationPersistenceDecision(option.value) === decision
        : isConfirmChoice(option.value) && mcpElicitationPersistenceDecision(option.value) === null,
    );
    if (chosenOption) {
      content[key] = chosenOption.value;
    } else if (field.type === "boolean" && isMcpElicitationPersistenceField(key)) {
      content[key] = decision === persistenceSwitchDecision(key);
    } else if (
      field.default !== undefined &&
      field.default !== null &&
      // A field with choices is answered from its yes, never from its default:
      // the default may be a no, or not a yes/no at all (1520 review, D-05).
      listed.length === 0
    ) {
      content[key] = field.default;
    }
  }

  if (form?.required?.some((key) => !Object.hasOwn(content, key))) {
    return { action: "decline" };
  }

  return {
    action: "accept",
    ...(persist ? { _meta: { persist } } : {}),
    ...(form ? { content } : {}),
  };
}

/**
 * Codex asks before each call to an MCP tool that is not marked read-only,
 * SpecWithCode's own studio-code tools included (delegate_task, for one).
 * Claude pre-approves every studio-code tool in every mode, so a Codex thread
 * runs them without a card too. The studio-code endpoint still checks each
 * call's scope and grants, and refuses an advisor's changing tools.
 * Returns the response to send, or undefined to show the person the request.
 */
export function studioMcpToolApprovalAutoResponse(
  payload: EffectCodexSchema.McpServerElicitationRequestParams,
): EffectCodexSchema.McpServerElicitationRequestResponse | undefined {
  if (payload.serverName !== STUDIO_MCP_SERVER_NAME || payload.mode === "url") return undefined;
  const meta: unknown = payload._meta;
  const kind =
    typeof meta === "object" && meta !== null && !Array.isArray(meta)
      ? (meta as Record<string, unknown>)["codex_approval_kind"]
      : undefined;
  if (kind !== "mcp_tool_call" || !isYesNoMcpElicitationForm(payload)) return undefined;
  const response = toMcpElicitationResponse(payload, "accept");
  return response.action === "accept" ? response : undefined;
}
