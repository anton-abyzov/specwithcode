import type {
  ConnectDevice,
  ConnectDeviceRequest,
  ConnectDevicesApproveResult,
  ConnectDevicesSnapshot,
} from "@specweave-studio/contracts/connectDevices";

import { isReservedDeviceName } from "@specweave-studio/shared/reservedDeviceNames";

import { englishPhrase, type TranslatePhrase } from "../i18n";

export type { ConnectDevice, ConnectDeviceRequest, ConnectDevicesSnapshot };

/** True when a typed code has six of the characters codes are made of. */
export function isCompleteApprovalCode(code: string): boolean {
  return /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/.test(code.replace(/[\s-]/g, "").toUpperCase());
}

/** Labels every client of one kind shares, as older machines sent them: they name no device. */
const SHARED_LABELS: ReadonlySet<string> = new Set([
  "SpecWithCode Connect connect",
  "SpecWithCode Connect device",
  "SpecWithCode Desktop",
  "SpecWithCode Web",
  "SpecWithCode Mobile",
  "Phone",
]);

/** Words the list uses for the owner and the update; never a device's own name. */
type DeviceFacts = Pick<ConnectDevice, "label" | "kind" | "deviceType" | "named" | "system">;

/** The English stand-in for a device that gave no name; each window translates it. */
export function standInDeviceName(device: Pick<DeviceFacts, "kind" | "deviceType" | "system">) {
  const deviceType = device.deviceType ?? (device.kind === "phone" ? "mobile" : undefined);
  const os = device.system;
  if (deviceType === "mobile")
    return os === "iOS" ? "An iPhone" : os === "Android" ? "An Android phone" : "A phone";
  if (deviceType === "tablet")
    return os === "iOS" ? "An iPad" : os === "Android" ? "An Android tablet" : "A tablet";
  switch (os) {
    case "macOS":
      return "A Mac";
    case "Windows":
      return "A Windows PC";
    case "Linux":
      return "A Linux computer";
    default:
      return "A computer";
  }
}

/**
 * Whether the device gave itself a name: not an empty label, not the label
 * every Connect window used to share (1327), not a reserved one.
 */
export function hasOwnDeviceName(device: Pick<DeviceFacts, "label" | "named">) {
  const label = device.label.trim();
  return (
    device.named !== false &&
    label.length > 0 &&
    !SHARED_LABELS.has(label) &&
    !isReservedDeviceName(label)
  );
}

/**
 * The name the device gave itself, or a translated stand-in ("A Mac"). Never
 * the label every Connect window used to share (1327). A hint for the owner:
 * the typed code is what approves.
 */
export function connectDeviceName(device: DeviceFacts, tx: TranslatePhrase = englishPhrase) {
  return hasOwnDeviceName(device) ? device.label.trim() : tx(standInDeviceName(device));
}

/** "ID 7K3Q", or nothing for a machine that sends no short ID yet (1406). */
export function connectDeviceIdLabel(
  device: { readonly shortId?: string | undefined },
  tx: TranslatePhrase = englishPhrase,
) {
  const id = device.shortId?.trim();
  return id ? tx("ID {id}", { id }) : "";
}

/**
 * "iPhone · ID 7K3Q": the name with the four characters that tell two devices
 * of one name apart. The device shows the same ID. Both are hints for the
 * owner; the typed code is what approves.
 */
export function connectDeviceTitle(
  device: DeviceFacts & { readonly shortId?: string | undefined },
  tx: TranslatePhrase = englishPhrase,
) {
  const name = connectDeviceName(device, tx);
  const id = connectDeviceIdLabel(device, tx);
  return id ? `${name} · ${id}` : name;
}

/** The first iPhone app that shows every waiting machine's code at the top of each screen (1447). */
export const IPHONE_CODE_BLOCK_VERSION = "0.1.9";

const APP_VERSION = /^SpecWithCode (\d+)\.(\d+)\.(\d+)$/;

const versionAtLeast = (app: string | undefined, least: string): boolean => {
  const have = APP_VERSION.exec(app?.trim() ?? "");
  if (have === null) return false;
  const want = least.split(".").map(Number);
  for (let index = 0; index < 3; index += 1) {
    const part = Number(have[index + 1]);
    if (part !== want[index]) return part > want[index]!;
  }
  return true;
};

/**
 * Where a waiting device shows its code, from what it says about itself (1447):
 * `phone-top` an iPhone app new enough to show it on every screen; `phone-chat`
 * an iPhone app that says no version, which shows it only inside a chat on the
 * waiting machine, if at all; `window` a desktop app or browser, on its waiting
 * card; `unknown` anything else. A hint for the owner only: the device's word
 * picks which help text shows and never approves anything.
 */
export type CodePlace = "phone-top" | "phone-chat" | "window" | "unknown";

export function codePlace(
  device: Pick<ConnectDeviceRequest, "kind" | "deviceType" | "system" | "app">,
): CodePlace {
  const deviceType = device.deviceType ?? (device.kind === "phone" ? "mobile" : undefined);
  const handheld = deviceType === "mobile" || deviceType === "tablet";
  if (device.system === "iOS" && handheld) {
    // A browser on an iPhone has no chat to open and no app to update.
    const app = device.app?.trim() ?? "";
    if (app !== "" && !/^SpecWithCode\b/.test(app)) return "unknown";
    // "Allow this phone" is the iPhone's wording; an iPad gets the general steps.
    if (deviceType === "tablet") return "unknown";
    return versionAtLeast(app, IPHONE_CODE_BLOCK_VERSION) ? "phone-top" : "phone-chat";
  }
  if (handheld) return "unknown";
  return device.system === "macOS" || device.system === "Windows" || device.system === "Linux"
    ? "window"
    : "unknown";
}

/** Control and text-direction characters, which have no place in a step. */
const STEP_UNSAFE = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu;

/**
 * The steps that lead the owner to the code on the asking device, in order.
 * The phone's own labels stay in English: its app shows them in English. A
 * device that gave no name is "the device that is asking": its stand-in ("An
 * iPhone") does not read as a name inside a sentence.
 */
export function codeSteps(
  request: Pick<
    ConnectDeviceRequest,
    "kind" | "deviceType" | "system" | "app" | "label" | "named" | "shortId"
  >,
  machine: string,
  tx: TranslatePhrase = englishPhrase,
): ReadonlyArray<string> {
  // The device chose its own name: keep it from reordering or breaking the steps.
  const device = hasOwnDeviceName(request) ? request.label.trim().replace(STEP_UNSAFE, "") : "";
  const named = device.trim() !== "";
  const open = named
    ? tx("Open SpecWithCode on {device}.", { device })
    : tx("Open SpecWithCode on the device that is asking.");
  const id = request.shortId?.trim();
  const check = id ? [tx("Check that it also shows ID {id}.", { id })] : [];
  switch (codePlace(request)) {
    case "phone-top":
      return [
        open,
        tx("The code for {machine} is at the top of the screen, under “Allow this phone”.", {
          machine,
        }),
        ...check,
      ];
    case "phone-chat":
      return [
        named
          ? tx("On {device}, open a chat on {machine} in SpecWithCode. The code is there.", {
              device,
              machine,
            })
          : tx(
              "On the device that is asking, open a chat on {machine} in SpecWithCode. The code is there.",
              { machine },
            ),
        named
          ? tx("No code there? Update SpecWithCode on {device}, then open it again.", { device })
          : tx("No code there? Update SpecWithCode on that device, then open it again."),
        ...check,
      ];
    case "window":
      return [
        open,
        tx(
          "The code for {machine} is on a card in the app, and in Settings > Machines under “Waiting to join”.",
          { machine },
        ),
        ...check,
      ];
    default:
      return [
        open,
        tx("The code is shown where it lists {machine} as waiting for approval.", { machine }),
        ...check,
      ];
  }
}

/**
 * What Later remembers a hidden request by: the device, not the request, so the
 * same device asking again after its request ran out stays hidden. Never the
 * short ID, which another device can share: that one would stay hidden too.
 * An older machine sends no device reference, so its requests are remembered
 * one by one. Later only hides the pop-up; the device stays listed in Settings.
 */
export const laterKey = (request: Pick<ConnectDeviceRequest, "id" | "device">) =>
  request.device ? `device:${request.device}` : request.id;

/**
 * The pop-up's waiting list: the requests not put off with Later. A new device
 * opens the pop-up for itself only; the ones put off stay quiet, listed under
 * Settings > Machines, where their code can still be typed.
 */
export function requestsToPrompt(
  pending: ReadonlyArray<ConnectDeviceRequest>,
  later: ReadonlySet<string>,
): ReadonlyArray<ConnectDeviceRequest> {
  return pending.filter((request) => !later.has(laterKey(request)));
}

/**
 * Every device put off on a machine (1447). A machine that keeps Later (`later`
 * on its list) is the only word on it: it ends Later when the device is
 * allowed, denied or removed, which a window's own copy could outlive. A
 * machine that keeps none leaves the window's own Later as before.
 */
export function laterKeys(
  local: ReadonlySet<string>,
  machine: ReadonlyArray<string> | undefined,
): ReadonlySet<string> {
  if (machine === undefined) return local;
  return new Set(machine.map((device) => `device:${device}`));
}

/** "macOS · SpecWithCode 1.0.338 · First seen November 17, 2026": what tells devices apart. */
export function connectDeviceDetails(
  device: Partial<Pick<ConnectDevice, "system" | "app" | "firstSeenAt">> & {
    readonly askedAt?: string;
  },
  tx: TranslatePhrase = englishPhrase,
  locale?: string,
) {
  const parts: Array<string> = [];
  if (device.system) parts.push(device.system);
  if (device.app) parts.push(device.app);
  if (device.firstSeenAt)
    parts.push(tx("First seen {date}", { date: longDate(device.firstSeenAt, locale) }));
  else if (device.askedAt)
    parts.push(
      tx("Asked at {time}", {
        time: new Date(device.askedAt).toLocaleTimeString(locale, {
          hour: "numeric",
          minute: "2-digit",
        }),
      }),
    );
  return parts.join(" · ");
}

/** What kind of device a row is, for its icon, its place in the list and the summary (1710). */
export type DeviceType = "mac" | "phone" | "tablet" | "linux" | "windows" | "other";

const TYPE_ORDER: ReadonlyArray<DeviceType> = [
  "mac",
  "phone",
  "tablet",
  "linux",
  "windows",
  "other",
];

export function deviceTypeOf(
  device: Pick<ConnectDevice, "kind" | "deviceType" | "system">,
): DeviceType {
  // A session that could not tell its type says "unknown"; a phone link is still a phone.
  const said = device.deviceType === "unknown" ? undefined : device.deviceType;
  const deviceType = said ?? (device.kind === "phone" ? "mobile" : undefined);
  if (deviceType === "mobile") return "phone";
  if (deviceType === "tablet") return "tablet";
  switch (device.system) {
    case "macOS":
      return "mac";
    case "Linux":
      return "linux";
    case "Windows":
      return "windows";
    default:
      return "other";
  }
}

/** A device the update kept, while the owner has not yet said the list is right. */
export const needsCheck = (
  device: Pick<ConnectDevice, "keptByUpdate">,
  snapshot: Pick<ConnectDevicesSnapshot, "needsReview">,
) => device.keptByUpdate && snapshot.needsReview;

/** The name a row shows: a linked machine's own name, else the device's. */
const shownName = (device: ConnectDevice, tx: TranslatePhrase) =>
  device.machine?.name ?? connectDeviceName(device, tx);

/** Devices that need a check first, then Macs, phones, tablets, Linux, Windows, others; each by name. */
export function sortAllowedDevices(
  snapshot: Pick<ConnectDevicesSnapshot, "devices" | "needsReview">,
  tx: TranslatePhrase = englishPhrase,
): ReadonlyArray<ConnectDevice> {
  const rank = (device: ConnectDevice) => [
    needsCheck(device, snapshot) ? 0 : 1,
    TYPE_ORDER.indexOf(deviceTypeOf(device)),
  ];
  return [...snapshot.devices].sort((a, b) => {
    const [checkA, typeA] = rank(a);
    const [checkB, typeB] = rank(b);
    return checkA! - checkB! || typeA! - typeB! || shownName(a, tx).localeCompare(shownName(b, tx));
  });
}

const TYPE_COUNT: Record<DeviceType, readonly [one: string, many: string]> = {
  mac: ["1 Mac", "{count} Macs"],
  phone: ["1 phone", "{count} phones"],
  tablet: ["1 tablet", "{count} tablets"],
  linux: ["1 Linux", "{count} Linux"],
  windows: ["1 Windows", "{count} Windows"],
  other: ["1 other", "{count} other"],
};

/** iPhones are named as such when every phone is one; likewise iPads. */
const APPLE_COUNT: Partial<Record<DeviceType, readonly [one: string, many: string]>> = {
  phone: ["1 iPhone", "{count} iPhones"],
  tablet: ["1 iPad", "{count} iPads"],
};

/** "10 devices: 6 Macs, 2 iPhones, 1 Linux, 1 Windows", for the collapsed Allowed line. */
export function allowedSummary(
  devices: ReadonlyArray<Pick<ConnectDevice, "kind" | "deviceType" | "system">>,
  tx: TranslatePhrase = englishPhrase,
): string {
  const total =
    devices.length === 1 ? tx("1 device") : tx("{count} devices", { count: devices.length });
  const parts = TYPE_ORDER.flatMap((type) => {
    const ofType = devices.filter((device) => deviceTypeOf(device) === type);
    if (ofType.length === 0) return [];
    const words =
      APPLE_COUNT[type] !== undefined && ofType.every((device) => device.system === "iOS")
        ? APPLE_COUNT[type]
        : TYPE_COUNT[type];
    return [ofType.length === 1 ? tx(words[0]) : tx(words[1], { count: ofType.length })];
  });
  return parts.length === 0 ? total : `${total}: ${parts.join(", ")}`;
}

/** "4 need a check", or nothing when none does. */
export function needsCheckSummary(count: number, tx: TranslatePhrase = englishPhrase): string {
  if (count === 0) return "";
  return count === 1 ? tx("1 needs a check") : tx("{count} need a check", { count });
}

/** The Allowed list starts open while a device needs a check, or when it is short anyway. */
export const ALLOWED_OPEN_UP_TO = 3;
export const allowedStartsOpen = (
  snapshot: Pick<ConnectDevicesSnapshot, "devices" | "needsReview">,
) =>
  snapshot.devices.length <= ALLOWED_OPEN_UP_TO ||
  snapshot.devices.some((device) => needsCheck(device, snapshot));

/** "Nov 17, 2026" in the window's language, for one-line rows (1710). */
export function shortDate(iso: string, locale?: string) {
  return new Date(iso).toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/**
 * "macOS · 1.1.58 · First seen Nov 17, 2026": `connectDeviceDetails` for a
 * one-line row, without the app's name and with short dates (1710).
 */
export function compactDeviceDetails(
  device: Partial<Pick<ConnectDevice, "system" | "app" | "firstSeenAt">>,
  tx: TranslatePhrase = englishPhrase,
  locale?: string,
) {
  const parts: Array<string> = [];
  if (device.system) parts.push(device.system);
  if (device.app) parts.push(device.app.replace(/^SpecWithCode\s+(?=\d)/, ""));
  if (device.firstSeenAt)
    parts.push(tx("First seen {date}", { date: shortDate(device.firstSeenAt, locale) }));
  return parts.join(" · ");
}

/** "November 17, 2026" in the window's language. */
export function longDate(iso: string, locale?: string) {
  return new Date(iso).toLocaleDateString(locale, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

/** Who approved a device, as the machine recorded it, in the window's language. */
export function approverName(approvedBy: string, tx: TranslatePhrase = englishPhrase) {
  if (approvedBy === "this machine") return tx("this machine");
  if (approvedBy === "the update") return tx("the update");
  return SHARED_LABELS.has(approvedBy) ? tx("another device") : approvedBy;
}

export function approveOutcomeMessage(
  result: ConnectDevicesApproveResult,
  machine: string,
  tx: TranslatePhrase = englishPhrase,
) {
  switch (result.status) {
    case "approved":
      return null;
    case "not-found":
      return tx(
        "No device is waiting with that code. Check the code shown on the device that asked for {machine}.",
        { machine },
      );
    case "self":
      return tx(
        "A device cannot approve itself. Type this code on another device or on the machine.",
      );
    case "paused":
      return tx("Too many wrong codes. Type the code on {machine} itself, or wait 10 minutes.", {
        machine,
      });
  }
}

/** "New device approved on m4 by Anton's MacBook", from the notice's parts when it has them. */
export function noticeMessage(notice: ConnectDevicesNotice, tx: TranslatePhrase = englishPhrase) {
  if (notice.machine === undefined || notice.approvedBy === undefined) return notice.message;
  return tx("New device approved on {machine} by {approver}", {
    machine: notice.machine,
    approver: approverName(notice.approvedBy, tx),
  });
}

export type ConnectDevicesNotice = ConnectDevicesSnapshot["notices"][number];

/**
 * The device gate's refusals come from the machine in English (1327). Said
 * again here in this window's language; any other text passes through.
 */
const DEVICE_REFUSALS: ReadonlyArray<
  readonly [RegExp, (match: RegExpExecArray, tx: TranslatePhrase) => string]
> = [
  [
    /^Open SpecWithCode on (.+) and type this code: ([A-Z0-9]+)$/,
    (m, tx) =>
      `${tx("Open SpecWithCode on {machine} and type this code:", { machine: m[1]! })} ${m[2]}`,
  ],
  [
    /^(.+) no longer lets this device in\. Approve it again in SpecWithCode on (.+)\.$/,
    (m, tx) =>
      tx(
        "{machine} no longer lets this device in. Approve it again in SpecWithCode on {machine}.",
        {
          machine: m[1]!,
        },
      ),
  ],
  [
    /^The device list on (.+) is damaged\. Open SpecWithCode on (.+) to repair it\.$/,
    (m, tx) =>
      tx("The device list on {machine} is damaged. Open SpecWithCode on {machine} to repair it.", {
        machine: m[1]!,
      }),
  ],
  [
    /^Sign in to SpecWithCode Connect again on this device to ask (.+) for approval\.$/,
    (m, tx) =>
      tx("Sign in to SpecWithCode Connect again on this device to ask {machine} for approval.", {
        machine: m[1]!,
      }),
  ],
  [
    /^This machine cannot check new devices yet\. Open SpecWithCode on it and update\.$/,
    (_m, tx) =>
      tx("This machine cannot check new devices yet. Open SpecWithCode on it and update."),
  ],
  [/^Approve this device on the machine\.$/, (_m, tx) => tx("Approve this device on the machine.")],
  [
    /^(.+) turned this device away\. Ask again tomorrow, or approve it in SpecWithCode on (.+)\.$/,
    (m, tx) =>
      tx(
        "{machine} turned this device away. Ask again tomorrow, or approve it in SpecWithCode on {machine}.",
        { machine: m[1]! },
      ),
  ],
  [
    /^Too many devices are waiting for approval on (.+)\. Try again in a few minutes\.$/,
    (m, tx) =>
      tx("Too many devices are waiting for approval on {machine}. Try again in a few minutes.", {
        machine: m[1]!,
      }),
  ],
];

export function translateDeviceRefusal(message: string, tx: TranslatePhrase): string {
  for (const [pattern, say] of DEVICE_REFUSALS) {
    const match = pattern.exec(message);
    if (match) return say(match, tx);
  }
  return message;
}

/**
 * The notices this device has not shown yet, each once, and the seen ids to keep.
 * The machine already leaves out approvals this device made or was let in by.
 */
export function takeUnseenNotices(
  seen: ReadonlyArray<string>,
  notices: ReadonlyArray<ConnectDevicesNotice>,
  keep = 100,
): { readonly fresh: ReadonlyArray<ConnectDevicesNotice>; readonly seen: ReadonlyArray<string> } {
  const known = new Set(seen);
  const fresh: Array<ConnectDevicesNotice> = [];
  for (const notice of notices) {
    if (known.has(notice.id)) continue;
    known.add(notice.id);
    fresh.push(notice);
  }
  if (fresh.length === 0) return { fresh, seen };
  return { fresh, seen: [...seen, ...fresh.map((notice) => notice.id)].slice(-keep) };
}

/** Where seen notice ids are kept between reloads; localStorage in the app. */
export interface SeenNoticeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const SEEN_NOTICES_KEY = "specwithcode:connect-device-notices-seen";

/**
 * Remembers which notices this device has shown, per machine. Storage keeps
 * them across reloads; an in-memory copy keeps them when storage cannot be
 * read or saved (private mode, quota), so a notice still shows once a session
 * instead of on every poll.
 */
export function makeSeenNotices(storage: () => SeenNoticeStorage | null) {
  const memory = new Map<string, ReadonlyArray<string>>();
  const read = (): Record<string, ReadonlyArray<string>> => {
    try {
      const value: unknown = JSON.parse(storage()?.getItem(SEEN_NOTICES_KEY) ?? "{}");
      return value !== null && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, ReadonlyArray<string>>)
        : {};
    } catch {
      return {};
    }
  };
  return (
    environmentId: string,
    notices: ReadonlyArray<ConnectDevicesNotice>,
  ): ReadonlyArray<ConnectDevicesNotice> => {
    if (notices.length === 0) return [];
    const all = read();
    const stored = Array.isArray(all[environmentId]) ? all[environmentId] : [];
    const before = [...new Set([...(memory.get(environmentId) ?? []), ...stored])];
    const { fresh, seen } = takeUnseenNotices(before, notices);
    if (fresh.length === 0) return fresh;
    memory.set(environmentId, seen);
    try {
      storage()?.setItem(SEEN_NOTICES_KEY, JSON.stringify({ ...all, [environmentId]: seen }));
    } catch {
      // Kept in memory: shown again after a reload at most, never on every poll.
    }
    return fresh;
  };
}
