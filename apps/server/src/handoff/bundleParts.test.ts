// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - disposable files and real Git fixtures only.
/**
 * A bundle over one frame travels in parts (1731): the destination's store of
 * uploads, the source's sender, and a whole handoff between two machines whose
 * bundle is larger than one frame.
 */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "@effect/vitest";
import { HANDOFF_MAX_BUNDLE_BYTES, ThreadId } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";

import { BundleError, createBundle } from "./bundleGit.ts";
import { bundlePartsHint, makeBundleUploads, replicateBundle } from "./bundleParts.ts";
import { HandoffPeerError } from "./handoffPeers.ts";
import { makeRig, type RigMachine } from "./handoffTransfer.test.fixture.ts";
import {
  type BundlePartMeta,
  HANDOFF_BUNDLE_PARTS_CAPABILITY,
  HANDOFF_CAPABILITIES,
  type ReplicateMeta,
} from "./handoffWire.ts";

const temporary: Array<string> = [];
afterEach(() => {
  for (const path of temporary.splice(0))
    NodeFS.rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});
const scratch = () => {
  const base = NodeFS.realpathSync(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "swc-parts-test-")),
  );
  temporary.push(base);
  return base;
};
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const git = (cwd: string, ...args: Array<string>) =>
  NodeChildProcess.execFileSync(
    "git",
    ["-c", "user.name=Parts Test", "-c", "user.email=parts@example.invalid", "-C", cwd, ...args],
    { encoding: "utf8", env: gitEnv, stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
const sha256 = (bytes: Uint8Array) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");

const source = { sourceEnvironmentId: "env-a", sourceThreadId: "thread:1" };
const UPLOAD = "upload-0001";

describe("the destination's uploads", () => {
  it("appends parts in order and hands the verified file to its replicate", async () => {
    const uploads = makeBundleUploads({ directory: NodePath.join(scratch(), "parts") });
    const whole = NodeCrypto.randomBytes(300);
    const part = (offset: number, length: number) =>
      uploads.append({
        ...source,
        id: UPLOAD,
        offset,
        total: whole.byteLength,
        bytes: new Uint8Array(whole.subarray(offset, offset + length)),
      });
    expect(await part(0, 100)).toEqual({ received: 100 });
    // The answer to a part was lost and it is sent again: it is not written twice.
    expect(await part(0, 100)).toEqual({ received: 100 });
    expect(await part(100, 200)).toEqual({ received: 300 });
    const held = await uploads.take({
      ...source,
      id: UPLOAD,
      bytes: whole.byteLength,
      sha256: sha256(whole),
    });
    expect(NodeFS.readFileSync(held.file).equals(whole)).toBe(true);
    expect(NodeFS.statSync(held.file).mode & 0o777).toBe(0o600);
    expect(uploads.size()).toBe(0);
    await held.dispose();
    expect(NodeFS.existsSync(held.file)).toBe(false);
  });

  it("refuses a part out of order, another source's upload and bytes that are not the bundle", async () => {
    const uploads = makeBundleUploads({ directory: NodePath.join(scratch(), "parts") });
    const bytes = new Uint8Array(50).fill(7);
    const first = { ...source, id: UPLOAD, offset: 0, total: 150, bytes };
    await expect(uploads.append({ ...first, offset: 50 })).rejects.toThrow(/earlier parts/);
    await uploads.append(first);
    await expect(uploads.append({ ...first, offset: 100 })).rejects.toThrow(/out of order/);
    await expect(
      uploads.append({ ...first, sourceEnvironmentId: "env-c", offset: 50 }),
    ).rejects.toThrow(/earlier parts/);
    await expect(uploads.append({ ...first, total: 151, offset: 50 })).rejects.toThrow(
      /does not belong/,
    );
    await expect(
      uploads.take({
        ...source,
        sourceEnvironmentId: "env-c",
        id: UPLOAD,
        bytes: 150,
        sha256: "0".repeat(64),
      }),
    ).rejects.toThrow(/does not hold/);
    // Not complete yet.
    await expect(
      uploads.take({ ...source, id: UPLOAD, bytes: 150, sha256: "0".repeat(64) }),
    ).rejects.toThrow(/did not all arrive/);
    expect(uploads.size()).toBe(0);
    // Complete, with other bytes than the source measured.
    await uploads.append({ ...first, total: 50 });
    await expect(
      uploads.take({ ...source, id: UPLOAD, bytes: 50, sha256: "0".repeat(64) }),
    ).rejects.toThrow(/do not add up/);
    await expect(uploads.append({ ...first, id: "../escape" })).rejects.toBeInstanceOf(BundleError);
  });

  it("keeps one upload when its first part arrives twice at once, and each source its own", async () => {
    const directory = NodePath.join(scratch(), "parts");
    const uploads = makeBundleUploads({ directory });
    const bytes = NodeCrypto.randomBytes(40);
    const first = { ...source, id: UPLOAD, offset: 0, total: 40, bytes };
    // The same part twice, and another machine that picked the same name.
    const other = NodeCrypto.randomBytes(40);
    const answers = await Promise.all([
      uploads.append(first),
      uploads.append(first),
      uploads.append({ ...first, sourceEnvironmentId: "env-c", bytes: other }),
    ]);
    expect(answers).toEqual([{ received: 40 }, { received: 40 }, { received: 40 }]);
    expect(uploads.size()).toBe(2);
    const names = NodeFS.readdirSync(directory);
    expect(names).toHaveLength(2);
    // Named by this machine, not by the sender.
    expect(names.some((name) => name.includes(UPLOAD))).toBe(false);
    const mine = await uploads.take({ ...source, id: UPLOAD, bytes: 40, sha256: sha256(bytes) });
    expect(new Uint8Array(NodeFS.readFileSync(mine.file))).toEqual(new Uint8Array(bytes));
    await mine.dispose();
    const theirs = await uploads.take({
      ...source,
      sourceEnvironmentId: "env-c",
      id: UPLOAD,
      bytes: 40,
      sha256: sha256(other),
    });
    await theirs.dispose();
    expect(NodeFS.readdirSync(directory)).toHaveLength(0);
  });

  it("holds no more bytes than its budget: the oldest upload makes room", async () => {
    const directory = NodePath.join(scratch(), "parts");
    const uploads = makeBundleUploads({ directory, maxBytes: 100, maxTotalBytes: 250 });
    const bytes = new Uint8Array(10).fill(3);
    const open = (id: string, thread: string) =>
      uploads.append({ ...source, sourceThreadId: thread, id, offset: 0, total: 100, bytes });
    await Promise.all([open("upload-000a", "thread:a"), open("upload-000b", "thread:b")]);
    expect(uploads.size()).toBe(2);
    await open("upload-000c", "thread:c");
    expect(uploads.size()).toBe(2);
    expect(NodeFS.readdirSync(directory)).toHaveLength(2);
    await expect(
      uploads.append({
        ...source,
        sourceThreadId: "thread:a",
        id: "upload-000a",
        offset: 10,
        total: 100,
        bytes,
      }),
    ).rejects.toThrow(/earlier parts/);
  });

  it("removes what a stopped server left in its folder", async () => {
    const directory = NodePath.join(scratch(), "parts");
    NodeFS.mkdirSync(directory, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(directory, "left-behind.bundle"), "old");
    const uploads = makeBundleUploads({ directory });
    await uploads.append({
      ...source,
      id: UPLOAD,
      offset: 0,
      total: 20,
      bytes: new Uint8Array(10),
    });
    expect(NodeFS.readdirSync(directory)).toHaveLength(1);
    expect(NodeFS.existsSync(NodePath.join(directory, "left-behind.bundle"))).toBe(false);
  });

  it("refuses a bundle over the ceiling and drops an upload nobody claims", async () => {
    const directory = NodePath.join(scratch(), "parts");
    const uploads = makeBundleUploads({ directory, ttlMs: 20, maxBytes: 1000 });
    const bytes = new Uint8Array(10).fill(1);
    await expect(
      uploads.append({ ...source, id: UPLOAD, offset: 0, total: 1001, bytes }),
    ).rejects.toMatchObject({ code: "too_large" });
    await uploads.append({ ...source, id: UPLOAD, offset: 0, total: 20, bytes });
    expect(NodeFS.readdirSync(directory)).toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(uploads.size()).toBe(0);
    expect(NodeFS.readdirSync(directory)).toHaveLength(0);
  });
});

describe("the source's sender", () => {
  const meta = {
    sourceEnvironmentId: "env-a",
    sourceProjectId: "project-a",
    sourceThreadId: "thread:1",
  } as unknown as ReplicateMeta;
  const failed = (message: string) =>
    new HandoffPeerError({ code: "failed", message, uncertain: false });
  const file = (bytes: Uint8Array) => {
    const path = NodePath.join(scratch(), "checkpoint.bundle");
    NodeFS.writeFileSync(path, bytes);
    return { path, bytes: bytes.byteLength };
  };

  it.effect("sends one frame when the bundle fits one", () =>
    Effect.gen(function* () {
      const whole = NodeCrypto.randomBytes(64);
      const frames: Array<{ meta: ReplicateMeta; bundle: Uint8Array | null }> = [];
      yield* replicateBundle({
        file: file(whole),
        meta,
        frameBytes: 64,
        replicate: (sent, bundle) => Effect.sync(() => void frames.push({ meta: sent, bundle })),
        part: () => Effect.die("no part is sent"),
        failed,
      });
      expect(frames).toHaveLength(1);
      expect(frames[0]!.meta.bundleUpload).toBeUndefined();
      expect(Buffer.from(frames[0]!.bundle!).equals(whole)).toBe(true);
    }),
  );

  it.effect(
    "sends parts, then a frame that names the upload, and repeats a part whose answer was lost",
    () =>
      Effect.gen(function* () {
        const whole = NodeCrypto.randomBytes(250);
        const uploads = makeBundleUploads({ directory: NodePath.join(scratch(), "parts") });
        const parts: Array<BundlePartMeta> = [];
        let lost = true;
        const sent = yield* replicateBundle({
          file: file(whole),
          meta,
          frameBytes: 64,
          partBytes: 100,
          part: (part, bytes) =>
            Effect.gen(function* () {
              parts.push(part);
              const answer = yield* Effect.promise(() =>
                uploads.append({
                  sourceEnvironmentId: part.sourceEnvironmentId,
                  sourceThreadId: part.sourceThreadId,
                  id: part.upload,
                  offset: part.offset,
                  total: part.total,
                  bytes,
                }),
              );
              if (part.offset === 100 && lost) {
                lost = false;
                return yield* new HandoffPeerError({
                  code: "unreachable",
                  message: "no answer",
                  uncertain: true,
                });
              }
              return answer;
            }),
          replicate: (frame, bundle) => Effect.succeed({ frame, bundle }),
          failed,
        });
        expect(parts.map((part) => part.offset)).toEqual([0, 100, 100, 200]);
        expect(sent.bundle).toBeNull();
        expect(sent.frame.bundleUpload).toEqual({
          id: parts[0]!.upload,
          bytes: 250,
          sha256: sha256(whole),
        });
        const held = yield* Effect.promise(() =>
          uploads.take({ ...source, ...sent.frame.bundleUpload! }),
        );
        expect(NodeFS.readFileSync(held.file).equals(whole)).toBe(true);
      }),
  );

  it.effect("stops at a part the destination refuses, and sends no frame", () =>
    Effect.gen(function* () {
      let frames = 0;
      const error = yield* replicateBundle({
        file: file(NodeCrypto.randomBytes(250)),
        meta,
        frameBytes: 64,
        partBytes: 100,
        part: () =>
          Effect.fail(
            new HandoffPeerError({ code: "invalid", message: "refused", uncertain: false }),
          ),
        replicate: () => Effect.sync(() => void (frames += 1)),
        failed,
      }).pipe(Effect.flip);
      expect(error.message).toBe("refused");
      expect(frames).toBe(0);
    }),
  );
});

describe("a bundle over one frame", () => {
  it("names the capability, and says what lifts the limit for a machine without it", async () => {
    expect(HANDOFF_CAPABILITIES).toContain(HANDOFF_BUNDLE_PARTS_CAPABILITY);
    const root = scratch();
    git(root, "init", "-q", "-b", "main");
    NodeFS.writeFileSync(NodePath.join(root, "data.bin"), NodeCrypto.randomBytes(4096));
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "data");
    git(root, "update-ref", "refs/specwithcode/handoff/t", "HEAD");
    await expect(
      createBundle({
        root,
        ref: "refs/specwithcode/handoff/t",
        commit: git(root, "rev-parse", "HEAD"),
        exclude: [],
        maxBytes: 1024,
        overLimitHint: bundlePartsHint("M4"),
      }),
    ).rejects.toThrow(
      /over the 0 MB handoff limit\. Update SpecWithCode on M4 to send a larger bundle in parts\./,
    );
  });

  it.effect(
    "moves a thread whose unpushed commits are larger than one frame",
    () =>
      Effect.gen(function* () {
        const rig = yield* makeRig(temporary);
        const [a, b] = rig.machines as [RigMachine, RigMachine];
        const threadId = ThreadId.make("thread:large");
        // Eight files of 9 MB that do not compress: 72 MB of commits the other machine lacks.
        for (let index = 0; index < 8; index += 1) {
          NodeFS.writeFileSync(
            NodePath.join(a.root, `blob-${index}.bin`),
            NodeCrypto.randomBytes(9 * 1024 * 1024),
          );
        }
        git(a.root, "add", "-A");
        git(a.root, "commit", "-q", "-m", "large work that was never pushed");
        const head = git(a.root, "rev-parse", "HEAD");
        NodeFS.writeFileSync(NodePath.join(a.root, "app.ts"), "export const a = 4;\n");
        rig.addThread(a, threadId, { running: true });
        // The other machine's clone has the source as its origin: without it, it cannot fetch the work.
        git(b.root, "remote", "remove", "origin");

        yield* a.moves.handOff({ threadId, destinationEnvironmentId: b.environmentId });

        const parts = rig.callsOf("bundle-part", b).map((call) => call.request as BundlePartMeta);
        expect(parts.length).toBeGreaterThan(8);
        expect(parts[0]!.total).toBeGreaterThan(HANDOFF_MAX_BUNDLE_BYTES);
        // The frame after the parts names the upload; a later one finds the commit already there.
        const frames = rig.callsOf("replicate", b).map((call) => call.request as ReplicateMeta);
        const named = frames.filter((frame) => frame.bundleUpload !== undefined);
        expect(named).toHaveLength(1);
        expect(named[0]!.bundleUpload).toMatchObject({
          id: parts[0]!.upload,
          bytes: parts[0]!.total,
        });
        const arrived = (b.launches[0]!.workspaceStrategy as { readonly worktreePath: string })
          .worktreePath;
        expect(git(arrived, "rev-parse", "HEAD")).toBe(head);
        expect(NodeFS.readFileSync(NodePath.join(arrived, "app.ts"), "utf8")).toBe(
          "export const a = 4;\n",
        );
        expect(NodeFS.statSync(NodePath.join(arrived, "blob-7.bin")).size).toBe(9 * 1024 * 1024);
      }),
    120_000,
  );
});
