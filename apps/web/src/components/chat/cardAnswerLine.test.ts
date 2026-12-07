import {
  EnvironmentId,
  GMAIL_SEND_DECLINE,
  type CardAnswerProvenance,
} from "@specweave-studio/contracts";
import {
  BearerConnectionProfile,
  BearerConnectionTarget,
  PrimaryConnectionTarget,
  RelayConnectionTarget,
  type ConnectionCatalogEntry,
  type ConnectionRoute,
} from "@specweave-studio/client-runtime/connection";
import * as Option from "effect/Option";
import { describe, expect, it } from "vite-plus/test";

import { englishPhrase } from "../../i18n";
import {
  CARD_ANSWER_LINE_PHRASES,
  cardAnswerLine,
  isAcceptDecision,
  isFleetTailnetRoute,
  personOnlyAcceptBlocked,
  personOnlyAnswerRefusal,
  personOnlyTailnetNote,
  resolvedApprovalAnswer,
  resolvedCardAnswer,
  resolvedQuestionAnswer,
} from "./cardAnswerLine";

const line = (
  answeredBy: CardAnswerProvenance | undefined,
  context: Partial<Parameters<typeof cardAnswerLine>[2]> = {},
) => cardAnswerLine(englishPhrase, answeredBy, { accepted: true, ...context });

describe("cardAnswerLine (1550 AC-09)", () => {
  it("shows no line when the card records no answeredBy", () => {
    expect(line(undefined, { machineName: "Desk" })).toBeNull();
  });

  it("names the person's own machine", () => {
    expect(line({ presence: "person", route: "own-app", machineLabel: "Desk" })).toBe(
      "Answered by you on Desk",
    );
    expect(line({ presence: "person", route: "paired-window" }, { machineName: "Desk" })).toBe(
      "Answered by you on Desk",
    );
    expect(line({ presence: "person", route: "own-app" })).toBe("Answered by you");
  });

  it("names the device for a Connect device or phone", () => {
    expect(
      line({
        presence: "person",
        route: "connect-device",
        deviceLabel: "Work laptop",
        deviceShortId: "AB12",
      }),
    ).toBe("Answered from Work laptop (AB12)");
    expect(line({ presence: "person", route: "phone", deviceLabel: "iPhone" })).toBe(
      "Answered from iPhone",
    );
    expect(line({ presence: "person", route: "phone" }, { machineName: "Desk" })).toBe(
      "Answered from your phone",
    );
    expect(line({ presence: "person", route: "connect-device" })).toBe(
      "Answered from a device you approved",
    );
  });

  it("says Full access accepted only an accept by the app itself", () => {
    expect(line({ presence: "system", route: "server" })).toBe(
      "Accepted automatically (Full access)",
    );
    // Settle, timers and update closures cancel the card: no line.
    expect(line({ presence: "system", route: "server" }, { accepted: false })).toBeNull();
  });

  it("names the agent's thread and machine", () => {
    const agent: CardAnswerProvenance = {
      presence: "code",
      route: "worker-grant",
      machineLabel: "Hub",
      threadId: "thread-1",
    };
    expect(line(agent, { threadTitle: "Fix the login" })).toBe("Answered by Fix the login on Hub");
    expect(line(agent)).toBe("Answered by an agent on Hub");
    expect(
      line(
        { presence: "code", route: "worker-grant", threadId: "thread-1" },
        { threadTitle: "Fix the login", machineName: "Desk" },
      ),
    ).toBe("Answered by Fix the login");
    expect(line({ presence: "code", route: "mcp-client", threadId: "thread-1" })).toBe(
      "Answered by an agent",
    );
  });

  it("names code by the machine it came from, never the card's for another machine", () => {
    expect(
      line(
        { presence: "code", route: "fleet-window", machineLabel: "Hub" },
        { machineName: "Desk" },
      ),
    ).toBe("Answered by code on Hub");
    expect(line({ presence: "code", route: "management-key" }, { machineName: "Desk" })).toBe(
      "Answered by code on another machine",
    );
    expect(line({ presence: "code", route: "local-cli" }, { machineName: "Desk" })).toBe(
      "Answered by code on Desk",
    );
    expect(line({ presence: "code", route: "unknown" })).toBe("Answered by code");
  });

  it("lists every phrase it can show", () => {
    const shown = [
      line({ presence: "person", route: "own-app", machineLabel: "{machine}" }),
      line({ presence: "code", route: "local-cli", machineLabel: "{machine}" }),
      personOnlyTailnetNote(englishPhrase, "{machine}"),
    ];
    for (const phrase of shown) expect(CARD_ANSWER_LINE_PHRASES).toContain(phrase);
  });
});

const ENVIRONMENT_ID = EnvironmentId.make("environment-b");

function bearer(
  id: string,
  httpBaseUrl: string,
  authorization?: "studio-connect",
): ConnectionRoute {
  return {
    target: new BearerConnectionTarget({
      environmentId: ENVIRONMENT_ID,
      label: "Desk",
      connectionId: id,
    }),
    profile: Option.some(
      new BearerConnectionProfile({
        connectionId: id,
        environmentId: ENVIRONMENT_ID,
        label: "Desk",
        httpBaseUrl,
        wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
        ...(authorization === undefined ? {} : { authorization }),
      }),
    ),
  };
}

const RELAY: ConnectionRoute = {
  target: new RelayConnectionTarget({ environmentId: ENVIRONMENT_ID, label: "Desk" }),
  profile: Option.none(),
};
const TAILNET = bearer("tailnet", "https://desk.tail1234.ts.net/");
const LAN = bearer("lan", "http://192.168.1.10:8319/");

const entryOf = (...routes: ReadonlyArray<ConnectionRoute>): ConnectionCatalogEntry => ({
  target: routes[0]!.target,
  profile: routes[0]!.profile,
  alternateRoutes: routes.slice(1),
  enabled: true,
});

describe("isFleetTailnetRoute (1550 AC-06)", () => {
  it("is true when the window is on a stored bearer at a tailnet address", () => {
    expect(
      isFleetTailnetRoute({ activeTarget: TAILNET.target, entry: entryOf(RELAY, TAILNET) }),
    ).toBe(true);
  });

  it("is false over Connect, the LAN, or before a route is in use", () => {
    const entry = entryOf(RELAY, LAN, TAILNET);
    expect(isFleetTailnetRoute({ activeTarget: RELAY.target, entry })).toBe(false);
    expect(isFleetTailnetRoute({ activeTarget: LAN.target, entry })).toBe(false);
    expect(isFleetTailnetRoute({ activeTarget: null, entry })).toBe(false);
    expect(isFleetTailnetRoute({ activeTarget: TAILNET.target, entry: null })).toBe(false);
  });

  it("is false for a tailnet route that signs in with the Connect credential", () => {
    const connectOnTailnet = bearer("tailnet", "https://desk.tail1234.ts.net/", "studio-connect");
    expect(
      isFleetTailnetRoute({
        activeTarget: connectOnTailnet.target,
        entry: entryOf(connectOnTailnet),
      }),
    ).toBe(false);
  });

  it("is false for the window's own server on a tailnet address", () => {
    const primary = new PrimaryConnectionTarget({
      environmentId: ENVIRONMENT_ID,
      label: "Desk",
      httpBaseUrl: "https://desk.tail1234.ts.net/",
      wsBaseUrl: "wss://desk.tail1234.ts.net/",
    });
    expect(
      isFleetTailnetRoute({
        activeTarget: primary,
        entry: { target: primary, profile: Option.none(), enabled: true },
      }),
    ).toBe(false);
  });
});

describe("personOnlyAcceptBlocked (1550 AC-06)", () => {
  const onTailnet = { activeTarget: TAILNET.target, entry: entryOf(RELAY, TAILNET) };

  it("blocks on a tailnet bearer route when the machine says the session is code", () => {
    expect(personOnlyAcceptBlocked({ ...onTailnet, sessionPresence: "code" })).toBe(true);
  });

  it("does not block a window the owner paired by hand at a tailnet address", () => {
    // Same route shape as fleet pairing; the machine classifies it as a person.
    expect(personOnlyAcceptBlocked({ ...onTailnet, sessionPresence: "person" })).toBe(false);
  });

  it("does not block before the machine answers, or on a machine that does not say", () => {
    expect(personOnlyAcceptBlocked({ ...onTailnet, sessionPresence: null })).toBe(false);
    expect(personOnlyAcceptBlocked({ ...onTailnet, sessionPresence: undefined })).toBe(false);
  });

  it("does not block off the tailnet even for a code session", () => {
    const entry = entryOf(RELAY, LAN, TAILNET);
    expect(
      personOnlyAcceptBlocked({ activeTarget: LAN.target, entry, sessionPresence: "code" }),
    ).toBe(false);
    expect(
      personOnlyAcceptBlocked({ activeTarget: RELAY.target, entry, sessionPresence: "code" }),
    ).toBe(false);
  });
});

describe("card answer helpers", () => {
  it("treats every decision but decline and cancel as an accept (AC-03)", () => {
    expect(["accept", "acceptForSession", "acceptAlways"].every(isAcceptDecision)).toBe(true);
    expect(isAcceptDecision("decline")).toBe(false);
    expect(isAcceptDecision("cancel")).toBe(false);
  });

  it("says where to answer a person-only card", () => {
    expect(personOnlyTailnetNote(englishPhrase, "Desk")).toBe(
      "Answer this over SpecWithCode Connect or in Desk's own app.",
    );
  });

  it("reads a resolved approval's answer and whether it accepted", () => {
    const base = {
      type: "approval_request",
      answeredBy: { presence: "system", route: "server" },
    } as const;
    expect(resolvedApprovalAnswer({ ...base, status: "completed" } as never)).toEqual({
      answeredBy: base.answeredBy,
      accepted: true,
    });
    expect(resolvedApprovalAnswer({ ...base, status: "cancelled" } as never)).toEqual({
      answeredBy: base.answeredBy,
      accepted: false,
    });
    expect(resolvedApprovalAnswer({ ...base, status: "running" } as never)).toBeNull();
    expect(
      resolvedApprovalAnswer({ type: "approval_request", status: "completed" } as never),
    ).toBeNull();
    expect(resolvedApprovalAnswer(undefined)).toBeNull();
  });

  it("reads a dismissed question's answer from the item, which has no questionAnswer", () => {
    const dismissed = {
      type: "user_input_request",
      status: "cancelled",
      answeredBy: { presence: "person", route: "own-app", machineLabel: "Desk" },
    } as never;
    const closed = { answeredBy: { presence: "person", route: "own-app", machineLabel: "Desk" } };
    expect(resolvedQuestionAnswer(dismissed)).toEqual({ ...closed, accepted: false });
    expect(resolvedCardAnswer(dismissed)).toEqual({ ...closed, accepted: false });
    const answeredBy = resolvedCardAnswer(dismissed)?.answeredBy;
    expect(line(answeredBy, { accepted: false })).toBe("Answered by you on Desk");
    // The app closing it (settle, timers) shows no line.
    const settled = {
      type: "user_input_request",
      status: "cancelled",
      answeredBy: { presence: "system", route: "server" },
    } as never;
    expect(line(resolvedCardAnswer(settled)?.answeredBy, { accepted: false })).toBeNull();
    // Still open, recording no one, or answered (its decision card shows the line): none here.
    expect(
      resolvedQuestionAnswer({ ...(dismissed as object), status: "waiting" } as never),
    ).toBeNull();
    expect(
      resolvedQuestionAnswer({ type: "user_input_request", status: "cancelled" } as never),
    ).toBeNull();
    expect(
      resolvedQuestionAnswer({
        ...(dismissed as object),
        status: "completed",
        questionAnswer: { requestId: "q", answers: { q1: "Yes" } },
      } as never),
    ).toBeNull();
  });
});

describe("personOnlyAnswerRefusal (1550 AC-06): the composer's typed answer", () => {
  const NOTE = "Answer this over SpecWithCode Connect or in Desk's own app.";
  const refusal = (
    requestId: string,
    answers: Record<string, unknown>,
    blockedOn: string | null = "Desk",
  ) => personOnlyAnswerRefusal({ tx: englishPhrase, blockedOn, requestId, answers });

  it("shows the note instead of sending a typed reply to a Gmail-send card", () => {
    // Any reply but the decline sends the mail, so a typed one is an accept.
    expect(refusal("gmail-send:draft-1", { q: "Yes, send it" })).toBe(NOTE);
    expect(refusal("update-reopen:gmail-send:draft-1", { q: "ok" })).toBe(NOTE);
    expect(refusal("gmail-send:draft-1", { q: ["Send"] })).toBe(NOTE);
  });

  it("shows the note instead of sending a typed approval to a project-action card", () => {
    // A typed reply answers the card's deciding question under its own id.
    expect(refusal("project-action:add-folder:1", { approval: "Approve, go ahead" })).toBe(NOTE);
    // Values outside the approval question decide nothing (1687 reach card).
    expect(
      refusal("project-action:assistant_reach:1", { projects: ["project:a"], approval: "Decline" }),
    ).toBeNull();
    expect(refusal("project-action:assistant_reach:1", { projects: ["project:a"] })).toBeNull();
  });

  it("still sends the card's decline", () => {
    expect(refusal("gmail-send:draft-1", { q: GMAIL_SEND_DECLINE })).toBeNull();
    expect(refusal("project-action:add-folder:1", { approval: "Decline" })).toBeNull();
  });

  it("sends anything off a blocked route, and every other question", () => {
    expect(refusal("gmail-send:draft-1", { q: "Yes, send it" }, null)).toBeNull();
    expect(refusal("ask-user:1", { q: "Postgres" })).toBeNull();
  });
});
