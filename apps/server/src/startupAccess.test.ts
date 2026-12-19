import { expect, it } from "@effect/vitest";

import {
  buildPairingUrl,
  formatHeadlessServeOutput,
  resolveHeadlessConnectionHost,
  resolveHeadlessConnectionString,
} from "./startupAccess.ts";

it("uses 127.0.0.1, never localhost, when no explicit host is configured", () => {
  // localhost can resolve to ::1, where another user's listener may answer.
  expect(resolveHeadlessConnectionHost(undefined)).toBe("127.0.0.1");
  expect(resolveHeadlessConnectionString(undefined, 8319)).toBe("http://127.0.0.1:8319");
  expect(resolveHeadlessConnectionHost("0.0.0.0", {})).toBe("127.0.0.1");
});

it("keeps explicit bind hosts in the connection string", () => {
  expect(resolveHeadlessConnectionString("127.0.0.1", 8319)).toBe("http://127.0.0.1:8319");
  expect(resolveHeadlessConnectionString("::1", 8319)).toBe("http://[::1]:8319");
});

it("resolves wildcard hosts to a concrete external interface when one is available", () => {
  const connectionString = resolveHeadlessConnectionString("0.0.0.0", 8319, {
    en0: [
      {
        address: "192.168.1.42",
        netmask: "255.255.255.0",
        family: "IPv4",
        mac: "00:00:00:00:00:00",
        internal: false,
        cidr: "192.168.1.42/24",
      },
    ],
    lo0: [
      {
        address: "127.0.0.1",
        netmask: "255.0.0.0",
        family: "IPv4",
        mac: "00:00:00:00:00:00",
        internal: true,
        cidr: "127.0.0.1/8",
      },
    ],
  });

  expect(connectionString).toBe("http://192.168.1.42:8319");
});

it("builds a pairing URL that embeds the token in the hash", () => {
  expect(buildPairingUrl("http://192.168.1.42:8319", "PAIRCODE")).toBe(
    "http://192.168.1.42:8319/pair#token=PAIRCODE",
  );
});

it("warns about plain HTTP only when the address leaves this machine", () => {
  const output = (connectionString: string) =>
    formatHeadlessServeOutput({
      connectionString,
      token: "PAIRCODE",
      pairingUrl: `${connectionString}/pair#token=PAIRCODE`,
    });
  for (const remote of ["http://192.168.1.42:8319", "http://box.example.ts.net:8319"]) {
    expect(output(remote)).toContain("Warning: this address is plain HTTP.");
  }
  for (const local of [
    "http://127.0.0.1:8319",
    "http://localhost:8319",
    "http://[::1]:8319",
    "https://box.example.ts.net",
  ]) {
    expect(output(local)).not.toContain("Warning");
  }
});
