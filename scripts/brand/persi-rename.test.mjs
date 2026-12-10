import assert from "node:assert/strict";
import { test } from "node:test";

import { classify, renameLine } from "./persi-rename.mjs";

const kind = (file, line) => classify(file, line, line.indexOf("SpecWithCode")).kind;

test("renames visible text", () => {
  assert.equal(
    renameLine("apps/web/src/a.tsx", 'title="Restart SpecWithCode to update"').text,
    'title="Restart Persi to update"',
  );
  assert.equal(renameLine("docs/a.md", "SpecWithCode's threads").text, "Persi's threads");
});

test("keeps identifiers, paths and file names", () => {
  for (const line of [
    "open /Applications/SpecWithCode.app",
    "SpecWithCode-${version}-${arch}.${ext}",
    "const SpecWithCodeWatch = 1",
    "com.SpecWithCode.thing",
    'path.join(home, "SpecWithCode", "bin")',
    'label: "SpecWithCode Desktop",',
    'if (name === "SpecWithCode") return',
    "/^(?:Persi|SpecWithCode) (\\d+)$/",
    '"user-agent": "SpecWithCode",',
  ]) {
    assert.equal(kind("apps/server/src/a.ts", line), "b", line);
  }
});

test("renames one mention and keeps another on the same line", () => {
  assert.equal(
    renameLine("apps/server/src/a.ts", "SpecWithCode lives in SpecWithCode.app").text,
    "Persi lives in SpecWithCode.app",
  );
});

test("leaves notices and other surfaces alone", () => {
  assert.equal(kind("THIRD_PARTY_NOTICES.md", "SpecWithCode includes"), "c");
  assert.equal(kind("CHANGELOG.md", "SpecWithCode 1.0.0"), "c");
  assert.equal(kind("apps/ios/App/Info.plist", "<string>SpecWithCode</string>"), "d");
  assert.equal(kind("apps/marketing/src/pages/index.astro", "<h1>SpecWithCode</h1>"), "d");
});
