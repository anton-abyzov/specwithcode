/**
 * Devices that can use this machine (1327). A Connect device or hub-linked
 * phone waits until the owner types the code it shows into this machine's app
 * (or into a device this machine already approved). The list never carries a
 * waiting device's code: whoever approves must read it off that device.
 */
import * as Schema from "effect/Schema";
import { IsoDateTime } from "./baseSchemas.ts";

/** Exact object: no other keys, so a request can not grow into a different one. */
const exact = <S extends Schema.Struct<Schema.Struct.Fields>>(
  struct: S,
  keys: ReadonlyArray<string>,
) =>
  Schema.StructWithRest(struct, [Schema.Record(Schema.String, Schema.Unknown)]).check(
    Schema.makeFilter((value) => Object.keys(value).every((key) => keys.includes(key))),
  );

export const ConnectDeviceKind = Schema.Literals(["connect", "phone"]);
export type ConnectDeviceKind = typeof ConnectDeviceKind.Type;

/**
 * One of the owner's machines a device was linked to, named from the records
 * of the machine that lists it (its nickname or fleet label). Display only.
 */
export const ConnectDeviceMachine = Schema.Struct({
  environmentId: Schema.String,
  name: Schema.String,
  /** The fleet label, when the name is a nickname that differs from it. */
  detail: Schema.optionalKey(Schema.String),
  /** A machine colour id; one a build does not know is shown without colour. */
  color: Schema.optionalKey(Schema.String),
});
export type ConnectDeviceMachine = typeof ConnectDeviceMachine.Type;

/**
 * Where an app window asks its own machine to vouch for it, and where it
 * hands that vouch to another machine. Both answer `{ linked }` or `{ vouch }`
 * and never an authentication error for a refused vouch.
 */
export const CONNECT_WINDOW_VOUCH_PATH = "/api/auth/connect-devices/window-vouch";
export const CONNECT_MACHINE_LINK_PATH = "/api/auth/connect-devices/machine-link";

export const ConnectDevice = Schema.Struct({
  key: Schema.String,
  kind: ConnectDeviceKind,
  label: Schema.String,
  /** The machine this device is a window of, when this machine's records say so. */
  machine: Schema.optionalKey(ConnectDeviceMachine),
  /**
   * Four characters from the device's key, made by the machine, so devices with
   * the same name read differently (1406). A hint: never what approves or removes.
   */
  shortId: Schema.optionalKey(Schema.String),
  deviceType: Schema.optionalKey(Schema.String),
  /** False when `label` is a stand-in: the device gave no name of its own. */
  named: Schema.optionalKey(Schema.Boolean),
  /** The device's own word about its system and app, for telling devices apart. */
  system: Schema.optionalKey(Schema.String),
  app: Schema.optionalKey(Schema.String),
  firstSeenAt: Schema.optionalKey(IsoDateTime),
  approvedAt: IsoDateTime,
  /** "this machine", a device's name, or "the update". */
  approvedBy: Schema.String,
  /** In use when the update came; shown until the owner confirms the list once. */
  keptByUpdate: Schema.Boolean,
});
export type ConnectDevice = typeof ConnectDevice.Type;

export const ConnectDeviceRequest = Schema.Struct({
  id: Schema.String,
  kind: ConnectDeviceKind,
  label: Schema.String,
  /** As on `ConnectDevice`: the asking device shows the same four characters. */
  shortId: Schema.optionalKey(Schema.String),
  /**
   * The same for every request of one device, and different for every other
   * device: a hash of its key (1406). Only for remembering which devices Later
   * hid; nothing approves, denies or removes by it.
   */
  device: Schema.optionalKey(Schema.String),
  deviceType: Schema.optionalKey(Schema.String),
  /** False when `label` is a stand-in: the device gave no name of its own. */
  named: Schema.optionalKey(Schema.Boolean),
  /** The device's own word about its system and app, for telling devices apart. */
  system: Schema.optionalKey(Schema.String),
  app: Schema.optionalKey(Schema.String),
  /** For a phone: the environment id of the hub machine it was paired through. */
  via: Schema.optionalKey(Schema.String),
  askedAt: IsoDateTime,
  expiresAt: IsoDateTime,
});
export type ConnectDeviceRequest = typeof ConnectDeviceRequest.Type;

export const ConnectDevicesNotice = Schema.Struct({
  id: Schema.String,
  at: IsoDateTime,
  message: Schema.String,
  /** The parts of `message`, so each window can say it in its own language. */
  machine: Schema.optionalKey(Schema.String),
  approvedBy: Schema.optionalKey(Schema.String),
});

export const ConnectDevicesListInput = exact(Schema.Struct({}), []);
export const ConnectDevicesSnapshot = Schema.Struct({
  machine: Schema.String,
  /** `damaged`: remote devices are refused until the owner repairs the list on this machine. */
  health: Schema.Literals(["ok", "damaged"]),
  devices: Schema.Array(ConnectDevice),
  pending: Schema.Array(ConnectDeviceRequest),
  needsReview: Schema.Boolean,
  notices: Schema.Array(ConnectDevicesNotice),
  /** The caller may approve, deny and remove: this machine's owner or an approved device. */
  canApprove: Schema.Boolean,
  /** Only this machine's own app may repair a damaged list. */
  canRepair: Schema.Boolean,
  /**
   * The waiting devices Later put off on this machine, by `device` reference,
   * so every window of the machine keeps the pop-up closed for them (1447).
   * Absent on a machine that does not keep Later: its windows keep their own.
   */
  later: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type ConnectDevicesSnapshot = typeof ConnectDevicesSnapshot.Type;

/** Six code characters, with optional spaces or a dash as the owner typed them. */
const TypedCode = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9 -]{4,10}[A-Za-z0-9]$/),
);

export const ConnectDevicesApproveInput = exact(Schema.Struct({ code: TypedCode }), ["code"]);
/**
 * On the main machine: approve a code shown for this app on one of its fleet machines
 * that has no desktop app, with the fleet key that machine gave this one (1724).
 */
export const ConnectDevicesApproveOnFleetMachineInput = exact(
  Schema.Struct({ machineId: Schema.String.check(Schema.isMaxLength(200)), code: TypedCode }),
  ["machineId", "code"],
);
export const ConnectDevicesApproveResult = Schema.Struct({
  /** `self`: a device typed its own code. `paused`: too many wrong codes from devices. */
  status: Schema.Literals(["approved", "not-found", "self", "paused"]),
  device: Schema.optionalKey(ConnectDevice),
});
export type ConnectDevicesApproveResult = typeof ConnectDevicesApproveResult.Type;

export const ConnectDevicesDenyInput = exact(Schema.Struct({ requestId: Schema.String }), [
  "requestId",
]);
export const ConnectDevicesDenyResult = Schema.Struct({ denied: Schema.Boolean });

export const ConnectDevicesRemoveInput = exact(Schema.Struct({ key: Schema.String }), ["key"]);
export const ConnectDevicesRemoveResult = Schema.Struct({
  removed: Schema.Boolean,
  /** Sessions of that device ended now. */
  endedSessions: Schema.Number,
});

/**
 * The requests (`ConnectDeviceRequest.id`) the owner put off. By request, not by
 * device: a click on a request that is gone by the time it arrives puts nothing
 * off, so it can never hide a request the device made afterwards.
 */
export const ConnectDevicesLaterInput = exact(
  Schema.Struct({
    requests: Schema.Array(Schema.String.check(Schema.isMaxLength(128))).check(
      Schema.isMaxLength(20),
    ),
  }),
  ["requests"],
);

export const ConnectDevicesEmptyInput = exact(Schema.Struct({}), []);
export const ConnectDevicesDone = Schema.Struct({ done: Schema.Boolean });
