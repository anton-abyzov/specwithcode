import type { ProviderAccountRefusal } from "@specweave-studio/contracts";

/**
 * Google closed Gemini CLI to personal accounts (free Code Assist for
 * individuals, Google AI Pro and Ultra) on June 18, 2026. Google's sign-in
 * page still says "Authentication successful", then every session fails with
 * "This client is no longer supported for Gemini Code Assist for individuals.
 * ... migrate to the Antigravity suite of products". Signing in again cannot
 * help, so the app names the refusal instead of "not signed in".
 */
const PERSONAL_ACCOUNT_UNSUPPORTED = [
  /no longer supported for Gemini Code Assist for individuals/iu,
  /migrate to the Antigravity suite/iu,
];
// Google's structured code alone is generic; it counts only beside Gemini's own names.
const UNSUPPORTED_CLIENT = /\bUNSUPPORTED_CLIENT\b/u;
const GEMINI_CONTEXT = /\b(?:Gemini|Code Assist|cloudcode-pa)\b/iu;

/**
 * Google refused the Google Cloud project a request was billed to:
 * "Permission denied: Consumer 'projects/123456789012' has been suspended."
 * (m3 and M5, December 8, 2026). Where that project came from is not in the
 * error, so the message never guesses; it names the ways out.
 */
const PROJECT_SUSPENDED = /\bConsumer\s+['"]?projects\/([\w-]+)['"]?\s+has been suspended/iu;
const CONSUMER_SUSPENDED = /\bCONSUMER_SUSPENDED\b/u;

/** "123…012" from "123456789012"; short ids keep only their first character. */
export function maskProjectId(value: string): string {
  const id = value.trim();
  return id.length >= 8 ? `${id.slice(0, 3)}…${id.slice(-3)}` : `${id.slice(0, 1)}…`;
}

/** The masked project id of a suspended-consumer refusal, if the text names one. */
export function suspendedProjectInText(text: string | undefined): string | undefined {
  const id = text === undefined ? undefined : PROJECT_SUSPENDED.exec(text.slice(0, 8_192))?.[1];
  return id === undefined ? undefined : maskProjectId(id);
}

export const PERSONAL_ACCOUNT_UNSUPPORTED_MESSAGE =
  "Google accepted the sign-in, but no longer serves Gemini CLI on personal Google accounts (free, Google AI Pro or Ultra). Sign in with a Gemini API key, Vertex AI, or a Gemini Code Assist Standard or Enterprise licence.";

export function providerAccountRefusalInText(
  text: string | undefined,
  agentId?: string,
): ProviderAccountRefusal | undefined {
  if (text === undefined || text.length === 0) return undefined;
  const sample = text.slice(0, 8_192);
  if (PROJECT_SUSPENDED.test(sample) || CONSUMER_SUSPENDED.test(sample)) return "project_suspended";
  return PERSONAL_ACCOUNT_UNSUPPORTED.some((pattern) => pattern.test(sample)) ||
    (UNSUPPORTED_CLIENT.test(sample) && (agentId === "gemini" || GEMINI_CONTEXT.test(sample)))
    ? "personal_account_unsupported"
    : undefined;
}

const TEXT_FIELDS = ["errorMessage", "message", "detail", "reason"] as const;

/** Looks through an error, its ACP `data` and its causes; never returns the text itself. */
export function providerAccountRefusal(
  cause: unknown,
  agentId?: string,
): ProviderAccountRefusal | undefined {
  try {
    return findRefusal(cause, agentId);
  } catch {
    // An accessor that throws hides nothing worth failing for.
    return undefined;
  }
}

function findRefusal(cause: unknown, agentId?: string): ProviderAccountRefusal | undefined {
  const seen = new Set<unknown>();
  let current: unknown = cause;
  for (let depth = 0; depth < 8 && current !== undefined && current !== null; depth += 1) {
    if (seen.has(current)) return undefined;
    seen.add(current);
    if (typeof current === "string") return providerAccountRefusalInText(current, agentId);
    if (typeof current !== "object") return undefined;
    const record = current as Record<string, unknown>;
    for (const field of TEXT_FIELDS) {
      const value = record[field];
      if (typeof value === "string") {
        const found = providerAccountRefusalInText(value, agentId);
        if (found !== undefined) return found;
      }
    }
    const data = record.data;
    // The registry identity supplies context when the agent omits its name.
    // Other agents also use UNSUPPORTED_CLIENT for unrelated conditions.
    if (agentId === "gemini" && record.code === "UNSUPPORTED_CLIENT")
      return "personal_account_unsupported";
    if (data !== undefined && data !== null) {
      // The code may sit in `data` while Gemini's name is in the message.
      const own = TEXT_FIELDS.map((field) => record[field])
        .filter((value): value is string => typeof value === "string")
        .join("\n");
      const detail = typeof data === "string" ? data : safeJson(data);
      const found = providerAccountRefusalInText(`${own}\n${detail ?? ""}`, agentId);
      if (found !== undefined) return found;
    }
    current = record.cause;
  }
  return undefined;
}

/** The masked suspended project an error names, looked for the same way as the refusal. */
export function suspendedProject(cause: unknown): string | undefined {
  try {
    const seen = new Set<unknown>();
    let current: unknown = cause;
    for (let depth = 0; depth < 8 && current !== undefined && current !== null; depth += 1) {
      if (seen.has(current)) return undefined;
      seen.add(current);
      if (typeof current === "string") return suspendedProjectInText(current);
      if (typeof current !== "object") return undefined;
      const record = current as Record<string, unknown>;
      for (const field of [...TEXT_FIELDS, "data"] as const) {
        const value = record[field];
        const text =
          typeof value === "string" ? value : value == null ? undefined : safeJson(value);
        const found = suspendedProjectInText(text);
        if (found !== undefined) return found;
      }
      current = record.cause;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/** One plain sentence with the ways out; `cause` lets a suspended project be named, masked. */
export function providerAccountRefusalMessage(
  refusal: ProviderAccountRefusal,
  cause?: unknown,
): string {
  switch (refusal) {
    case "personal_account_unsupported":
      return PERSONAL_ACCOUNT_UNSUPPORTED_MESSAGE;
    case "project_suspended": {
      const project = cause === undefined ? undefined : suspendedProject(cause);
      return `Google Cloud refused the project these requests are billed to${project ? ` (projects/${project})` : ""}: it is suspended. Pick another Vertex AI project in Settings > Providers > Gemini CLI, sign out, or sign in with another method.`;
    }
  }
}

function safeJson(value: unknown): string | undefined {
  try {
    return JSON.stringify(value)?.slice(0, 8_192);
  } catch {
    return undefined;
  }
}
