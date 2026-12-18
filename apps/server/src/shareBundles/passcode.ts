// @effect-diagnostics nodeBuiltinImport:off -- asynchronous scrypt and unbiased random words.
import * as NodeCrypto from "node:crypto";
import { passcodeWords } from "./passcodeWords.ts";

function normalize(text: string) {
  const nfkc = text.replace(/\p{Default_Ignorable_Code_Point}/gu, "").normalize("NFKC");
  if (nfkc.length > 256) return "";
  return nfkc
    .toLowerCase()
    .replace(/[\s\p{Dash_Punctuation}_.,\u2212]+/gu, " ")
    .trim();
}

function derive(normalized: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) =>
    NodeCrypto.scrypt(
      normalized,
      salt,
      32,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );
}

export async function generatePasscode() {
  const passcode = Array.from({ length: 6 }, () => passcodeWords[NodeCrypto.randomInt(2048)]).join(
    "-",
  );
  const salt = NodeCrypto.randomBytes(16);
  const hash = Buffer.concat([salt, await derive(normalize(passcode), salt)]).toString("base64");
  return { passcode, hash };
}

export async function matchesPasscode(text: string, hash: string | null | undefined) {
  if (!text || text.length > 512) return false;
  if (typeof hash !== "string" || !/^[A-Za-z0-9+/]{64}$/.test(hash)) return false;
  const normalized = normalize(text);
  if (!normalized || normalized.length > 256) return false;
  const bytes = Buffer.from(hash, "base64");
  return (
    bytes.length === 48 &&
    NodeCrypto.timingSafeEqual(bytes.subarray(16), await derive(normalized, bytes.subarray(0, 16)))
  );
}
