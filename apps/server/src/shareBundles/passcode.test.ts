import { expect, it } from "@effect/vitest";
import { generatePasscode, matchesPasscode } from "./passcode.ts";
import { passcodeWords } from "./passcodeWords.ts";
it("uses 2048 distinct plain words with no one-letter variants", () => {
  expect(passcodeWords).toHaveLength(2048);
  expect(new Set(passcodeWords).size).toBe(2048);
  const seen = new Set<string>();
  for (const word of passcodeWords) {
    expect(word).toMatch(/^[a-z]+$/);
    const forms = new Set([
      word,
      ...Array.from(word, (_, i) => word.slice(0, i) + word.slice(i + 1)),
    ]);
    for (const form of forms) {
      if (seen.has(form)) throw new Error(word);
      seen.add(form);
    }
  }
});
it("normalizes the six words and compares only the salted verifier", async () => {
  const { passcode, hash } = await generatePasscode();
  const words = passcode.split("-");
  expect(words).toHaveLength(6);
  expect(words.every((w) => passcodeWords.includes(w))).toBe(true);
  expect(Buffer.from(hash, "base64")).toHaveLength(48);
  const wide = String.fromCharCode(passcode.charCodeAt(0) + 0xfee0);
  expect(
    await matchesPasscode(" - " + wide + words.join(" -  -- ").slice(1).toUpperCase() + " ", hash),
  ).toBe(true);
  expect(await matchesPasscode(passcode + "a", hash)).toBe(false);
});
