import { describe, expect, it } from "vite-plus/test";
import * as OpenApi from "effect/http-api/OpenApi";
import * as Schema from "effect/Schema";

import {
  RelayApi,
  RelayDeviceRegistrationRequest,
  RelayListPhonesResponse,
  RelayPhoneRecord,
} from "./relay.ts";

const decodeDevice = Schema.decodeUnknownExit(RelayDeviceRegistrationRequest);
const device = {
  deviceId: "device",
  label: "Phone",
  pushToken: "token",
  preferences: {
    notificationsEnabled: true,
    liveActivitiesEnabled: true,
    notifyOnApproval: true,
    notifyOnInput: true,
    notifyOnCompletion: true,
    notifyOnFailure: true,
  },
};

describe("mobile device platforms", () => {
  it.each([
    [23, "Failure"],
    [24, "Success"],
    [37, "Success"],
  ])("enforces the Android minimum without an upper bound (API %i)", (androidApiLevel, result) => {
    expect(decodeDevice({ ...device, platform: "android", androidApiLevel })._tag).toBe(result);
  });

  it("accepts Android tokens without Apple routing and preserves older iOS registrations", () => {
    expect(decodeDevice({ ...device, platform: "android", androidApiLevel: 36 })._tag).toBe(
      "Success",
    );
    expect(decodeDevice({ ...device, platform: "ios", iosMajorVersion: 18 })._tag).toBe("Success");
  });
  it("rejects missing platform versions and Apple activity tokens on Android", () => {
    expect(decodeDevice({ ...device, platform: "ios" })._tag).toBe("Failure");
    expect(decodeDevice({ ...device, platform: "android" })._tag).toBe("Failure");
    expect(
      decodeDevice({
        ...device,
        platform: "android",
        androidApiLevel: 36,
        pushToStartToken: "apple-token",
      })._tag,
    ).toBe("Failure");
  });
});

describe("phone grouping", () => {
  const ios = { ...device, platform: "ios", iosMajorVersion: 18 };
  const phoneIdentity = "a".repeat(64);

  it("decodes a registration with and without phoneIdentity", () => {
    const withHint = decodeDevice({ ...ios, phoneIdentity });
    expect(withHint._tag).toBe("Success");
    if (withHint._tag === "Success") expect(withHint.value.phoneIdentity).toBe(phoneIdentity);
    const withoutHint = decodeDevice(ios);
    expect(withoutHint._tag).toBe("Success");
    if (withoutHint._tag === "Success") expect(withoutHint.value.phoneIdentity).toBeUndefined();
  });

  it.each(["", "   ", null, `  ${phoneIdentity}  `])(
    "decodes a registration with phoneIdentity %j unchanged",
    (value) => {
      const decoded = decodeDevice({ ...ios, phoneIdentity: value });
      expect(decoded._tag).toBe("Success");
      if (decoded._tag === "Success") expect(decoded.value.phoneIdentity).toBe(value);
    },
  );

  const decodePhone = Schema.decodeUnknownExit(RelayPhoneRecord);
  const phone = {
    deviceId: "device",
    label: "Phone",
    platform: "ios",
    model: "iPhone 16 Pro",
    appVersion: "1.0.0",
    lastSeenAt: "2026-12-11T00:00:00.000Z",
    current: false,
  };

  it.each([
    ["absent", {}, undefined],
    ["null", { phoneGroup: null }, null],
    ["a string", { phoneGroup: "0123456789abcdef" }, "0123456789abcdef"],
  ])("decodes a phone record with phoneGroup %s", (_name, extra, expected) => {
    const result = decodePhone({ ...phone, ...extra });
    expect(result._tag).toBe("Success");
    if (result._tag === "Success") expect(result.value.phoneGroup).toBe(expected);
  });

  it("lets an older window read a newer relay's phone list", () => {
    // A window from before 1790 knows no phoneGroup; a future relay may add more fields.
    const { phoneGroup: _phoneGroup, ...olderFields } = RelayPhoneRecord.fields;
    const decodeOlder = Schema.decodeUnknownExit(
      Schema.Struct({ phones: Schema.Array(Schema.Struct(olderFields)) }),
    );
    const answer = { phones: [{ ...phone, phoneGroup: "0123456789abcdef", futureField: 1 }] };
    expect(decodeOlder(answer)._tag).toBe("Success");
    const decodeCurrent = Schema.decodeUnknownExit(RelayListPhonesResponse);
    expect(decodeCurrent(answer)._tag).toBe("Success");
  });
});

describe("RelayApi security", () => {
  it("describes DPoP access tokens using the HTTP DPoP authorization scheme", () => {
    const document = OpenApi.fromApi(RelayApi);

    expect(document.components.securitySchemes?.relayDpop).toEqual({
      type: "http",
      scheme: "DPoP",
      description: "DPoP-bound access token. Requests must also include the DPoP proof JWT header.",
    });
  });
});
