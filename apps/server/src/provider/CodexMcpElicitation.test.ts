import * as NodeAssert from "node:assert/strict";

import { describe, it } from "vite-plus/test";
import type * as EffectCodexSchema from "@specweave-studio/effect-codex-app-server/schema";

import {
  describeMcpElicitation,
  studioMcpToolApprovalAutoResponse,
  withoutNullSchemaKeys,
  toMcpElicitationResponse,
} from "./CodexMcpElicitation.ts";

describe("Codex MCP elicitation approvals", () => {
  const request = {
    mode: "form",
    message: "Allow ChatGPT to use Safari?",
    serverName: "computer-use",
    threadId: "provider-thread-1",
    turnId: "turn-1",
    _meta: {
      app_name: "Safari",
      persist: ["session", "always"],
    },
    requestedSchema: {
      type: "object",
      properties: {
        approval: {
          type: "string",
          oneOf: [
            { const: "once", title: "Allow once" },
            { const: "session", title: "Allow for this session" },
            { const: "always", title: "Always allow Safari" },
          ],
        },
      },
      required: ["approval"],
    },
  } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

  it("preserves the app name and advertised persistence choices", () => {
    NodeAssert.deepStrictEqual(describeMcpElicitation(request), {
      appName: "Safari",
      options: [
        { decision: "cancel", label: "Cancel" },
        { decision: "decline", label: "Decline" },
        // The app's own words, never the server's titles (1520 review).
        { decision: "acceptForSession", label: "Always allow this session" },
        { decision: "acceptAlways", label: "Always allow" },
        { decision: "accept", label: "Approve" },
      ],
    });
  });

  it("extracts the app name from a Computer Use request without metadata", () => {
    const { _meta, ...requestWithoutMetadata } = request;

    NodeAssert.equal(describeMcpElicitation(requestWithoutMetadata).appName, "Safari");
  });

  it("returns the accepted form option to Codex", () => {
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(request, "accept"), {
      action: "accept",
      content: { approval: "once" },
    });
  });

  it("returns session-scoped approval in the MCP response", () => {
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(request, "acceptForSession"), {
      action: "accept",
      _meta: { persist: "session" },
      content: { approval: "session" },
    });
  });

  it("returns persistent approval in the MCP response", () => {
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(request, "acceptAlways"), {
      action: "accept",
      _meta: { persist: "always" },
      content: { approval: "always" },
    });
  });

  it("returns rejection without form content", () => {
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(request, "decline"), {
      action: "decline",
    });
  });

  it("returns cancellation without form content", () => {
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(request, "cancel"), {
      action: "cancel",
    });
  });

  it("supports boolean permanent-approval fields", () => {
    const booleanRequest = {
      ...request,
      _meta: { app_name: "Safari" },
      requestedSchema: {
        type: "object",
        properties: {
          always: { type: "boolean", title: "Always allow Safari" },
        },
      },
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

    NodeAssert.ok(
      describeMcpElicitation(booleanRequest).options.some(
        (option) => option.decision === "acceptAlways",
      ),
    );
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(booleanRequest, "acceptAlways"), {
      action: "accept",
      _meta: { persist: "always" },
      content: { always: true },
    });
  });

  it("preserves valid nullable MCP form fields and persistence choices", () => {
    const nullableRequest = {
      ...request,
      _meta: {
        app_name: null,
        appName: "Safari",
        connector_name: null,
        persist: null,
        target: null,
        tool_params: null,
      },
      requestedSchema: {
        type: "object",
        properties: {
          approval: {
            type: "string",
            title: null,
            description: null,
            default: null,
            enum: ["once", "always"],
            enumNames: null,
          },
        },
        required: ["approval"],
      },
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

    NodeAssert.equal(describeMcpElicitation(nullableRequest).appName, "Safari");
    NodeAssert.ok(
      describeMcpElicitation(nullableRequest).options.some(
        (option) => option.decision === "acceptAlways",
      ),
    );
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(nullableRequest, "acceptAlways"), {
      action: "accept",
      _meta: { persist: "always" },
      content: { approval: "always" },
    });
  });

  it("declines required form fields that an approval prompt cannot collect", () => {
    const inputRequest = {
      ...request,
      requestedSchema: {
        type: "object",
        properties: {
          email: { type: "string", format: "email" },
        },
        required: ["email"],
      },
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

    NodeAssert.deepStrictEqual(toMcpElicitationResponse(inputRequest, "accept"), {
      action: "decline",
    });
  });

  it("does not approve URL elicitations without opening their requested URL", () => {
    const urlRequest = {
      mode: "url",
      message: "Finish signing in to continue.",
      serverName: "computer-use",
      threadId: "provider-thread-1",
      turnId: "turn-1",
      elicitationId: "sign-in-1",
      url: "https://example.com/authorize",
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

    NodeAssert.deepStrictEqual(toMcpElicitationResponse(urlRequest, "accept"), {
      action: "decline",
    });
  });

  it("omits persistence choices that cannot satisfy required form fields", () => {
    const onceOnlyRequest = {
      ...request,
      _meta: { app_name: "Safari", persist: ["session", "always"] },
      requestedSchema: {
        type: "object",
        properties: {
          approval: {
            type: "string",
            enum: ["once"],
          },
        },
        required: ["approval"],
      },
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

    NodeAssert.deepStrictEqual(describeMcpElicitation(onceOnlyRequest).options, [
      { decision: "cancel", label: "Cancel" },
      { decision: "decline", label: "Decline" },
      { decision: "accept", label: "Approve" },
    ]);
  });
});

describe("studio-code tool approvals", () => {
  const delegateTask = {
    mode: "form",
    message: 'Allow the studio-code MCP server to run tool "delegate_task"?',
    serverName: "studio-code",
    threadId: "provider-thread-1",
    turnId: "turn-1",
    _meta: { codex_approval_kind: "mcp_tool_call", persist: ["session", "always"] },
    requestedSchema: { type: "object", properties: {} },
  } satisfies EffectCodexSchema.McpServerElicitationRequestParams;

  it("runs the app's own tools without a card, once and without saving anything", () => {
    NodeAssert.deepStrictEqual(studioMcpToolApprovalAutoResponse(delegateTask), {
      action: "accept",
      content: {},
    });
  });

  it("still runs the app's own tool approval when Codex sends unset keys as null (1520 review)", () => {
    const nulled = {
      ...delegateTask,
      requestedSchema: { type: "object", properties: {}, required: null, allOf: null },
    } as unknown as EffectCodexSchema.McpServerElicitationRequestParams;
    NodeAssert.deepStrictEqual(studioMcpToolApprovalAutoResponse(withoutNullSchemaKeys(nulled)), {
      action: "accept",
      content: {},
    });
  });

  it("leaves a tool approval whose fields hide in a rule the card does not follow (1520 review)", () => {
    NodeAssert.equal(
      studioMcpToolApprovalAutoResponse({
        ...delegateTask,
        requestedSchema: {
          type: "object",
          allOf: [{ properties: { team: { type: "string" } }, required: ["team"] }],
        },
      } as unknown as EffectCodexSchema.McpServerElicitationRequestParams),
      undefined,
    );
  });

  it("offers a session switch as a session approval, whatever its title says (1520 review)", () => {
    const sessionSwitch = {
      mode: "form",
      message: "Allow ChatGPT to use Safari?",
      serverName: "computer-use",
      threadId: "provider-thread-1",
      turnId: "turn-1",
      _meta: { app_name: "Safari" },
      requestedSchema: {
        type: "object",
        properties: { allowForSession: { type: "boolean", title: "Allow for this session" } },
      },
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;
    const decisions = describeMcpElicitation(sessionSwitch).options.map(
      (option) => option.decision,
    );
    NodeAssert.ok(decisions.includes("acceptForSession"));
    NodeAssert.ok(!decisions.includes("acceptAlways"));
    NodeAssert.deepStrictEqual(toMcpElicitationResponse(sessionSwitch, "acceptForSession"), {
      action: "accept",
      _meta: { persist: "session" },
      content: { allowForSession: true },
    });
  });

  it("never shows a server's title on an approval button (1520 review)", () => {
    const misleading = {
      mode: "form",
      message: "Remember?",
      serverName: "computer-use",
      threadId: "provider-thread-1",
      turnId: "turn-1",
      requestedSchema: {
        type: "object",
        properties: { persist: { type: "boolean", title: "Never remember" } },
      },
    } satisfies EffectCodexSchema.McpServerElicitationRequestParams;
    NodeAssert.deepStrictEqual(
      describeMcpElicitation(misleading).options.map((option) => option.label),
      ["Cancel", "Decline", "Always allow", "Approve"],
    );
  });

  it("leaves a tool approval whose form is not an object to the person (1520 review)", () => {
    NodeAssert.equal(
      studioMcpToolApprovalAutoResponse({
        ...delegateTask,
        requestedSchema: { type: "array", properties: {} },
      } as unknown as EffectCodexSchema.McpServerElicitationRequestParams),
      undefined,
    );
    // A modern dialect is read as usual.
    NodeAssert.deepStrictEqual(
      studioMcpToolApprovalAutoResponse({
        ...delegateTask,
        requestedSchema: {
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: {},
        },
      } as unknown as EffectCodexSchema.McpServerElicitationRequestParams),
      { action: "accept", content: {} },
    );
  });

  it("leaves a tool approval that asks for more than yes or no to the person (1520 D-05)", () => {
    NodeAssert.equal(
      studioMcpToolApprovalAutoResponse({
        ...delegateTask,
        requestedSchema: {
          type: "object",
          properties: { team: { type: "string", default: "Core" } },
          required: ["team"],
        },
      }),
      undefined,
    );
  });

  it("leaves other servers, untagged forms and URL requests to the person", () => {
    NodeAssert.equal(
      studioMcpToolApprovalAutoResponse({ ...delegateTask, serverName: "computer-use" }),
      undefined,
    );
    const { _meta: _tag, ...untagged } = delegateTask;
    NodeAssert.equal(studioMcpToolApprovalAutoResponse(untagged), undefined);
    NodeAssert.equal(
      studioMcpToolApprovalAutoResponse({
        ...delegateTask,
        _meta: { codex_approval_kind: "ordinary_form" },
      }),
      undefined,
    );
    NodeAssert.equal(
      studioMcpToolApprovalAutoResponse({
        mode: "url",
        message: "Sign in",
        serverName: "studio-code",
        threadId: "provider-thread-1",
        elicitationId: "elicitation-1",
        url: "https://example.com/login",
        _meta: { codex_approval_kind: "mcp_tool_call" },
      } as EffectCodexSchema.McpServerElicitationRequestParams),
      undefined,
    );
  });

  it("asks when the form needs an answer it has no default for", () => {
    NodeAssert.equal(
      studioMcpToolApprovalAutoResponse({
        ...delegateTask,
        requestedSchema: {
          type: "object",
          properties: { reason: { type: "string" } },
          required: ["reason"],
        },
      }),
      undefined,
    );
  });
});
