import type { RelayPhoneRecord } from "@specweave-studio/contracts/relay";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const dateFormatter = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/** The phone this request came from first, then the most recently seen. */
export function sortPhones(phones: ReadonlyArray<RelayPhoneRecord>): Array<RelayPhoneRecord> {
  return phones.toSorted((left, right) => {
    if (left.current !== right.current) return left.current ? -1 : 1;
    return Date.parse(right.lastSeenAt) - Date.parse(left.lastSeenAt);
  });
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

export function lastSeenLabel(lastSeenAt: string, nowMs: number): string {
  const seenMs = Date.parse(lastSeenAt);
  if (Number.isNaN(seenMs)) return "Last seen unknown";
  const elapsed = Math.max(0, nowMs - seenMs);
  if (elapsed < 2 * MINUTE_MS) return "Active now";
  if (elapsed < HOUR_MS)
    return `Last seen ${plural(Math.floor(elapsed / MINUTE_MS), "minute")} ago`;
  if (elapsed < DAY_MS) return `Last seen ${plural(Math.floor(elapsed / HOUR_MS), "hour")} ago`;
  if (elapsed < 7 * DAY_MS) return `Last seen ${plural(Math.floor(elapsed / DAY_MS), "day")} ago`;
  return `Last seen ${dateFormatter.format(new Date(seenMs))}`;
}

/** The marketing model; builds before November 2026 could only report "iPhone" for newer phones. */
function knownModel(phone: RelayPhoneRecord): string | null {
  return phone.model && phone.model !== "iPhone" ? phone.model : null;
}

/** The name the person chose, else the model: most phones can only report "iPhone" as their name. */
export function phoneTitle(phone: RelayPhoneRecord): string {
  const generic = phone.label === "iPhone" || phone.label === phone.model;
  if (!generic) return phone.label;
  return knownModel(phone) ?? (phone.platform === "ios" ? "iPhone" : "Android phone");
}

/** Model, OS, app version and last seen, e.g. "iPhone Duo · iOS 27 · App 0.1.4 · Active now". */
export function phoneDetail(phone: RelayPhoneRecord, nowMs: number): string {
  const model = knownModel(phone);
  const parts: Array<string> = [];
  if (phone.platform === "ios" && model === null) parts.push("Model shows after the app updates");
  else if (model !== null && phoneTitle(phone) !== model) parts.push(model);
  if (phone.iosMajorVersion != null) parts.push(`iOS ${phone.iosMajorVersion}`);
  if (phone.appVersion) {
    parts.push(`App ${phone.appVersion}${phone.bundleId?.endsWith(".dev") ? " (dev build)" : ""}`);
  }
  parts.push(lastSeenLabel(phone.lastSeenAt, nowMs));
  return parts.join(" · ");
}

/** Installs of Persi on one physical phone, shown as one phone. */
export type PhoneGroup = {
  readonly key: string;
  readonly phones: ReadonlyArray<RelayPhoneRecord>;
  readonly current: boolean;
  readonly lastSeenAt: string;
};

function groupOf(phones: ReadonlyArray<RelayPhoneRecord>, key: string): PhoneGroup {
  const members = sortPhones(phones);
  const newest = members.reduce((latest, phone) =>
    Date.parse(phone.lastSeenAt) > Date.parse(latest.lastSeenAt) ? phone : latest,
  );
  return {
    key,
    phones: members,
    current: members.some((phone) => phone.current),
    lastSeenAt: newest.lastSeenAt,
  };
}

/**
 * The model a group compares. The generic "iPhone" and a raw hardware identifier
 * ("iPhone20,1", which a build with an older name table sends) say nothing, so two
 * builds on one phone never disagree over them.
 */
function comparableModel(phone: RelayPhoneRecord): string | null {
  const model = knownModel(phone);
  if (model === null || /^(iPhone|iPad)\d+,\d+$/.test(model)) return null;
  return model;
}

/**
 * Groups installs the relay says share one phone. Runs on visiblePhones' output, so a
 * removed install never brings its group back. Only phoneGroup groups: two identical
 * models without it stay two phones. A group whose models disagree splits back into
 * single rows, a guard against a forged or colliding hint.
 */
export function groupPhones(phones: ReadonlyArray<RelayPhoneRecord>): Array<PhoneGroup> {
  const buckets = new Map<string, Array<RelayPhoneRecord>>();
  for (const phone of phones) {
    // Group keys carry their own prefix, so no deviceId can equal one.
    const key = phone.phoneGroup
      ? `group:${phone.platform}:${phone.phoneGroup}`
      : `device:${phone.deviceId}`;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(phone);
    else buckets.set(key, [phone]);
  }
  const groups: Array<PhoneGroup> = [];
  for (const [key, bucket] of buckets) {
    const models = new Set(bucket.map(comparableModel).filter((model) => model !== null));
    if (bucket.length > 1 && models.size > 1) {
      for (const phone of bucket) groups.push(groupOf([phone], `device:${phone.deviceId}`));
    } else {
      groups.push(groupOf(bucket, key));
    }
  }
  return groups.toSorted((left, right) => {
    if (left.current !== right.current) return left.current ? -1 : 1;
    return Date.parse(right.lastSeenAt) - Date.parse(left.lastSeenAt);
  });
}

/** How many physical phones the list holds. */
export function countPhones(phones: ReadonlyArray<RelayPhoneRecord>): number {
  return groupPhones(phones).length;
}

/** Which app the install is: the store build or the dev build. */
export function installName(phone: RelayPhoneRecord): string {
  return phone.bundleId?.endsWith(".dev") ? "Persi Dev" : "Persi";
}

/** A phone holds one install per app, so an older row of the same app is a dead install. */
export function isEarlierInstall(phone: RelayPhoneRecord, group: PhoneGroup): boolean {
  const seenMs = Date.parse(phone.lastSeenAt);
  return group.phones.some(
    (other) =>
      other.deviceId !== phone.deviceId &&
      other.bundleId === phone.bundleId &&
      Date.parse(other.lastSeenAt) > seenMs,
  );
}

/** The newest install names the phone. */
export function groupTitle(group: PhoneGroup): string {
  const newest = group.phones.find((phone) => phone.lastSeenAt === group.lastSeenAt);
  return phoneTitle(newest ?? group.phones[0]!);
}

/** An install's name inside its group, e.g. "Persi (earlier install)". */
export function installLabel(phone: RelayPhoneRecord, group: PhoneGroup): string {
  return `${installName(phone)}${isEarlierInstall(phone, group) ? " (earlier install)" : ""}`;
}

/** The phone line of a group, e.g. "iPhone Duo · iOS 27 · 2 apps", or "2 installs" for a reinstall. */
export function groupDetail(group: PhoneGroup): string {
  const newest = group.phones.find((phone) => phone.lastSeenAt === group.lastSeenAt);
  const phone = newest ?? group.phones[0]!;
  const model = knownModel(phone);
  const parts: Array<string> = [];
  if (model !== null && phoneTitle(phone) !== model) parts.push(model);
  if (phone.iosMajorVersion != null) parts.push(`iOS ${phone.iosMajorVersion}`);
  const bundles = new Set(group.phones.map((member) => member.bundleId ?? null));
  const unit = bundles.size < group.phones.length ? "install" : "app";
  parts.push(`${group.phones.length} ${unit}s`);
  return parts.join(" · ");
}

/** One install's line inside a group, e.g. "Persi Dev · App 0.1.9 · Last seen 2 hours ago". */
export function installDetail(phone: RelayPhoneRecord, group: PhoneGroup, nowMs: number): string {
  const parts = [installLabel(phone, group)];
  if (phone.appVersion) parts.push(`App ${phone.appVersion}`);
  parts.push(lastSeenLabel(phone.lastSeenAt, nowMs));
  return parts.join(" · ");
}

/** Other apps on the same phone, when the install is one of several. */
function siblings(phone: RelayPhoneRecord, group?: PhoneGroup): Array<RelayPhoneRecord> {
  if (!group || group.phones.length < 2) return [];
  return group.phones.filter((other) => other.deviceId !== phone.deviceId);
}

/** The confirm button: one app, one dead install, or the whole phone. */
export type RemoveConfirmLabel = "Remove phone" | "Remove app" | "Remove install";

export function removePhoneDialogCopy(
  phone: RelayPhoneRecord,
  group?: PhoneGroup,
): {
  readonly title: string;
  readonly description: string;
  readonly confirm: RemoveConfirmLabel;
} {
  const others = siblings(phone, group);
  if (group && others.length > 0) {
    const app = installName(phone);
    const phoneName = groupTitle(group);
    // An earlier install stays signed in on paper, so only live siblings are named.
    const live = others.filter((other) => !isEarlierInstall(other, group));
    const liveNames = [...new Set(live.map(installName))];
    const stays =
      liveNames.length > 0
        ? ` ${liveNames.join(" and ")} on the same phone ${liveNames.length === 1 ? "stays" : "stay"} signed in.`
        : "";
    if (isEarlierInstall(phone, group)) {
      return {
        title: `Remove the earlier install of ${app} from ${phoneName}?`,
        description: `This install no longer runs on the phone.${stays}`,
        confirm: "Remove install",
      };
    }
    return {
      title: `Remove ${app} from ${phoneName}?`,
      description: `${app} on this phone stops getting alerts and can no longer reach your computers.${stays} To use ${app} again, sign in to Persi Connect in it.`,
      confirm: "Remove app",
    };
  }
  return {
    title: `Remove ${phoneTitle(phone)}?`,
    description:
      "It stops getting alerts and can no longer reach your computers. To use it again, sign in to Persi Connect on that phone.",
    confirm: "Remove phone",
  };
}

export function removedPhoneToast(
  phone: RelayPhoneRecord,
  result: { readonly removed: boolean },
  group?: PhoneGroup,
): { readonly title: string; readonly description: string } {
  if (group && siblings(phone, group).length > 0) {
    if (isEarlierInstall(phone, group)) {
      const name = `The earlier install of ${installName(phone)} on ${groupTitle(group)}`;
      return result.removed
        ? { title: "Earlier install removed", description: `${name} is removed.` }
        : {
            title: "Earlier install already removed",
            description: `${name} is no longer on your account.`,
          };
    }
    const name = `${installName(phone)} on ${groupTitle(group)}`;
    return result.removed
      ? { title: "App removed", description: `${name} is signed out.` }
      : { title: "App already removed", description: `${name} is no longer on your account.` };
  }
  return result.removed
    ? {
        title: "Phone removed",
        description: `${phoneTitle(phone)} is signed out and can no longer reach your computers.`,
      }
    : {
        title: "Phone already removed",
        description: `${phoneTitle(phone)} is no longer on your account.`,
      };
}

/** Hides phones removed in this window until the next listing drops them too. */
export function visiblePhones(
  phones: ReadonlyArray<RelayPhoneRecord>,
  removedDeviceIds: ReadonlySet<string>,
): Array<RelayPhoneRecord> {
  return sortPhones(phones.filter((phone) => !removedDeviceIds.has(phone.deviceId)));
}
