// @effect-diagnostics nodeBuiltinImport:off -- domain-separated HMACs.
import * as NodeCrypto from "node:crypto";
import { shareTokenPattern } from "@specweave-studio/shared/shareLink";
import * as Effect from "effect/Effect";
import { ServerSecretStore } from "../auth/ServerSecretStore.ts";

export const unlockSeconds = 43200;
export function linkSigner(key: Uint8Array) {
  const mac = (purpose: "link" | "unlock" | "frame", claim: string) =>
    NodeCrypto.createHmac("sha256", key)
      .update("persi-share-" + purpose + "-v1\n" + claim)
      .digest("hex");
  const same = (a: string, b: string) =>
    NodeCrypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  return {
    token: (id: string) => id + "." + mac("link", id),
    verify(token: string) {
      const m = shareTokenPattern.exec(token);
      return m && same(m[2]!, mac("link", m[1]!)) ? m[1]! : null;
    },
    unlock(id: string, now: number) {
      const expiry = now + unlockSeconds * 1000;
      return expiry + "." + mac("unlock", id + "." + expiry);
    },
    frame(id: string, expiry: number) {
      return expiry + "." + mac("frame", id + "." + expiry);
    },
    expiry(id: string, value: string, now: number, purpose: "unlock" | "frame" = "unlock") {
      const m = /^([1-9][0-9]{0,14})\.([a-f0-9]{64})$/.exec(value);
      return m && Number(m[1]) > now && same(m[2]!, mac(purpose, id + "." + m[1]))
        ? Number(m[1])
        : null;
    },
  };
}
export const storedLinkSigner = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore;
  const key = yield* secrets.getOrCreateRandom("share-link-hmac-v1", 32);
  return key.length === 32 ? linkSigner(key) : null;
}).pipe(Effect.orElseSucceed(() => null));
