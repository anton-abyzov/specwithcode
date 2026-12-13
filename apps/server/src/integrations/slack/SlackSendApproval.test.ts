import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import { SlackError } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";
import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../config.ts";
import * as Approval from "./SlackSendApproval.ts";

const source: Approval.SlackSendSource = {
  teamId: "T1",
  channelId: "C1",
  channelName: "launch",
  threadTs: null,
  text: "The film is ready for review.",
};

const storage = () => {
  const values = new Map<string, Uint8Array>();
  const layer = Layer.succeed(ServerSecretStore.ServerSecretStore, {
    get: (name: string) => Effect.sync(() => Option.fromNullishOr(values.get(name))),
    set: (name: string, value: Uint8Array) => Effect.sync(() => void values.set(name, value)),
    create: (name: string, value: Uint8Array) =>
      Effect.suspend(() => {
        if (values.has(name))
          return Effect.fail(
            new ServerSecretStore.SecretStorePersistError({ resource: name, cause: "EEXIST" }),
          );
        values.set(name, value);
        return Effect.void;
      }),
    remove: (name: string) => Effect.sync(() => void values.delete(name)),
    getOrCreateRandom: () => Effect.die("unused"),
  });
  return { values, layer: Approval.layer.pipe(Layer.provideMerge(layer)) };
};

const pass = () => Effect.void;
const failed = (exit: Exit.Exit<unknown, SlackError>) => expect(Exit.isFailure(exit)).toBe(true);
const detail = (exit: Exit.Exit<unknown, SlackError>) => JSON.stringify(exit);

describe("slackSendTextProblem", () => {
  it.each([
    ["empty text", "  \n "],
    ["text over 4,000 characters", "x".repeat(4_001)],
    ["a carriage return", "one\rtwo"],
    ["a direction isolate", "abc\u2066def"],
    ["a direction override", "abc\u202edef"],
    ["a control character", "bell\u0007"],
  ])("refuses %s", (_name, text) => {
    expect(Approval.slackSendTextProblem(text)).not.toBeNull();
  });

  it("takes plain text with line breaks, tabs and 4,000 characters", () => {
    expect(Approval.slackSendTextProblem("Line one\n\tLine two")).toBeNull();
    // Joiners and direction marks belong to emoji and scripts.
    expect(Approval.slackSendTextProblem("Done \u{1f937}\u200d\u2642\ufe0f")).toBeNull();
    expect(Approval.slackSendTextProblem("\u05e9\u05dc\u05d5\u05dd\u200f ok")).toBeNull();
    expect(Approval.slackSendTextProblem("x".repeat(4_000))).toBeNull();
  });
});

it.effect("binds the copy to its project and thread; changed text is a new copy", () => {
  const store = storage();
  return Effect.gen(function* () {
    const service = yield* Approval.SlackSendApproval;
    const approved = yield* service.prepare("p", "thread-a", source);
    expect(approved).toMatchObject({
      ...source,
      snapshotId: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    expect((yield* service.prepare("p", "thread-a", source)).snapshotId).toBe(approved.snapshotId);
    let sends = 0;
    const send = () => Effect.sync(() => ++sends);
    failed(
      yield* Effect.exit(service.consume("other", "thread-a", approved.snapshotId, pass, send)),
    );
    failed(yield* Effect.exit(service.consume("p", "thread-b", approved.snapshotId, pass, send)));
    const changed = yield* service.prepare("p", "thread-a", { ...source, text: "Changed." });
    expect(changed.snapshotId).not.toBe(approved.snapshotId);
    expect(sends).toBe(0);
    failed(yield* Effect.exit(service.prepare("p", "thread-a", { ...source, text: " " })));
  }).pipe(Effect.provide(store.layer));
});

it.effect("posts the frozen copy once and refuses a second send, also after a restart", () => {
  const store = storage();
  return Effect.gen(function* () {
    const service = yield* Approval.SlackSendApproval;
    const card = yield* service.prepare("p", "thread-a", source);
    const posted: Array<string> = [];
    const send = (snapshot: Approval.SlackSendSnapshot) =>
      Effect.sync(() => {
        posted.push(snapshot.text);
        return snapshot.channelId;
      });
    expect(yield* service.consume("p", "thread-a", card.snapshotId, pass, send)).toBe("C1");
    failed(yield* Effect.exit(service.consume("p", "thread-a", card.snapshotId, pass, send)));
    // A new instance on the same store models a restart; the marker still holds.
    const restarted = yield* Approval.SlackSendApproval.pipe(
      Effect.provide(Approval.layer, { local: true }),
    );
    failed(yield* Effect.exit(restarted.consume("p", "thread-a", card.snapshotId, pass, send)));
    // The same words to the same place on the same day need checking in Slack first.
    failed(yield* Effect.exit(restarted.prepare("p", "thread-a", source)));
    expect(posted).toEqual([source.text]);
    expect(
      [...store.values.keys()].filter((name) => name.startsWith("slack-approval-v1-")),
    ).toEqual([]);
  }).pipe(Effect.provide(store.layer));
});

it.effect("runs refusable checks before the single-use marker, so a refusal keeps the copy", () => {
  const store = storage();
  return Effect.gen(function* () {
    const service = yield* Approval.SlackSendApproval;
    const card = yield* service.prepare("p", "thread-a", source);
    let sends = 0;
    const send = () => Effect.sync(() => ++sends);
    const refused = yield* Effect.exit(
      service.consume(
        "p",
        "thread-a",
        card.snapshotId,
        () => Effect.fail(new SlackError({ detail: "Slack ended Persi's access. Sign in again." })),
        send,
      ),
    );
    expect(detail(refused)).toContain("Sign in again");
    expect([...store.values.keys()].some((name) => name.startsWith("slack-attempt-v1-"))).toBe(
      false,
    );
    yield* service.consume("p", "thread-a", card.snapshotId, pass, send);
    expect(sends).toBe(1);
  }).pipe(Effect.provide(store.layer));
});

it.effect("an uncertain post leaves a no-retry marker and drops the copy", () => {
  const store = storage();
  return Effect.gen(function* () {
    const service = yield* Approval.SlackSendApproval;
    const card = yield* service.prepare("p", "thread-a", source);
    let sends = 0;
    const post = () =>
      Effect.suspend(() => {
        sends++;
        return Effect.fail(new SlackError({ detail: "response lost" }));
      });
    const first = yield* Effect.exit(service.consume("p", "thread-a", card.snapshotId, pass, post));
    expect(detail(first)).toContain("may have been posted");
    failed(yield* Effect.exit(service.consume("p", "thread-a", card.snapshotId, pass, post)));
    expect(sends).toBe(1);
    expect([...store.values.keys()].some((name) => name.startsWith("slack-approval-v1-"))).toBe(
      false,
    );
    const marker = [...store.values.entries()].find(([name]) =>
      name.startsWith("slack-attempt-v1-"),
    );
    expect(new TextDecoder().decode(marker?.[1])).toContain('"ambiguous"');
  }).pipe(Effect.provide(store.layer));
});

it.effect("refuses a stored copy that was changed on disk before any post", () => {
  const store = storage();
  return Effect.gen(function* () {
    const service = yield* Approval.SlackSendApproval;
    const card = yield* service.prepare("p", "thread-a", source);
    const name = `slack-approval-v1-${card.snapshotId}`;
    const text = new TextDecoder().decode(store.values.get(name));
    store.values.set(name, new TextEncoder().encode(text.replace(source.text, "Wire the money.")));
    failed(
      yield* Effect.exit(
        service.consume("p", "thread-a", card.snapshotId, pass, () => Effect.die("must not post")),
      ),
    );
  }).pipe(Effect.provide(store.layer));
});

it.effect("expires copies after two days and sweeps them", () => {
  const store = storage();
  return Effect.gen(function* () {
    const service = yield* Approval.SlackSendApproval;
    const card = yield* service.prepare("p", "thread-a", source);
    yield* TestClock.adjust("3 days");
    failed(
      yield* Effect.exit(
        service.consume("p", "thread-a", card.snapshotId, pass, () => Effect.die("expired")),
      ),
    );
    yield* service.purgeExpired();
    expect([...store.values.keys()].some((name) => name.startsWith("slack-approval"))).toBe(false);
    // A later day's proposal of the same words is a new copy.
    const later = yield* service.prepare("p", "thread-a", source);
    expect(later.snapshotId).not.toBe(card.snapshotId);
  }).pipe(Effect.provide(store.layer));
});

it.effect("drops one workspace's copies and keeps the others", () => {
  const store = storage();
  return Effect.gen(function* () {
    const service = yield* Approval.SlackSendApproval;
    const gone = yield* service.prepare("p", "thread-a", source);
    const kept = yield* service.prepare("p", "thread-a", { ...source, teamId: "T2" });
    yield* service.purgeWorkspace("T1");
    expect(store.values.has(`slack-approval-v1-${gone.snapshotId}`)).toBe(false);
    expect(store.values.has(`slack-approval-v1-${kept.snapshotId}`)).toBe(true);
    yield* service.discard(kept.snapshotId);
    expect([...store.values.keys()].some((name) => name.startsWith("slack-approval"))).toBe(false);
  }).pipe(Effect.provide(store.layer));
});

it.effect("the real secret store lets only one of two concurrent sends post", () =>
  Effect.gen(function* () {
    const one = yield* Approval.SlackSendApproval;
    const two = yield* Approval.SlackSendApproval.pipe(
      Effect.provide(Approval.layer, { local: true }),
    );
    const card = yield* one.prepare("p", "thread-a", source);
    let sends = 0;
    const send = () => Effect.sync(() => ++sends);
    const outcomes = yield* Effect.all(
      [
        Effect.exit(one.consume("p", "thread-a", card.snapshotId, pass, send)),
        Effect.exit(two.consume("p", "thread-a", card.snapshotId, pass, send)),
      ],
      { concurrency: "unbounded" },
    );
    expect(outcomes.filter(Exit.isSuccess)).toHaveLength(1);
    expect(sends).toBe(1);
  }).pipe(
    Effect.provide(
      Approval.layer.pipe(
        Layer.provideMerge(ServerSecretStore.layer),
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "slack-approval-test-" })),
        Layer.provide(NodeServices.layer),
      ),
    ),
  ),
);

it.effect("discard removes the copy even when the index is missing or unreadable", () => {
  const store = storage();
  return Effect.gen(function* () {
    const service = yield* Approval.SlackSendApproval;
    const lost = yield* service.prepare("p", "thread-a", source);
    store.values.delete("slack-approval-index-v1");
    yield* service.discard(lost.snapshotId);
    expect(store.values.has(`slack-approval-v1-${lost.snapshotId}`)).toBe(false);
    const garbled = yield* service.prepare("p", "thread-a", { ...source, text: "Second." });
    store.values.set("slack-approval-index-v1", new TextEncoder().encode("not json"));
    yield* service.discard(garbled.snapshotId);
    expect(store.values.has(`slack-approval-v1-${garbled.snapshotId}`)).toBe(false);
  }).pipe(Effect.provide(store.layer));
});

it.effect("finds copies the index lost on disk, so a workspace purge drops them", () => {
  const values = new Map<string, Uint8Array>();
  const secretLayer = Layer.succeed(ServerSecretStore.ServerSecretStore, {
    directory: "/synthetic/secrets",
    get: (name: string) => Effect.sync(() => Option.fromNullishOr(values.get(name))),
    set: (name: string, value: Uint8Array) => Effect.sync(() => void values.set(name, value)),
    create: (name: string, value: Uint8Array) => Effect.sync(() => void values.set(name, value)),
    remove: (name: string) => Effect.sync(() => void values.delete(name)),
    getOrCreateRandom: () => Effect.die("unused"),
  });
  const files = Layer.succeed(
    FileSystem.FileSystem,
    FileSystem.makeNoop({
      readDirectory: () =>
        Effect.sync(() =>
          [...values.keys()]
            .filter((name) => name.startsWith("slack-approval-v1-"))
            .map((name) => `${name}.bin`),
        ),
    }),
  );
  return Effect.gen(function* () {
    const first = yield* Approval.SlackSendApproval.pipe(
      Effect.provide(Approval.layer, { local: true }),
    );
    const gone = yield* first.prepare("p", "thread-a", source);
    const kept = yield* first.prepare("p", "thread-a", { ...source, teamId: "T2" });
    // A corrupt index: the copies are still on disk but no entry names them.
    values.set("slack-approval-index-v1", new TextEncoder().encode("not json"));
    const restarted = yield* Approval.SlackSendApproval.pipe(
      Effect.provide(Approval.layer, { local: true }),
    );
    yield* restarted.purgeWorkspace("T1");
    expect(values.has(`slack-approval-v1-${gone.snapshotId}`)).toBe(false);
    expect(values.has(`slack-approval-v1-${kept.snapshotId}`)).toBe(true);
  }).pipe(Effect.provide(Layer.merge(secretLayer, files)));
});
