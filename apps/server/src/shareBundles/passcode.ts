// @effect-diagnostics nodeBuiltinImport:off -- asynchronous scrypt and unbiased random words.
import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { passcodeWords } from "./passcodeWords.ts";

function derive(text: string, salt: Buffer) {
  const normalized = text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{Dash_Punctuation}]+/gu, " ")
    .trim();
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(normalized, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
}

export async function generatePasscode() {
  const passcode = Array.from({ length: 6 }, () => passcodeWords[randomInt(2048)]).join("-");
  const salt = randomBytes(16);
  const hash = Buffer.concat([salt, await derive(passcode, salt)]).toString("base64");
  return { passcode, hash };
}

export async function matchesPasscode(text: string, hash: string) {
  const bytes = Buffer.from(hash, "base64");
  return (
    bytes.length === 48 &&
    timingSafeEqual(bytes.subarray(16), await derive(text, bytes.subarray(0, 16)))
  );
}
