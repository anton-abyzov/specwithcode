import { verifyDpopProof } from "@specweave-studio/shared/dpop";
import { afterEach, describe, expect, it } from "vite-plus/test";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the fleet key lives in a real, private file.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";

import { makeTestDpopKey } from "../auth/dpopProof.testkit.ts";
import { join } from "../nodePath.ts";
import { loadOrCreateFleetProofKey } from "./fleetProofKey.ts";
import {
  signWindowVouch,
  verifyWindowVouch,
  WINDOW_VOUCH_SKEW_SECONDS,
  WINDOW_VOUCH_TTL_SECONDS,
  WINDOW_VOUCH_TYP,
  windowVouchRequest,
  workerSessionVouchesFor,
} from "./windowVouch.ts";

const dirs: string[] = [];
const machineKey = async () => {
  const dir = await NodeFSP.mkdtemp(join(NodeOS.tmpdir(), "studio-window-vouch-"));
  dirs.push(dir);
  return loadOrCreateFleetProofKey(dir);
};
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => NodeFSP.rm(dir, { recursive: true, force: true })));
});

const NOW = 1_800_000_000;
const WINDOW = makeTestDpopKey().thumbprint;
const HERE = "env-viewed-machine";
const THERE = "env-viewer-machine";

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const decode = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;

describe("a machine's vouch for one of its windows", () => {
  it("verifies for the machine and the window it names, with the key that signed", async () => {
    const key = await machineKey();
    const vouch = signWindowVouch({
      key,
      window: WINDOW,
      aud: HERE,
      iss: THERE,
      nowEpochSeconds: NOW,
    });
    const [header, payload] = vouch.split(".") as [string, string, string];
    expect(decode(header)).toMatchObject({ typ: WINDOW_VOUCH_TYP, alg: "ES256" });
    expect(decode(payload)).toEqual({
      window: WINDOW,
      aud: HERE,
      iss: THERE,
      iat: NOW,
      exp: NOW + WINDOW_VOUCH_TTL_SECONDS,
    });
    const check = (nowEpochSeconds: number) =>
      verifyWindowVouch({ vouch, environmentId: HERE, window: WINDOW, nowEpochSeconds });
    expect(check(NOW)).toEqual({ iss: THERE, keyThumbprint: key.thumbprint });
    // Good to its last second and across a small difference between the two clocks.
    expect(check(NOW + WINDOW_VOUCH_TTL_SECONDS)).toEqual({
      iss: THERE,
      keyThumbprint: key.thumbprint,
    });
    expect(check(NOW - WINDOW_VOUCH_SKEW_SECONDS)).toMatchObject({ iss: THERE });
  });

  it("is refused for another machine, another window, or another moment", async () => {
    const key = await machineKey();
    const vouch = signWindowVouch({
      key,
      window: WINDOW,
      aud: HERE,
      iss: THERE,
      nowEpochSeconds: NOW,
    });
    const check = (over: Partial<Parameters<typeof verifyWindowVouch>[0]>) =>
      verifyWindowVouch({
        vouch,
        environmentId: HERE,
        window: WINDOW,
        nowEpochSeconds: NOW,
        ...over,
      });
    expect(check({ environmentId: "env-third-machine" })).toEqual({ refusal: "wrong_audience" });
    expect(check({ window: makeTestDpopKey().thumbprint })).toEqual({ refusal: "wrong_window" });
    expect(
      check({ nowEpochSeconds: NOW + WINDOW_VOUCH_TTL_SECONDS + WINDOW_VOUCH_SKEW_SECONDS }),
    ).toEqual({ refusal: "stale" });
    expect(check({ nowEpochSeconds: NOW - WINDOW_VOUCH_SKEW_SECONDS - 1 })).toEqual({
      refusal: "stale",
    });
  });

  it("is refused when the signature is not the named key's", async () => {
    const key = await machineKey();
    const other = await machineKey();
    const vouch = signWindowVouch({
      key,
      window: WINDOW,
      aud: HERE,
      iss: THERE,
      nowEpochSeconds: NOW,
    });
    const [header, payload, signature] = vouch.split(".") as [string, string, string];
    const check = (changed: unknown) =>
      verifyWindowVouch({
        vouch: changed,
        environmentId: HERE,
        window: WINDOW,
        nowEpochSeconds: NOW,
      });
    // Another machine's name put under this signature.
    const renamed = encode({ ...decode(payload), iss: "env-third-machine" });
    expect(check(`${header}.${renamed}.${signature}`)).toEqual({ refusal: "bad_signature" });
    // Another key's public half put in the header: the signature is not that key's.
    const theirs = signWindowVouch({
      key: other,
      window: WINDOW,
      aud: HERE,
      iss: THERE,
      nowEpochSeconds: NOW,
    }).split(".")[0]!;
    expect(check(`${theirs}.${payload}.${signature}`)).toEqual({ refusal: "bad_signature" });
    expect(check(`${header}.${payload}.${"A".repeat(86)}`)).toEqual({ refusal: "bad_signature" });
    // The other key's own vouch verifies, as that key: whose key it is the caller decides.
    expect(
      check(
        signWindowVouch({
          key: other,
          window: WINDOW,
          aud: HERE,
          iss: THERE,
          nowEpochSeconds: NOW,
        }),
      ),
    ).toEqual({ iss: THERE, keyThumbprint: other.thumbprint });
    for (const garbage of [
      undefined,
      7,
      "",
      "a.b",
      "a.b.c",
      `${header}.${payload}.`,
      "x".repeat(4000),
    ])
      expect(check(garbage)).toEqual({ refusal: "malformed" });
  });

  it("is refused when it lasts too long or was signed by the window itself", async () => {
    const key = await machineKey();
    const long = key.signStatement({
      typ: WINDOW_VOUCH_TYP,
      payload: { window: WINDOW, aud: HERE, iss: THERE, iat: NOW, exp: NOW + 86_400 },
    });
    expect(
      verifyWindowVouch({ vouch: long, environmentId: HERE, window: WINDOW, nowEpochSeconds: NOW }),
    ).toEqual({ refusal: "stale" });
    // A window that holds the key it vouches for proves nothing about a machine.
    const own = signWindowVouch({
      key,
      window: key.thumbprint,
      aud: HERE,
      iss: THERE,
      nowEpochSeconds: NOW,
    });
    expect(
      verifyWindowVouch({
        vouch: own,
        environmentId: HERE,
        window: key.thumbprint,
        nowEpochSeconds: NOW,
      }),
    ).toEqual({ refusal: "self_signed" });
  });

  it("never passes for a DPoP proof, nor a DPoP proof for it", async () => {
    const key = await machineKey();
    const vouch = signWindowVouch({
      key,
      window: WINDOW,
      aud: HERE,
      iss: THERE,
      nowEpochSeconds: NOW,
    });
    const url = "https://office.example.ts.net/api/auth/session";
    expect(
      verifyDpopProof({ proof: vouch, method: "POST", url, nowEpochSeconds: NOW }),
    ).toMatchObject({ ok: false });
    // The same payload under a statement of any other kind is not a vouch.
    const other = key.signStatement({
      typ: "specwithcode-other+jwt",
      payload: { window: WINDOW, aud: HERE, iss: THERE, iat: NOW, exp: NOW + 60 },
    });
    expect(
      verifyWindowVouch({
        vouch: other,
        environmentId: HERE,
        window: WINDOW,
        nowEpochSeconds: NOW,
      }),
    ).toEqual({ refusal: "wrong_type" });
    const proof = await key.proof({ method: "POST", url });
    expect(
      verifyWindowVouch({
        vouch: proof,
        environmentId: HERE,
        window: WINDOW,
        nowEpochSeconds: NOW,
      }),
    ).toEqual({ refusal: "wrong_type" });
    // And the key signs no statement that calls itself a proof.
    for (const typ of ["dpop+jwt", "specwithcode-dpop+jwt", "DPoP+JWT", ""])
      expect(() => key.signStatement({ typ, payload: { iat: NOW } })).toThrow();
  });

  it("is asked for with a key thumbprint and a machine, nothing else", () => {
    expect(windowVouchRequest({ window: WINDOW, aud: HERE, iss: "env-anyone" })).toEqual({
      window: WINDOW,
      aud: HERE,
    });
    for (const body of [
      null,
      [],
      "text",
      { window: WINDOW },
      { aud: HERE },
      { window: "short", aud: HERE },
      { window: `${WINDOW}=`, aud: HERE },
      { window: WINDOW, aud: " padded " },
      { window: WINDOW, aud: "" },
    ])
      expect(windowVouchRequest(body)).toBeNull();
  });
});

describe("whose key a vouch was signed with", () => {
  const expected = {
    workerSubject: "mcp-client",
    workerLabel: "SpecWithCode workers · env-viewer-machine",
    iss: THERE,
    keyThumbprint: "key-of-that-machine",
  };
  /** The worker grant this machine issued to that machine, bound to its key. */
  const grant = {
    subject: "mcp-client",
    label: expected.workerLabel,
    proofKeyThumbprint: expected.keyThumbprint,
    principal: { kind: "coordinator", environmentId: THERE },
    revoked: false,
  };

  it("is that machine's when the worker grant issued to it here is bound to it", () => {
    expect(workerSessionVouchesFor(grant, expected)).toBe(true);
  });

  it("is not that machine's on a forged label: the name is the client's own word", () => {
    // Any MCP client may take the name. Only this machine says whose grant a session is.
    expect(workerSessionVouchesFor({ ...grant, principal: { kind: "device" } }, expected)).toBe(
      false,
    );
    for (const principal of [undefined, null])
      expect(workerSessionVouchesFor({ ...grant, principal }, expected)).toBe(false);
    // A grant issued to another machine does not speak for this one, whatever it is called.
    expect(
      workerSessionVouchesFor(
        { ...grant, principal: { kind: "coordinator", environmentId: "env-third-machine" } },
        expected,
      ),
    ).toBe(false);
    // A sign-in of another kind may carry the name too.
    for (const subject of ["cloud-connect", "one-time-token", "desktop-bootstrap", ""])
      expect(workerSessionVouchesFor({ ...grant, subject }, expected)).toBe(false);
    expect(
      workerSessionVouchesFor(
        { ...grant, label: "SpecWithCode workers · env-third-machine" },
        expected,
      ),
    ).toBe(false);
    for (const label of [undefined, null])
      expect(workerSessionVouchesFor({ ...grant, label }, expected)).toBe(false);
  });

  it("is not that machine's with another key, no key, or a revoked grant", () => {
    expect(workerSessionVouchesFor({ ...grant, proofKeyThumbprint: "another" }, expected)).toBe(
      false,
    );
    // A grant with no key bound proves no key.
    for (const proofKeyThumbprint of [undefined, null])
      expect(workerSessionVouchesFor({ ...grant, proofKeyThumbprint }, expected)).toBe(false);
    expect(workerSessionVouchesFor({ ...grant, revoked: true }, expected)).toBe(false);
  });
});
