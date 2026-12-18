// @effect-diagnostics nodeBuiltinImport:off -- synthetic RSA signature for the key-type rejection test.
import * as NodeCrypto from "node:crypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { ShareBundleId, type ShareBundleManifest } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import { bundleSigner, canonicalJson, signedBytes, verifyManifest } from "./BundleSigning.ts";

const manifest: ShareBundleManifest = {
  version: 1,
  id: ShareBundleId.make("a".repeat(32)),
  title: "Book",
  createdAt: "2026-12-18T00:00:00.000Z",
  entries: [
    {
      path: "index.html",
      type: "page",
      role: "index",
      sha256: "0".repeat(64),
      crc32: "00000000",
      size: 0,
    },
  ],
  startPage: "index.html",
  replaces: ShareBundleId.make("b".repeat(32)),
  rootHash: "c".repeat(64),
};
it("sorts nested keys without changing array order and binds the version prefix", () => {
  expect(canonicalJson({ z: [{ b: 1, a: 2 }, 0], a: true })).toBe(
    '{"a":true,"z":[{"a":2,"b":1},0]}',
  );
  expect(signedBytes(manifest).toString()).toBe("persi-share-v1\n" + canonicalJson(manifest));
});
it.effect("reopens the machine key and authenticates every field", () =>
  Effect.gen(function* () {
    const sign = yield* bundleSigner.pipe(Effect.provide(ServerSecretStore.layer));
    const bytes = yield* Effect.promise(() => sign(manifest));
    const restart = yield* bundleSigner.pipe(Effect.provide(ServerSecretStore.layer));
    expect(yield* Effect.promise(() => restart(manifest))).toEqual(bytes);
    checkFields(bytes);
    const record = JSON.parse(bytes.toString());
    for (const field of ["signature", "publicKey"]) {
      const nonCanonical = { ...record, [field]: record[field] + " " };
      expect(verifyManifest(Buffer.from(JSON.stringify(nonCanonical)))).toBeNull();
    }
    for (const extra of [
      { ...manifest, unknown: "value" },
      { ...manifest, entries: [{ ...manifest.entries[0]!, unknown: "value" }] },
    ]) {
      // Correctly signed, so rejection must come from the schema.
      expect(verifyManifest(yield* Effect.promise(() => sign(extra)))).toBeNull();
    }
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "signing-" }).pipe(
        Layer.provideMerge(NodeServices.layer),
      ),
    ),
  ),
);

function checkFields(bytes: Buffer) {
  const record = JSON.parse(bytes.toString());
  expect(
    verifyManifest(
      Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(record).toReversed()))),
    ),
  ).toEqual(manifest);
  const changes = {
    version: 2,
    id: "d".repeat(32),
    title: "Cook",
    createdAt: "2026-12-18T00:00:01.000Z",
    startPage: "Index.html",
    replaces: "a".repeat(32),
    rootHash: "d".repeat(64),
  };
  const entryChanges = {
    path: "Index.html",
    size: 1,
    type: "file",
    role: "view",
    crc32: "10000000",
    sha256: "1".repeat(64),
  };
  for (const [key, value] of Object.entries(changes))
    expect(
      verifyManifest(Buffer.from(JSON.stringify({ ...record, [key]: value }))),
      key,
    ).toBeNull();
  for (const [key, value] of Object.entries(entryChanges))
    expect(
      verifyManifest(
        Buffer.from(
          JSON.stringify({ ...record, entries: [{ ...manifest.entries[0], [key]: value }] }),
        ),
      ),
      key,
    ).toBeNull();
}

it("preserves the canonical v1 bytes and sorts integer-like keys lexically", () => {
  expect(canonicalJson({ b: 1, "10": 2, "2": 3, a: 4 })).toBe('{"10":2,"2":3,"a":4,"b":1}');
  expect(canonicalJson({ b: undefined, a: [undefined, 2] })).toBe('{"a":[null,2]}');
  const expected =
    '{"createdAt":"2026-12-18T00:00:00.000Z","entries":[{"crc32":"00000000","path":"index.html","role":"index","sha256":"0000000000000000000000000000000000000000000000000000000000000000","size":0,"type":"page"}],"id":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","replaces":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb","rootHash":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","startPage":"index.html","title":"Book","version":1}';
  expect(canonicalJson(manifest)).toBe(expected);
  expect(signedBytes(manifest)).toEqual(Buffer.from("persi-share-v1\n" + expected));
});
it("refuses non-object roots and signatures made with RSA", () => {
  for (const value of ["null", "[]", "true", "42", '"text"'])
    expect(verifyManifest(Buffer.from(value))).toBeNull();
  const pair = NodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const publicKey = pair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const signature = NodeCrypto.sign("sha256", signedBytes(manifest), pair.privateKey).toString(
    "base64",
  );
  expect(
    verifyManifest(Buffer.from(canonicalJson({ ...manifest, publicKey, signature }))),
  ).toBeNull();
});
