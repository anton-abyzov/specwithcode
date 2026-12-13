// @effect-diagnostics-next-line nodeBuiltinImport:off -- a synchronous read beside the provider status.
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- joins the gcloud path beside that read.
import * as NodePath from "node:path";

import type { ServerProvider, ServerProviderVertexTarget } from "@specweave-studio/contracts";

/** The variables Gemini CLI reads for its Vertex AI target. */
export const VERTEX_PROJECT_VARIABLE = "GOOGLE_CLOUD_PROJECT";
export const VERTEX_LOCATION_VARIABLE = "GOOGLE_CLOUD_LOCATION";

type Environment = Readonly<Record<string, string | undefined>>;

/**
 * Where Gemini CLI sends Vertex AI requests for one instance: its own
 * environment wins over the machine's. On m3 (December 8, 2026) chat worked
 * only once both values were set on the instance.
 */
export function geminiVertexTarget(input: {
  readonly instanceEnvironment: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  readonly processEnvironment: Environment;
}): ServerProviderVertexTarget | undefined {
  const own = new Set(
    input.instanceEnvironment
      .filter((variable) => variable.value.trim().length > 0)
      .map((variable) => variable.name),
  );
  const read = (name: string) => {
    const value = input.processEnvironment[name]?.trim();
    return value
      ? { value, source: own.has(name) ? ("instance" as const) : ("machine" as const) }
      : null;
  };
  const project = read(VERTEX_PROJECT_VARIABLE);
  const location = read(VERTEX_LOCATION_VARIABLE);
  if (!project && !location) return undefined;
  return {
    ...(project ? { project: project.value, projectSource: project.source } : {}),
    ...(location ? { location: location.value, locationSource: location.source } : {}),
  };
}

/** The application-default credentials file Google's libraries read on this machine. */
export function adcFilePath(environment: Environment): string {
  const explicit = environment.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (explicit) return explicit;
  const configDir = environment.CLOUDSDK_CONFIG?.trim();
  if (configDir) return NodePath.join(configDir, "application_default_credentials.json");
  if (process.platform === "win32" && environment.APPDATA?.trim())
    return NodePath.join(
      environment.APPDATA.trim(),
      "gcloud",
      "application_default_credentials.json",
    );
  const home = environment.HOME?.trim() || NodeOs.homedir();
  return NodePath.join(home, ".config", "gcloud", "application_default_credentials.json");
}

/**
 * The quota project requests are billed to under the shared ADC: an explicit
 * GOOGLE_CLOUD_QUOTA_PROJECT, else `quota_project_id` in the ADC file. Only
 * that one field is kept; tokens and keys in the file are never returned.
 */
export function readAdcQuotaProject(environment: Environment): string | undefined {
  const explicit = environment.GOOGLE_CLOUD_QUOTA_PROJECT?.trim();
  if (explicit) return explicit;
  try {
    const parsed: unknown = JSON.parse(NodeFs.readFileSync(adcFilePath(environment), "utf8"));
    const value =
      typeof parsed === "object" && parsed !== null
        ? (parsed as { readonly quota_project_id?: unknown }).quota_project_id
        : undefined;
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
  } catch {
    return undefined;
  }
}

/** Adds the Vertex target and the ADC quota project to a Gemini CLI provider's account. */
export function withGeminiVertexTarget(
  provider: ServerProvider,
  input: {
    readonly instanceEnvironment: ReadonlyArray<{ readonly name: string; readonly value: string }>;
    readonly processEnvironment: Environment;
  },
): ServerProvider {
  const vertexTarget = geminiVertexTarget(input);
  const quotaProject = readAdcQuotaProject(input.processEnvironment);
  if (!vertexTarget && !quotaProject) return provider;
  return {
    ...provider,
    auth: {
      ...provider.auth,
      ...(vertexTarget ? { vertexTarget } : {}),
      ...(quotaProject ? { quotaProject } : {}),
    },
  };
}
