import { describe, expect, it } from "vite-plus/test";

import { nodePath } from "../../nodePath.ts";
import { COPILOT_USAGE_AGENT_ID } from "../copilotUsageLimits.ts";
import {
  copilotSkillsDirEntries,
  hasOwnCopilotHome,
  withCopilotPersonalSkillDirs,
  withCopilotPersonalSkillDirsFor,
} from "./CopilotPersonalSkillDirs.ts";

const join = nodePath.posix.join;
const home = "/home/tester";
const personal = "/home/tester/.agents/skills,/home/tester/.copilot/skills";

describe("withCopilotPersonalSkillDirs", () => {
  it("leaves the environment alone when COPILOT_HOME is unset, blank or the default", () => {
    for (const environment of [
      { PATH: "/bin" },
      { COPILOT_HOME: "   " },
      { COPILOT_HOME: "/home/tester/.copilot" },
      { COPILOT_HOME: "/home/tester/.copilot/" },
      { COPILOT_HOME: "~/.copilot" },
      { COPILOT_HOME: " ~/.copilot// " },
    ]) {
      expect(withCopilotPersonalSkillDirs(environment, home, join)).toBe(environment);
    }
  });

  it("adds both personal folders as absolute paths for a home of its own", () => {
    const environment = { COPILOT_HOME: "/home/tester/.copilot-second", PATH: "/bin" };
    expect(withCopilotPersonalSkillDirs(environment, home, join)).toEqual({
      ...environment,
      COPILOT_SKILLS_DIRS: personal,
    });
    expect(environment).not.toHaveProperty("COPILOT_SKILLS_DIRS");
    expect(
      withCopilotPersonalSkillDirs({ COPILOT_HOME: "~/.copilot-second" }, home, join)
        .COPILOT_SKILLS_DIRS,
    ).toBe(personal);
  });

  it("keeps entries already set first and drops repeats", () => {
    const next = withCopilotPersonalSkillDirs(
      {
        COPILOT_HOME: "/srv/copilot",
        COPILOT_SKILLS_DIRS: " /team/skills, ~/.agents/skills/ ,,/team/skills",
      },
      home,
      join,
    );
    expect(next.COPILOT_SKILLS_DIRS).toBe(
      "/team/skills,/home/tester/.agents/skills,/home/tester/.copilot/skills",
    );
  });

  it("returns the same environment when the folders are already listed", () => {
    const environment = { COPILOT_HOME: "/srv/copilot", COPILOT_SKILLS_DIRS: personal };
    expect(withCopilotPersonalSkillDirs(environment, home, join)).toBe(environment);
  });
});

describe("withCopilotPersonalSkillDirsFor", () => {
  const environment = { COPILOT_HOME: "/srv/copilot", HOME: home };

  it("applies only to the GitHub Copilot registry agent", () => {
    expect(
      withCopilotPersonalSkillDirsFor(
        { agentId: COPILOT_USAGE_AGENT_ID, source: "registry" },
        environment,
      ).COPILOT_SKILLS_DIRS,
    ).toBe(personal);
    expect(withCopilotPersonalSkillDirsFor({ agentId: "gemini" }, environment)).toBe(environment);
    // A local command that is not Copilot itself is left alone.
    expect(
      withCopilotPersonalSkillDirsFor(
        { agentId: COPILOT_USAGE_AGENT_ID, source: "local", commandPath: "/usr/local/bin/other" },
        environment,
      ),
    ).toBe(environment);
    expect(
      withCopilotPersonalSkillDirsFor(
        { agentId: COPILOT_USAGE_AGENT_ID, source: "local" },
        environment,
      ),
    ).toBe(environment);
  });

  it("applies to a local command that runs Copilot itself", () => {
    expect(
      withCopilotPersonalSkillDirsFor(
        { agentId: COPILOT_USAGE_AGENT_ID, source: "local", commandPath: "/usr/local/bin/copilot" },
        environment,
      ).COPILOT_SKILLS_DIRS,
    ).toBe(personal);
  });
});

describe("Copilot home and skill folder reads", () => {
  it("compares the home after resolving ~ and trailing slashes", () => {
    expect(hasOwnCopilotHome({ COPILOT_HOME: "~/.copilot/" }, home, join)).toBe(false);
    expect(hasOwnCopilotHome({ COPILOT_HOME: "~/.copilot-two" }, home, join)).toBe(true);
  });

  it("lists COPILOT_SKILLS_DIRS entries with ~ resolved", () => {
    expect(copilotSkillsDirEntries({ COPILOT_SKILLS_DIRS: "~/a, /b/ ,~/a" }, home, join)).toEqual([
      "/home/tester/a",
      "/b",
    ]);
  });
});
