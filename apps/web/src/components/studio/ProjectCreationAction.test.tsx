import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { ProjectCreationAction } from "./ProjectCreationAction";

const props = {
  kind: "code" as const,
  hasName: true,
  hasFolder: true,
  canCreate: true,
  connected: true,
  busy: false,
  onCreate: vi.fn(),
};
describe("project creation readiness", () => {
  it("prioritizes reconnection over missing scopes when the machine is unavailable", () => {
    const html = renderToStaticMarkup(
      <ProjectCreationAction {...props} connected={false} canCreate={false} />,
    );
    expect(html).toContain("Connect the selected machine");
    expect(html).not.toContain("needs permission");
    expect(html).toContain(' disabled=""');
  });
  it("explains a missing name and folder while keeping creation disabled", () => {
    const name = renderToStaticMarkup(<ProjectCreationAction {...props} hasName={false} />);
    expect(name).toContain("Enter a project name");
    expect(name).toContain(' disabled=""');
    const folder = renderToStaticMarkup(<ProjectCreationAction {...props} hasFolder={false} />);
    expect(folder).toContain("Project location");
    expect(folder).toContain(' disabled=""');
  });
  it("enables the assistant without a repository folder and prevents duplicate submissions", () => {
    const ready = renderToStaticMarkup(
      <ProjectCreationAction {...props} kind="personal" hasFolder={false} />,
    );
    expect(ready).toContain("Create personal assistant");
    expect(ready).not.toContain(' disabled=""');
    const busy = renderToStaticMarkup(<ProjectCreationAction {...props} busy />);
    expect(busy).toContain(' disabled=""');
    expect(busy).toContain("Creating your project");
  });
  it("keeps a connected read-only account disabled with permission guidance", () => {
    const html = renderToStaticMarkup(<ProjectCreationAction {...props} canCreate={false} />);
    expect(html).toContain("needs permission");
    expect(html).toContain(' disabled=""');
  });
});

describe("a failed create and an unusable folder (1642)", () => {
  it("says why the create failed next to the button, with Install Git when that is the fix", () => {
    const html = renderToStaticMarkup(
      <ProjectCreationAction
        {...props}
        failure={{ message: "Git is not installed on MacBook Air.", installGit: vi.fn() }}
      />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain("Could not create the project.");
    expect(html).toContain("Git is not installed on MacBook Air.");
    expect(html).toContain("Install Git");
    expect(html).not.toContain("Ready.");
  });
  it("keeps Create project off while the machine cannot use the folder", () => {
    const html = renderToStaticMarkup(
      <ProjectCreationAction {...props} folderProblem="MacBook Air cannot use this folder." />,
    );
    expect(html).toContain("Choose another folder under Project location.");
    expect(html).toContain(' disabled=""');
    const ready = renderToStaticMarkup(<ProjectCreationAction {...props} />);
    expect(ready).toContain("Ready. Press Enter or click Create project.");
    expect(ready).not.toContain(' disabled=""');
  });
});

describe("a project with no folder (1646)", () => {
  it("enables Create project with only a name, whatever the folder field holds", () => {
    for (const extra of [
      { hasFolder: false },
      { hasFolder: true, folderProblem: "MacBook Air cannot use this folder." },
    ]) {
      const html = renderToStaticMarkup(
        <ProjectCreationAction {...props} {...extra} withoutFolder />,
      );
      expect(html).toContain("Ready. Press Enter or click Create project.");
      expect(html).not.toContain("Project location");
      expect(html).not.toContain(' disabled=""');
    }
    const unnamed = renderToStaticMarkup(
      <ProjectCreationAction {...props} hasName={false} hasFolder={false} withoutFolder />,
    );
    expect(unnamed).toContain("Enter a project name");
    expect(unnamed).toContain(' disabled=""');
  });
  it("still asks for a folder where the server cannot keep a project without one", () => {
    const html = renderToStaticMarkup(
      <ProjectCreationAction {...props} hasFolder={false} withoutFolder={false} />,
    );
    expect(html).toContain("Open the folder for the project under Project location.");
    expect(html).toContain(' disabled=""');
  });
});
