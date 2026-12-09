// @effect-diagnostics nodeBuiltinImport:off - the fixture builds real files in a temp folder.
import {
  AuthAccessWriteScope,
  AuthFilesystemReadScope,
  AuthFilesystemWriteScope,
} from "@specweave-studio/contracts";
import {
  currentDesktopBootstrapToken,
  currentScreenShareHostProof,
} from "@specweave-studio/shared/desktopBootstrapToken";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { answerLooseFileGrant, looseFileGrantCaller } from "./LooseFileGrantHttp.ts";
import { inspectLooseFile, makeNodeLooseFileDisk } from "./LooseFileGrants.ts";

const SECRET = "launch-secret-for-tests";
const NOW = 1_800_000_000_000;
const appScopes = [AuthAccessWriteScope, AuthFilesystemReadScope, AuthFilesystemWriteScope];

describe("who may ask for a grant", () => {
  const judge = (over: Partial<Parameters<typeof looseFileGrantCaller>[0]>) =>
    looseFileGrantCaller({
      ownApp: true,
      scopes: appScopes,
      proof: currentScreenShareHostProof(SECRET, NOW),
      launchSecret: SECRET,
      verifier: null,
      nowMs: NOW,
      ...over,
    });

  it("is the app's own session with the host proof of its launch secret", () => {
    expect(judge({})).toEqual({ ownApp: true, proofHolds: true, canWrite: true });
  });

  it("is the app's own session with the owner proof for an installed service", () => {
    const proof = "owner-proof-value";
    const verifier = NodeCrypto.createHash("sha256").update(proof, "utf8").digest();
    expect(judge({ proof, launchSecret: undefined, verifier }).proofHolds).toBe(true);
    expect(judge({ proof: "another", launchSecret: undefined, verifier }).proofHolds).toBe(false);
  });

  it("is not the window: its bootstrap token proves nothing, nor does no proof or an old one", () => {
    expect(judge({ proof: currentDesktopBootstrapToken(SECRET, NOW) }).proofHolds).toBe(false);
    expect(judge({ proof: undefined }).proofHolds).toBe(false);
    expect(
      judge({ proof: currentScreenShareHostProof(SECRET, NOW - 60 * 60 * 1000) }).proofHolds,
    ).toBe(false);
    expect(judge({ proof: currentScreenShareHostProof("another-secret", NOW) }).proofHolds).toBe(
      false,
    );
  });

  it("needs file write", () => {
    expect(judge({ scopes: [AuthAccessWriteScope, AuthFilesystemReadScope] }).canWrite).toBe(false);
  });
});

describe("the grant answer", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await NodeFSP.realpath(
      await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "loose-route-")),
    );
  });
  afterEach(async () => {
    await NodeFSP.rm(dir, { recursive: true, force: true });
  });

  const run = async (
    body: unknown,
    over: {
      readonly caller?: Partial<{ ownApp: boolean; proofHolds: boolean; canWrite: boolean }>;
      readonly owner?: "owned" | "free" | "protected";
    } = {},
  ) => {
    const looked: Array<string> = [];
    const issued: Array<readonly [string, string]> = [];
    const disk = makeNodeLooseFileDisk({
      isDenied: () => false,
      matchesProtectedIdentity: async () => false,
    });
    const result = await answerLooseFileGrant({
      caller: { ownApp: true, proofHolds: true, canWrite: true, ...over.caller },
      body,
      inspect: (path) => {
        looked.push(path);
        return inspectLooseFile(path, disk);
      },
      owner: async () => over.owner ?? "free",
      issue: async (realPath, openedPath) => {
        issued.push([realPath, openedPath]);
        return "grant-id";
      },
    });
    return { result, looked, issued };
  };

  it("grants a board no project owns, bound to its real path", async () => {
    const path = NodePath.join(dir, "plan.excalidraw");
    await NodeFSP.writeFile(path, "{}");
    const { result, issued } = await run({ path });
    expect(result).toEqual({ status: 200, body: { kind: "granted", grantId: "grant-id" } });
    expect(issued).toEqual([[path, path]]);
  });

  it("refuses anyone but the app's process before the path is looked at", async () => {
    const path = NodePath.join(dir, "plan.excalidraw");
    await NodeFSP.writeFile(path, "{}");
    for (const caller of [{ ownApp: false }, { proofHolds: false }, { canWrite: false }]) {
      const { result, looked, issued } = await run({ path }, { caller });
      expect(result).toEqual({ status: 403, body: { error: "forbidden" } });
      expect(looked).toEqual([]);
      expect(issued).toEqual([]);
    }
  });

  it("makes no grant for a file a live project owns", async () => {
    const path = NodePath.join(dir, "plan.excalidraw");
    await NodeFSP.writeFile(path, "{}");
    const { result, issued } = await run({ path }, { owner: "owned" });
    expect(result).toEqual({ status: 200, body: { kind: "owned" } });
    expect(issued).toEqual([]);
    expect((await run({ path }, { owner: "protected" })).result.status).toBe(422);
  });

  it("refuses a missing body, a long path, a relative one, and a file that is not a plain board", async () => {
    expect((await run(null)).result.status).toBe(400);
    expect((await run({ path: 7 })).result.status).toBe(400);
    const long = await run({ path: `/${"a".repeat(4100)}.excalidraw` });
    expect(long.result).toMatchObject({ status: 422, body: { reason: "too_long" } });
    expect(long.looked).toEqual([]);
    expect((await run({ path: "plan.excalidraw" })).result).toMatchObject({
      status: 422,
      body: { reason: "not_absolute" },
    });
    const notes = NodePath.join(dir, "notes.txt");
    await NodeFSP.writeFile(notes, "x");
    expect((await run({ path: notes })).result).toMatchObject({ body: { reason: "not_board" } });
    const target = NodePath.join(dir, "plan.excalidraw");
    await NodeFSP.writeFile(target, "{}");
    await NodeFSP.symlink(target, NodePath.join(dir, "link.excalidraw"));
    expect((await run({ path: NodePath.join(dir, "link.excalidraw") })).result).toMatchObject({
      body: { reason: "link" },
    });
    await NodeFSP.link(target, NodePath.join(dir, "second.excalidraw"));
    expect((await run({ path: target })).result).toMatchObject({ body: { reason: "hard_link" } });
  });
});
