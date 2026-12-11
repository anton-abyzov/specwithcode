import type { RelayPhoneRecord } from "@specweave-studio/contracts/relay";
import { describe, expect, it } from "vite-plus/test";

import {
  countPhones,
  groupDetail,
  groupPhones,
  installDetail,
  installLabel,
  isEarlierInstall,
  removedPhoneToast,
  removePhoneDialogCopy,
  visiblePhones,
} from "./PhoneDevices.logic";

const now = Date.parse("2026-10-31T12:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

const phone = (overrides: Partial<RelayPhoneRecord> = {}): RelayPhoneRecord => ({
  deviceId: "device-1",
  label: "Anton's iPhone",
  platform: "ios",
  model: "iPhone 16 Pro",
  appVersion: "0.1.1",
  lastSeenAt: minutesAgo(30),
  current: false,
  ...overrides,
});

describe("visiblePhones", () => {
  it("hides phones removed here before the relay listing catches up", () => {
    const kept = phone({ deviceId: "kept" });
    const removed = phone({ deviceId: "removed" });
    expect(visiblePhones([kept, removed], new Set(["removed"]))).toEqual([kept]);
  });
});

const duo = (overrides: Partial<RelayPhoneRecord> = {}): RelayPhoneRecord =>
  phone({
    label: "iPhone",
    model: "iPhone Duo",
    iosMajorVersion: 27,
    appVersion: "0.1.9",
    bundleId: "com.specwithcode.ios",
    ...overrides,
  });

const keys = (phones: ReadonlyArray<RelayPhoneRecord>) =>
  groupPhones(phones).map((group) => group.phones.map((member) => member.deviceId));

describe("groupPhones", () => {
  it("keeps phones without a group apart", () => {
    expect(keys([phone({ deviceId: "a" }), phone({ deviceId: "b", phoneGroup: null })])).toEqual([
      ["a"],
      ["b"],
    ]);
  });

  it("never merges two identical phones by model and iOS version alone", () => {
    const differentGroups = [
      duo({ deviceId: "a", phoneGroup: "1111111111111111" }),
      duo({ deviceId: "b", phoneGroup: "2222222222222222", lastSeenAt: minutesAgo(60) }),
    ];
    expect(keys(differentGroups)).toEqual([["a"], ["b"]]);
    const noGroups = [duo({ deviceId: "a" }), duo({ deviceId: "b", lastSeenAt: minutesAgo(60) })];
    expect(keys(noGroups)).toEqual([["a"], ["b"]]);
    expect(countPhones(noGroups)).toBe(2);
  });

  it("puts installs on one phone in one group, newest first", () => {
    const store = duo({ deviceId: "store", phoneGroup: "g", lastSeenAt: minutesAgo(1) });
    const dev = duo({
      deviceId: "dev",
      phoneGroup: "g",
      bundleId: "com.specwithcode.ios.dev",
      lastSeenAt: minutesAgo(120),
    });
    const [group] = groupPhones([dev, store]);
    expect(group?.phones.map((member) => member.deviceId)).toEqual(["store", "dev"]);
    expect(group?.lastSeenAt).toBe(store.lastSeenAt);
    expect(group && installDetail(store, group, now)).toBe("Persi · App 0.1.9 · Active now");
    expect(group && installDetail(dev, group, now)).toBe(
      "Persi Dev · App 0.1.9 · Last seen 2 hours ago",
    );
  });

  it("splits a group back into single rows when its models or platforms disagree", () => {
    const models = [
      duo({ deviceId: "a", phoneGroup: "g" }),
      duo({ deviceId: "b", phoneGroup: "g", model: "iPhone 16 Pro", lastSeenAt: minutesAgo(60) }),
    ];
    expect(keys(models)).toEqual([["a"], ["b"]]);
    const platforms = [
      duo({ deviceId: "a", phoneGroup: "g" }),
      duo({ deviceId: "b", phoneGroup: "g", platform: "android", lastSeenAt: minutesAgo(60) }),
    ];
    expect(keys(platforms)).toEqual([["a"], ["b"]]);
  });

  it("keeps one phone together when one build reports a raw model identifier", () => {
    const store = duo({ deviceId: "store", phoneGroup: "g", model: "iPhone20,1" });
    const dev = duo({
      deviceId: "dev",
      phoneGroup: "g",
      model: "iPhone 19 Pro",
      bundleId: "com.specwithcode.ios.dev",
      lastSeenAt: minutesAgo(60),
    });
    expect(keys([store, dev])).toEqual([["store", "dev"]]);
    const generic = duo({ deviceId: "generic", phoneGroup: "h", model: "iPhone" });
    const named = duo({ deviceId: "named", phoneGroup: "h", lastSeenAt: minutesAgo(60) });
    expect(keys([generic, named])).toEqual([["generic", "named"]]);
  });

  it("gives every row a unique key, even when a deviceId mimics a group key", () => {
    const groups = groupPhones([
      duo({ deviceId: "store", phoneGroup: "a1b2c3d4e5f60718" }),
      duo({
        deviceId: "dev",
        phoneGroup: "a1b2c3d4e5f60718",
        bundleId: "com.specwithcode.ios.dev",
        lastSeenAt: minutesAgo(60),
      }),
      duo({ deviceId: "ios:a1b2c3d4e5f60718", lastSeenAt: minutesAgo(90) }),
      duo({ deviceId: "group:ios:a1b2c3d4e5f60718", lastSeenAt: minutesAgo(100) }),
    ]);
    const groupKeys = groups.map((group) => group.key);
    expect(groupKeys).toHaveLength(3);
    expect(new Set(groupKeys).size).toBe(3);
  });

  it("marks a group current when any install is this phone, and lists it first", () => {
    const groups = groupPhones([
      phone({ deviceId: "other", lastSeenAt: minutesAgo(1) }),
      duo({ deviceId: "store", phoneGroup: "g", lastSeenAt: minutesAgo(90) }),
      duo({ deviceId: "dev", phoneGroup: "g", current: true, lastSeenAt: minutesAgo(120) }),
    ]);
    expect(groups.map((group) => group.current)).toEqual([true, false]);
    expect(groups[0]?.phones.map((member) => member.deviceId)).toEqual(["dev", "store"]);
  });

  it("does not bring back an install removed in this window", () => {
    const phones = [
      duo({ deviceId: "store", phoneGroup: "g" }),
      duo({ deviceId: "dev", phoneGroup: "g", bundleId: "com.specwithcode.ios.dev" }),
    ];
    expect(keys(visiblePhones(phones, new Set(["dev"])))).toEqual([["store"]]);
    expect(groupPhones(visiblePhones(phones, new Set(["store", "dev"])))).toEqual([]);
  });

  it("labels an older install of the same app as an earlier install", () => {
    const now0 = duo({ deviceId: "new", phoneGroup: "g", lastSeenAt: minutesAgo(1) });
    const old = duo({
      deviceId: "old",
      phoneGroup: "g",
      appVersion: "0.1.7",
      lastSeenAt: minutesAgo(60 * 24 * 30),
    });
    const [group] = groupPhones([now0, old]);
    expect(group && isEarlierInstall(old, group)).toBe(true);
    expect(group && isEarlierInstall(now0, group)).toBe(false);
    expect(group && installDetail(old, group, now)).toMatch(
      /^Persi \(earlier install\) · App 0\.1\.7 · Last seen /,
    );
    expect(group && groupDetail(group)).toBe("iOS 27 · 2 installs");
    // The Remove buttons of the two installs need different accessible names.
    expect(group && installLabel(now0, group)).toBe("Persi");
    expect(group && installLabel(old, group)).toBe("Persi (earlier install)");
  });
});

describe("countPhones", () => {
  it("counts each phone once, whatever installs it holds", () => {
    expect(
      countPhones([
        duo({ deviceId: "store", phoneGroup: "g" }),
        duo({ deviceId: "dev", phoneGroup: "g", bundleId: "com.specwithcode.ios.dev" }),
        phone({ deviceId: "other" }),
      ]),
    ).toBe(2);
    expect(countPhones([])).toBe(0);
  });
});

describe("removing one install of several", () => {
  const store = duo({ deviceId: "store", phoneGroup: "g" });
  const dev = duo({
    deviceId: "dev",
    phoneGroup: "g",
    bundleId: "com.specwithcode.ios.dev",
    lastSeenAt: minutesAgo(120),
  });

  it("names the app and the sibling that stays signed in", () => {
    const [group] = groupPhones([store, dev]);
    expect(removePhoneDialogCopy(dev, group)).toEqual({
      title: "Remove Persi Dev from iPhone Duo?",
      description:
        "Persi Dev on this phone stops getting alerts and can no longer reach your computers. Persi on the same phone stays signed in. To use Persi Dev again, sign in to Persi Connect in it.",
      confirm: "Remove app",
    });
    expect(removedPhoneToast(dev, { removed: true }, group)).toEqual({
      title: "App removed",
      description: "Persi Dev on iPhone Duo is signed out.",
    });
    expect(group && groupDetail(group)).toBe("iOS 27 · 2 apps");
  });

  it("calls a reinstall's old row an earlier install, never the live app", () => {
    const live = duo({ deviceId: "new", phoneGroup: "g", lastSeenAt: minutesAgo(1) });
    const old = duo({ deviceId: "old", phoneGroup: "g", lastSeenAt: minutesAgo(60 * 24 * 30) });
    const [group] = groupPhones([live, old]);
    expect(removePhoneDialogCopy(old, group)).toEqual({
      title: "Remove the earlier install of Persi from iPhone Duo?",
      description:
        "This install no longer runs on the phone. Persi on the same phone stays signed in.",
      confirm: "Remove install",
    });
    expect(removedPhoneToast(old, { removed: true }, group)).toEqual({
      title: "Earlier install removed",
      description: "The earlier install of Persi on iPhone Duo is removed.",
    });
    expect(removedPhoneToast(old, { removed: false }, group).title).toBe(
      "Earlier install already removed",
    );
    expect(removePhoneDialogCopy(live, group)).toEqual({
      title: "Remove Persi from iPhone Duo?",
      description:
        "Persi on this phone stops getting alerts and can no longer reach your computers. To use Persi again, sign in to Persi Connect in it.",
      confirm: "Remove app",
    });
  });

  it("keeps the single-phone copy for a phone with one install", () => {
    const [group] = groupPhones([store]);
    expect(removePhoneDialogCopy(store, group)).toEqual(removePhoneDialogCopy(store));
    expect(removePhoneDialogCopy(store).title).toBe("Remove iPhone Duo?");
    expect(removePhoneDialogCopy(store).confirm).toBe("Remove phone");
    expect(removedPhoneToast(store, { removed: true }, group).title).toBe("Phone removed");
  });
});
