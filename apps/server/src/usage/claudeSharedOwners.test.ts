import { describe, expect, it } from "vite-plus/test";

import { emptySessionOwnerState, ownerHash } from "./claudeSessionOwners.ts";
import {
  MAX_SHARED_OWNERS,
  decodeSharedOwners,
  decodeSharedOwnersFile,
  encodeSharedOwnersFile,
  mergeSharedOwners,
  ownSignedInOwners,
  resolveOwnerAccount,
} from "./claudeSharedOwners.ts";

const WORK = ownerHash("aaaa0001-0000-4000-8000-000000000000");
const ADMIN = ownerHash("bbbb0002-0000-4000-8000-000000000000");

describe("shared Claude owners", () => {
  it("takes only hashed owners tied to a Claude email, and refuses an oversized map", () => {
    const decoded = decodeSharedOwners({
      [WORK]: ["claudeAgent:dana@work.example.com", 10],
      "raw-account-uuid": ["claudeAgent:someone@example.com", 10],
      [ADMIN]: ["codex:admin@example.com", 10],
      [ownerHash("x")]: ["claudeAgent:credential:abc", 10],
      [ownerHash("y")]: ["claudeAgent:y@example.com", "soon"],
    });
    expect([...decoded!.keys()]).toEqual([WORK]);
    const many = Object.fromEntries(
      Array.from({ length: MAX_SHARED_OWNERS + 1 }, (_, index) => [
        ownerHash(String(index)),
        ["claudeAgent:a@example.com", 1],
      ]),
    );
    expect(decodeSharedOwners(many)).toBeNull();
    expect(decodeSharedOwners([1, 2])).toBeNull();
  });

  it("keeps a known owner on a re-send and lets a later, different sign-in replace it", () => {
    const current = new Map([[WORK, { accountKey: "claudeAgent:old@work.example.com", at: 100 }]]);
    const same = mergeSharedOwners(
      current,
      new Map([[WORK, { accountKey: "claudeAgent:old@work.example.com", at: 900 }]]),
    );
    expect(same.changed).toBe(false);
    expect(same.owners.get(WORK)!.at).toBe(100);

    const older = mergeSharedOwners(
      current,
      new Map([[WORK, { accountKey: "claudeAgent:other@work.example.com", at: 50 }]]),
    );
    expect(older.changed).toBe(false);

    const newer = mergeSharedOwners(
      current,
      new Map([[WORK, { accountKey: "claudeAgent:new@work.example.com", at: 200 }]]),
    );
    expect(newer.changed).toBe(true);
    expect(newer.owners.get(WORK)!.accountKey).toBe("claudeAgent:new@work.example.com");
  });

  it("names an owner by this machine's sign-in, then a shared sign-in, then its own votes", () => {
    const state = emptySessionOwnerState();
    state.owners.set(ADMIN, { accountKey: "claudeAgent:admin@example.com", source: "signedIn" });
    state.owners.set(WORK, {
      accountKey: "claudeAgent:sales@example.com",
      source: "sessions",
    });
    const shared = new Map([
      [ADMIN, { accountKey: "claudeAgent:elsewhere@example.com", at: 1 }],
      [WORK, { accountKey: "claudeAgent:dana@work.example.com", at: 1 }],
    ]);
    expect(resolveOwnerAccount(state, shared, ADMIN)).toBe("claudeAgent:admin@example.com");
    expect(resolveOwnerAccount(state, shared, WORK)).toBe("claudeAgent:dana@work.example.com");
    expect(resolveOwnerAccount(state, new Map(), WORK)).toBe("claudeAgent:sales@example.com");
    expect(resolveOwnerAccount(state, shared, ownerHash("nobody"))).toBeNull();
    expect(resolveOwnerAccount(state, shared, null)).toBeNull();
  });

  it("asserts only this machine's sign-ins, never what its sessions voted", () => {
    const state = emptySessionOwnerState();
    state.owners.set(ADMIN, { accountKey: "claudeAgent:admin@example.com", source: "signedIn" });
    state.owners.set(WORK, { accountKey: "claudeAgent:guess@example.com", source: "sessions" });
    expect([...ownSignedInOwners(state, 42)]).toEqual([
      [ADMIN, { accountKey: "claudeAgent:admin@example.com", at: 42 }],
    ]);
  });

  it("round-trips its file and reads a damaged or newer one as empty", () => {
    const owners = new Map([[WORK, { accountKey: "claudeAgent:a@work.example.com", at: 7 }]]);
    expect(decodeSharedOwnersFile(encodeSharedOwnersFile(owners))).toEqual(owners);
    expect(decodeSharedOwnersFile("{")).toEqual(new Map());
    expect(decodeSharedOwnersFile(JSON.stringify({ version: 2, owners: {} }))).toEqual(new Map());
  });
});
