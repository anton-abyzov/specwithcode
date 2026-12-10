import type { OrchestrationV2ThreadOrigin } from "./orchestrationV2.ts";

/** The app that sends fleet work between machines, as a new thread origin records it. */
export const FLEET_ORIGIN_APP_LABEL = "Persi";

/**
 * What fleet origins recorded before the app was called Persi. Older threads
 * keep these values, and a machine that has not updated yet still sends them.
 */
export const LEGACY_FLEET_ORIGIN_APP_LABELS: ReadonlyArray<string> = ["SpecWithCode"]; // persi-rename-keep

/**
 * Read-only display alias for a thread origin's label: a fleet origin that
 * names the app by its former name shows as Persi. Stored labels keep their
 * original values, and an outside MCP client's own name is never changed.
 */
export function threadOriginDisplayLabel(
  origin: Pick<OrchestrationV2ThreadOrigin, "kind" | "label">,
): string {
  return origin.kind === "fleet_machine" && LEGACY_FLEET_ORIGIN_APP_LABELS.includes(origin.label)
    ? FLEET_ORIGIN_APP_LABEL
    : origin.label;
}
