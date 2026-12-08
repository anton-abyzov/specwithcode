import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

export const EMAIL_MASK = "••••";

// Only exact mailbox hosts qualify. A business using Google Workspace still has a custom host.
const publicMail = new Set(
  (
    "gmail.com googlemail.com yahoo.com yahoo.co.uk yahoo.co.jp yahoo.fr yahoo.de yahoo.ca " +
    "ymail.com rocketmail.com outlook.com hotmail.com live.com msn.com icloud.com me.com mac.com " +
    "aol.com proton.me protonmail.com pm.me fastmail.com gmx.com gmx.de mail.com tutanota.com"
  ).split(" "),
);

// Unrecognized compound suffixes lose detail safely: only the final label remains fully visible.
const compoundSuffixes = new Set(
  (
    "co.uk org.uk me.uk ac.uk gov.uk net.uk com.au net.au org.au edu.au co.nz org.nz net.nz " +
    "co.jp ne.jp or.jp co.in net.in org.in co.za com.br com.cn com.hk com.sg com.mx com.tw"
  ).split(" "),
);

function maskedEnds(label: string, hideShort: boolean): string {
  const chars = Array.from(label);
  if (hideShort && chars.length <= 2) return EMAIL_MASK;
  const ends = chars.length >= 6 ? 2 : 1;
  const tail = chars.length >= 3 ? chars.slice(-ends).join("") : "";
  return chars.slice(0, ends).join("") + EMAIL_MASK + tail;
}

function maskDomain(domain: string): string {
  const host = domain.toLowerCase();
  if (publicMail.has(host)) return domain;
  const labels = host.split(".");
  if (labels.some((label) => !/^[\p{L}\p{N}-]+$/u.test(label))) return EMAIL_MASK;
  if (labels.length === 1) return EMAIL_MASK;
  const depth = compoundSuffixes.has(labels.slice(-2).join(".")) ? 2 : 1;
  const company = labels.at(-depth - 1);
  if (!company) return EMAIL_MASK;
  const suffix = labels.slice(-depth).join(".");
  const prefix = labels.length > depth + 1 ? EMAIL_MASK + "." : "";
  return prefix + maskedEnds(company, true) + "." + suffix;
}

export function maskEmail(value: string | null | undefined): string | null {
  const email = value?.trim();
  if (!email || /\s/u.test(email)) return null;
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1) return null;
  // Notifications often know only one address. Derive the same short identifier there as in a list.
  const code = bytesToHex(sha256(utf8ToBytes(email.toLowerCase())).subarray(0, 4));
  return (
    maskedEnds(email.slice(0, at), false) + "@" + maskDomain(email.slice(at + 1)) + " #" + code
  );
}
