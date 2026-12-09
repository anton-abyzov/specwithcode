// @vitest-environment jsdom
import { EnvironmentId, ProjectId } from "@specweave-studio/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import type {
  SidebarProjectGroupMember,
  SidebarProjectSnapshot,
} from "../../../sidebarProjectGrouping";

const navigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...rest }: React.PropsWithChildren<Record<string, unknown>>) => (
    <a {...(rest as object)}>{children}</a>
  ),
  useRouter: () => ({ routesById: {} }),
  useNavigate: () => navigate,
}));
vi.mock("../../ProjectFavicon", () => ({ ProjectFavicon: () => null }));
vi.mock("./Tip", () => ({ Tip: ({ children }: React.PropsWithChildren) => children }));

const { designsProjectId } = await import("./SidebarProjectList");

const host = EnvironmentId.make("host");
const remote = EnvironmentId.make("remote");
const member = (environmentId: EnvironmentId, id: string, workspaceRoot = `/work/${id}`) =>
  ({ environmentId, id: ProjectId.make(id), workspaceRoot }) as SidebarProjectGroupMember;
const groupOf = (...members: SidebarProjectGroupMember[]) =>
  ({
    projectKey: "atlas",
    displayName: "Atlas",
    workspaceRoot: "/work/atlas",
    memberProjects: members,
  }) as unknown as SidebarProjectSnapshot;
const noScratch = () => null;

describe("designsProjectId", () => {

  it("prefers the displayed checkout when the primary environment has several", () => {
    const shown = member(host, "second");
    const group = groupOf(member(host, "first"), shown);
    expect(designsProjectId(group, shown, host, noScratch)).toBe("second");
  });

  it("has none for a remote-only project or without a primary environment", () => {
    const group = groupOf(member(remote, "far"));
    expect(designsProjectId(group, undefined, host, noScratch)).toBeUndefined();
    expect(designsProjectId(groupOf(member(host, "near")), undefined, null, noScratch)).toBe(
      undefined,
    );
  });

  it("has none for the scratch project", () => {
    const group = groupOf(member(host, "scratch", "/home/user/scratch"));
    const scratchRootFor = (environmentId: EnvironmentId) =>
      environmentId === host ? "/home/user/scratch" : null;
    expect(designsProjectId(group, undefined, host, scratchRootFor)).toBeUndefined();
  });
});

