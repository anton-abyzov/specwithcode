import type { DesktopArtifactApp } from "@specweave-studio/contracts";
import { describe, expect, it } from "vite-plus/test";

import { artifactAppPageFileName } from "./ArtifactAppPowers.ts";
import {
  artifactAppInstallRequest,
  isSameArtifactAppInstall,
  PROJECT_FILE_ATTACHMENT_ID,
  projectFilePath,
  projectFileThreadId,
} from "./ArtifactAppSource.ts";

const page = {
  environmentId: "m5",
  threadId: "thread-1",
  attachmentId: "thread-1-01234567-89ab-4cde-8f01-23456789abcd-html",
  title: "Weekly",
};
const file = {
  environmentId: "m5",
  threadId: "anything",
  attachmentId: "thread-1-01234567-89ab-4cde-8f01-23456789abcd-html",
  title: "weekly.html",
  source: { kind: "project-file" as const, projectId: "p1", path: "reports\\weekly.html" },
};
const record = (overrides: Partial<DesktopArtifactApp>): DesktopArtifactApp => ({
  installId: "a".repeat(32),
  name: "Weekly",
  installedAt: "2026-12-10T12:00:00.000Z",
  ...page,
  ...overrides,
});

describe("projectFilePath", () => {
  it("keeps an .html file inside the project, with / separators", () => {
    expect(projectFilePath("reports\\weekly.html")).toBe("reports/weekly.html");
    expect(projectFilePath("./.specweave/reports/x.HTM")).toBe(".specweave/reports/x.HTM");
  });

  it("refuses paths that leave the project or are not pages", () => {
    for (const path of [
      "/etc/passwd.html",
      "C:\\Users\\me\\x.html",
      "c:x.html",
      "./C:/Users/victim/secret.html",
      ".\\C:\\Users\\victim\\secret.html",
      "./c:secret.html",
      "reports/x.html:stream.html",
      "\\\\host\\share\\x.html",
      "//host/share/x.html",
      "reports/../../x.html",
      "..",
      "reports/x.md",
      "reports/x.html\u0000.md",
      "",
      `${"a/".repeat(600)}x.html`,
    ]) {
      expect(projectFilePath(path), path).toBeNull();
    }
  });
});

describe("artifactAppInstallRequest", () => {
  it("passes a page through as it came", () => {
    expect(artifactAppInstallRequest(page)).toEqual({ ok: true, input: page });
  });

  it("gives a file its checked path and ids no thread or page can have", () => {
    const request = artifactAppInstallRequest(file);
    expect(request).toEqual({
      ok: true,
      input: {
        environmentId: "m5",
        threadId: projectFileThreadId("p1"),
        attachmentId: PROJECT_FILE_ATTACHMENT_ID,
        title: "weekly.html",
        source: { kind: "project-file", projectId: "p1", path: "reports/weekly.html" },
      },
    });
    // The window sent a real page id; the shell never keeps it for a file.
    expect(artifactAppPageFileName(PROJECT_FILE_ATTACHMENT_ID)).toBeNull();
  });

  it("refuses a file outside the project", () => {
    const request = artifactAppInstallRequest({
      ...file,
      source: { ...file.source, path: "../secrets.html" },
    });
    expect(request.ok).toBe(false);
  });
});

describe("isSameArtifactAppInstall", () => {
  const fileRecord = record({
    threadId: projectFileThreadId("p1"),
    attachmentId: PROJECT_FILE_ATTACHMENT_ID,
    title: "weekly.html",
    source: { kind: "project-file", projectId: "p1", path: "reports/weekly.html" },
  });
  const fileInput = {
    ...file,
    threadId: projectFileThreadId("p1"),
    source: { ...file.source, path: "Reports/Weekly.html" },
  };

  it("matches a page by machine, thread and title", () => {
    expect(isSameArtifactAppInstall(record({}), page)).toBe(true);
    expect(isSameArtifactAppInstall(record({}), { ...page, title: "Other" })).toBe(false);
    expect(isSameArtifactAppInstall(record({}), { ...page, environmentId: "m4" })).toBe(false);
  });

  it("matches a file by project and exact path, on any machine", () => {
    expect(
      isSameArtifactAppInstall(fileRecord, {
        ...fileInput,
        source: { ...fileInput.source, path: "reports/weekly.html" },
      }),
    ).toBe(true);
    // The file may sit on a machine whose folders keep case: a second app, never the wrong file.
    expect(isSameArtifactAppInstall(fileRecord, fileInput)).toBe(false);
    expect(
      isSameArtifactAppInstall(fileRecord, {
        ...fileInput,
        source: { ...fileInput.source, path: "reports/weekly.html", projectId: "p2" },
      }),
    ).toBe(false);
  });

  it("never matches a page with a file", () => {
    expect(isSameArtifactAppInstall(record({}), fileInput)).toBe(false);
    expect(
      isSameArtifactAppInstall(fileRecord, { ...page, threadId: fileRecord.threadId }),
    ).toBe(false);
  });
});
