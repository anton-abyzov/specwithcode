import { assert, describe, it } from "@effect/vitest";
import type {
  CardAnswerProvenance,
  OrchestrationV2AppThread,
  RuntimeMode,
} from "@specweave-studio/contracts";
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

  it("dates a thread created in Full access from its creation", () => {
    assert.deepEqual(withCreationRaise(thread("full-access")).fullAccessRaise, { at: CREATED });
    assert.isFalse("fullAccessRaise" in withCreationRaise(thread("auto")));
    // A fork never inherits its source's raiser.
    const fork = withCreationRaise(
      thread("full-access", { fullAccessRaise: { at: BEFORE, by: person } }),
    );
    assert.deepEqual(fork.fullAccessRaise, { at: CREATED });
  });

  it("accepts a card that arrived during Full access, or any card after a person's raise", () => {
    const window = (by?: CardAnswerProvenance) => ({
      raise: by === undefined ? { at: RAISED } : { at: RAISED, by },
      unrecordedSince: CREATED,
    });
    assert.isFalse(fullAccessMayAccept({ createdAt: BEFORE }, window(code)));
    assert.isFalse(fullAccessMayAccept({ createdAt: BEFORE }, window()));
    assert.isFalse(fullAccessMayAccept({ createdAt: BEFORE }, window(system)));
    assert.isTrue(fullAccessMayAccept({ createdAt: BEFORE }, window(person)));
    assert.isTrue(fullAccessMayAccept({ createdAt: RAISED }, window(code)));
    assert.isTrue(fullAccessMayAccept({ createdAt: AFTER }, window(code)));
    // No record: counted from the thread's creation.
    const unrecorded = { raise: undefined, unrecordedSince: CREATED };
    const olderThanThread = DateTime.makeUnsafe("2026-10-31T00:00:00Z");
    assert.isFalse(fullAccessMayAccept({ createdAt: olderThanThread }, unrecorded));
    assert.isTrue(fullAccessMayAccept({ createdAt: CREATED }, unrecorded));
    assert.isTrue(fullAccessMayAccept({ createdAt: BEFORE }, unrecorded));
  });
});
