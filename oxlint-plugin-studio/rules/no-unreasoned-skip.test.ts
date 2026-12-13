import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("studio/no-unreasoned-skip", {
  filename: "fixture.test.ts",
});

describe("studio/no-unreasoned-skip", () => {
  rule.invalid("reports an unexplained skip", `it.skip("copies", () => {});`);

  rule.invalid("reports an unexplained todo", `describe.todo("copies");`);

  rule.invalid(
    "reports a skip whose comment names no issue",
    `
      // quarantine: flaky on CI
      it.effect.skip("copies", () => undefined);
    `,
  );

  rule.invalid(
    "reports .only even with a quarantine line",
    `
      // quarantine: #12 debugging
      it.only("copies", () => {});
    `,
    (output) => {
      assert.match(output, /Do not commit \.only/);
    },
  );

  rule.valid(
    "allows a quarantined skip",
    `
      // quarantine: #1234 the Windows runner has no long-path support yet
      it.skip("restores a long path", () => {});

      // quarantine: 1744 waits on the replay transcript fix
      describe.skip.each([1, 2])("case %s", () => {});
    `,
  );

  rule.valid(
    "allows skips that depend on a condition",
    `
      it.skipIf(process.platform === "win32")("links", () => {});
      describe.runIf(hasGit)("git", () => {});
      const itPosix = onWindows ? it.effect.skip : it.effect;
      it("needs a browser", (ctx) => {
        if (!browser) return ctx.skip();
      });
      test("playwright", () => {
        test.skip(isMobile, "no hover on touch screens");
      });
    `,
  );

  rule.valid(
    "ignores properties that only share the name",
    `
      const view = { ...only, skip: input.skip };
    `,
  );
});
