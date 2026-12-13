// @effect-diagnostics-next-line nodeBuiltinImport:off -- a private test home on disk.
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- joins paths in that home.
import * as NodePath from "node:path";

import type { ServerProvider } from "@specweave-studio/contracts";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  adcFilePath,
  geminiVertexTarget,
  readAdcQuotaProject,
  withGeminiVertexTarget,
} from "./GeminiVertexTarget.ts";

// Every test uses a new private home; the real gcloud folder is never read.
const homes: string[] = [];
function privateHome(): string {
  const home = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "vertex-target-"));
  homes.push(home);
  return home;
}
afterEach(() => {
  for (const home of homes.splice(0)) NodeFs.rmSync(home, { recursive: true, force: true });
});

describe("Gemini CLI Vertex AI target", () => {
  it("says which values the instance sets and which come from the machine", () => {
    const processEnvironment = {
      GOOGLE_CLOUD_PROJECT: "example-project",
      GOOGLE_CLOUD_LOCATION: "global",
    };
    expect(
      geminiVertexTarget({
        instanceEnvironment: [{ name: "GOOGLE_CLOUD_PROJECT", value: "example-project" }],
        processEnvironment,
      }),
    ).toEqual({
      project: "example-project",
      projectSource: "instance",
      location: "global",
      locationSource: "machine",
    });
    // An empty instance value is not the instance's own.
    expect(
      geminiVertexTarget({
        instanceEnvironment: [{ name: "GOOGLE_CLOUD_LOCATION", value: " " }],
        processEnvironment: { GOOGLE_CLOUD_LOCATION: "us-central1" },
      }),
    ).toEqual({ location: "us-central1", locationSource: "machine" });
    expect(geminiVertexTarget({ instanceEnvironment: [], processEnvironment: {} })).toBeUndefined();
  });

  it("reads only the ADC quota project, never its tokens", () => {
    const home = privateHome();
    const gcloud = NodePath.join(home, ".config", "gcloud");
    NodeFs.mkdirSync(gcloud, { recursive: true });
    NodeFs.writeFileSync(
      NodePath.join(gcloud, "application_default_credentials.json"),
      JSON.stringify({
        type: "authorized_user",
        refresh_token: "secret-refresh-token",
        client_secret: "secret-client",
        quota_project_id: "example-quota",
      }),
    );
    const environment = { HOME: home };
    expect(adcFilePath(environment)).toBe(
      NodePath.join(gcloud, "application_default_credentials.json"),
    );
    expect(readAdcQuotaProject(environment)).toBe("example-quota");
    expect(readAdcQuotaProject({ ...environment, GOOGLE_CLOUD_QUOTA_PROJECT: "override" })).toBe(
      "override",
    );
    expect(readAdcQuotaProject({ HOME: privateHome() })).toBeUndefined();
    const provider = withGeminiVertexTarget(
      { auth: { status: "authenticated", label: "Vertex AI" } } as ServerProvider,
      { instanceEnvironment: [], processEnvironment: environment },
    );
    expect(provider.auth).toEqual({
      status: "authenticated",
      label: "Vertex AI",
      quotaProject: "example-quota",
    });
    expect(JSON.stringify(provider)).not.toContain("secret");
  });

  it("honours GOOGLE_APPLICATION_CREDENTIALS and CLOUDSDK_CONFIG", () => {
    expect(adcFilePath({ GOOGLE_APPLICATION_CREDENTIALS: "/keys/sa.json", HOME: "/h" })).toBe(
      "/keys/sa.json",
    );
    expect(adcFilePath({ CLOUDSDK_CONFIG: "/cfg", HOME: "/h" })).toBe(
      NodePath.join("/cfg", "application_default_credentials.json"),
    );
  });
});
