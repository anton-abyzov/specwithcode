import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { buildCloudInit, shellQuote } from "../cloudEnvironments/cloudInit.ts";
import {
  CLOUD_ENVIRONMENT_BROKER_PATH,
  CLOUD_LINK_BROKER_SECRET,
  brokerRequest,
  clearLinkBroker,
  isAllowedBrokerUrl,
  readLinkBroker,
  writeLinkBroker,
} from "./linkBroker.ts";

/** An in-memory secret store: enough for the broker secret round trip. */
const memoryStore = () => {
  const values = new Map<string, Uint8Array>();
  const store = ServerSecretStore.ServerSecretStore.of({
    get: (name) => Effect.succeed(Option.fromNullishOr(values.get(name))),
    set: (name, value) => Effect.sync(() => void values.set(name, value)),
    create: (name, value) => Effect.sync(() => void values.set(name, value)),
    getOrCreateRandom: (name, bytes) =>
      Effect.sync(() => values.get(name) ?? new Uint8Array(bytes)),
    remove: (name) => Effect.sync(() => void values.delete(name)),
  });
  return { values, store };
};

describe("cloud VM broker link (1648)", () => {
  it("sends the enrolment code only to https or loopback", () => {
    expect(isAllowedBrokerUrl("https://m5.example.connect")).toBe(true);
    expect(isAllowedBrokerUrl("http://127.0.0.1:3773")).toBe(true);
    expect(isAllowedBrokerUrl("http://m5.example.connect")).toBe(false);
    expect(isAllowedBrokerUrl("https://user:pass@m5.example.connect")).toBe(false);
    expect(isAllowedBrokerUrl("not a url")).toBe(false);
  });

  it.effect("stores, reads and clears the broker in the secret store", () =>
    Effect.gen(function* () {
      const { values, store } = memoryStore();
      const run = <A, E>(effect: Effect.Effect<A, E, ServerSecretStore.ServerSecretStore>) =>
        effect.pipe(Effect.provideService(ServerSecretStore.ServerSecretStore, store));
      expect(yield* run(readLinkBroker)).toBeNull();
      yield* run(writeLinkBroker({ url: "https://m5.example.connect", code: "c0de" }));
      expect(values.has(CLOUD_LINK_BROKER_SECRET)).toBe(true);
      expect(yield* run(readLinkBroker)).toEqual({
        url: "https://m5.example.connect",
        code: "c0de",
      });
      yield* run(clearLinkBroker);
      expect(yield* run(readLinkBroker)).toBeNull();
    }),
  );

  it.effect("ignores a stored broker that is not https", () =>
    Effect.gen(function* () {
      const { store } = memoryStore();
      const run = <A, E>(effect: Effect.Effect<A, E, ServerSecretStore.ServerSecretStore>) =>
        effect.pipe(Effect.provideService(ServerSecretStore.ServerSecretStore, store));
      yield* run(writeLinkBroker({ url: "http://evil.example", code: "c0de" }));
      expect(yield* run(readLinkBroker)).toBeNull();
    }),
  );

  it("posts each step to the broker path with the code in the body and no bearer", () => {
    const request = brokerRequest({ url: "https://m5.example.connect", code: "c0de" }, "link", {
      proof: "signed",
    });
    expect(request.url).toBe(`https://m5.example.connect${CLOUD_ENVIRONMENT_BROKER_PATH}`);
    expect(request.method).toBe("POST");
    expect(request.headers["authorization"]).toBeUndefined();
    const body = request.body as { readonly body?: Uint8Array };
    expect(new TextDecoder().decode(body.body)).toBe(
      JSON.stringify({ code: "c0de", step: "link", payload: { proof: "signed" } }),
    );
  });
});

describe("cloud-init user data (1648)", () => {
  const base = {
    environmentKey: "env-abc123",
    brokerAddress: "https://m5.example.connect",
    enrolmentCode: "c0de-abc_123",
    coordinatorEnvironmentId: "coord-env",
    label: "build-box",
    version: "1.1.39",
  };

  it("installs the creating machine's release and links through the broker on first boot", () => {
    const script = buildCloudInit({ ...base, wake: false });
    expect(script.startsWith("#!/bin/bash")).toBe(true);
    expect(script).toContain("/v1.1.39/install.sh");
    expect(script).toContain("connect broker");
    expect(script).toContain(`https://m5.example.connect${CLOUD_ENVIRONMENT_BROKER_PATH}`);
    expect(script).toContain(shellQuote("c0de-abc_123"));
    expect(script).toContain("fleet invite");
    expect(script).toContain("WAKE=0");
  });

  it("polls for the link and gives up when the enrolment code expires", () => {
    const script = buildCloudInit({ ...base, wake: false });
    expect(script).not.toContain("sleep 600");
    expect(script).toContain("sleep 15");
    expect(script).toContain("-ge 1920");
  });

  it("relinks on wake without a new fleet invitation", () => {
    const script = buildCloudInit({ ...base, wake: true });
    expect(script).toContain("WAKE=1");
    expect(script).toContain('if [ "$WAKE" = "0" ] && [ ! -f "$MARKER" ]');
  });

  it("keeps a label with quotes or $ out of the inner shell", () => {
    const script = buildCloudInit({ ...base, wake: false, label: 'box "$(id)"' });
    expect(script).toContain("LABEL='box ---id--'");
  });

  it("refuses values that could break out of the script", () => {
    expect(() => buildCloudInit({ ...base, wake: false, version: "1.0.0; rm -rf /" })).toThrow();
    expect(() => buildCloudInit({ ...base, wake: false, environmentKey: "a b" })).toThrow();
    expect(() => buildCloudInit({ ...base, wake: false, enrolmentCode: "it's" })).toThrow();
    expect(() =>
      buildCloudInit({ ...base, wake: false, coordinatorEnvironmentId: '"; reboot; "' }),
    ).toThrow();
    expect(() =>
      buildCloudInit({ ...base, wake: false, brokerAddress: "https://x.test/$(id)" }),
    ).toThrow();
    expect(() =>
      buildCloudInit({ ...base, wake: false, brokerAddress: "http://x.test" }),
    ).toThrow();
  });
});
