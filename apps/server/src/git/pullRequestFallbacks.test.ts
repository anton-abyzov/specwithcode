import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { ModelSelection } from "@specweave-studio/contracts";

import {
  MAX_TEXT_FALLBACKS,
  commitSubjects,
  firstGenerated,
  isPullRequestAlreadyExists,
  plainCommitMessage,
  plainPullRequestContent,
  textModelChain,
} from "./pullRequestFallbacks.ts";

const model = (instanceId: string, name: string) => ({ instanceId, model: name }) as ModelSelection;

describe("textModelChain", () => {
  it("puts the chosen model first, drops repeats and caps the fallbacks", () => {
    const chosen = model("claudeAgent", "claude-fable-5-2");
    const chain = textModelChain(chosen, [
      model("claudeAgent", "claude-fable-5-2"),
      model("codex", "gpt-6.3-astra"),
      model("codex", "gpt-6.3-astra"),
      model("cursor", "a"),
      model("cursor", "b"),
      model("cursor", "c"),
    ]);
    assert.deepStrictEqual(
      chain.map((entry) => entry.model),
      ["claude-fable-5-2", "gpt-6.3-astra", "a", "b"],
    );
    assert.strictEqual(chain.length, MAX_TEXT_FALLBACKS + 1);
    assert.deepStrictEqual(textModelChain(chosen, undefined), [chosen]);
  });
});

describe("firstGenerated", () => {
  it.effect("returns the first model that answers", () =>
    Effect.gen(function* () {
      const tried: Array<string> = [];
      const result = yield* firstGenerated(
        [model("a", "1"), model("b", "2"), model("c", "3")],
        (selection) => {
          tried.push(selection.instanceId);
          return selection.instanceId === "b" ? Effect.succeed("from b") : Effect.fail("refused");
        },
      );
      assert.strictEqual(result, "from b");
      assert.deepStrictEqual(tried, ["a", "b"]);
    }),
  );

  it.effect("fails with the chosen model's own error when every model fails", () =>
    Effect.gen(function* () {
      const error = yield* firstGenerated([model("a", "1"), model("b", "2")], (selection) =>
        Effect.fail(`refused ${selection.instanceId}`),
      ).pipe(Effect.flip);
      assert.strictEqual(error, "refused a");
    }),
  );
});

describe("plainPullRequestContent", () => {
  const oneline = [
    "8d402c9 1925: Stop Guide on display changes and handle spoken wake names",
    "8f4f3f4 1925: Answer instant commands first",
  ].join("\n");

  it("titles a branch of several commits after the branch, led by their increment", () => {
    const content = plainPullRequestContent({
      headBranch: "feat/jarvis-speed-and-app-recognition",
      baseBranch: "main",
      commitSummary: oneline,
      diffSummary: " apps/desktop/src/liveAgent/liveAgentLoop.ts | 12 ++++++------",
    });
    assert.strictEqual(content.title, "1925: Jarvis speed and app recognition");
    assert.include(
      content.body,
      "## Commits\n\n- 1925: Answer instant commands first\n- 1925: Stop Guide on display changes",
    );
    assert.include(content.body, "liveAgentLoop.ts");
    // A public repository never shows the provider's refusal.
    assert.notInclude(content.body, "usage");
    assert.include(content.body, "the model that writes pull request text was not available");
  });

  it("titles a single commit after its subject, and a bare branch after its words", () => {
    assert.strictEqual(
      plainPullRequestContent({
        headBranch: "fix/x",
        baseBranch: "main",
        commitSummary: "abc1234 Fix the retry loop",
        diffSummary: "",
      }).title,
      "Fix the retry loop",
    );
    const bare = plainPullRequestContent({
      headBranch: "studio/1926-pr_open.everywhere",
      baseBranch: "develop",
      commitSummary: "",
      diffSummary: "",
    });
    assert.strictEqual(bare.title, "1926: Pr open everywhere");
    assert.notInclude(bare.body, "## Commits");
    assert.strictEqual(
      plainPullRequestContent({
        headBranch: "/",
        baseBranch: "main",
        commitSummary: "",
        diffSummary: "",
      }).title,
      "Changes from /",
    );
  });

  it("reads commit subjects oldest first", () => {
    assert.deepStrictEqual(commitSubjects("bbbbbbb second\n\naaaaaaa first\n"), [
      "first",
      "second",
    ]);
  });
});

describe("plainCommitMessage", () => {
  it("names one file, or counts and lists several", () => {
    assert.deepStrictEqual(plainCommitMessage("M\tapps/server/src/git/GitManager.ts"), {
      subject: "Update GitManager.ts",
      body: "",
    });
    const several = plainCommitMessage("A\ta.ts\nR100\told.ts\tnew.ts");
    assert.strictEqual(several.subject, "Update 2 files");
    assert.strictEqual(several.body, "- a.ts\n- new.ts");
  });
});

describe("isPullRequestAlreadyExists", () => {
  it("finds GitHub's refusal in the error or its causes, and nothing else", () => {
    const cause = new Error("A pull request already exists for acme:feature.");
    assert.isTrue(isPullRequestAlreadyExists({ message: "GitHub request failed.", cause }));
    assert.isTrue(isPullRequestAlreadyExists(cause));
    assert.isFalse(
      isPullRequestAlreadyExists(new Error("Validation Failed; must be a collaborator")),
    );
    assert.isFalse(isPullRequestAlreadyExists(null));
  });
});
