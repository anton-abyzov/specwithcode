import { describe, expect, it } from "vite-plus/test";

import { detectSkillUse, isCertainSkillUse, sameSkill, skillNameKey } from "./skillUse.ts";

// Payload shapes copied from real provider items, with paths and names made neutral.
describe("detectSkillUse: provider skill tools", () => {
  it("reads a Claude Skill call", () => {
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: "Skill",
        input: { skill: "specweave-umb:sw-review", args: "1781" },
        output: { success: true, commandName: "specweave-umb:sw-review" },
      }),
    ).toEqual({ name: "specweave-umb:sw-review", kind: "skill_tool", path: null });
  });

  it("keeps a Claude base directory whose path holds spaces", () => {
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: "Skill",
        input: { skill: "sw-review" },
        output:
          "Base directory for this skill: /work/My Projects/repo/.claude/skills/sw-review  \n\n# sw-review\n",
      }),
    ).toEqual({
      name: "sw-review",
      kind: "skill_tool",
      path: "/work/My Projects/repo/.claude/skills/sw-review",
    });
  });

  it("ignores a failed or refused Claude Skill call", () => {
    const base = { type: "dynamic_tool", toolName: "Skill", input: { skill: "sw-review" } };
    expect(
      detectSkillUse({ ...base, status: "failed", output: "Error: Unknown skill: sw-review" }),
    ).toBeUndefined();
    expect(
      detectSkillUse({ ...base, status: "completed", output: "Error: Unknown skill: sw-review" }),
    ).toBeUndefined();
    expect(detectSkillUse({ ...base, output: { success: false } })).toBeUndefined();
    expect(detectSkillUse({ ...base, status: "running" })).toBeUndefined();
  });

  it("reads a Copilot skill tool, announced or generic", () => {
    const output = {
      content:
        'Skill "sw-review" loaded successfully. Follow the instructions in the skill context.',
    };
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: "Using skill: sw-review",
        title: "Using skill: sw-review",
        input: { skill: "sw-review" },
        output,
      }),
    ).toEqual({ name: "sw-review", kind: "acp_skill", path: null });
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: "Tool",
        input: { skill: "notes-helper" },
        output,
      }),
    ).toEqual({ name: "notes-helper", kind: "acp_skill", path: null });
  });

  it("ignores a Copilot skill that was not found, and namespaced tools with a skill argument", () => {
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: "Using skill: sw-review",
        input: { skill: "sw-review" },
        output: { message: "Skill not found: sw-review", code: "failure" },
      }),
    ).toBeUndefined();
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: "studio-code.skill_install",
        input: { skill: "notes-helper" },
      }),
    ).toBeUndefined();
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: "mcp__skills__install",
        input: { skill: "notes-helper" },
      }),
    ).toBeUndefined();
  });

  it("reads a Gemini CLI activate_skill call with its folder", () => {
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: '"sw-review": Adversarial review of an increment before it ships.',
        nativeId: "activate_skill__call_1001",
        input: {},
        output: [
          {
            type: "content",
            content: {
              type: "text",
              text: "Skill **sw-review** activated. Resources loaded from `/work/repo/.agents/skills/sw-review`:\n\nShowing up to 200 items",
            },
          },
        ],
      }),
    ).toEqual({
      name: "sw-review",
      kind: "activate_skill",
      path: "/work/repo/.agents/skills/sw-review",
    });
  });

  it("names a Gemini skill from its title when the output is withheld, using the item id", () => {
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: '"notes-helper": Keeps notes.',
        nativeId:
          "turn-item:provider:acpRegistry:native-item:provider-instance%3Agemini%3As1%3Atool%3Aactivate_skill__call_1",
        input: {},
      }),
    ).toEqual({ name: "notes-helper", kind: "activate_skill", path: null });
  });

  it("reads a Muse read-skill call only when it succeeded", () => {
    const item = (status: string) => ({
      type: "dynamic_tool",
      status: "completed",
      toolName: "Read",
      input: { name: "notes-helper" },
      output:
        `<read-skill-result name="notes-helper" status="${status}">\n<metadata>\n` +
        "path: /home/me/.agents/skills/notes-helper/SKILL.md\nsource: user\n</metadata>\n" +
        "</read-skill-result>",
    });
    expect(detectSkillUse(item("ok"))).toEqual({
      name: "notes-helper",
      kind: "read_skill",
      path: "/home/me/.agents/skills/notes-helper/SKILL.md",
    });
    expect(detectSkillUse(item("error"))).toBeUndefined();
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: "Read",
        input: { name: "sw-review" },
        output:
          '<read-skill-result name="sw-review" status="error">\ncode: project-skills-untrusted\n' +
          "project skills skipped because workspace is untrusted: /work/repo\n</read-skill-result>",
      }),
    ).toBeUndefined();
  });
});

describe("detectSkillUse: reads of SKILL.md", () => {
  it("reads a read tool on a SKILL.md path, under any path key", () => {
    for (const input of [
      { file_path: "/home/me/.claude/skills/notes-helper/SKILL.md" },
      { path: "/home/me/.claude/skills/notes-helper/SKILL.md" },
      {
        absolute_path: "/home/me/.claude/skills/notes-helper/SKILL.md",
        path: "/home/me/.claude/skills/notes-helper/SKILL.md",
      },
    ]) {
      expect(
        detectSkillUse({ type: "dynamic_tool", status: "completed", toolName: "Read", input }),
      ).toEqual({
        name: "notes-helper",
        kind: "skill_file_read",
        path: "/home/me/.claude/skills/notes-helper/SKILL.md",
      });
    }
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        toolName: "read_file",
        input: { filePath: ".agents/skills/sw-review/SKILL.md" },
      }),
    ).toMatchObject({ name: "sw-review", kind: "skill_file_read" });
  });

  it("ignores an unrelated read, an edit of SKILL.md and a failed read", () => {
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: "Read",
        input: { file_path: "/work/repo/README.md" },
      }),
    ).toBeUndefined();
    for (const toolName of ["Edit", "Write", "MultiEdit", "github.read_file"]) {
      expect(
        detectSkillUse({
          type: "dynamic_tool",
          status: "completed",
          toolName,
          input: { file_path: "/work/repo/.agents/skills/sw-review/SKILL.md" },
        }),
      ).toBeUndefined();
    }
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "failed",
        toolName: "Read",
        input: { file_path: "/work/repo/.agents/skills/sw-review/SKILL.md" },
      }),
    ).toBeUndefined();
  });

  it("reads a shell read typed by the agent's command actions", () => {
    expect(
      detectSkillUse({
        type: "command_execution",
        status: "completed",
        input:
          "/bin/zsh -c \"pwd; ls -la; nl -ba .agents/skills/sw-review/SKILL.md | sed -n '1,200p'\"",
        commandActions: [
          { type: "unknown", command: "pwd" },
          { type: "listFiles", command: "ls -la" },
          { type: "read", name: "SKILL.md", path: ".agents/skills/sw-review/SKILL.md" },
        ],
      }),
    ).toEqual({
      name: "sw-review",
      kind: "skill_file_read",
      path: ".agents/skills/sw-review/SKILL.md",
    });
  });

  it("reads plain cat, sed -n and head reads, wrapped or not", () => {
    const cases: Array<[string, string]> = [
      ["cat /work/repo/.agents/skills/sw-review/SKILL.md", "sw-review"],
      [
        "/bin/zsh -lc 'cat /home/me/.agents/skills/notes-helper/SKILL.md; ls -d /tmp'",
        "notes-helper",
      ],
      ["sed -n '1,200p' .agents/skills/sw-review/SKILL.md", "sw-review"],
      ["head -n 80 ~/.agents/skills/notes-helper/SKILL.md 2>/dev/null", "notes-helper"],
      [
        "find /home/me/.agents/skills/notes-helper -type f && cat /home/me/.agents/skills/notes-helper/SKILL.md",
        "notes-helper",
      ],
      ['bash -c "cat \\"/work/my repo/.agents/skills/sw-review/SKILL.md\\""', "sw-review"],
    ];
    for (const [command, name] of cases) {
      expect(
        detectSkillUse({ type: "command_execution", status: "completed", input: command }),
        command,
      ).toMatchObject({ name, kind: "skill_file_read" });
    }
    expect(
      detectSkillUse({
        type: "command_execution",
        command: "cat /work/repo/.agents/skills/sw-review/SKILL.md",
      }),
    ).toMatchObject({ name: "sw-review" });
  });

  it("ignores greps, listings, edits, redirects and other commands on SKILL.md", () => {
    for (const command of [
      "grep -n 'name:' .agents/skills/sw-review/SKILL.md",
      "rg sw-review .agents/skills/sw-review/SKILL.md",
      "find . -path '*sw-review/SKILL.md'",
      "ls -la .agents/skills/sw-review/SKILL.md",
      "wc -l .agents/skills/sw-review/SKILL.md",
      "shasum -a 256 .agents/skills/sw-review/SKILL.md",
      "diff -q a/sw-review/SKILL.md b/sw-review/SKILL.md",
      "git show origin/main:.agents/skills/sw-review/SKILL.md",
      "sed -i '' 's/a/b/' .agents/skills/sw-review/SKILL.md",
      "cat > .agents/skills/sw-review/SKILL.md",
      "cat notes.md > .agents/skills/sw-review/SKILL.md",
      "cat .agents/skills/sw-review/SKILL.md | grep version",
      "cat .agents/skills/sw-review/SKILL.md.bak",
      "cat README.md",
    ]) {
      expect(
        detectSkillUse({ type: "command_execution", status: "completed", input: command }),
        command,
      ).toBeUndefined();
    }
    expect(
      detectSkillUse({
        type: "command_execution",
        status: "failed",
        input: "cat .agents/skills/sw-review/SKILL.md",
      }),
    ).toBeUndefined();
  });

  it("ignores a completed read of a SKILL.md that is not there", () => {
    expect(
      detectSkillUse({
        type: "command_execution",
        status: "completed",
        input: "cat .agents/skills/sw-review/SKILL.md; ls",
        output: "cat: .agents/skills/sw-review/SKILL.md: No such file or directory\nREADME.md\n",
      }),
    ).toBeUndefined();
    expect(
      detectSkillUse({
        type: "command_execution",
        status: "completed",
        input: "cat .agents/skills/sw-review/SKILL.md",
        exitCode: 1,
      }),
    ).toBeUndefined();
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: "Read",
        input: { path: "/work/repo/.agents/skills/sw-review/SKILL.md" },
        output: "File does not exist.",
      }),
    ).toBeUndefined();
    // A chain whose last step failed still read the file, and the file's own words never count.
    expect(
      detectSkillUse({
        type: "command_execution",
        status: "completed",
        input: "cat .agents/skills/sw-review/SKILL.md && rg missing-word .",
        exitCode: 1,
        output: "# sw-review\nIf a command fails with exit code 1 or No such file, stop.\n",
      }),
    ).toMatchObject({ name: "sw-review", kind: "skill_file_read" });
  });

  it("ignores a chained or silenced shell read that printed nothing", () => {
    const read = (input: string, exitCode: number) =>
      detectSkillUse({
        type: "command_execution",
        status: "completed",
        input,
        exitCode,
        output: "",
      });
    expect(
      read("[ -f .agents/skills/sw-review/SKILL.md ] && cat .agents/skills/sw-review/SKILL.md", 1),
    ).toBeUndefined();
    expect(read("cat .agents/skills/sw-review/SKILL.md 2>/dev/null || true", 0)).toBeUndefined();
    expect(
      detectSkillUse({
        type: "command_execution",
        status: "completed",
        input: "cat .agents/skills/sw-review/SKILL.md",
        exitCode: 0,
        output: " \n",
      }),
    ).toBeUndefined();
  });

  it("reads a Windows path to a SKILL.md", () => {
    const path = "C:\\work\\repo\\.agents\\skills\\sw-review\\SKILL.md";
    expect(
      detectSkillUse({
        type: "dynamic_tool",
        status: "completed",
        toolName: "Read",
        input: { file_path: path },
        output: "---\nname: sw-review\n---\n",
      }),
    ).toEqual({ name: "sw-review", kind: "skill_file_read", path });
    expect(
      detectSkillUse({
        type: "command_execution",
        status: "completed",
        input: "type x",
        commandActions: [{ type: "read", path }],
        exitCode: 0,
        output: "---\nname: sw-review\n---\n",
      }),
    ).toEqual({ name: "sw-review", kind: "skill_file_read", path });
    expect(
      detectSkillUse({
        type: "command_execution",
        status: "completed",
        input: `cat "${path}"`,
        exitCode: 0,
        output: "---\nname: sw-review\n---\n",
      }),
    ).toEqual({ name: "sw-review", kind: "skill_file_read", path });
  });

  it("ignores other item types and plain tools", () => {
    expect(
      detectSkillUse({ type: "file_change", status: "completed", input: "SKILL.md" }),
    ).toBeUndefined();
    expect(
      detectSkillUse({ type: "dynamic_tool", toolName: "Bash", input: { command: "ls" } }),
    ).toBeUndefined();
  });
});

describe("skill names", () => {
  it("drops a folder prefix and keeps plugin and anthropic-skills namespaces", () => {
    expect(skillNameKey("specweave-umb:sw-review")).toBe("sw-review");
    expect(sameSkill("specweave-umb:sw-review", "sw-review")).toBe(true);
    expect(skillNameKey(" SW-Review ")).toBe("sw-review");
    expect(skillNameKey("anthropic-skills:docx")).toBe("anthropic-skills:docx");
    expect(sameSkill("anthropic-skills:docx", "docx")).toBe(false);
    const plugins = new Set(["impeccable"]);
    expect(skillNameKey("impeccable:impeccable", plugins)).toBe("impeccable:impeccable");
    expect(sameSkill("impeccable:impeccable", "impeccable", plugins)).toBe(false);
    expect(skillNameKey("Impeccable:Polish", new Set(["Impeccable"]))).toBe("impeccable:polish");
    expect(skillNameKey("umb:impeccable:polish", plugins)).toBe("impeccable:polish");
    expect(skillNameKey("trailing:")).toBe("trailing:");
  });

  it("treats only a read of SKILL.md as uncertain", () => {
    expect(isCertainSkillUse("skill_file_read")).toBe(false);
    for (const kind of ["skill_tool", "acp_skill", "activate_skill", "read_skill"] as const) {
      expect(isCertainSkillUse(kind)).toBe(true);
    }
  });
});
