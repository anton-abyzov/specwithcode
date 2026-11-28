/**
 * Reads the form an MCP server asks for (`elicitation/create` in form mode,
 * its `requestedSchema`) and checks what the person filled in. The server
 * handler and the web card both use it, so the card draws exactly the fields
 * the server will accept and the server re-checks what the card sends.
 *
 * MCP limits a form to a flat object of primitive fields: strings (with an
 * optional format), numbers and integers, booleans, single-select strings and
 * multi-select string arrays. Anything else is refused as a whole, never shown
 * in part.
 *
 * @module mcpElicitationForm
 */

import { isRfc3339DateTime } from "./mcpElicitationDateTime.ts";

/** A form larger than this, as JSON, is not shown. */
export const MCP_ELICITATION_SCHEMA_MAX_BYTES = 64 * 1024;
/** A form with more fields than this is not shown. */
export const MCP_ELICITATION_MAX_FIELDS = 50;

export type McpElicitationStringFormat = "email" | "uri" | "date" | "date-time";

export interface McpElicitationOption {
  readonly value: string;
  readonly label: string;
}

interface FieldBase {
  readonly key: string;
  readonly title: string;
  readonly description?: string;
  readonly required: boolean;
}

export type McpElicitationField =
  | (FieldBase & {
      readonly kind: "text";
      readonly format?: McpElicitationStringFormat;
      readonly minLength?: number;
      readonly maxLength?: number;
      readonly default?: string;
    })
  | (FieldBase & {
      readonly kind: "number";
      readonly integer: boolean;
      readonly minimum?: number;
      readonly maximum?: number;
      readonly default?: number;
    })
  | (FieldBase & { readonly kind: "boolean"; readonly default?: boolean })
  | (FieldBase & {
      readonly kind: "select";
      readonly options: ReadonlyArray<McpElicitationOption>;
      readonly default?: string;
    })
  | (FieldBase & {
      readonly kind: "multiselect";
      readonly options: ReadonlyArray<McpElicitationOption>;
      readonly minItems?: number;
      readonly maxItems?: number;
      readonly default?: ReadonlyArray<string>;
    });

export type McpElicitationValue = string | number | boolean | ReadonlyArray<string>;
export type McpElicitationContent = Readonly<Record<string, McpElicitationValue>>;

export type McpElicitationFormParse =
  | { readonly ok: true; readonly fields: ReadonlyArray<McpElicitationField> }
  | { readonly ok: false; readonly reason: string };

export type McpElicitationValidation =
  | { readonly ok: true; readonly content: McpElicitationContent }
  | { readonly ok: false; readonly errors: Readonly<Record<string, string>> };

const FORMATS: ReadonlySet<string> = new Set(["email", "uri", "date", "date-time"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const optionalString = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

const optionalCount = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;

const optionalNumber = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** `[{ const, title }]`, the titled form of a choice list. */
function titledOptions(value: unknown): ReadonlyArray<McpElicitationOption> | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const options: McpElicitationOption[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.const !== "string") return null;
    options.push({ value: entry.const, label: optionalString(entry.title) ?? entry.const });
  }
  return options;
}

/** `enum`, labelled by the legacy `enumNames` when it has one name per value. */
function enumOptions(values: unknown, names: unknown): ReadonlyArray<McpElicitationOption> | null {
  if (!Array.isArray(values) || values.length === 0) return null;
  if (!values.every((value) => typeof value === "string")) return null;
  const labels =
    Array.isArray(names) &&
    names.length === values.length &&
    names.every((name) => typeof name === "string")
      ? (names as ReadonlyArray<string>)
      : undefined;
  return (values as ReadonlyArray<string>).map((value, index) => ({
    value,
    label: labels?.[index] ?? value,
  }));
}

function parseField(
  key: string,
  property: unknown,
  required: boolean,
): McpElicitationField | string {
  if (!isRecord(property)) return `Field "${key}" is not an object.`;
  const base: FieldBase = {
    key,
    title: optionalString(property.title) ?? key,
    ...(optionalString(property.description) === undefined
      ? {}
      : { description: property.description as string }),
    required,
  };
  switch (property.type) {
    case "string": {
      const options =
        property.enum !== undefined
          ? enumOptions(property.enum, property.enumNames)
          : property.oneOf !== undefined
            ? titledOptions(property.oneOf)
            : undefined;
      if (options === null) return `Field "${key}" has an unreadable list of choices.`;
      if (options !== undefined) {
        const fallback = typeof property.default === "string" ? property.default : undefined;
        return {
          ...base,
          kind: "select",
          options,
          ...(fallback !== undefined && options.some((option) => option.value === fallback)
            ? { default: fallback }
            : {}),
        };
      }
      if (property.format !== undefined && !FORMATS.has(String(property.format)))
        return `Field "${key}" asks for the unsupported format "${String(property.format)}".`;
      const minLength = optionalCount(property.minLength);
      const maxLength = optionalCount(property.maxLength);
      return {
        ...base,
        kind: "text",
        ...(property.format === undefined
          ? {}
          : { format: property.format as McpElicitationStringFormat }),
        ...(minLength === undefined ? {} : { minLength }),
        ...(maxLength === undefined ? {} : { maxLength }),
        ...(typeof property.default === "string" ? { default: property.default } : {}),
      };
    }
    case "number":
    case "integer": {
      const minimum = optionalNumber(property.minimum);
      const maximum = optionalNumber(property.maximum);
      const fallback = optionalNumber(property.default);
      if (
        [minimum, maximum].some(
          (bound) => bound !== undefined && Math.abs(bound) > Number.MAX_SAFE_INTEGER,
        )
      )
        return `Field "${key}" has a limit too large to check.`;
      return {
        ...base,
        kind: "number",
        integer: property.type === "integer",
        ...(minimum === undefined ? {} : { minimum }),
        ...(maximum === undefined ? {} : { maximum }),
        ...(fallback === undefined ? {} : { default: fallback }),
      };
    }
    case "boolean":
      return {
        ...base,
        kind: "boolean",
        ...(typeof property.default === "boolean" ? { default: property.default } : {}),
      };
    case "array": {
      const items = property.items;
      if (!isRecord(items)) return `Field "${key}" is a list without items.`;
      const options =
        items.enum !== undefined
          ? enumOptions(items.enum, items.enumNames)
          : items.anyOf !== undefined
            ? titledOptions(items.anyOf)
            : items.oneOf !== undefined
              ? titledOptions(items.oneOf)
              : null;
      if (options === null) return `Field "${key}" is a list without fixed choices.`;
      const minItems = optionalCount(property.minItems);
      const maxItems = optionalCount(property.maxItems);
      const values = new Set(options.map((option) => option.value));
      const fallback =
        Array.isArray(property.default) &&
        property.default.every((value) => typeof value === "string" && values.has(value))
          ? (property.default as ReadonlyArray<string>)
          : undefined;
      return {
        ...base,
        kind: "multiselect",
        options,
        ...(minItems === undefined ? {} : { minItems }),
        ...(maxItems === undefined ? {} : { maxItems }),
        ...(fallback === undefined ? {} : { default: fallback }),
      };
    }
    default:
      return `Field "${key}" has the unsupported type "${String(property.type)}".`;
  }
}

/** The fields of a form, or why it cannot be shown. A missing schema is a confirmation. */
export function parseMcpElicitationSchema(schema: unknown): McpElicitationFormParse {
  if (schema === undefined || schema === null) return { ok: true, fields: [] };
  if (!isRecord(schema)) return { ok: false, reason: "The form is not an object." };
  let size: number;
  try {
    size = JSON.stringify(schema).length;
  } catch {
    return { ok: false, reason: "The form cannot be read." };
  }
  if (size > MCP_ELICITATION_SCHEMA_MAX_BYTES)
    return { ok: false, reason: "The form is too large." };
  if (schema.type !== undefined && schema.type !== "object")
    return { ok: false, reason: "The form is not an object." };
  const properties = schema.properties ?? {};
  if (!isRecord(properties)) return { ok: false, reason: "The form's fields cannot be read." };
  const keys = Object.keys(properties);
  if (keys.length > MCP_ELICITATION_MAX_FIELDS)
    return { ok: false, reason: "The form has too many fields." };
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((key): key is string => typeof key === "string")
      : [],
  );
  const fields: McpElicitationField[] = [];
  for (const key of keys) {
    if (key.trim() === "") return { ok: false, reason: "A field has no name." };
    // Names an object treats as its own machinery would be lost or misread.
    if (RESERVED_KEYS.has(key)) return { ok: false, reason: "A field has a reserved name." };
    const field = parseField(key, properties[key], required.has(key));
    if (typeof field === "string") return { ok: false, reason: field };
    fields.push(field);
  }
  return { ok: true, fields };
}

/** What a field starts with: the server's default, or empty. */
export function mcpElicitationInitialValues(
  fields: ReadonlyArray<McpElicitationField>,
): Record<string, McpElicitationValue | undefined> {
  const values: Record<string, McpElicitationValue | undefined> = Object.create(null);
  for (const field of fields) {
    values[field.key] =
      field.kind === "boolean"
        ? (field.default ?? false)
        : field.kind === "multiselect"
          ? (field.default ?? [])
          : field.default;
  }
  return values;
}

const RESERVED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// No dot at either end of a part, and never two in a row (RFC 5322 dot-atom).
const EMAIL =
  /^(?!\.)(?!.*\.\.)[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+(?<!\.)@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
// RFC 3986: unreserved, reserved and percent-encoded characters.
const URI_CHARACTERS = /^(?:[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})+$/;

function significantDigits(text: string): number {
  const mantissa = text.replace(/^[-+]/, "").replace(/e.*$/i, "").replace(".", "");
  return mantissa.replace(/^0+/, "").replace(/0+$/, "").length;
}

function formatError(format: McpElicitationStringFormat, value: string): string | undefined {
  switch (format) {
    case "email": {
      // SMTP limits: 64 characters before the `@`, 254 in all (RFC 5321).
      const local = value.slice(0, value.lastIndexOf("@"));
      return EMAIL.test(value) && local.length <= 64 && value.length <= 254
        ? undefined
        : "Enter an email address.";
    }
    case "uri":
      // Only characters a URI may hold: the parser would quietly escape the
      // rest, so the value sent would not be one (1520 review).
      if (!URI_CHARACTERS.test(value)) return "Enter a full web address.";
      // One `@` at most before the path: user info holds no second one.
      if (
        (value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").split(/[/?#]/, 1)[0] ?? "").split("@")
          .length > 2
      )
        return "Enter a full web address.";
      // One fragment: a second `#` is not a URI character there.
      if (value.split("#").length > 2) return "Enter a full web address.";
      // Brackets belong only around an IPv6 host.
      if (/[[\]]/.test(value.replace(/^[a-z][a-z0-9+.-]*:\/\/\[[0-9a-f:.]+\]/i, "")))
        return "Enter a full web address.";
      try {
        new URL(value);
        return undefined;
      } catch {
        return "Enter a full web address.";
      }
    case "date": {
      const match = DATE.exec(value);
      if (match === null) return "Enter a date as YYYY-MM-DD.";
      const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
      const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
      const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
      return days !== undefined && day >= 1 && day <= days ? undefined : "Enter a real date.";
    }
    case "date-time":
      // RFC 3339 with seconds and a zone, as MCP servers check it (1493).
      return isRfc3339DateTime(value) ? undefined : "Enter a date and time.";
  }
}

function checkField(
  field: McpElicitationField,
  raw: unknown,
): { readonly value?: McpElicitationValue; readonly error?: string } {
  const empty =
    raw === undefined ||
    raw === null ||
    (typeof raw === "string" && raw.trim() === "") ||
    (Array.isArray(raw) && raw.length === 0 && field.kind !== "multiselect");
  if (field.kind === "boolean") {
    if (raw === undefined || raw === null) return field.required ? { error: "Required." } : {};
    return typeof raw === "boolean" ? { value: raw } : { error: "Choose yes or no." };
  }
  if (field.kind === "multiselect") {
    const list = raw === undefined || raw === null ? [] : raw;
    if (!Array.isArray(list) || !list.every((entry) => typeof entry === "string"))
      return { error: "Choose from the list." };
    const allowed = new Set(field.options.map((option) => option.value));
    if (!list.every((entry) => allowed.has(entry))) return { error: "Choose from the list." };
    const unique = [...new Set(list as ReadonlyArray<string>)];
    // A missing optional property is valid whatever its minItems (1493).
    if (unique.length === 0 && !field.required) return {};
    const least = field.minItems ?? (field.required ? 1 : 0);
    if (unique.length === 0 && least === 0) return field.required ? { value: unique } : {};
    if (unique.length < least)
      return { error: least === 1 ? "Choose at least one." : `Choose at least ${least}.` };
    if (field.maxItems !== undefined && unique.length > field.maxItems)
      return { error: `Choose at most ${field.maxItems}.` };
    return { value: unique };
  }
  if (empty) return field.required ? { error: "Required." } : {};
  if (field.kind === "number") {
    const number =
      typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : Number.NaN;
    if (!Number.isFinite(number)) return { error: "Enter a number." };
    if (field.integer && !Number.isInteger(number)) return { error: "Enter a whole number." };
    // More digits than a double holds are rounded before they are checked
    // or sent: 1.0000000000000001 would pass as 1 (1520 review).
    // A plain decimal only: an exponent can round a value to zero (1e-400).
    if (typeof raw === "string" && !/^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim()))
      return { error: "Enter a number." };
    if (
      typeof raw === "string" &&
      (raw.trim().length > 32 || (raw.includes(".") && significantDigits(raw.trim()) > 15))
    )
      return { error: "Enter fewer digits." };
    // Past 2^53 a number is rounded before it is checked or sent (1520 review).
    if (Math.abs(number) > Number.MAX_SAFE_INTEGER) return { error: "Enter a smaller number." };
    if (field.minimum !== undefined && number < field.minimum)
      return { error: `Enter ${field.minimum} or more.` };
    if (field.maximum !== undefined && number > field.maximum)
      return { error: `Enter ${field.maximum} or less.` };
    return { value: number };
  }
  if (typeof raw !== "string") return { error: "Enter text." };
  if (field.kind === "select")
    return field.options.some((option) => option.value === raw)
      ? { value: raw }
      : { error: "Choose from the list." };
  // A formatted value is sent trimmed: servers check the format on what they get (1493).
  const text = field.format === undefined ? raw : raw.trim();
  // JSON Schema counts characters, not UTF-16 units: an emoji is one (1520 review).
  const characters = [...text].length;
  if (field.minLength !== undefined && characters < field.minLength)
    return { error: `Enter at least ${field.minLength} characters.` };
  if (field.maxLength !== undefined && characters > field.maxLength)
    return { error: `Enter at most ${field.maxLength} characters.` };
  const error = field.format === undefined ? undefined : formatError(field.format, text);
  return error === undefined ? { value: text } : { error };
}

/**
 * Checks filled-in values against the form and returns the content to send:
 * numbers as numbers, empty optional fields left out, keys the form does not
 * name dropped.
 */
export function validateMcpElicitationContent(
  fields: ReadonlyArray<McpElicitationField>,
  values: Readonly<Record<string, unknown>>,
): McpElicitationValidation {
  const content: Record<string, McpElicitationValue> = Object.create(null);
  const errors: Record<string, string> = Object.create(null);
  for (const field of fields) {
    // Only the person's own value counts, never one an object inherits.
    const checked = checkField(
      field,
      Object.hasOwn(values, field.key) ? values[field.key] : undefined,
    );
    if (checked.error !== undefined) errors[field.key] = checked.error;
    else if (checked.value !== undefined) content[field.key] = checked.value;
  }
  return Object.keys(errors).length > 0
    ? { ok: false, errors: { ...errors } }
    : { ok: true, content: { ...content } };
}

// Words that name a credential in a text or number field's key or title, matched as
// whole words after splitting camelCase, snake_case and kebab-case, so
// `businessName` or `max_tokens` are not read as secrets. MCP forbids a server
// from asking for secrets in form mode; a form that does is never shown.
const SECRET_WORDS = new Set([
  "password",
  "passwords",
  "passwd",
  "passcode",
  "passphrase",
  "secret",
  "secrets",
  "credential",
  "credentials",
  "token",
  "apikey",
  "pin",
  "otp",
  "mfa",
  "2fa",
  "cvv",
  "cvc",
  "ssn",
]);
const SECRET_PAIRS = new Set([
  "api key",
  "private key",
  "access key",
  "secret key",
  "one time",
  "card number",
  "security code",
  "recovery code",
  "social security",
]);
// A page or cursor token is a position in a list, not a credential.
const LIST_POSITION_WORDS = new Set(["page", "next", "cursor", "continuation"]);

function namesSecret(text: string): boolean {
  const words = text
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 0);
  const listPosition = words.some((word) => LIST_POSITION_WORDS.has(word));
  return words.some(
    (word, index) =>
      (SECRET_WORDS.has(word) && !(word === "token" && listPosition)) ||
      SECRET_PAIRS.has(`${word} ${words[index + 1] ?? ""}`),
  );
}

/**
 * The first text or number field that asks for a password, PIN or other
 * secret, if any. Select, multi-select and yes/no fields hold only values the
 * server lists itself, so nothing secret can be typed into them.
 */
export function findMcpElicitationSecretField(
  fields: ReadonlyArray<McpElicitationField>,
): McpElicitationField | undefined {
  return fields.find(
    (field) =>
      (field.kind === "text" || field.kind === "number") &&
      (namesSecret(field.key) || namesSecret(field.title)),
  );
}
