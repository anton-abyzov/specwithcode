import { describe, expect, it } from "@effect/vitest";
import { WS_METHODS } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import { refusesOwnerOnlyRpc } from "../auth/RpcAuthorization.ts";
import {
  LINUX,
  OTHER_PROJECT,
  outgoing,
  PERSONAL,
  PROJECT,
} from "./CoordinatorMessageReceiver.testkit.ts";
import { listCoordinatorMessages, toCoordinatorMessageView } from "./CoordinatorMessageRpc.ts";
import { layerMemory } from "./CoordinatorMessageStore.ts";

const step = (id: string, projectId: typeof PROJECT, receivedAt = 0) =>
  outgoing(id, "request", {
    projectId,
    receivedAt,
    direction: "incoming",
    userStep: { text: "Please check", environmentId: LINUX },
  });

describe("projects.coordinatorMessages", () => {
  it("is the owner's read: a peer coordinator's key is refused", () => {
    const method = WS_METHODS.projectsCoordinatorMessages;
    expect(
      refusesOwnerOnlyRpc(method, { kind: "coordinator", environmentId: "linux" as never }),
    ).toBe(true);
    expect(refusesOwnerOnlyRpc(method, { kind: "device", id: "laptop" } as never)).toBe(false);
  });

  it.effect("lists one project's messages oldest first, without refused ones", () =>
    Effect.gen(function* () {
      const snapshot = yield* listCoordinatorMessages({ projectId: PROJECT });
      expect(snapshot.messages.map((message) => message.externalId)).toEqual([
        "message-first",
        "message-second",
      ]);
    }).pipe(
      Effect.provide(
        layerMemory([
          outgoing("message-second", "finding", { receivedAt: 20 }),
          outgoing("message-refused", "finding", { receivedAt: 5, state: "refused" }),
          outgoing("message-other", "finding", { receivedAt: 1, projectId: OTHER_PROJECT }),
          outgoing("message-first", "problem", { receivedAt: 10 }),
        ]),
      ),
    ),
  );

  it.effect(
    "groups only incoming steps for the requested projects and distinguishes empty batches",
    () =>
      Effect.gen(function* () {
        const batch = yield* listCoordinatorMessages({
          projectId: PROJECT,
          otherStepProjectIds: [OTHER_PROJECT, PROJECT, OTHER_PROJECT],
        });
        expect(batch.messages.map((row) => row.id)).toEqual(["row-here"]);
        expect(
          batch.otherSteps?.map(({ projectId, messages }) => [
            projectId,
            messages.map((row) => row.id),
          ]),
        ).toEqual([[OTHER_PROJECT, ["row-earlier", "row-later"]]]);
        const empty = yield* listCoordinatorMessages({
          projectId: PROJECT,
          otherStepProjectIds: [],
        });
        expect(empty.otherSteps).toEqual([]);
        const conversation = yield* listCoordinatorMessages({ projectId: PROJECT });
        expect(conversation.otherSteps).toBeUndefined();
        expect(conversation.messages).toHaveLength(3);
      }).pipe(
        Effect.provide(
          layerMemory([
            step("here", PROJECT),
            step("unrequested", PERSONAL),
            step("later", OTHER_PROJECT, 20),
            { ...step("earlier", OTHER_PROJECT, 10), state: "quiet" },
            { ...step("refused", OTHER_PROJECT), state: "refused" },
            { ...step("held", OTHER_PROJECT), state: "held" },
            { ...step("outgoing", PROJECT), direction: "outgoing" },
            outgoing("no-step", "finding", { direction: "incoming" }),
          ]),
        ),
      ),
  );

  it("never shows admission or membership bookkeeping", () => {
    const view = toCoordinatorMessageView(
      outgoing("message-view", "reply", {
        outgoingMembership: "membership-secret",
        receiverMessageId: "message-on-linux",
        sourceRunId: "run-1",
      }),
    );
    expect(view).not.toHaveProperty("outgoingMembership");
    expect(view).not.toHaveProperty("clientRequestIds");
    expect(view).not.toHaveProperty("dedupeKey");
    expect(view).not.toHaveProperty("logicalProjectId");
    expect(view).toMatchObject({
      receiverMessageId: "message-on-linux",
      replyTo: "message-from-linux",
      sourceRunId: "run-1",
    });
  });
});
