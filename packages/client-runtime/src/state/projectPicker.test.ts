import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";
import {
  projectChoiceIneligibleReason,
  projectPickerMembers,
  type PickerProject,
} from "./projectPicker.js";
const environmentId = EnvironmentId.make("machine");
const scratch = () => "/home/person/.specwithcode/m4/scratch";
const project = (
  id: string,
  workspaceRoot: string,
  workspaceSettings?: PickerProject["workspaceSettings"],
): PickerProject => ({ environmentId, id: ProjectId.make(id), workspaceRoot, workspaceSettings });
const cases = [
  [project("active", "/work/app"), null],
  [project("personal", "/work/assistant", { kind: "personal" }), "assistant"],
  [project("archive", "/work/old", { archived: true }), "archived"],
  [project("automatic", "/work/demo", { origin: "automated" }), "automated"],
  [project("temporary", "/work/demo", { temporarySessionId: "check" }), "automated"],
  [project("inferred", "/work/acceptance/run"), "automated"],
  [project("scratch", scratch()), "scratch"],
  [{ ...project("scratch-linked", "/srv/chats"), scratch: true }, "scratch"],
  [project("explicit-user", "/work/fixtures/app", { origin: "user" }), null],
  [{ environmentId, id: ProjectId.make("missing-metadata") }, null],
  [
    {
      environmentId,
      id: ProjectId.make("flag-no-root"),
      workspaceSettings: { origin: "automated" },
    },
    "automated",
  ],
  [
    {
      environmentId,
      id: ProjectId.make("session-no-root"),
      workspaceSettings: { temporarySessionId: "check" },
    },
    "automated",
  ],
] as const;

describe("shared web/mobile project choices", () => {
  it.each(cases)("classifies %o as %s", (entry, reason) => {
    expect(projectChoiceIneligibleReason(entry, scratch)).toBe(reason);
    expect(projectPickerMembers([entry], scratch)).toEqual(reason === null ? [entry] : []);
  });
  it("keeps personal projects only for workflows supporting them", () => {
    const personal = cases[1][0];
    expect(projectPickerMembers([personal], scratch, "design")).toEqual([personal]);
    expect(projectPickerMembers([personal], scratch, "any")).toEqual([personal]);
    expect(projectPickerMembers([personal], scratch, "work")).toEqual([]);
    expect(projectChoiceIneligibleReason(personal, scratch, "code")).toBe("not-code");
  });
  it("keeps the scratch, archived and automated reasons ahead of assistant", () => {
    const aide = (settings: PickerProject["workspaceSettings"]) =>
      project("aide", "/work/assistant", { kind: "personal", ...settings });
    expect(projectChoiceIneligibleReason(aide({ archived: true }), scratch)).toBe("archived");
    expect(projectChoiceIneligibleReason(aide({ origin: "automated" }), scratch)).toBe("automated");
    expect(
      projectChoiceIneligibleReason(project("aide", scratch(), { kind: "personal" }), scratch),
    ).toBe("scratch");
    expect(projectChoiceIneligibleReason(aide({}), scratch, "any")).toBeNull();
  });
  it("keeps the app's scratch folder as No project when the scratch path is unknown", () => {
    // A session without orchestration:operate, or before the machine's config arrives.
    const unknown = () => null;
    for (const root of [
      "/Users/x/.specwithcode/m4/scratch",
      "/Users/x/.specweave-studio/scratch/",
      "C:\\Users\\x\\.specwithcode\\m1\\scratch",
    ])
      expect(projectChoiceIneligibleReason(project("scratch", root), unknown)).toBe("scratch");
    // A check's workspace inside the scratch folder is still automated.
    expect(
      projectChoiceIneligibleReason(
        project("run", "/Users/x/.specwithcode/m4/scratch/run-1/workspace"),
        unknown,
      ),
    ).toBe("automated");
    expect(projectChoiceIneligibleReason(project("app", "/work/app"), unknown)).toBeNull();
    // A known path decides: another folder named scratch is not this machine's.
    expect(
      projectChoiceIneligibleReason(project("old", "/Users/x/.specwithcode/m1/scratch"), scratch),
    ).toBe("automated");
  });
  it("rechecks changed classification without changing the catalog", () => {
    const live = project("app", "/work/app");
    expect(projectPickerMembers([live], scratch)).toEqual([live]);
    const archived = { ...live, workspaceSettings: { archived: true } };
    expect(projectPickerMembers([archived], scratch)).toEqual([]);
    expect(projectPickerMembers([live], scratch)).toEqual([live]);
  });
});
