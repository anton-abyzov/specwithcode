import type { ConnectDevicesSnapshot } from "@specweave-studio/contracts/connectDevices";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  allowedStartsOpen,
  approveOutcomeMessage,
  connectDeviceName,
  isCompleteApprovalCode,
  makeSeenNotices,
  takeUnseenNotices,
} from "../../studio/connectDevices.logic";
import {
  ConnectDevicesList,
  type ConnectDevicesListActions,
  WaitingBadge,
} from "../devices/ConnectDeviceViews";

const actions: ConnectDevicesListActions = {
  onApprove: vi.fn(async () => null),
  onDeny: vi.fn(async () => undefined),
  onRemove: vi.fn(async () => undefined),
  onConfirmReview: vi.fn(async () => undefined),
  onRepair: vi.fn(async () => undefined),
};

const snapshot = (overrides: Partial<ConnectDevicesSnapshot> = {}): ConnectDevicesSnapshot => ({
  machine: "m4",
  health: "ok",
  devices: [
    {
      key: "jkt:laptop",
      kind: "connect",
      label: "Anton's MacBook",
      deviceType: "desktop",
      approvedAt: "2026-11-13T15:00:00.000Z",
      approvedBy: "this machine",
      keptByUpdate: false,
    },
  ],
  pending: [
    {
      id: "request-1",
      kind: "phone",
      label: "Anton's iPhone",
      deviceType: "mobile",
      askedAt: "2026-11-13T15:10:00.000Z",
      expiresAt: "2026-11-13T15:20:00.000Z",
    },
  ],
  needsReview: false,
  notices: [],
  canApprove: true,
  canRepair: true,
  ...overrides,
});

describe("device approval copy", () => {
  it("accepts a code typed with spaces, a dash or lower case, and nothing short", () => {
    expect(isCompleteApprovalCode("k7q-x2m")).toBe(true);
    expect(isCompleteApprovalCode("K7Q X2M")).toBe(true);
    expect(isCompleteApprovalCode("K7QX2")).toBe(false);
    // 0, 1, I, L and O are never in a code.
    expect(isCompleteApprovalCode("K7QX2O")).toBe(false);
  });

  it("names the device by its own name, never the label every Connect window shared", () => {
    expect(connectDeviceName({ label: "Anton's iPhone", kind: "phone" })).toBe("Anton's iPhone");
    expect(connectDeviceName({ label: "M5", kind: "connect", named: true })).toBe("M5");
    // Rows from before 1327 and machines that still send the link's label.
    expect(
      connectDeviceName({
        label: "SpecWithCode Connect connect",
        kind: "connect",
        system: "macOS",
      }),
    ).toBe("A Mac");
    expect(
      connectDeviceName({ label: "A Mac", kind: "connect", named: false, system: "Linux" }),
    ).toBe("A Linux computer");
    expect(
      connectDeviceName({ label: "Phone", kind: "phone", deviceType: "mobile", system: "iOS" }),
    ).toBe("An iPhone");
    // A device calling itself "this machine" must not read as the owner.
    expect(connectDeviceName({ label: "This machine", kind: "connect", system: "macOS" })).toBe(
      "A Mac",
    );
  });

  it("explains a refused code, including a device typing its own", () => {
    expect(approveOutcomeMessage({ status: "approved" }, "m4")).toBeNull();
    expect(approveOutcomeMessage({ status: "self" }, "m4")).toBe(
      "A device cannot approve itself. Type this code on another device or on the machine.",
    );
    expect(approveOutcomeMessage({ status: "not-found" }, "m4")).toMatch(/asked for m4/);
    expect(approveOutcomeMessage({ status: "paused" }, "m4")).toMatch(/on m4 itself/);
  });
});

describe("Devices that can use this machine", () => {
  it("shows 1 device waiting with a code box, Allow and Deny", () => {
    expect(renderToStaticMarkup(<WaitingBadge count={1} />)).toContain("1 device waiting");
    expect(renderToStaticMarkup(<WaitingBadge count={2} />)).toContain("2 devices waiting");
    expect(renderToStaticMarkup(<WaitingBadge count={0} />)).toBe("");
    const html = renderToStaticMarkup(
      <ConnectDevicesList snapshot={snapshot()} actions={actions} allowedOpenAtStart />,
    );
    expect(html).toContain("Anton&#x27;s iPhone is waiting to use m4.");
    expect(html).toContain('data-device-code-form="list"');
    expect(html).toContain(">Allow<");
    expect(html).toContain(">Deny<");
  });

  it("lists waiting devices apart from allowed ones, with one code box and IDs (1406)", () => {
    const twoPhones = snapshot({
      devices: [{ ...snapshot().devices[0]!, label: "iPhone", shortId: "ABCD" }],
      pending: ["TSKR", "9229"].map((shortId, index) => ({
        id: `request-${index}`,
        kind: "connect" as const,
        label: "iPhone",
        shortId,
        deviceType: "mobile",
        system: "iOS",
        askedAt: "2026-11-13T15:10:00.000Z",
        expiresAt: "2026-11-13T15:20:00.000Z",
      })),
    });
    const html = renderToStaticMarkup(
      <ConnectDevicesList snapshot={twoPhones} actions={actions} allowedOpenAtStart />,
    );
    // Any code box used to approve any device, so there is one for the group.
    expect(html.match(/data-device-code-form=/g)).toHaveLength(1);
    expect(html).toContain("Type the code shown on the device you want to allow");
    expect(html.match(/data-device-deny=/g)).toHaveLength(2);
    expect(html).toContain('aria-label="Deny iPhone · ID TSKR"');
    expect(html).toContain('aria-label="Deny iPhone · ID 9229"');
    const waiting = html.indexOf("Waiting for approval");
    const allowed = html.indexOf("data-connect-devices-allowed");
    expect(waiting).toBeGreaterThan(-1);
    expect(allowed).toBeGreaterThan(waiting);
    expect(html.indexOf("ID TSKR")).toBeLessThan(allowed);
    expect(html.indexOf("ID ABCD")).toBeGreaterThan(allowed);
  });

  it("names a kept row from its session, never as SpecWithCode Connect connect (1327)", () => {
    const kept = snapshot({
      pending: [],
      needsReview: true,
      devices: [
        {
          key: "jkt:m5",
          kind: "connect",
          label: "SpecWithCode Connect connect",
          deviceType: "desktop",
          system: "macOS",
          app: "SpecWithCode 1.0.338",
          firstSeenAt: "2026-11-16T15:00:00.000Z",
          approvedAt: "2026-11-17T15:00:00.000Z",
          approvedBy: "the update",
          keptByUpdate: true,
        },
      ],
    });
    const html = renderToStaticMarkup(
      <ConnectDevicesList snapshot={kept} actions={actions} allowedOpenAtStart />,
    );
    expect(html).not.toContain("SpecWithCode Connect connect");
    expect(html).toContain("A Mac");
    expect(html).toContain("macOS · 1.0.338 · First seen Nov 16, 2026");
  });

  it("flags devices the update kept until the owner confirms the list once", () => {
    const kept = snapshot({
      pending: [],
      needsReview: true,
      devices: [{ ...snapshot().devices[0]!, keptByUpdate: true, approvedBy: "the update" }],
    });
    const html = renderToStaticMarkup(<ConnectDevicesList snapshot={kept} actions={actions} />);
    expect(html).toContain("Kept by the update. Check this list.");
    expect(html).toContain("The list is right");
    const confirmed = renderToStaticMarkup(
      <ConnectDevicesList
        snapshot={{ ...kept, needsReview: false }}
        actions={actions}
        allowedOpenAtStart
      />,
    );
    expect(confirmed).not.toContain("The list is right");
    expect(confirmed).toContain("Kept by the update");
  });

  it("offers Repair on a damaged list only to this machine's own app", () => {
    const damaged = snapshot({ health: "damaged", devices: [], pending: [], canApprove: false });
    const owner = renderToStaticMarkup(<ConnectDevicesList snapshot={damaged} actions={actions} />);
    expect(owner).toContain("The device list on m4 is damaged");
    expect(owner).toContain(">Repair<");
    const device = renderToStaticMarkup(
      <ConnectDevicesList snapshot={{ ...damaged, canRepair: false }} actions={actions} />,
    );
    expect(device).not.toContain(">Repair<");
  });

  it("hides Allow, Deny and Remove from a caller that may not change the list", () => {
    const html = renderToStaticMarkup(
      <ConnectDevicesList snapshot={snapshot({ canApprove: false })} actions={actions} />,
    );
    expect(html).not.toContain(">Allow<");
    expect(html).not.toContain(">Remove<");
  });
});

describe("Compact allowed list (1710)", () => {
  const base = snapshot().devices[0]!;
  const device = (
    key: string,
    label: string,
    system: string,
    deviceType: string,
    keptByUpdate = false,
  ) => ({
    ...base,
    key,
    label,
    system,
    deviceType,
    keptByUpdate,
    ...(keptByUpdate ? { approvedBy: "the update" } : {}),
  });
  const ten = snapshot({
    pending: [],
    needsReview: true,
    devices: [
      device("w", "Gaming PC", "Windows", "desktop"),
      device("l", "Hetzner box", "Linux", "desktop"),
      device("p2", "Test iPhone", "iOS", "mobile"),
      device("p1", "Anton's iPhone", "iOS", "mobile", true),
      device("m6", "Build Mac", "macOS", "desktop"),
      device("m5", "Travel MacBook Air", "macOS", "desktop"),
      device("m4", "Office iMac", "macOS", "desktop"),
      device("m3", "M4 Max", "macOS", "desktop", true),
      device("m2", "Studio Mac mini", "macOS", "desktop", true),
      device("m1", "Anton's MacBook Pro", "macOS", "desktop", true),
    ],
  });

  it("renders a short Allowed list collapsed behind its summary", () => {
    const short = { ...ten, needsReview: false, devices: ten.devices.slice(0, 2) };
    const html = renderToStaticMarkup(<ConnectDevicesList snapshot={short} actions={actions} />);
    expect(html).toContain("data-connect-devices-allowed");
    expect(html).not.toContain('id="connect-devices-allowed-list"');
  });

  it("starts collapsed, even when short, and opens only while devices need a check", () => {
    expect(allowedStartsOpen(ten)).toBe(true);
    expect(allowedStartsOpen({ ...ten, needsReview: false })).toBe(false);
    expect(
      allowedStartsOpen({ ...ten, needsReview: false, devices: ten.devices.slice(0, 3) }),
    ).toBe(false);
  });
});

describe("New device approved notices on other devices", () => {
  const approvedByLaptop = {
    id: "notice-1",
    at: "2026-11-13T15:12:00.000Z",
    message: "New device approved on m4 by Anton's MacBook.",
  };
  const approvedByOwner = {
    id: "notice-2",
    at: "2026-11-13T15:14:00.000Z",
    message: "New device approved on m4 by this machine.",
  };

  it("shows each notice once, however often the list is polled", () => {
    const first = takeUnseenNotices([], [approvedByLaptop]);
    expect(first.fresh.map((notice) => notice.message)).toEqual([
      "New device approved on m4 by Anton's MacBook.",
    ]);
    const again = takeUnseenNotices(first.seen, [approvedByLaptop]);
    expect(again.fresh).toEqual([]);
    expect(again.seen).toBe(first.seen);
    const next = takeUnseenNotices(again.seen, [
      approvedByLaptop,
      approvedByOwner,
      approvedByOwner,
    ]);
    expect(next.fresh.map((notice) => notice.id)).toEqual(["notice-2"]);
    expect(next.seen).toEqual(["notice-1", "notice-2"]);
  });
});

describe("approval notices when storage cannot save", () => {
  it("keeps seen notices across reloads when storage works", () => {
    const saved = new Map<string, string>();
    const storage = {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => void saved.set(key, value),
    };
    const notice = { id: "n1", at: "2026-11-13T15:00:00.000Z", message: "New device approved" };
    expect(makeSeenNotices(() => storage)("env-1", [notice])).toEqual([notice]);
    expect(makeSeenNotices(() => storage)("env-1", [notice])).toEqual([]);
  });
});
