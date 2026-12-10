import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  StudioFleetMachine,
  StudioFleetWorkersAllowInput,
  StudioFleetWorkersStopInput,
} from "./studioFleet.ts";

const decodeMachine = Schema.decodeUnknownSync(StudioFleetMachine);
const decodeAllow = Schema.decodeUnknownSync(StudioFleetWorkersAllowInput);
const decodeStop = Schema.decodeUnknownSync(StudioFleetWorkersStopInput);

const machine = {
  id: "m1",
  label: "M1",
  environmentId: "env-m1",
  url: "https://m1.example.ts.net",
  status: "reachable",
  pairingConfigured: true,
};

describe("studio fleet worker contracts", () => {
  it("decodes a machine from a server older than coordinator workers", () => {
    expect(decodeMachine(machine).workers).toBeUndefined();
  });

  it("accepts only a machine id, an access level and an optional pairing code", () => {
    expect(decodeAllow({ id: "m1", access: "auto-accept-edits" })).toEqual({
      id: "m1",
      access: "auto-accept-edits",
    });
    expect(decodeAllow({ id: "m1", access: "auto", pairingCode: "abc123" }).pairingCode).toBe(
      "abc123",
    );
    expect(() => decodeAllow({ id: "m1", access: "auto", url: "https://evil.ts.net" })).toThrow();
    expect(() => decodeAllow({ id: "m1", access: "read-only" })).toThrow();
    expect(() => decodeAllow({ id: "m1", access: "auto", pairingCode: "has space" })).toThrow();
    expect(() => decodeStop({ id: "m1", token: "x" })).toThrow();
    expect(decodeStop({ id: "m1" })).toEqual({ id: "m1" });
  });
});
