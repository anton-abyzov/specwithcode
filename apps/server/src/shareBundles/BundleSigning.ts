// @effect-diagnostics nodeBuiltinImport:off -- Ed25519 signing and verification.
import * as NodeCrypto from "node:crypto";
import { ShareBundleManifest } from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";

// Emit pairs directly. Rebuilding an object would reorder integer-like keys.
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value))
    return "[" + Array.from(value, (item) => canonicalJson(item ?? null)).join(",") + "]";
  const pairs: string[] = [];
  for (const [key, item] of Object.entries(value).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  )) {
    if (item !== undefined) pairs.push(JSON.stringify(key) + ":" + canonicalJson(item));
  }
  return "{" + pairs.join(",") + "}";
}
export const signedBytes = (manifest: ShareBundleManifest) =>
  Buffer.from("persi-share-v1\n" + canonicalJson(manifest));

export const bundleSigner = Effect.gen(function* () {
  const store = yield* ServerSecretStore;
  const seed = yield* store.getOrCreateRandom("share-bundle-ed25519-v1", 32);
  // RFC 8410 PKCS#8 PrivateKeyInfo wrapping the 32-byte Ed25519 seed.
  const key = NodeCrypto.createPrivateKey({
    format: "der",
    type: "pkcs8",
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]),
  });
  const publicKey = NodeCrypto.createPublicKey(key)
    .export({ type: "spki", format: "der" })
    .toString("base64");
  return async (manifest: ShareBundleManifest) =>
    Buffer.from(
      canonicalJson({
        ...manifest,
        publicKey,
        signature: NodeCrypto.sign(null, signedBytes(manifest), key).toString("base64"),
      }),
    );
});

const decodeManifest = Schema.decodeUnknownSync(ShareBundleManifest, { onExcessProperty: "error" });
export function verifyManifest(bytes: Uint8Array): ShareBundleManifest | null {
  try {
    const { publicKey, signature, ...fields } = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    if (typeof publicKey !== "string" || typeof signature !== "string") return null;
    const manifest = decodeManifest(fields);
    const key = NodeCrypto.createPublicKey({
      key: Buffer.from(publicKey, "base64"),
      type: "spki",
      format: "der",
    });
    if (
      key.asymmetricKeyType !== "ed25519" ||
      key.export({ type: "spki", format: "der" }).toString("base64") !== publicKey
    )
      return null;
    const sig = Buffer.from(signature, "base64");
    return sig.toString("base64") === signature &&
      NodeCrypto.verify(null, signedBytes(manifest), key, sig)
      ? manifest
      : null;
  } catch {
    return null;
  }
}
