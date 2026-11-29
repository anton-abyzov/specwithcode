import { describe, expect, it } from "vite-plus/test";

import {
  findMcpElicitationSecretField,
  MCP_ELICITATION_MAX_FIELDS,
  mcpElicitationInitialValues,
  parseMcpElicitationSchema,
  validateMcpElicitationContent,
  type McpElicitationField,
} from "./mcpElicitationForm.ts";

const fieldsOf = (schema: unknown): ReadonlyArray<McpElicitationField> => {
  const parsed = parseMcpElicitationSchema(schema);
  if (!parsed.ok) throw new Error(parsed.reason);
  return parsed.fields;
};

const everyType = {
  type: "object",
  properties: {
    name: { type: "string", title: "Repository", description: "Type it to confirm", minLength: 2 },
    email: { type: "string", format: "email" },
    site: { type: "string", format: "uri" },
    day: { type: "string", format: "date" },
    at: { type: "string", format: "date-time" },
    count: { type: "integer", minimum: 1, maximum: 5, default: 2 },
    ratio: { type: "number" },
    sure: { type: "boolean", default: true },
    color: { type: "string", enum: ["r", "g"], enumNames: ["Red", "Green"], default: "g" },
    size: { type: "string", oneOf: [{ const: "s", title: "Small" }, { const: "l" }] },
    tags: {
      type: "array",
      items: { type: "string", enum: ["a", "b", "c"] },
      minItems: 1,
      maxItems: 2,
      default: ["a"],
    },
    labels: { type: "array", items: { anyOf: [{ const: "x", title: "Ex" }] } },
  },
  required: ["name", "count", "tags"],
};

describe("parseMcpElicitationSchema", () => {
  it("maps every MCP field type with titles, formats, limits and defaults", () => {
    const fields = fieldsOf(everyType);
    const byKey = Object.fromEntries(fields.map((field) => [field.key, field]));
    expect(fields.map((field) => field.key)).toEqual(Object.keys(everyType.properties));
    expect(byKey.name).toMatchObject({
      kind: "text",
      title: "Repository",
      description: "Type it to confirm",
      required: true,
      minLength: 2,
    });
    expect(byKey.email).toMatchObject({ kind: "text", format: "email", required: false });
    expect(byKey.site).toMatchObject({ kind: "text", format: "uri" });
    expect(byKey.day).toMatchObject({ kind: "text", format: "date" });
    expect(byKey.at).toMatchObject({ kind: "text", format: "date-time" });
    expect(byKey.count).toMatchObject({
      kind: "number",
      integer: true,
      minimum: 1,
      maximum: 5,
      default: 2,
    });
    expect(byKey.ratio).toMatchObject({ kind: "number", integer: false });
    expect(byKey.sure).toMatchObject({ kind: "boolean", default: true });
    expect(byKey.color).toMatchObject({
      kind: "select",
      default: "g",
      options: [
        { value: "r", label: "Red" },
        { value: "g", label: "Green" },
      ],
    });
    expect(byKey.size).toMatchObject({
      kind: "select",
      options: [
        { value: "s", label: "Small" },
        { value: "l", label: "l" },
      ],
    });
    expect(byKey.tags).toMatchObject({
      kind: "multiselect",
      minItems: 1,
      maxItems: 2,
      default: ["a"],
    });
    expect(byKey.labels).toMatchObject({
      kind: "multiselect",
      options: [{ value: "x", label: "Ex" }],
    });
  });

  it("reads a missing schema or one without fields as a confirmation", () => {
    expect(parseMcpElicitationSchema(undefined)).toEqual({ ok: true, fields: [] });
    expect(parseMcpElicitationSchema({ type: "object", properties: {} })).toEqual({
      ok: true,
      fields: [],
    });
  });

  it("refuses a form it cannot show as a whole", () => {
    const refused = [
      "not an object",
      { type: "array" },
      { type: "object", properties: { nested: { type: "object", properties: {} } } },
      { type: "object", properties: { when: { type: "string", format: "time" } } },
      { type: "object", properties: { free: { type: "array", items: { type: "string" } } } },
      { type: "object", properties: { bad: { type: "string", enum: [1, 2] } } },
      {
        type: "object",
        properties: Object.fromEntries(
          Array.from({ length: MCP_ELICITATION_MAX_FIELDS + 1 }, (_, i) => [
            `f${i}`,
            { type: "string" },
          ]),
        ),
      },
      { type: "object", properties: { big: { type: "string", description: "x".repeat(70_000) } } },
      // A prototype-named field would be lost from the content (review finding).
      JSON.parse(
        '{"type":"object","properties":{"__proto__":{"type":"string"}},"required":["__proto__"]}',
      ),
      { type: "object", properties: { constructor: { type: "string" } } },
    ];
    for (const schema of refused) expect(parseMcpElicitationSchema(schema).ok).toBe(false);
  });

  it("drops a default that is not one of the choices", () => {
    const [field] = fieldsOf({
      type: "object",
      properties: { color: { type: "string", enum: ["r"], default: "blue" } },
    });
    expect(field).not.toHaveProperty("default");
  });
});

describe("validateMcpElicitationContent", () => {
  const fields = fieldsOf(everyType);

  it("pre-fills defaults", () => {
    expect(mcpElicitationInitialValues(fields)).toMatchObject({
      count: 2,
      sure: true,
      color: "g",
      tags: ["a"],
      labels: [],
      name: undefined,
    });
  });

  it("returns typed content, leaves empty optional fields out and drops unknown keys", () => {
    const result = validateMcpElicitationContent(fields, {
      ...mcpElicitationInitialValues(fields),
      name: "octo/repo",
      count: "3",
      ratio: "",
      email: "",
      extra: "dropped",
    });
    expect(result).toEqual({
      ok: true,
      content: { name: "octo/repo", count: 3, sure: true, color: "g", tags: ["a"] },
    });
  });

  it("enforces required fields, formats, limits and choices", () => {
    const result = validateMcpElicitationContent(fields, {
      name: "x",
      email: "nope",
      site: "not a url",
      day: "2026-02-30",
      at: "tomorrow",
      count: "9",
      ratio: "1.5",
      sure: "yes",
      color: "blue",
      size: "m",
      tags: [],
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.errors).toSorted()).toEqual(
      ["name", "email", "site", "day", "at", "count", "sure", "color", "size", "tags"].toSorted(),
    );
    expect(validateMcpElicitationContent(fields, { count: 1, tags: ["a"] })).toMatchObject({
      ok: false,
      errors: { name: "Required." },
    });
    expect(
      validateMcpElicitationContent(fields, { name: "ok", count: 2.5, tags: ["a", "b", "c"] }),
    ).toMatchObject({
      ok: false,
      errors: { count: "Enter a whole number.", tags: "Choose at most 2." },
    });
  });

  it("accepts valid formats", () => {
    const result = validateMcpElicitationContent(fields, {
      name: "ok",
      count: 1,
      tags: ["b"],
      email: "a@example.com",
      site: "https://example.com/x",
      day: "2026-11-24",
      at: "2026-11-24T10:00:00Z",
    });
    expect(result.ok).toBe(true);
  });

  it("counts characters, not UTF-16 units, and never takes a link the parser would rewrite (1520 review)", () => {
    const [short, long] = fieldsOf({
      type: "object",
      properties: {
        short: { type: "string", maxLength: 1 },
        long: { type: "string", minLength: 2 },
      },
    });
    expect(validateMcpElicitationContent([short!], { short: "😀" }).ok).toBe(true);
    expect(validateMcpElicitationContent([long!], { long: "😀" }).ok).toBe(false);
    const [site] = fieldsOf({
      type: "object",
      properties: { site: { type: "string", format: "uri" } },
    });
    expect(validateMcpElicitationContent([site!], { site: "https://example.com/a b" }).ok).toBe(
      false,
    );
    expect(validateMcpElicitationContent([site!], { site: "https://example.com/a%20b" }).ok).toBe(
      true,
    );
  });

  it("refuses brackets outside an IPv6 host, dotted-out emails and numbers past 2^53 (1520 review)", () => {
    const [site, email, count] = fieldsOf({
      type: "object",
      properties: {
        site: { type: "string", format: "uri" },
        email: { type: "string", format: "email" },
        count: { type: "integer" },
      },
    });
    const ok = (field: typeof site, value: unknown) =>
      validateMcpElicitationContent([field!], { [field!.key]: value }).ok;
    expect(ok(site, "https://example.com/a[b]")).toBe(false);
    expect(ok(site, "https://[::1]:8080/a")).toBe(true);
    expect(ok(email, "a..b@example.com")).toBe(false);
    expect(ok(email, ".a@example.com")).toBe(false);
    expect(ok(email, "a.b@example.com")).toBe(true);
    expect(ok(site, "https://example.com/a#b#c")).toBe(false);
    expect(ok(site, "https://example.com/a#b")).toBe(true);
    expect(ok(email, "a,b@example.com")).toBe(false);
    expect(ok(email, "a+tag@sub.example.com")).toBe(true);
    expect(ok(site, "https://user@name@example.com/")).toBe(false);
    expect(ok(email, "a@-example.com")).toBe(false);
    expect(ok(email, `${"a".repeat(65)}@example.com`)).toBe(false);
    expect(ok(email, `${"a".repeat(64)}@example.com`)).toBe(true);
    expect(ok(email, "a@example-.com")).toBe(false);
    expect(ok(count, "1e-400")).toBe(false);
    expect(ok(count, "1.0000000000000001")).toBe(false);
    expect(ok(count, "9007199254740993")).toBe(false);
    expect(ok(count, "9007199254740991")).toBe(true);
    expect(
      parseMcpElicitationSchema({
        type: "object",
        properties: { n: { type: "integer", maximum: 9007199254740992 } },
      }).ok,
    ).toBe(false);
  });

  it("knows leap days", () => {
    const [day] = fieldsOf({
      type: "object",
      properties: { day: { type: "string", format: "date" } },
    });
    expect(validateMcpElicitationContent([day!], { day: "2028-02-29" }).ok).toBe(true);
    expect(validateMcpElicitationContent([day!], { day: "2026-02-29" }).ok).toBe(false);
    expect(validateMcpElicitationContent([day!], { day: "2026-13-01" }).ok).toBe(false);
  });

  it("never takes a value the answers object only inherits", () => {
    const [field] = fieldsOf({
      type: "object",
      properties: { toString: { type: "string" } },
      required: ["toString"],
    });
    expect(validateMcpElicitationContent([field!], {})).toEqual({
      ok: false,
      errors: { toString: "Required." },
    });
    expect(validateMcpElicitationContent([field!], { toString: "x" })).toEqual({
      ok: true,
      content: { toString: "x" },
    });
  });

  it("sends empty content for a confirmation", () => {
    expect(validateMcpElicitationContent([], { anything: 1 })).toEqual({ ok: true, content: {} });
  });
});

describe("findMcpElicitationSecretField", () => {
  it("names a field that asks for a password, token or key", () => {
    for (const [key, title] of [
      ["password", "Password"],
      ["github_token", "Token"],
      ["key", "API key"],
      ["code", "One-time code"],
      ["pin", "PIN"],
      ["field1", "Your passphrase"],
      ["userPassword", "Account"],
      ["aws_access_key", "Key"],
    ] as const)
      expect(
        findMcpElicitationSecretField(
          fieldsOf({ type: "object", properties: { [key]: { type: "string", title } } }),
        )?.key,
      ).toBe(key);
  });

  it("leaves ordinary fields alone", () => {
    expect(findMcpElicitationSecretField(fieldsOf(everyType))).toBeUndefined();
    expect(
      findMcpElicitationSecretField(
        fieldsOf({
          type: "object",
          properties: {
            confirm: { type: "string", title: "Type octo/repo to confirm" },
            spinner: { type: "boolean", title: "Show a spinner" },
            topic: { type: "string", title: "Topics" },
            businessName: { type: "string", title: "Business" },
            className: { type: "string", title: "Class" },
            addressNumber: { type: "string", title: "House number" },
            max_tokens: { type: "integer", title: "Max tokens" },
            page_token: { type: "string", title: "Page token" },
            useTokenAuth: { type: "boolean", title: "Use token auth" },
            secretary: { type: "string", title: "Secretary" },
          },
        }),
      ),
    ).toBeUndefined();
  });
});

describe("what MCP servers accept (1493)", () => {
  const one = (schema: Record<string, unknown>, required: ReadonlyArray<string> = []) =>
    fieldsOf({ type: "object", properties: { value: schema }, required });

  it("takes a date and time only with seconds, a zone and real values", () => {
    const at = one({ type: "string", format: "date-time" });
    for (const value of [
      "2026-11-25T10:00:00Z",
      "2026-11-25T10:00:00.250-08:00",
      "2026-11-25t10:00:00z",
      "2028-02-29T23:59:59+05:30",
    ])
      expect(validateMcpElicitationContent(at, { value })).toEqual({
        ok: true,
        content: { value },
      });
    for (const value of [
      "2026-11-25T10:00",
      "2026-11-25T10:00:00",
      "2026-11-25 10:00:00Z",
      "2026-02-30T10:00:00Z",
      "2026-11-25T24:00:00Z",
      "2026-11-25T10:60:00Z",
      "2026-11-25T10:00:00+24:00",
    ])
      expect(validateMcpElicitationContent(at, { value })).toEqual({
        ok: false,
        errors: { value: "Enter a date and time." },
      });
  });

  it("sends a formatted value trimmed", () => {
    expect(
      validateMcpElicitationContent(one({ type: "string", format: "email" }), {
        value: " a@b.co ",
      }),
    ).toEqual({ ok: true, content: { value: "a@b.co" } });
    expect(
      validateMcpElicitationContent(one({ type: "string", format: "email", maxLength: 6 }), {
        value: "  a@b.co  ",
      }),
    ).toEqual({ ok: true, content: { value: "a@b.co" } });
    // Plain text keeps what the person typed.
    expect(validateMcpElicitationContent(one({ type: "string" }), { value: " x " })).toEqual({
      ok: true,
      content: { value: " x " },
    });
  });

  it("leaves an optional multi-select with minItems out when nothing is chosen", () => {
    const tags = { type: "array", items: { type: "string", enum: ["a", "b"] }, minItems: 1 };
    expect(validateMcpElicitationContent(one(tags), { value: [] })).toEqual({
      ok: true,
      content: {},
    });
    expect(validateMcpElicitationContent(one(tags, ["value"]), { value: [] })).toEqual({
      ok: false,
      errors: { value: "Choose at least one." },
    });
    expect(validateMcpElicitationContent(one({ ...tags, minItems: 2 }), { value: ["a"] })).toEqual({
      ok: false,
      errors: { value: "Choose at least 2." },
    });
  });

  it("declines a number field or a joined acronym that names a secret", () => {
    for (const [key, schema] of [
      ["pin", { type: "integer", title: "PIN" }],
      ["otp", { type: "number", title: "Code" }],
      ["cvv", { type: "integer" }],
      ["PINCode", { type: "string" }],
      ["APIToken", { type: "string" }],
      ["userOTPValue", { type: "integer" }],
    ] as const)
      expect(
        findMcpElicitationSecretField(fieldsOf({ type: "object", properties: { [key]: schema } }))
          ?.key,
      ).toBe(key);
    // A choice the server lists itself holds nothing the person types.
    expect(
      findMcpElicitationSecretField(
        fieldsOf({
          type: "object",
          properties: {
            mfa: { type: "string", title: "MFA method", enum: ["app", "sms"] },
            useToken: { type: "boolean", title: "Use a token" },
            tokenScopes: { type: "array", items: { type: "string", enum: ["read"] } },
          },
        }),
      ),
    ).toBeUndefined();
  });
});
