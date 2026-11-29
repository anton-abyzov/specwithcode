import { RuntimeRequestId } from "@specweave-studio/contracts";
import type * as EffectCodexSchema from "@specweave-studio/effect-codex-app-server/schema";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import {
  dropClaudeFormAnswers,
  forgetUncommittedFormAnswer,
  handOffClaudeFormAnswers,
  isClaudeFormRequest,
  markClaudeFormAnswerCommitted,
  REDACTED_FORM_ANSWER,
} from "../orchestration-v2/ClaudeFormResponses.ts";
import type * as ProviderAdapter from "../orchestration-v2/ProviderAdapter.ts";
import {
  ELICITATION_CARD_OPTIONS,
  invalidAnswerNotice,
  secretFieldNotice,
  unattendedTimeoutNotice,
  undeliveredAnswerNotice,
  unreadableFormNotice,
} from "./ClaudeMcpElicitation.ts";
import { urlRefusedNotice, urlUnattendedNotice } from "./ClaudeMcpUrlElicitation.ts";
import {
  type CodexCardAnswer,
  type CodexCardArtifacts,
  codexCardAnswer,
  codexCardNativeRequestId,
  type CodexElicitationPlan,
  planCodexMcpElicitation,
  redactElicitationAnswer,
  showCodexMcpCard,
} from "./CodexMcpElicitationCard.ts";
import { toMcpElicitationResponse, withoutNullSchemaKeys } from "./CodexMcpElicitation.ts";

type Elicitation = EffectCodexSchema.McpServerElicitationRequestParams;

const planInput = (...choices: ReadonlyArray<string>): Elicitation => ({
  serverName: "linear",
  threadId: "codex-thread-1",
  turnId: "turn-1",
  mode: "form",
  message: "Allow Linear?",
  requestedSchema: {
    type: "object",
    properties: { choice: { type: "string", enum: [...choices] } },
    required: ["choice"],
  },
});

const base = { serverName: "linear", threadId: "codex-thread-1", turnId: "turn-1" } as const;

/** A form whose required field has no default: the generic approval cannot answer it. */
const teamForm = {
  ...base,
  mode: "form",
  message: "Which team should own the issue?",
  requestedSchema: {
    type: "object",
    properties: {
      team: { type: "string", title: "Team" },
      urgent: { type: "boolean", title: "Urgent", default: false },
    },
    required: ["team"],
  },
} satisfies Elicitation;

const link = (url: string) =>
  ({
    ...base,
    mode: "url",
    elicitationId: "elicitation-1",
    message: "Sign in to Linear",
    url,
  }) satisfies Elicitation;

const person = { withoutPerson: false };

const cardOf = (plan: CodexElicitationPlan) => {
  if (plan.type !== "card") throw new Error(`expected a card, got ${plan.type}`);
  return plan;
};

describe("planCodexMcpElicitation", () => {
  it("keeps a yes/no form on the generic approval (0936 AC-03)", () => {
    const yesNo = {
      ...base,
      mode: "form",
      message: "Allow Linear?",
      requestedSchema: {
        type: "object",
        properties: { approve: { type: "string", enum: ["accept", "decline"] } },
        required: ["approve"],
      },
    } satisfies Elicitation;
    expect(planCodexMcpElicitation(yesNo, person)).toEqual({ type: "approval" });
    expect(
      planCodexMcpElicitation(
        {
          ...base,
          mode: "form",
          message: "Go on?",
          requestedSchema: { type: "object", properties: {} },
        },
        person,
      ),
    ).toEqual({ type: "approval" });
  });

  it("never takes a choice that only contains a yes word for a yes (1520 review)", () => {
    const plan = planCodexMcpElicitation(
      {
        ...base,
        mode: "form",
        message: "Which budget?",
        requestedSchema: {
          type: "object",
          properties: { budget: { type: "string", enum: ["allowance", "finance"] } },
          required: ["budget"],
        },
      },
      person,
    );
    expect(plan.type).toBe("card");
  });

  it("approves a yes/no choice with its yes, never its no (1520 review)", () => {
    const plan = planCodexMcpElicitation(
      {
        ...base,
        mode: "form",
        message: "Allow Linear?",
        requestedSchema: {
          type: "object",
          properties: { choice: { type: "string", enum: ["deny_once", "allow_once"] } },
          required: ["choice"],
        },
      },
      person,
    );
    // Approve used to send the first match, deny_once.
    expect(plan.type).toBe("approval");
    expect(toMcpElicitationResponse(planInput("deny_once", "allow_once"), "accept")).toEqual({
      action: "accept",
      content: { choice: "allow_once" },
    });
  });

  it("sends a required choice that holds more than yes and no to the card (1520 review)", () => {
    expect(
      planCodexMcpElicitation(
        {
          ...base,
          mode: "form",
          message: "What next?",
          requestedSchema: {
            type: "object",
            properties: {
              disposition: { type: "string", enum: ["confirm", "revise", "escalate"] },
            },
            required: ["disposition"],
          },
        },
        person,
      ).type,
    ).toBe("card");
  });

  it("never reads a choice with other words in it as yes, no or how long (1520 review)", () => {
    const disposition = {
      ...base,
      mode: "form",
      message: "What next?",
      requestedSchema: {
        type: "object",
        properties: {
          disposition: {
            type: "string",
            enum: ["confirm", "cancel_and_archive", "schedule_session"],
          },
        },
        required: ["disposition"],
      },
    } as const;
    expect(planCodexMcpElicitation(disposition, person).type).toBe("card");
    expect(toMcpElicitationResponse(disposition, "accept")).toEqual({ action: "decline" });
    // A real yes/no/how-long set is still answered on the generic approval.
    expect(
      toMcpElicitationResponse(
        {
          ...disposition,
          requestedSchema: {
            type: "object",
            properties: {
              decision: {
                type: "string",
                enum: ["allow_once", "allow_for_session", "allow_always", "deny"],
              },
            },
            required: ["decision"],
          },
        },
        "acceptForSession",
      ),
    ).toEqual({
      action: "accept",
      _meta: { persist: "session" },
      content: { decision: "allow_for_session" },
    });
  });

  it("never answers a required switch or a deny choice by guessing from its name (1520 review)", () => {
    const recording = {
      ...base,
      mode: "form",
      message: "Record it?",
      requestedSchema: {
        type: "object",
        properties: { recordSession: { type: "boolean", title: "Record this session" } },
        required: ["recordSession"],
      },
    } as const;
    expect(toMcpElicitationResponse(recording, "accept")).toEqual({ action: "decline" });
    expect(planCodexMcpElicitation(recording, person).type).toBe("card");
    const scoped = {
      ...base,
      mode: "form",
      message: "Allow?",
      requestedSchema: {
        type: "object",
        properties: {
          decision: {
            type: "string",
            enum: ["allow_once", "deny_for_session", "allow_for_session"],
          },
        },
        required: ["decision"],
      },
    } as const;
    expect(toMcpElicitationResponse(scoped, "acceptForSession")).toEqual({
      action: "accept",
      _meta: { persist: "session" },
      content: { decision: "allow_for_session" },
    });
  });

  it("answers yes/no wordings that name the current chat, and never a default outside the choices (1520 review)", () => {
    const current = {
      ...base,
      mode: "form",
      message: "Allow?",
      requestedSchema: {
        type: "object",
        properties: {
          decision: { type: "string", enum: ["allow_once", "deny_for_current_session"] },
        },
        required: ["decision"],
      },
    } as const;
    expect(planCodexMcpElicitation(current, person)).toEqual({ type: "approval" });
    expect(toMcpElicitationResponse(current, "accept")).toEqual({
      action: "accept",
      content: { decision: "allow_once" },
    });
    const outside = {
      ...base,
      mode: "form",
      message: "Which size?",
      requestedSchema: {
        type: "object",
        properties: { size: { type: "string", enum: ["small", "large"], default: "huge" } },
        required: ["size"],
      },
    } as const;
    expect(toMcpElicitationResponse(outside, "accept")).toEqual({ action: "decline" });
    expect(planCodexMcpElicitation(outside, person).type).toBe("card");
    // A valid default is no answer either when the choices are not yes/no.
    const sized = {
      ...outside,
      requestedSchema: {
        type: "object",
        properties: { size: { type: "string", enum: ["small", "large"], default: "small" } },
        required: ["size"],
      },
    } as const;
    expect(planCodexMcpElicitation(sized, person).type).toBe("card");
  });

  it("asks the person for any field that is not yes, no or how long, required or not (1520 D-05)", () => {
    const form = (properties: Record<string, unknown>, required: ReadonlyArray<string> = []) =>
      ({
        ...base,
        mode: "form",
        message: "Go on?",
        requestedSchema: { type: "object", properties, required },
      }) as unknown as Elicitation;
    // An optional choice that is not a yes/no.
    expect(
      planCodexMcpElicitation(
        form({ size: { type: "string", enum: ["small", "large"], default: "small" } }),
        person,
      ).type,
    ).toBe("card");
    // Choices under `items`, with a default outside them.
    expect(
      planCodexMcpElicitation(
        form(
          {
            sizes: {
              type: "array",
              items: { type: "string", enum: ["small", "large"] },
              default: ["huge"],
            },
          },
          ["sizes"],
        ),
        person,
      ).type,
    ).toBe("card");
    // An optional field with a default, and an optional plain switch.
    expect(
      planCodexMcpElicitation(form({ note: { type: "string", default: "ok" } }), person).type,
    ).toBe("card");
    expect(planCodexMcpElicitation(form({ notify: { type: "boolean" } }), person).type).toBe(
      "card",
    );
    // A rule the card would not enforce, on a field or at the root, means the
    // form can't be shown: it is cancelled with a notice, never answered.
    const unfollowed = { type: "answer", response: { action: "cancel" } };
    expect(
      planCodexMcpElicitation(
        form(
          {
            decision: { type: "string", enum: ["allow_once", "deny"], allOf: [{ enum: ["deny"] }] },
          },
          ["decision"],
        ),
        person,
      ),
    ).toMatchObject(unfollowed);
    expect(
      planCodexMcpElicitation(
        {
          ...base,
          mode: "openaiForm",
          message: "Allow?",
          requestedSchema: {
            type: "object",
            properties: { decision: { type: "string", enum: ["allow_once", "deny"] } },
            required: ["decision"],
            allOf: [{ properties: { decision: { enum: ["deny"] } } }],
          },
        } as unknown as Elicitation,
        person,
      ),
    ).toMatchObject(unfollowed);
    expect(
      planCodexMcpElicitation(
        form({ code: { type: "string", pattern: "^[0-9]+$" } }, ["code"]),
        person,
      ),
    ).toMatchObject(unfollowed);
    // Two lists of choices for one field: each reader would take another.
    expect(
      planCodexMcpElicitation(
        form(
          {
            decision: { type: "string", enum: ["allow_once", "deny"], oneOf: [{ const: "deny" }] },
          },
          ["decision"],
        ),
        person,
      ),
    ).toMatchObject(unfollowed);
    // Annotations constrain nothing: the form is still shown.
    expect(
      planCodexMcpElicitation(
        form({ team: { type: "string", $comment: "internal", examples: ["Core"] } }, ["team"]),
        person,
      ).type,
    ).toBe("card");
    // Still a yes/no: a how-long switch, and an empty optional note.
    expect(
      planCodexMcpElicitation(
        form({ always: { type: "boolean" }, note: { type: "string" } }),
        person,
      ),
    ).toEqual({ type: "approval" });
  });

  it("never answers or shows a form carrying a key the card does not read, at any level (1520 review)", () => {
    const schemas: ReadonlyArray<[string, Record<string, unknown>]> = [
      ["root", { type: "object", properties: {}, unknownRule: true }],
      [
        "field",
        {
          type: "object",
          properties: { decision: { type: "string", enum: ["allow_once"], unknownRule: 1 } },
        },
      ],
      [
        "items",
        {
          type: "object",
          properties: {
            sizes: { type: "array", items: { type: "string", enum: ["s"], unknownRule: 1 } },
          },
        },
      ],
      [
        "option",
        {
          type: "object",
          properties: {
            decision: { type: "string", oneOf: [{ const: "allow_once", unknownRule: 1 }] },
          },
        },
      ],
      [
        "choice with a length limit",
        {
          type: "object",
          properties: { size: { type: "string", enum: ["small", "xl"], maxLength: 4 } },
          required: ["size"],
        },
      ],
      [
        "yes/no choice with a length limit",
        {
          type: "object",
          properties: {
            decision: { type: "string", enum: ["allow_once", "deny"], maxLength: 4 },
          },
          required: ["decision"],
        },
      ],
      [
        "oneOf with a value twice",
        {
          type: "object",
          properties: {
            size: {
              type: "string",
              oneOf: [{ const: "small" }, { const: "small" }, { const: "xl" }],
            },
          },
          required: ["size"],
        },
      ],
      [
        "yes/no oneOf with the yes twice",
        {
          type: "object",
          properties: {
            decision: {
              type: "string",
              oneOf: [{ const: "allow_once" }, { const: "allow_once" }, { const: "deny" }],
            },
          },
          required: ["decision"],
        },
      ],
      [
        "enum with a value twice",
        {
          type: "object",
          properties: { decision: { type: "string", enum: ["allow_once", "allow_once", "deny"] } },
          required: ["decision"],
        },
      ],
      [
        "number choices",
        {
          type: "object",
          properties: { count: { type: "integer", enum: [1, 2] } },
          required: ["count"],
        },
      ],
      [
        "yes/no words on an integer field",
        {
          type: "object",
          properties: { decision: { type: "integer", enum: ["allow_once", "deny"] } },
          required: ["decision"],
        },
      ],
      [
        "boolean held to true",
        {
          type: "object",
          properties: { ok: { type: "boolean", enum: [true] } },
          required: ["ok"],
        },
      ],
      [
        "text choices for integer items",
        {
          type: "object",
          properties: {
            sizes: { type: "array", items: { type: "integer", enum: ["small", "xl"] } },
          },
          required: ["sizes"],
        },
      ],
      [
        "draft 4, where const is no rule",
        {
          $schema: "http://json-schema.org/draft-04/schema#",
          type: "object",
          properties: { size: { type: "string", oneOf: [{ const: "s" }, { const: "xl" }] } },
          required: ["size"],
        },
      ],
      ["root that is not an object", { type: "array", properties: {} }],
      [
        "required key with no field",
        { type: "object", properties: { note: { type: "string" } }, required: ["team"] },
      ],
    ];
    for (const [level, requestedSchema] of schemas) {
      const plan = planCodexMcpElicitation(
        { ...base, mode: "form", message: "Go on?", requestedSchema } as unknown as Elicitation,
        person,
      );
      expect({ level, plan: plan.type }).toEqual({ level, plan: "answer" });
    }
  });

  it("keeps a Codex yes/no that sends unset keys as null on the approval (1520 review)", () => {
    const yesNo = {
      ...base,
      mode: "form",
      message: "Allow?",
      requestedSchema: {
        type: "object",
        properties: {
          decision: {
            type: "string",
            title: null,
            description: null,
            default: null,
            enum: ["allow_once", "allow_for_session", "deny"],
            enumNames: null,
            oneOf: null,
            items: null,
          },
        },
        required: ["decision"],
        allOf: null,
      },
    } as unknown as Elicitation;
    expect(planCodexMcpElicitation(yesNo, person)).toEqual({ type: "approval" });
    expect(toMcpElicitationResponse(withoutNullSchemaKeys(yesNo), "accept")).toEqual({
      action: "accept",
      content: { decision: "allow_once" },
    });
  });

  it("answers Approve with the yes, never with a default no (1520 review)", () => {
    const now = {
      ...base,
      mode: "form",
      message: "Allow?",
      requestedSchema: {
        type: "object",
        properties: {
          decision: { type: "string", enum: ["allow_now", "deny"], default: "deny" },
        },
        required: ["decision"],
      },
    } as const;
    expect(toMcpElicitationResponse(now, "accept")).toEqual({
      action: "accept",
      content: { decision: "allow_now" },
    });
  });

  it("never accepts blind a form whose fields the yes/no reader can't parse (1520 review)", () => {
    const form = {
      ...base,
      mode: "openaiForm",
      message: "Which team?",
      requestedSchema: {
        type: "object",
        properties: {
          team: { type: "string" },
          size: { type: "string", enum: ["small"], enumNames: [null] },
        },
        required: ["team"],
      },
    } as unknown as Elicitation;
    expect(toMcpElicitationResponse(form, "accept")).toEqual({ action: "decline" });
    expect(planCodexMcpElicitation(form, person).type).toBe("card");
  });

  it("reads a confirmation whose optional field has null keys (1520 review)", () => {
    expect(
      planCodexMcpElicitation(
        {
          ...base,
          mode: "form",
          message: "Go on?",
          requestedSchema: {
            type: "object",
            properties: { note: { type: "string", format: null, title: null } },
            required: null,
          },
        } as unknown as Elicitation,
        person,
      ),
    ).toEqual({ type: "approval" });
  });

  it("cancels with a notice a form the card can't read, even one the approval would accept", () => {
    expect(
      planCodexMcpElicitation(
        {
          ...base,
          mode: "openai/form",
          message: "How many?",
          requestedSchema: {
            type: "object",
            properties: { count: { type: "string", enum: [1, 2] } },
            required: ["count"],
          },
        },
        person,
      ),
    ).toEqual({
      type: "answer",
      response: { action: "cancel" },
      notice: unreadableFormNotice("linear"),
    });
  });

  it("shows a form with a required field and no default on the form card", () => {
    const plan = cardOf(planCodexMcpElicitation(teamForm, person));
    expect(plan.elicitation).toEqual({
      serverName: "linear",
      mode: "form",
      message: "Which team should own the issue?",
      requestedSchema: teamForm.requestedSchema,
    });
    // Submit sends the checked content; Decline and Cancel send their own action.
    expect(plan.resultFor({ decision: "accept", answers: { team: "Core" } })).toEqual({
      action: "accept",
      content: { team: "Core" },
    });
    expect(plan.resultFor({ decision: "decline" })).toEqual({ action: "decline" });
    expect(plan.resultFor({ decision: "cancel" })).toEqual({ action: "cancel" });
    // A missing required answer or a lost hand-off never reaches the server.
    expect(plan.resultFor({ decision: "accept", answers: {} })).toBeNull();
    expect(
      plan.resultFor({ decision: "accept", answers: { team: REDACTED_FORM_ANSWER }, lost: true }),
    ).toBeNull();
  });

  it("uses the form card for OpenAI's form modes too", () => {
    for (const mode of ["openai/form", "openaiForm"] as const) {
      const plan = cardOf(planCodexMcpElicitation({ ...teamForm, mode }, person));
      expect(plan.elicitation.mode).toBe("form");
    }
  });

  it("cancels a form the card cannot show, and declines one asking for a secret, with notices", () => {
    expect(
      planCodexMcpElicitation(
        {
          ...base,
          mode: "openai/form",
          message: "Pick",
          requestedSchema: {
            type: "object",
            properties: { at: { type: "object" } },
            required: ["at"],
          },
        },
        person,
      ),
    ).toEqual({
      type: "answer",
      response: { action: "cancel" },
      notice: unreadableFormNotice("linear"),
    });
    expect(
      planCodexMcpElicitation(
        {
          ...base,
          mode: "form",
          message: "Sign in",
          requestedSchema: {
            type: "object",
            properties: { password: { type: "string", title: "Password" } },
            required: ["password"],
          },
        },
        person,
      ),
    ).toEqual({
      type: "answer",
      response: { action: "decline" },
      notice: secretFieldNotice("linear", "Password"),
    });
  });

  it("shows a checked link on the link card, exactly as sent", () => {
    const url = "https://linear.app/oauth/authorize?client_id=abc&state=x%20y";
    const plan = cardOf(planCodexMcpElicitation(link(url), person));
    expect(plan.elicitation).toEqual({
      serverName: "linear",
      mode: "url",
      message: "Sign in to Linear",
      url,
    });
    expect(plan.resultFor({ decision: "accept" })).toEqual({ action: "accept" });
    expect(plan.resultFor({ decision: "decline" })).toEqual({ action: "decline" });
    expect(plan.resultFor({ decision: "cancel" })).toEqual({ action: "cancel" });
  });

  it("declines a refused link, and any link in a turn without a person, with notices", () => {
    expect(planCodexMcpElicitation(link("javascript:alert(1)"), person)).toEqual({
      type: "answer",
      response: { action: "decline" },
      notice: urlRefusedNotice("linear", "scheme"),
    });
    expect(planCodexMcpElicitation(link("https://linear.app/a"), { withoutPerson: true })).toEqual({
      type: "answer",
      response: { action: "decline" },
      notice: urlUnattendedNotice("linear"),
    });
  });
});

describe("codexCardNativeRequestId", () => {
  it("marks a Codex card's request for the person-only rules, and a yes/no approval not", () => {
    const request = (nativeId: string) =>
      ({
        kind: "mcp-elicitation",
        nativeRequestRef: { driver: "codex", nativeId, strength: "strong" },
      }) as never;
    expect(isClaudeFormRequest(request(codexCardNativeRequestId("linear", "u-1")))).toBe(true);
    expect(isClaudeFormRequest(request("mcp-elicitation:linear"))).toBe(false);
  });
});

const card_cancelled = (events: ReadonlyArray<ProviderAdapter.ProviderAdapterV2Event>) =>
  events.some(
    (event) =>
      event.type === "runtime_request.updated" && event.runtimeRequest.status === "cancelled",
  );

describe("showCodexMcpCard", () => {
  let next = 0;
  const harness = (options: { readonly unattended?: boolean } = {}) =>
    Effect.gen(function* () {
      const requestId = RuntimeRequestId.make(`codex-card-${++next}`);
      const nativeRequestId = codexCardNativeRequestId("linear", `u-${next}`);
      const events: Array<ProviderAdapter.ProviderAdapterV2Event> = [];
      const notices: Array<[string, string]> = [];
      const tracked = yield* Deferred.make<Deferred.Deferred<CodexCardAnswer>>();
      const timer = yield* Deferred.make<void>();
      const grace = yield* Deferred.make<void>();
      const turnEnded = yield* Deferred.make<void>();
      const outcomeLimit = yield* Deferred.make<void>();
      let untracked = false;
      const artifacts = {
        node: { id: `node-${next}`, status: "waiting", completedAt: null },
        request: { id: requestId, status: "pending", resolvedAt: null },
        turnItem: {
          type: "approval_request",
          requestId,
          requestKind: "mcp-elicitation",
          status: "waiting",
          // What the builder was given; the card replaces it.
          options: [{ decision: "accept", label: "Approve" }],
        },
      } as unknown as CodexCardArtifacts;
      const run = (plan: CodexElicitationPlan) =>
        showCodexMcpCard(
          {
            build: Effect.succeed(artifacts),
            emit: (event) => Effect.sync(() => void events.push(event)),
            notice: (id, message) => Effect.sync(() => void notices.push([id, message])),
            track: (id, answer) =>
              id === requestId
                ? Deferred.succeed(tracked, answer).pipe(Effect.asVoid)
                : Effect.die("id"),
            untrack: () => Effect.sync(() => (untracked = true)),
            turnEnded: Deferred.await(turnEnded),
            unattendedTimer: Deferred.await(timer),
            answerInFlightGrace: Deferred.await(grace),
            commitOutcomeLimit: Deferred.await(outcomeLimit),
          },
          cardOf(plan),
          { nativeRequestId, unattended: options.unattended ?? false },
        ).pipe(Effect.forkChild);
      return {
        requestId,
        nativeRequestId,
        events,
        notices,
        run,
        answer: (value: CodexCardAnswer) =>
          Deferred.await(tracked).pipe(Effect.flatMap((answer) => Deferred.succeed(answer, value))),
        tracked: Deferred.await(tracked),
        fireTimer: Deferred.succeed(timer, undefined),
        endGrace: Deferred.succeed(grace, undefined),
        endTurn: Deferred.succeed(turnEnded, undefined),
        endOutcomeLimit: Deferred.succeed(outcomeLimit, undefined),
        untracked: () => untracked,
        cancelled: () => card_cancelled(events),
      };
    });

  it.effect("shows the card with only Decline and Cancel and sends the person's Submit", () =>
    Effect.gen(function* () {
      const card = yield* harness();
      const fiber = yield* card.run(planCodexMcpElicitation(teamForm, person));
      yield* card.answer({ decision: "accept", answers: { team: "Core" } });
      expect(yield* Fiber.join(fiber)).toEqual({
        action: "accept",
        content: { team: "Core" },
      });
      const item = card.events.find((event) => event.type === "turn_item.updated");
      expect(item?.type === "turn_item.updated" && item.turnItem).toMatchObject({
        type: "approval_request",
        options: ELICITATION_CARD_OPTIONS,
        elicitation: { mode: "form", serverName: "linear" },
      });
      expect(card.untracked()).toBe(true);
      expect(card.notices).toEqual([]);
    }),
  );

  it.effect("cancels an answer that does not fit, with a notice", () =>
    Effect.gen(function* () {
      const card = yield* harness();
      const fiber = yield* card.run(planCodexMcpElicitation(teamForm, person));
      yield* card.answer({
        decision: "accept",
        answers: { team: REDACTED_FORM_ANSWER },
        lost: true,
      });
      expect(yield* Fiber.join(fiber)).toEqual({ action: "cancel" });
      expect(card.notices).toEqual([
        [`${card.nativeRequestId}:invalid`, invalidAnswerNotice("linear")],
      ]);
    }),
  );

  it.effect("sends a link card's I'm done as a bare accept", () =>
    Effect.gen(function* () {
      const card = yield* harness();
      const fiber = yield* card.run(planCodexMcpElicitation(link("https://linear.app/a"), person));
      yield* card.answer({ decision: "accept" });
      expect(yield* Fiber.join(fiber)).toEqual({ action: "accept" });
    }),
  );

  it.effect("closes an unattended card nobody answered in time, with a notice", () =>
    Effect.gen(function* () {
      const card = yield* harness({ unattended: true });
      const fiber = yield* card.run(planCodexMcpElicitation(teamForm, person));
      yield* card.tracked;
      yield* card.fireTimer;
      expect(yield* Fiber.join(fiber)).toEqual({ action: "cancel" });
      const request = card.events
        .filter((event) => event.type === "runtime_request.updated")
        .at(-1);
      expect(request?.type === "runtime_request.updated" && request.runtimeRequest.status).toBe(
        "cancelled",
      );
      expect(card.notices).toEqual([
        [`${card.nativeRequestId}:timeout`, unattendedTimeoutNotice("linear")],
      ]);
      // A late answer is refused: the card is closing.
      expect(handOffClaudeFormAnswers(card.requestId, {})).toBe(false);
    }),
  );

  it.effect("waits for an answer already recorded when the timer fires", () =>
    Effect.gen(function* () {
      const card = yield* harness({ unattended: true });
      const fiber = yield* card.run(planCodexMcpElicitation(teamForm, person));
      yield* card.tracked;
      // The app recorded the person's Decline; its delivery is still on the way.
      expect(handOffClaudeFormAnswers(card.requestId, {})).toBe(true);
      yield* card.fireTimer;
      yield* card.answer({ decision: "decline" });
      expect(yield* Fiber.join(fiber)).toEqual({ action: "decline" });
      expect(card.notices).toEqual([]);
    }),
  );

  it.effect("cancels with a notice when a recorded answer never arrives", () =>
    Effect.gen(function* () {
      const card = yield* harness({ unattended: true });
      const fiber = yield* card.run(planCodexMcpElicitation(teamForm, person));
      yield* card.tracked;
      expect(handOffClaudeFormAnswers(card.requestId, {})).toBe(true);
      markClaudeFormAnswerCommitted({ type: "runtime-request.respond", requestId: card.requestId });
      yield* card.fireTimer;
      yield* card.endGrace;
      expect(yield* Fiber.join(fiber)).toEqual({ action: "cancel" });
      expect(card.notices).toEqual([
        [`${card.nativeRequestId}:undelivered`, undeliveredAnswerNotice("linear")],
      ]);
      // The card keeps what the record says; it is not closed as cancelled.
      expect(card.cancelled()).toBe(false);
    }),
  );

  it.effect(
    "closes the card when a recorded answer's commit fails during the wait (1520 review)",
    () =>
      Effect.gen(function* () {
        const card = yield* harness({ unattended: true });
        const fiber = yield* card.run(planCodexMcpElicitation(teamForm, person));
        yield* card.tracked;
        expect(handOffClaudeFormAnswers(card.requestId, {})).toBe(true);
        yield* card.fireTimer;
        // Let the call reach its wait for the recorded answer.
        for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
        // The commit fails: nothing was recorded, so the wait ends at once.
        forgetUncommittedFormAnswer({ type: "runtime-request.respond", requestId: card.requestId });
        expect(yield* Fiber.join(fiber)).toEqual({ action: "cancel" });
        expect(card.cancelled()).toBe(true);
        expect(card.notices).toEqual([
          [`${card.nativeRequestId}:undelivered`, undeliveredAnswerNotice("linear")],
        ]);
        // A later Submit is refused: the card is closing.
        expect(handOffClaudeFormAnswers(card.requestId, {})).toBe(false);
      }),
  );

  it.effect("sends an answer that arrives after its commit lands late (1520 review)", () =>
    Effect.gen(function* () {
      const card = yield* harness({ unattended: true });
      const fiber = yield* card.run(planCodexMcpElicitation(teamForm, person));
      yield* card.tracked;
      expect(handOffClaudeFormAnswers(card.requestId, {})).toBe(true);
      yield* card.fireTimer;
      yield* card.endGrace;
      for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
      // Past the grace, while the call waits on the commit, the answer arrives.
      yield* card.answer({ decision: "accept", answers: { team: "Core" } });
      markClaudeFormAnswerCommitted({ type: "runtime-request.respond", requestId: card.requestId });
      expect(yield* Fiber.join(fiber)).toEqual({ action: "accept", content: { team: "Core" } });
      expect(card.notices).toEqual([]);
    }),
  );

  it.effect(
    "refuses a later Submit when Codex was told cancel while a commit still ran (1520 review)",
    () =>
      Effect.gen(function* () {
        const card = yield* harness({ unattended: true });
        const fiber = yield* card.run(planCodexMcpElicitation(teamForm, person));
        yield* card.tracked;
        // Recorded, but its commit never settles within the limits.
        expect(handOffClaudeFormAnswers(card.requestId, {})).toBe(true);
        yield* card.fireTimer;
        yield* card.endGrace;
        for (let turn = 0; turn < 20; turn++) yield* Effect.yieldNow;
        yield* card.endOutcomeLimit;
        expect(yield* Fiber.join(fiber)).toEqual({ action: "cancel" });
        expect(card.notices).toEqual([
          [`${card.nativeRequestId}:undelivered`, undeliveredAnswerNotice("linear")],
        ]);
        // The commit may still land, so the card is left to the record and
        // the turn-end sweep; no second answer can resolve it.
        expect(card.cancelled()).toBe(false);
        expect(handOffClaudeFormAnswers(card.requestId, {})).toBe(false);
      }),
  );

  it.effect("closes an attended card when the turn that asked ends (1520 review)", () =>
    Effect.gen(function* () {
      const card = yield* harness();
      const fiber = yield* card.run(planCodexMcpElicitation(teamForm, person));
      yield* card.tracked;
      yield* card.endTurn;
      expect(yield* Fiber.join(fiber)).toEqual({ action: "cancel" });
      expect(card.cancelled()).toBe(true);
      expect(card.notices).toEqual([]);
      expect(card.untracked()).toBe(true);
      expect(handOffClaudeFormAnswers(card.requestId, {})).toBe(false);
    }),
  );
});

describe("redactElicitationAnswer", () => {
  it("keeps the person's form answers out of the protocol log", () => {
    const ids = new Set<string>();
    const asked = {
      direction: "incoming",
      stage: "decoded",
      payload: { id: 7, method: "mcpServer/elicitation/request", params: teamForm },
    } as const;
    expect(redactElicitationAnswer(asked, ids)).toBe(asked);
    const reply = {
      direction: "outgoing",
      stage: "decoded",
      payload: { id: 7, result: { action: "accept", content: { team: "Private team" } } },
    } as const;
    expect(redactElicitationAnswer(reply, ids)).toEqual({
      ...reply,
      payload: { id: 7, result: { action: "accept", content: { team: "[REDACTED]" } } },
    });
    // An outgoing request reusing the number leaves the marker for the reply.
    const again = {
      direction: "incoming",
      stage: "decoded",
      payload: { id: 9, method: "mcpServer/elicitation/request", params: teamForm },
    } as const;
    redactElicitationAnswer(again, ids);
    const request = {
      direction: "outgoing",
      stage: "decoded",
      payload: { id: 9, method: "thread/read", params: {} },
    } as const;
    expect(redactElicitationAnswer(request, ids)).toBe(request);
    expect(
      redactElicitationAnswer(
        {
          direction: "outgoing",
          stage: "decoded",
          payload: { id: 9, result: { action: "accept", content: { team: "Core" } } },
        },
        ids,
      ).payload,
    ).toEqual({ id: 9, result: { action: "accept", content: { team: "[REDACTED]" } } });
    // A reply to the string id "11" never consumes the numeric id 11's marker.
    redactElicitationAnswer(
      {
        direction: "incoming",
        stage: "decoded",
        payload: { id: 11, method: "mcpServer/elicitation/request", params: teamForm },
      },
      ids,
    );
    const stringReply = {
      direction: "outgoing",
      stage: "decoded",
      payload: { id: "11", result: { content: { team: "kept" } } },
    } as const;
    expect(redactElicitationAnswer(stringReply, ids)).toBe(stringReply);
    expect(
      redactElicitationAnswer(
        {
          direction: "outgoing",
          stage: "decoded",
          payload: { id: 11, result: { action: "accept", content: { team: "Core" } } },
        },
        ids,
      ).payload,
    ).toEqual({ id: 11, result: { action: "accept", content: { team: "[REDACTED]" } } });
    // Other responses are left as they are.
    const other = {
      direction: "outgoing",
      stage: "decoded",
      payload: { id: 8, result: { content: "kept" } },
    } as const;
    expect(redactElicitationAnswer(other, ids)).toBe(other);
  });
});

describe("codexCardAnswer", () => {
  it("takes the person's raw answers from the hand-off, once", () => {
    const requestId = RuntimeRequestId.make("codex-card-answer");
    expect(handOffClaudeFormAnswers(requestId, { handOff: { team: "Core" } })).toBe(true);
    expect(
      codexCardAnswer({ requestId, decision: "accept", answers: { team: REDACTED_FORM_ANSWER } }),
    ).toEqual({ decision: "accept", answers: { team: "Core" } });
    // Without the hand-off only the redacted summary is left: it is marked lost.
    expect(
      codexCardAnswer({ requestId, decision: "accept", answers: { team: REDACTED_FORM_ANSWER } }),
    ).toEqual({ decision: "accept", answers: { team: REDACTED_FORM_ANSWER }, lost: true });
    expect(codexCardAnswer({ requestId, decision: "decline" })).toEqual({ decision: "decline" });
    dropClaudeFormAnswers(requestId);
  });
});
