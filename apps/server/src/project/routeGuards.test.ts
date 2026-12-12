import { describe, expect, it } from "vite-plus/test";
import { ProjectId } from "@specweave-studio/contracts";

import {
  personTyped,
  projectNamedIn,
  straightThroughRefusal,
  turnItemsAreClean,
} from "./routeGuards.ts";
import { studioToolName } from "../mcp/studioReadOnlyTools.ts";

const project = (
  id: string,
  title: string,
  root: string | null,
  deletedAt: string | null = null,
) => ({
  id: ProjectId.make(id),
  title,
  workspaceRoot: root,
  deletedAt,
});

const typed = {
  role: "user",
  createdBy: "user",
  creationSource: "web",
} as const;

describe("personTyped", () => {
  it("accepts a message typed in the app or on the phone", () => {
    expect(personTyped(typed)).toBe(true);
    expect(personTyped({ ...typed, creationSource: "mobile" })).toBe(true);
  });

  it("refuses everything the server, an agent or a routine stores as the user's", () => {
    // A card answer, a Telegram message, a recovery message.
    expect(personTyped({ ...typed, creationSource: "server" })).toBe(false);
    expect(personTyped({ ...typed, creationSource: "mcp" })).toBe(false);
    expect(personTyped({ ...typed, creationSource: "provider" })).toBe(false);
    expect(personTyped({ ...typed, createdBy: "agent" })).toBe(false);
    expect(personTyped({ ...typed, role: "assistant" })).toBe(false);
    // Another thread's send and a routine run by hand are stamped user and web.
    expect(personTyped({ ...typed, senderThreadId: "thread:x" as never })).toBe(false);
    expect(personTyped({ ...typed, scheduledTaskId: "task:x" as never })).toBe(false);
    expect(personTyped({ ...typed, peerMessage: {} as never })).toBe(false);
    expect(personTyped({ ...typed, notification: {} as never })).toBe(false);
    expect(personTyped({ ...typed, delegatedCompletion: {} as never })).toBe(false);
  });
});

describe("projectNamedIn", () => {
  const easychamp = project("e", "EasyChamp", "/p/easychamp-app");
  const specweave = project("s", "SpecWeave umbrella", "/p/specweave-umb");
  const web = project("w", "Web", "/p/web");
  const all = [easychamp, specweave, web];

  it("matches the title or the folder name as whole words, whatever the punctuation", () => {
    expect(projectNamedIn("Audit EasyChamp's signup flow", easychamp, all)).toBe(true);
    expect(projectNamedIn("fix it in easychamp-app please", easychamp, all)).toBe(true);
    expect(projectNamedIn("in the specweave umbrella, fix docs", specweave, all)).toBe(true);
  });

  it("does not match part of a word, or a project the text never names", () => {
    expect(projectNamedIn("the easychampions league", easychamp, all)).toBe(false);
    expect(projectNamedIn("deploy to production", easychamp, all)).toBe(false);
    // Half of a two-word title is not the name.
    expect(projectNamedIn("fix the specweave docs", specweave, all)).toBe(false);
  });

  it("never counts a name under four characters", () => {
    expect(projectNamedIn("update the web page", web, all)).toBe(false);
  });

  it("never counts a name that fits two projects", () => {
    const mobile = project("m", "EasyChamp mobile", "/p/ec-mobile");
    expect(projectNamedIn("Audit EasyChamp", easychamp, [...all, mobile])).toBe(false);
    const twin = project("t", "easychamp", "/q/other");
    expect(projectNamedIn("Audit EasyChamp", easychamp, [...all, twin])).toBe(false);
    // A deleted namesake no longer competes.
    const gone = project("g", "EasyChamp", "/q/gone", "2026-01-01T00:00:00Z");
    expect(projectNamedIn("Audit EasyChamp", easychamp, [...all, gone])).toBe(true);
  });

  it("never counts a product name the owner check finds as naming the project (1687)", () => {
    // The owner check (sharedRepositories.ts) points these at the umbrella; the
    // card guard must still ask, so a hint never sends work straight through.
    const umbrella = project("u", "specweave", "/p/specweave-umb");
    const assistant = project("a", "Persi", "/p/aide");
    const both = [umbrella, assistant];
    const m1 =
      "My computer is still super slow. Go ahead and investigate why it is. Maybe I just need to install the latest version. Was there a fix in it, like on M5 for the SpecWeaveCode, which is Persi?";
    const m2 =
      "...We must have a default policy in SpecWeaveCode. You could find this project, actually, and make sure to merge it. ... just complete the job.";
    expect(projectNamedIn(m1, umbrella, both)).toBe(false);
    expect(projectNamedIn(m2, umbrella, both)).toBe(false);
    expect(
      projectNamedIn("route a feature request to the SpecWithCode project", umbrella, both), // persi-rename-keep: repository name
    ).toBe(false);
  });
});

describe("straightThroughRefusal", () => {
  const ok = {
    forwardsTurnMessage: true,
    typed: true,
    named: true,
    hasNote: false,
    turnIsClean: true,
  };
  it("lets only the full set of conditions through", () => {
    expect(straightThroughRefusal(ok)).toBeNull();
    expect(straightThroughRefusal({ ...ok, forwardsTurnMessage: false })).toBe("earlier_message");
    expect(straightThroughRefusal({ ...ok, typed: false })).toBe("not_typed");
    expect(straightThroughRefusal({ ...ok, named: false })).toBe("not_named");
    expect(straightThroughRefusal({ ...ok, hasNote: true })).toBe("note");
    expect(straightThroughRefusal({ ...ok, turnIsClean: false })).toBe("read_content");
  });
});

describe("turnItemsAreClean", () => {
  const clean = (items: ReadonlyArray<{ type: string; toolName?: string | null }>) =>
    turnItemsAreClean(items, studioToolName);

  it("accepts a turn that only thought, listed targets and routed", () => {
    expect(
      clean([
        { type: "user_message" },
        { type: "reasoning" },
        { type: "dynamic_tool", toolName: "mcp__studio-code__studio_route_targets" },
        { type: "dynamic_tool", toolName: "studio-code.studio_project_route" },
        { type: "dynamic_tool", toolName: "ToolSearch" },
        { type: "assistant_message" },
      ]),
    ).toBe(true);
  });

  it("refuses any other tool, shell, file, web or subagent item, and what it cannot name", () => {
    for (const item of [
      { type: "dynamic_tool", toolName: "mcp__studio-code__studio_google_gmail_read" },
      { type: "dynamic_tool", toolName: "mcp__studio-code__studio_thread_read" },
      { type: "dynamic_tool", toolName: "mcp__studio-code__delegate_task" },
      { type: "dynamic_tool", toolName: "mcp__Gmail__search_threads" },
      { type: "dynamic_tool", toolName: null },
      { type: "dynamic_tool" },
      { type: "web_search" },
      { type: "command_execution" },
      { type: "file_change" },
      { type: "file_search" },
      { type: "subagent" },
      { type: "a_type_added_later" },
    ])
      expect(clean([{ type: "reasoning" }, item])).toBe(false);
  });
});
