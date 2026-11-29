import { assert, describe, it } from "@effect/vitest";
import {
  type CardAnswerProvenance,
  type OrchestrationV2AppThread,
  OrchestrationV2AppThreadJson,
  type RuntimeMode,
  RuntimeRequestId,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";

import {
  fullAccessMayAccept,
  nextFullAccessRaise,
  withCreationRaise,
  withRuntimeModeSet,
} from "./FullAccessRaise.ts";

const CREATED = DateTime.makeUnsafe("2026-11-01T00:00:00Z");
const BEFORE = DateTime.makeUnsafe("2026-11-01T00:01:00Z");
const RAISED = DateTime.makeUnsafe("2026-11-01T00:02:00Z");
const AFTER = DateTime.makeUnsafe("2026-11-01T00:03:00Z");
const person: CardAnswerProvenance = { presence: "person", route: "own-app" };
const code: CardAnswerProvenance = { presence: "code", route: "fleet-window" };
const system: CardAnswerProvenance = { presence: "system", route: "server" };

const WAITING = RuntimeRequestId.make("request:waiting");
const LATER = RuntimeRequestId.make("request:later");
const card = (id: RuntimeRequestId, createdAt: DateTime.Utc) => ({ id, createdAt });

const thread = (runtimeMode: RuntimeMode, extra: Partial<OrchestrationV2AppThread> = {}) =>
  ({ runtimeMode, createdAt: CREATED, updatedAt: CREATED, ...extra }) as OrchestrationV2AppThread;

describe("FullAccessRaise (1550 AC-10)", () => {
  it("records the time and the raiser when a thread enters Full access", () => {
    assert.deepEqual(nextFullAccessRaise(thread("auto"), "full-access", RAISED, code), {
      at: RAISED,
      by: code,
    });
    assert.deepEqual(nextFullAccessRaise(thread("auto"), "full-access", RAISED, undefined), {
      at: RAISED,
    });
  });

  it("drops the record when the mode is lowered", () => {
    const raised = withRuntimeModeSet(thread("auto"), "full-access", RAISED, person);
    const lowered = withRuntimeModeSet(raised, "approval-required", AFTER, undefined);
    assert.strictEqual(lowered.runtimeMode, "approval-required");
    assert.isFalse("fullAccessRaise" in lowered);
    assert.strictEqual(lowered.updatedAt, AFTER);
  });

  it("keeps the time on a repeated set, and only a person becomes the raiser", () => {
    const byCode = thread("full-access", { fullAccessRaise: { at: RAISED, by: code } });
    assert.deepEqual(nextFullAccessRaise(byCode, "full-access", AFTER, code), {
      at: RAISED,
      by: code,
    });
    assert.deepEqual(nextFullAccessRaise(byCode, "full-access", AFTER, system), {
      at: RAISED,
      by: code,
    });
    assert.deepEqual(nextFullAccessRaise(byCode, "full-access", AFTER, person), {
      at: RAISED,
      by: person,
    });
    const byPerson = thread("full-access", { fullAccessRaise: { at: RAISED, by: person } });
    assert.deepEqual(nextFullAccessRaise(byPerson, "full-access", AFTER, code), {
      at: RAISED,
      by: person,
    });
  });

  it("lists the cards waiting when the thread enters Full access, and keeps the list on a repeated set", () => {
    const raised = withRuntimeModeSet(thread("auto"), "full-access", RAISED, code, [WAITING]);
    assert.deepEqual(raised.fullAccessRaise, { at: RAISED, by: code, pendingAtRaise: [WAITING] });
    assert.deepEqual(withRuntimeModeSet(raised, "full-access", AFTER, code, []).fullAccessRaise, {
      at: RAISED,
      by: code,
      pendingAtRaise: [WAITING],
    });
    assert.deepEqual(nextFullAccessRaise(raised, "full-access", AFTER, person), {
      at: RAISED,
      by: person,
      pendingAtRaise: [WAITING],
    });
  });

  it("dates a thread created in Full access from its creation", () => {
    assert.deepEqual(withCreationRaise(thread("full-access")).fullAccessRaise, {
      at: CREATED,
      pendingAtRaise: [],
    });
    assert.isFalse("fullAccessRaise" in withCreationRaise(thread("auto")));
    // A fork never inherits its source's raiser.
    const fork = withCreationRaise(
      thread("full-access", { fullAccessRaise: { at: BEFORE, by: person } }),
    );
    assert.deepEqual(fork.fullAccessRaise, { at: CREATED, pendingAtRaise: [] });
  });

  it("judges a raise from before the list by strict time, and any card after a person's raise", () => {
    const window = (by?: CardAnswerProvenance) => ({
      raise: by === undefined ? { at: RAISED } : { at: RAISED, by },
      unrecordedSince: CREATED,
    });
    assert.isFalse(fullAccessMayAccept(card(WAITING, BEFORE), window(code)));
    assert.isFalse(fullAccessMayAccept(card(WAITING, BEFORE), window()));
    assert.isFalse(fullAccessMayAccept(card(WAITING, BEFORE), window(system)));
    assert.isTrue(fullAccessMayAccept(card(WAITING, BEFORE), window(person)));
    // Same millisecond as the raise: order unknown, so it stays with the person.
    assert.isFalse(fullAccessMayAccept(card(WAITING, RAISED), window(code)));
    assert.isFalse(fullAccessMayAccept(card(WAITING, RAISED), window()));
    assert.isTrue(fullAccessMayAccept(card(LATER, AFTER), window(code)));
    // No record: counted from the thread's creation.
    const unrecorded = { raise: undefined, unrecordedSince: CREATED };
    const olderThanThread = DateTime.makeUnsafe("2026-10-31T00:00:00Z");
    assert.isFalse(fullAccessMayAccept(card(WAITING, olderThanThread), unrecorded));
    assert.isTrue(fullAccessMayAccept(card(WAITING, CREATED), unrecorded));
    assert.isTrue(fullAccessMayAccept(card(WAITING, BEFORE), unrecorded));
  });

  it("judges by the waiting list, not the clock (review round 3)", () => {
    const byCode = withRuntimeModeSet(thread("auto"), "full-access", RAISED, code, [WAITING]);
    const unnamed = withRuntimeModeSet(thread("auto"), "full-access", RAISED, undefined, [WAITING]);
    for (const raised of [byCode, unnamed]) {
      const window = { raise: raised.fullAccessRaise, unrecordedSince: CREATED };
      // Recorded in the same millisecond as the raise, before it: stays with the person.
      assert.isFalse(fullAccessMayAccept(card(WAITING, RAISED), window));
      // Recorded in the same millisecond, after it: arrived during Full access.
      assert.isTrue(fullAccessMayAccept(card(LATER, RAISED), window));
      // The clock stepped back: the raise reads earlier than the waiting card.
      assert.isFalse(fullAccessMayAccept(card(WAITING, AFTER), window));
      // ...and a later card reads earlier than the raise: still accepted (0936 AC-03).
      assert.isTrue(fullAccessMayAccept(card(LATER, BEFORE), window));
    }
    // A person's raise accepts every card, listed or not.
    const byPerson = withRuntimeModeSet(thread("auto"), "full-access", RAISED, person, [WAITING]);
    const personWindow = { raise: byPerson.fullAccessRaise, unrecordedSince: CREATED };
    assert.isTrue(fullAccessMayAccept(card(WAITING, BEFORE), personWindow));
    assert.isTrue(fullAccessMayAccept(card(LATER, AFTER), personWindow));
    // A thread created in Full access accepts every card it gets, even one dated before it.
    const created = withCreationRaise(thread("full-access"));
    const createdWindow = { raise: created.fullAccessRaise, unrecordedSince: CREATED };
    assert.isTrue(fullAccessMayAccept(card(LATER, CREATED), createdWindow));
    assert.isTrue(fullAccessMayAccept(card(LATER, BEFORE), createdWindow));
  });

  it("decodes a stored raise from before the list and judges it by strict time", () => {
    const decoded = Schema.decodeSync(OrchestrationV2AppThreadJson)({
      createdBy: "user",
      creationSource: "web",
      id: "thread-1",
      projectId: "project-1",
      title: "Thread",
      providerInstanceId: "codex",
      modelSelection: { instanceId: "codex", model: "gpt-5.1-codex" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
      activeProviderThreadId: null,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: "thread-1" },
      forkedFrom: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:02:00.000Z",
      archivedAt: null,
      deletedAt: null,
      fullAccessRaise: { at: "2026-11-01T00:02:00.000Z", by: code },
    });
    assert.isUndefined(decoded.fullAccessRaise?.pendingAtRaise);
    const window = { raise: decoded.fullAccessRaise, unrecordedSince: CREATED };
    assert.isFalse(fullAccessMayAccept(card(LATER, RAISED), window));
    assert.isTrue(fullAccessMayAccept(card(LATER, AFTER), window));
  });
});
