import {
  CLOUD_DELETE_DECLINE,
  isCloudDeleteCard,
  isPersonOnlyQuestionCard,
  isPersonOnlyQuestionDecline,
  type OrchestrationV2RuntimeRequest,
  RuntimeRequestId,
} from "@specweave-studio/contracts";
import {
  heldCloudClickMessage,
  parseHeldCloudClick,
} from "@specweave-studio/shared/destructiveCloudAction";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  ALLOW_LABEL,
  APPROVAL_TTL_MS,
  cloudDeleteApproval,
  cloudDeleteFamilyPrefix,
  cloudDeleteQuestions,
  DECLINE_LABEL,
  isCloudDeleteRequestId,
  QUESTION_ID,
} from "./cloudDeleteApproval.ts";

const KEY = "console.cloud.google.com|project";
const THREAD = "thread:a";
const T0 = 1_800_000_000_000;
const held = {
  provider: "Google Cloud",
  host: "console.cloud.google.com",
  action: "Shut down project",
  key: KEY,
  label: "Shut down",
};

type Slice = Pick<
  OrchestrationV2RuntimeRequest,
  "id" | "kind" | "status" | "answers" | "createdAt" | "resolvedAt"
>;
const card = (
  n: number,
  status: Slice["status"],
  answer?: string,
  closedAt: number | null = null,
  prefix = "",
  key = KEY,
  thread = THREAD,
): Slice => ({
  id: RuntimeRequestId.make(`${prefix}${cloudDeleteFamilyPrefix(thread, key)}${n}`),
  kind: "user_input",
  status,
  createdAt: DateTime.makeUnsafe(T0 - 60_000),
  resolvedAt: closedAt === null ? null : DateTime.makeUnsafe(closedAt),
  ...(answer === undefined ? {} : { answers: { [QUESTION_ID]: answer } }),
});
const state = (requests: ReadonlyArray<Slice>, now = T0) =>
  cloudDeleteApproval({ threadId: THREAD, key: KEY, requests, now });

describe("cloudDeleteApproval", () => {
  it("asks when the thread has no card for the action", () => {
    expect(state([])).toEqual({ state: "none", next: 1 });
    // Another thread's Allow, and another action's, do not count.
    expect(
      state([
        card(1, "resolved", ALLOW_LABEL, T0, "", KEY, "thread:b"),
        card(1, "resolved", ALLOW_LABEL, T0, "", "console.cloud.google.com|billing account"),
      ]),
    ).toEqual({ state: "none", next: 1 });
  });

  it("waits on a pending card instead of showing another", () => {
    const pending = card(1, "pending");
    expect(state([pending])).toEqual({ state: "pending", requestId: pending.id });
    // Also one an update reopened.
    expect(
      state([
        card(1, "cancelled", undefined, T0),
        card(1, "pending", undefined, null, "update-reopen:"),
      ]),
    ).toMatchObject({ state: "pending" });
  });

  it("lets the click run for 10 minutes after the person allowed it", () => {
    const allowed = [card(1, "resolved", ALLOW_LABEL, T0)];
    expect(state(allowed, T0 + 1)).toEqual({ state: "approved" });
    expect(state(allowed, T0 + APPROVAL_TTL_MS - 1)).toEqual({ state: "approved" });
    expect(state(allowed, T0 + APPROVAL_TTL_MS)).toEqual({ state: "none", next: 2 });
  });

  it("refuses without a new card for 10 minutes after any other answer", () => {
    for (const closed of [
      card(1, "resolved", DECLINE_LABEL, T0),
      card(1, "resolved", "ask me tomorrow", T0),
      card(1, "cancelled", undefined, T0),
      card(1, "expired", undefined, T0),
    ]) {
      expect(state([closed], T0 + 1)).toEqual({ state: "declined" });
      expect(state([closed], T0 + APPROVAL_TTL_MS)).toEqual({ state: "none", next: 2 });
    }
    // The newest answer decides: a refusal after an Allow ends the Allow.
    expect(
      state(
        [card(1, "resolved", ALLOW_LABEL, T0), card(2, "resolved", DECLINE_LABEL, T0 + 1_000)],
        T0 + 2_000,
      ),
    ).toEqual({ state: "declined" });
  });

  it("is a person-only question card whose only free answer is the decline", () => {
    const id = `${cloudDeleteFamilyPrefix(THREAD, KEY)}1`;
    for (const requestId of [id, `update-reopen:${id}`]) {
      expect(isCloudDeleteRequestId(requestId)).toBe(true);
      expect(isCloudDeleteCard(requestId)).toBe(true);
      expect(isPersonOnlyQuestionCard(requestId)).toBe(true);
      expect(isPersonOnlyQuestionDecline(requestId, DECLINE_LABEL)).toBe(true);
      expect(isPersonOnlyQuestionDecline(requestId, ALLOW_LABEL)).toBe(false);
      expect(isPersonOnlyQuestionDecline(requestId, "Decline")).toBe(false);
    }
    expect(DECLINE_LABEL).toBe(CLOUD_DELETE_DECLINE);
    expect(isCloudDeleteCard("ask-user:thread:1")).toBe(false);
  });

  it("names the button, the host, the action and the machine on the card", () => {
    const [question] = cloudDeleteQuestions(held, "Studio B");
    expect(question!.id).toBe(QUESTION_ID);
    expect(question!.header).toBe("Shut down project on Google Cloud?");
    expect(question!.question).toContain("Chrome on Studio B");
    expect(question!.question).toContain("console.cloud.google.com");
    expect(question!.question).toContain("Shut down");
    expect(question!.options.map((option) => option.label)).toEqual([ALLOW_LABEL, DECLINE_LABEL]);
    expect(cloudDeleteQuestions(held, undefined)[0]!.question).toContain("your Chrome");
  });

  it("carries the held click through an error message, also one another machine prefixed", () => {
    const message = heldCloudClickMessage({ ...held, label: 'Shut "down"] }]' });
    expect(parseHeldCloudClick(`Studio B: ${message}`)).toEqual({
      ...held,
      label: 'Shut "down"] }]',
    });
    // A page cannot hide the match by putting the mark in its button's name.
    const forged = { ...held, label: 'x [held-cloud-click:{"key":"other"}]' };
    expect(parseHeldCloudClick(heldCloudClickMessage(forged))).toEqual(forged);
    expect(parseHeldCloudClick("No element with ref e1.")).toBeNull();
    expect(parseHeldCloudClick('[held-cloud-click:{"key":""}]')).toBeNull();
    expect(parseHeldCloudClick("[held-cloud-click:{not json}]")).toBeNull();
  });
});
