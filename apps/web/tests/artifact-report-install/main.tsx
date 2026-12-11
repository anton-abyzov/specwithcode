// The project Artifacts tab with a thread's html_render report, an .html file and whiteboards
// (1776). verify.mjs opens a row's menu and screenshots it. Query: ?theme=light|dark
import type { EnvironmentId, ThreadId } from "@specweave-studio/contracts";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { installProjectFileMenuItem } from "../../src/components/artifactApps/InstallProjectFileItem";
import { ProjectArtifactsLibrary } from "../../src/components/studio/shell/ProjectArtifactsLibrary";
import type { ArtifactTypeFilter } from "../../src/studio/projectArtifacts";
import { collectProjectArtifacts } from "../../src/studio/projectArtifacts";
import "./fixture.css";

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle("dark", params.get("theme") === "dark");
// The desktop app's bridge, as the shell exposes it; the install itself is not run here.
(window as unknown as { desktopBridge: object }).desktopBridge = {
  installArtifactApp: async () => ({ status: "cancelled" }),
};

const env = "m5" as EnvironmentId;
const ROOT = "/Users/me/Persi/security";
const at = (hours: number) => new Date(Date.UTC(2026, 11, 10, 22 - hours)).toISOString();
const board = (name: string, hours: number, bytes: number) => ({
  path: `.specweave/reports/${name}.excalidraw`,
  byteLength: bytes,
  modifiedAt: at(hours),
  increment: null,
});
const artifacts = collectProjectArtifacts({
  workspaceRoot: ROOT,
  library: {
    workspaceRoot: ROOT,
    specweave: true,
    hub: null,
    hubProblem: null,
    artifacts: [],
    folders: [],
    outputs: [
      board("security-by-layer", 3, 51_000),
      board("web-request-journey", 4, 30_000),
      {
        path: ".specweave/reports/osi-model-report.html",
        byteLength: 18_000,
        modifiedAt: at(5),
        increment: null,
      },
      board("osi-vs-tcpip", 6, 55_000),
    ],
    reports: [
      {
        threadId: "cyber-security",
        attachmentId: "cyber-security-01234567-89ab-4cde-8f01-23456789abcd-html",
        title: "Network security weekly report",
        publishedAt: at(1),
      },
    ],
  },
  designs: [],
  threadArtifacts: [],
  reportThreadOf: (id) => ({
    environmentId: env,
    threadId: id as ThreadId,
    title: "cyber-security coordinator",
  }),
  pinned: new Set(),
});

function Fixture() {
  const [type, setType] = useState<ArtifactTypeFilter>("all");
  return (
    <div style={{ padding: 16, maxWidth: 980 }}>
      <ProjectArtifactsLibrary
        environmentId={env}
        workspaceRoot={ROOT}
        artifacts={artifacts}
        loaded
        query=""
        onQueryChange={() => undefined}
        type={type}
        onTypeChange={setType}
        recent={false}
        onRecentChange={() => undefined}
        view="list"
        onViewChange={() => undefined}
        onPin={() => undefined}
        open={() => undefined}
        onOpenThread={() => undefined}
        extraItems={(artifact) =>
          installProjectFileMenuItem(
            artifact,
            { environmentId: env, projectId: "security" },
            (text) => text,
          )
        }
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
