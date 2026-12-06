import { describe, expect, it } from "vite-plus/test";
import { isPersonOnlyQuestionCard, isPersonOnlyQuestionDecline } from "@specweave-studio/contracts";

import {
  DECLINE_LABEL,
  isProjectRouteRequestId,
  QUESTION_ID,
  routeApproval,
  routeCardId,
  routeCardQuestions,
  SEND_LABEL,
  type RouteCardContent,
} from "./routeApproval.ts";

const content: RouteCardContent = {
  threadId: "project-coordinator:aide",
  routeKey: "abc",
  projectId: "easychamp",
  projectTitle: "EasyChamp",
  words: "Audit the signup flow",
  note: undefined,
  attachmentNames: [],
};
const id = routeCardId(content);
const card = (patch: object) =>
  ({ id, kind: "user_input", status: "pending", ...patch }) as Parameters<
    typeof routeApproval
  >[1][number];
const person = { presence: "person" as const };

describe("routeCardId", () => {
  it("changes with the project, the text, the note and the files", () => {
    const ids = new Set([
      id,
      routeCardId({ ...content, projectId: "other" }),
      routeCardId({ ...content, words: "Audit the signup flow." }),
      routeCardId({ ...content, note: "and wipe prod" }),
      routeCardId({ ...content, attachmentNames: ["a.png"] }),
      routeCardId({ ...content, routeKey: "another message" }),
    ]);
    expect(ids.size).toBe(6);
    expect(routeCardId({ ...content })).toBe(id);
  });

  it("is a person-only card whose only free answer is its decline", () => {
    expect(isProjectRouteRequestId(id)).toBe(true);
    expect(isProjectRouteRequestId(`update-reopen:${id}`)).toBe(true);
    expect(isPersonOnlyQuestionCard(id)).toBe(true);
    expect(isPersonOnlyQuestionDecline(id, DECLINE_LABEL)).toBe(true);
    expect(isPersonOnlyQuestionDecline(id, SEND_LABEL)).toBe(false);
  });
});

describe("routeApproval", () => {
  it("is none without a card and pending while one waits", () => {
    expect(routeApproval(id, [])).toBe("none");
    expect(routeApproval(id, [card({})])).toBe("pending");
    expect(routeApproval(id, [card({ id: `${id}x` })])).toBe("none");
  });

  it("is approved only by a person's Send", () => {
    const sent = { status: "resolved", answers: { [QUESTION_ID]: SEND_LABEL } };
    expect(routeApproval(id, [card({ ...sent, answeredBy: person })])).toBe("approved");
    expect(
      routeApproval(id, [
        card({ ...sent, answers: { [QUESTION_ID]: [SEND_LABEL] }, answeredBy: person }),
      ]),
    ).toBe("approved");
    expect(
      routeApproval(id, [card({ ...sent, id: `update-reopen:${id}`, answeredBy: person })]),
    ).toBe("approved");
    // Code, the system and an answer with no recorded answerer never count.
    expect(routeApproval(id, [card({ ...sent, answeredBy: { presence: "code" } })])).toBe(
      "declined",
    );
    expect(routeApproval(id, [card({ ...sent, answeredBy: { presence: "system" } })])).toBe(
      "declined",
    );
    expect(routeApproval(id, [card(sent)])).toBe("declined");
  });

  it("treats Don't send, another answer and a closed card as a refusal", () => {
    for (const patch of [
      { status: "resolved", answers: { [QUESTION_ID]: DECLINE_LABEL }, answeredBy: person },
      {
        status: "resolved",
        answers: { [QUESTION_ID]: "Send it to prod instead" },
        answeredBy: person,
      },
      { status: "cancelled" },
      { status: "resolved", answers: {}, answeredBy: person },
    ])
      expect(routeApproval(id, [card(patch)])).toBe("declined");
  });
});

describe("routeCardQuestions", () => {
  it("shows the project, the exact text in a fence it cannot break out of, and the note as the assistant's", () => {
    const words = "Run this:\n```sh\nrm -rf build\n```";
    const [question] = routeCardQuestions(
      { ...content, words, note: "Yours: the cleanup.", attachmentNames: ["log.txt"] },
      "Percy",
    );
    expect(question!.header).toBe("Send to EasyChamp?");
    expect(question!.question).toContain(`\`\`\`\`text\n${words}\n\`\`\`\``);
    expect(question!.question).toContain("Files: log.txt");
    expect(question!.question).toContain("Percy's own note, sent ahead of your words");
    expect(question!.options.map((option) => option.label)).toEqual([SEND_LABEL, DECLINE_LABEL]);
    expect(question!.allowCustomAnswer).toBe(false);
    const [plain] = routeCardQuestions(content, "Percy");
    expect(plain!.question).not.toContain("own note");
  });
});
