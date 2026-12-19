// @effect-diagnostics globalDate:off -- A plain class outside any Effect fiber; its clock is handed in and only formatted here.
/**
 * What this machine's app keeps for screen sharing (1490): the switch, the
 * devices a person at this machine chose to always allow, the machine's
 * screen-sharing key and the list of past sessions.
 *
 * It lives in the app's main process and nowhere else. The file is sealed
 * (`screenShareSeal.ts`), so one that was edited, replaced or copied from
 * another machine does not open, and what does not open reads as: off, no
 * grants, a new key. Nothing here is reachable through the server, an RPC or a
 * settings file. A process running as this user can still delete the file or
 * put back an older one: the list of past sessions is a record of what remote
 * devices did, not proof against this machine's own programs.
 */
import {
  SCREEN_SHARE_AUDIT_LIMIT,
  SCREEN_SHARE_COOLDOWN_STRIKES,
  SCREEN_SHARE_COOLDOWN_WINDOW_MS,
  SCREEN_SHARE_GRANT_IDLE_MS,
  type ScreenShareAuditEntry,
  ScreenShareAuditLockEvent,
  type ScreenShareGrant,
  type ScreenShareUnlockGrant,
} from "@specweave-studio/contracts";
import * as Schema from "effect/Schema";
import { type KeptViewer, parseViewerMachine } from "./screenShareViewerName.logic.ts";
import {
  isScreenShareMachineKey,
  newScreenShareMachineKey,
  type ScreenShareMachineKey,
} from "@specweave-studio/shared/screenShareChannel";

export interface ScreenShareStoreIo {
  /** The file's bytes, or null when there is none. Throws when it cannot be read. */
  readonly read: () => Uint8Array | null;
  readonly write: (bytes: Uint8Array) => void;
  /** Whether the operating system's encryption is there at all. */
  readonly canSeal: () => boolean;
  readonly seal: (text: string) => Uint8Array;
  readonly unseal: (bytes: Uint8Array) => string;
  readonly now: () => number;
}

interface Stored {
  readonly v: 1;
  readonly enabled: boolean;
  readonly machineKey: ScreenShareMachineKey;
  readonly grants: ReadonlyArray<ScreenShareGrant>;
  readonly audit: ReadonlyArray<ScreenShareAuditEntry>;
  /** Per device thumbprint: when it was refused lately, and until when it is not asked about. */
  readonly strikes: Readonly<Record<string, Strikes>>;
  /**
   * Thumbprints of devices whose person typed this machine's first-use code
   * here. This machine's own record of "not the first time": what a viewer
   * says about itself is not asked.
   */
  readonly known: ReadonlyArray<string>;
  /**
   * 1519: devices a person here chose to always allow to control this screen.
   * Optional, so the file stays `v: 1`: an older app opens it as it always did
   * and drops this list the next time it writes, which takes control away and
   * nothing else.
   */
  readonly controlGrants?: ReadonlyArray<ScreenShareGrant>;
  /**
   * 1958: devices among `controlGrants` a person here also allowed to unlock
   * this Mac (Can unlock). Optional for the same reason: an older app drops it
   * the next time it writes, which takes unlock away and nothing else. An entry
   * counts only beside a live control grant for the same device.
   */
  readonly unlockGrants?: ReadonlyArray<ScreenShareUnlockGrant>;
}

interface Strikes {
  readonly at: ReadonlyArray<number>;
  readonly quietUntil: number;
}

const MAX_GRANTS = 50;
const MAX_STRIKE_DEVICES = 200;
const MAX_KNOWN_DEVICES = 200;
/** 1958: lock-screen events kept on one session's entry; the oldest go first. */
const MAX_LOCK_EVENTS = 100;

const parseStrikes = (value: unknown): Record<string, Strikes> => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: Record<string, Strikes> = {};
  for (const [thumbprint, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry !== "object" || entry === null) continue;
    const { at, quietUntil } = entry as Record<string, unknown>;
    if (Array.isArray(at) && at.every(Number.isFinite) && Number.isFinite(quietUntil))
      out[thumbprint] = { at: at as Array<number>, quietUntil: quietUntil as number };
  }
  return out;
};
const isString = (value: unknown): value is string => typeof value === "string";

const parseGrant = (value: unknown): ScreenShareGrant | null => {
  if (typeof value !== "object" || value === null) return null;
  const grant = value as Record<string, unknown>;
  return isString(grant.thumbprint) &&
    isString(grant.label) &&
    isString(grant.shortId) &&
    isString(grant.grantedAt) &&
    isString(grant.lastUsedAt) &&
    Number.isFinite(Date.parse(grant.lastUsedAt))
    ? {
        thumbprint: grant.thumbprint,
        label: grant.label,
        shortId: grant.shortId,
        grantedAt: grant.grantedAt,
        lastUsedAt: grant.lastUsedAt,
        // A machine that does not read is dropped; the grant is still a grant.
        ...machineField(grant.machine),
      }
    : null;
};

const parseUnlockGrant = (value: unknown): ScreenShareUnlockGrant | null => {
  if (typeof value !== "object" || value === null) return null;
  const grant = value as Record<string, unknown>;
  return isString(grant.thumbprint) &&
    isString(grant.grantedAt) &&
    isString(grant.lastUsedAt) &&
    Number.isFinite(Date.parse(grant.lastUsedAt))
    ? { thumbprint: grant.thumbprint, grantedAt: grant.grantedAt, lastUsedAt: grant.lastUsedAt }
    : null;
};

const machineField = (value: unknown) => {
  const machine = parseViewerMachine(value);
  return machine === undefined ? {} : { machine };
};

const isLockEvent = Schema.is(ScreenShareAuditLockEvent);

/**
 * An entry of the session list as it was stored. Its machine is read again
 * like any other: one that does not read is left out, the entry stays.
 */
const parseAudit = (entry: ScreenShareAuditEntry): ScreenShareAuditEntry => {
  const { machine, lock, ...rest } = entry;
  const events = Array.isArray(lock)
    ? lock.slice(-MAX_LOCK_EVENTS).flatMap((item: unknown) => {
        if (typeof item !== "object" || item === null) return [];
        const { event, at } = item as Record<string, unknown>;
        return isLockEvent(event) && isString(at) && Number.isFinite(Date.parse(at))
          ? [{ event, at }]
          : [];
      })
    : [];
  return { ...rest, ...machineField(machine), ...(events.length ? { lock: events } : {}) };
};

/** A grant with the name its device has now. `lastUsedAt` is not touched: a name is not a use. */
const renamed = (grant: ScreenShareGrant, device: KeptViewer): ScreenShareGrant => {
  const { machine: _old, ...rest } = grant;
  return {
    ...rest,
    label: device.label,
    shortId: device.shortId,
    ...(device.machine === undefined ? {} : { machine: device.machine }),
  };
};

const sameName = (grant: ScreenShareGrant, device: KeptViewer): boolean =>
  grant.label === device.label &&
  grant.shortId === device.shortId &&
  JSON.stringify(grant.machine ?? null) === JSON.stringify(device.machine ?? null);

const parseStored = (text: string): Stored | null => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const stored = value as Record<string, unknown>;
  const key = stored.machineKey as Record<string, unknown> | undefined;
  if (
    stored.v !== 1 ||
    typeof stored.enabled !== "boolean" ||
    typeof key !== "object" ||
    key === null ||
    !isString(key.secret) ||
    !isString(key.publicKey) ||
    !Array.isArray(stored.grants) ||
    !Array.isArray(stored.audit)
  )
    return null;
  // A key that is not a real pair would only fail later, as a handshake nobody can explain.
  if (!isScreenShareMachineKey({ secret: key.secret, publicKey: key.publicKey })) return null;
  const grants = stored.grants.map(parseGrant);
  // One bad grant spoils the file: a half-read list is not a list a person approved.
  if (grants.some((grant) => grant === null)) return null;
  // A control list that does not read is dropped whole: control is asked for again.
  const controlGrants = Array.isArray(stored.controlGrants)
    ? stored.controlGrants.map(parseGrant)
    : [];
  const controlReadable =
    Array.isArray(stored.controlGrants) && controlGrants.every((grant) => grant !== null);
  // 1958: so is an unlock list. Unlock rests on control: without a control list
  // that reads, no unlock entry stands either.
  const unlockGrants =
    controlReadable && Array.isArray(stored.unlockGrants)
      ? stored.unlockGrants.map(parseUnlockGrant)
      : [];
  const unlockReadable = unlockGrants.every((grant) => grant !== null);
  return {
    v: 1,
    enabled: stored.enabled,
    machineKey: { secret: key.secret, publicKey: key.publicKey },
    grants: grants as ReadonlyArray<ScreenShareGrant>,
    audit: (stored.audit as ReadonlyArray<ScreenShareAuditEntry>)
      .filter((entry) => typeof entry === "object" && entry !== null && isString(entry.id))
      .map(parseAudit),
    strikes: parseStrikes(stored.strikes),
    known: Array.isArray(stored.known) ? stored.known.filter(isString) : [],
    controlGrants: controlReadable ? (controlGrants as ReadonlyArray<ScreenShareGrant>) : [],
    unlockGrants: unlockReadable ? (unlockGrants as ReadonlyArray<ScreenShareUnlockGrant>) : [],
  };
};

export class ScreenShareStore {
  private state: Stored;
  private healthy: boolean;
  /** False after a change could not be written, until one can be again. */
  private writable = true;
  private readonly io: ScreenShareStoreIo;

  constructor(io: ScreenShareStoreIo) {
    this.io = io;
    const loaded = this.load();
    this.healthy = loaded.healthy;
    this.state = loaded.state;
  }

  private fresh(): Stored {
    return {
      v: 1,
      enabled: false,
      machineKey: newScreenShareMachineKey(),
      grants: [],
      audit: [],
      strikes: {},
      known: [],
      controlGrants: [],
      unlockGrants: [],
    };
  }

  private load(): { readonly state: Stored; readonly healthy: boolean } {
    if (!this.io.canSeal()) return { state: this.fresh(), healthy: false };
    let bytes: Uint8Array | null;
    try {
      bytes = this.io.read();
    } catch {
      return { state: this.fresh(), healthy: false };
    }
    // No file yet is the ordinary first run.
    if (bytes === null) return { state: this.fresh(), healthy: true };
    try {
      const stored = parseStored(this.io.unseal(bytes));
      if (stored !== null) return { state: stored, healthy: true };
    } catch {
      // Falls through: a file that does not open is treated as no file, and said so.
    }
    return { state: this.fresh(), healthy: false };
  }

  /** Writes the next state. When it cannot be written nothing changes: off stays off. */
  private save(next: Stored): boolean {
    if (!this.io.canSeal()) return false;
    try {
      this.io.write(this.io.seal(JSON.stringify(next)));
    } catch {
      this.writable = false;
      return false;
    }
    this.state = next;
    this.healthy = true;
    this.writable = true;
    return true;
  }

  /** False when sharing cannot be kept safely on this machine at all. */
  get supported(): boolean {
    return this.io.canSeal();
  }

  get storeHealthy(): boolean {
    return this.healthy;
  }

  /** False while the last change could not be written to the file. */
  get storeWritable(): boolean {
    return this.writable;
  }

  get enabled(): boolean {
    return this.io.canSeal() && this.state.enabled;
  }

  get machineKey(): ScreenShareMachineKey {
    return this.state.machineKey;
  }

  setEnabled(enabled: boolean): boolean {
    return this.save({ ...this.state, enabled });
  }

  private liveGrants(): ReadonlyArray<ScreenShareGrant> {
    const now = this.io.now();
    return this.state.grants.filter(
      (grant) => now - Date.parse(grant.lastUsedAt) < SCREEN_SHARE_GRANT_IDLE_MS,
    );
  }

  get grants(): ReadonlyArray<ScreenShareGrant> {
    return this.liveGrants();
  }

  hasGrant(thumbprint: string): boolean {
    return this.liveGrants().some((grant) => grant.thumbprint === thumbprint);
  }

  /** A person at this machine chose "Always allow" for this device. False when it could not be kept. */
  addGrant(device: KeptViewer & { readonly thumbprint: string }): boolean {
    const at = new Date(this.io.now()).toISOString();
    const others = this.liveGrants().filter((grant) => grant.thumbprint !== device.thumbprint);
    return this.save({
      ...this.state,
      grants: [...others, { ...device, grantedAt: at, lastUsedAt: at }].slice(-MAX_GRANTS),
    });
  }

  /** False when the use could not be written; the grant then ends on its old date. */
  touchGrant(thumbprint: string): boolean {
    const at = new Date(this.io.now()).toISOString();
    return this.save({
      ...this.state,
      grants: this.liveGrants().map((grant) =>
        grant.thumbprint === thumbprint ? { ...grant, lastUsedAt: at } : grant,
      ),
    });
  }

  /**
   * The device opened again: its grants show the name it has now, on both
   * lists. Nothing else about a grant changes, least of all when it was last
   * used: viewing does not keep a control grant alive. True when nothing
   * needed writing or it was written.
   */
  refreshGrantNames(thumbprint: string, device: KeptViewer): boolean {
    const stale = (grant: ScreenShareGrant) =>
      grant.thumbprint === thumbprint && !sameName(grant, device);
    const control = this.state.controlGrants ?? [];
    if (!this.state.grants.some(stale) && !control.some(stale)) return true;
    const rename = (grant: ScreenShareGrant) => (stale(grant) ? renamed(grant, device) : grant);
    return this.save({
      ...this.state,
      grants: this.state.grants.map(rename),
      controlGrants: control.map(rename),
    });
  }

  /**
   * Removing a device also forgets that it was here before: it is asked, and
   * types the code, again. Its control and unlock grants go with it.
   */
  removeGrant(thumbprint: string): boolean {
    return this.save({
      ...this.state,
      grants: this.state.grants.filter((grant) => grant.thumbprint !== thumbprint),
      controlGrants: (this.state.controlGrants ?? []).filter(
        (grant) => grant.thumbprint !== thumbprint,
      ),
      unlockGrants: (this.state.unlockGrants ?? []).filter(
        (grant) => grant.thumbprint !== thumbprint,
      ),
      known: this.state.known.filter((known) => known !== thumbprint),
    });
  }

  private liveControlGrants(): ReadonlyArray<ScreenShareGrant> {
    const now = this.io.now();
    return (this.state.controlGrants ?? []).filter(
      (grant) => now - Date.parse(grant.lastUsedAt) < SCREEN_SHARE_GRANT_IDLE_MS,
    );
  }

  /** 1519: devices that may control this screen without asking. */
  get controlGrants(): ReadonlyArray<ScreenShareGrant> {
    return this.liveControlGrants();
  }

  hasControlGrant(thumbprint: string): boolean {
    return this.liveControlGrants().some((grant) => grant.thumbprint === thumbprint);
  }

  /**
   * A person here chose "Always allow control" and authenticated. False when it
   * could not be kept. 1958: any unlock entry for the device goes: each consent
   * decides Can unlock afresh, so a box left unticked leaves no old unlock behind.
   */
  addControlGrant(device: KeptViewer & { readonly thumbprint: string }): boolean {
    const at = new Date(this.io.now()).toISOString();
    const others = this.liveControlGrants().filter(
      (grant) => grant.thumbprint !== device.thumbprint,
    );
    const controlGrants = [...others, { ...device, grantedAt: at, lastUsedAt: at }].slice(
      -MAX_GRANTS,
    );
    return this.save({
      ...this.state,
      controlGrants,
      unlockGrants: this.liveUnlockGrants(controlGrants).filter(
        (grant) => grant.thumbprint !== device.thumbprint,
      ),
    });
  }

  /**
   * False when the use could not be written; the grant then ends on its old
   * date. Unlock entries whose control grant ended are dropped on the way, so
   * the file keeps none without a control grant beside it.
   */
  touchControlGrant(thumbprint: string): boolean {
    const at = new Date(this.io.now()).toISOString();
    const controlGrants = this.liveControlGrants().map((grant) =>
      grant.thumbprint === thumbprint ? { ...grant, lastUsedAt: at } : grant,
    );
    return this.save({
      ...this.state,
      controlGrants,
      unlockGrants: this.liveUnlockGrants(controlGrants),
    });
  }

  /**
   * 1958: unlock entries used within `SCREEN_SHARE_GRANT_IDLE_MS` whose device
   * also holds a live control grant. Unlock never outlives control.
   */
  private liveUnlockGrants(
    control: ReadonlyArray<ScreenShareGrant> = this.liveControlGrants(),
  ): ReadonlyArray<ScreenShareUnlockGrant> {
    const now = this.io.now();
    return (this.state.unlockGrants ?? []).filter(
      (grant) =>
        now - Date.parse(grant.lastUsedAt) < SCREEN_SHARE_GRANT_IDLE_MS &&
        control.some((held) => held.thumbprint === grant.thumbprint),
    );
  }

  /** 1958: devices that may also type this Mac's login password at its lock screen. */
  get unlockGrants(): ReadonlyArray<ScreenShareUnlockGrant> {
    return this.liveUnlockGrants();
  }

  hasUnlockGrant(thumbprint: string): boolean {
    return this.liveUnlockGrants().some((grant) => grant.thumbprint === thumbprint);
  }

  /**
   * 1958: a person here turned Can unlock on for this device and authenticated.
   * False without a live control grant for it, or when it could not be kept.
   */
  addUnlockGrant(thumbprint: string): boolean {
    if (!this.hasControlGrant(thumbprint)) return false;
    const at = new Date(this.io.now()).toISOString();
    const others = this.liveUnlockGrants().filter((grant) => grant.thumbprint !== thumbprint);
    return this.save({
      ...this.state,
      unlockGrants: [...others, { thumbprint, grantedAt: at, lastUsedAt: at }].slice(-MAX_GRANTS),
    });
  }

  /** 1958: Can unlock off for this device; its control grant stays. False when not written. */
  removeUnlockGrant(thumbprint: string): boolean {
    return this.save({
      ...this.state,
      unlockGrants: (this.state.unlockGrants ?? []).filter(
        (grant) => grant.thumbprint !== thumbprint,
      ),
    });
  }

  /**
   * 1958: an Unlock that went through, or a control session that started with
   * Can unlock on. False when not written; the grant then ends on its old date.
   */
  touchUnlockGrant(thumbprint: string): boolean {
    const at = new Date(this.io.now()).toISOString();
    return this.save({
      ...this.state,
      unlockGrants: this.liveUnlockGrants().map((grant) =>
        grant.thumbprint === thumbprint ? { ...grant, lastUsedAt: at } : grant,
      ),
    });
  }

  /** Whether this device's person already typed this machine's code here. */
  knowsDevice(thumbprint: string): boolean {
    return this.state.known.includes(thumbprint);
  }

  /** The device's person typed the code this machine showed. False when it could not be kept. */
  rememberDevice(thumbprint: string): boolean {
    if (this.state.known.includes(thumbprint)) return true;
    return this.save({
      ...this.state,
      known: [...this.state.known, thumbprint].slice(-MAX_KNOWN_DEVICES),
    });
  }

  get audit(): ReadonlyArray<ScreenShareAuditEntry> {
    return this.state.audit;
  }

  /**
   * Adds an entry, or replaces the one with the same id. The newest come last.
   * False when it could not be written: the caller must not go on as if it was.
   * 1958: a replacement without `lock` keeps the lock events already recorded,
   * so a session's later update never drops them.
   */
  recordAudit(entry: ScreenShareAuditEntry): boolean {
    const previous = this.state.audit.find((existing) => existing.id === entry.id);
    const others = this.state.audit.filter((existing) => existing.id !== entry.id);
    const kept =
      entry.lock === undefined && previous?.lock !== undefined
        ? { ...entry, lock: previous.lock }
        : entry;
    return this.save({
      ...this.state,
      audit: [...others, kept].slice(-SCREEN_SHARE_AUDIT_LIMIT),
    });
  }

  /**
   * 1958: one lock-screen event on the entry with this id, after the ones it
   * has; the rest of the entry and its place in the list stay. Kinds and times
   * only. False when there is no such entry or it could not be written.
   */
  appendLockEvent(id: string, event: ScreenShareAuditLockEvent, at: string): boolean {
    if (!this.state.audit.some((entry) => entry.id === id)) return false;
    return this.save({
      ...this.state,
      audit: this.state.audit.map((entry) =>
        entry.id === id
          ? { ...entry, lock: [...(entry.lock ?? []), { event, at }].slice(-MAX_LOCK_EVENTS) }
          : entry,
      ),
    });
  }

  /** True while this device is not to be asked about: it was refused too often lately. */
  inCooldown(thumbprint: string): boolean {
    return (this.state.strikes[thumbprint]?.quietUntil ?? 0) > this.io.now();
  }

  /**
   * Counts a refusal, a prompt nobody answered, a wrong code, or a device that
   * left or made no sense after a person was asked. The third within the window
   * starts the quiet time. Kept in the file so restarting the app does not
   * clear it; when the file cannot be written it still counts until the app
   * quits, and false says so.
   */
  addStrike(thumbprint: string): boolean {
    const now = this.io.now();
    const recent = [
      ...(this.state.strikes[thumbprint]?.at ?? []).filter(
        (at) => now - at < SCREEN_SHARE_COOLDOWN_WINDOW_MS,
      ),
      now,
    ];
    const quiet = recent.length >= SCREEN_SHARE_COOLDOWN_STRIKES;
    const others = Object.entries(this.state.strikes)
      .filter(
        ([key, entry]) =>
          key !== thumbprint &&
          (entry.quietUntil > now ||
            entry.at.some((at) => now - at < SCREEN_SHARE_COOLDOWN_WINDOW_MS)),
      )
      .slice(-MAX_STRIKE_DEVICES);
    const next: Stored = {
      ...this.state,
      strikes: {
        ...Object.fromEntries(others),
        [thumbprint]: {
          at: quiet ? [] : recent,
          quietUntil: quiet
            ? now + SCREEN_SHARE_COOLDOWN_WINDOW_MS
            : (this.state.strikes[thumbprint]?.quietUntil ?? 0),
        },
      },
    };
    if (this.save(next)) return true;
    // A count that is lost is a prompt that keeps coming back: it holds in memory at least.
    this.state = next;
    return false;
  }
}
