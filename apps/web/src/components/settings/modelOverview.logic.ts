import type { ModelSelection, ModelTrack, ServerProvider } from "@specweave-studio/contracts";
import {
  describeTrack,
  sourceStatus,
  type SourceState,
} from "@specweave-studio/shared/modelTrackRules";
import { providerUsedPercent } from "@specweave-studio/shared/providerFallback";

/**
 * What the Models overview shows (1709): each track's models in order with
 * the source each would run on and that source's room, and each provider's
 * sign-in and room. It only reads; Tracks and Providers edit.
 */
export interface OverviewTrackRow {
  readonly key: string;
  readonly name: string;
  readonly source: ServerProvider | null;
  /** "missing" when nothing on this machine lists the model. */
  readonly state: SourceState | "missing";
  readonly usedPercent: number | null;
}

export interface OverviewProvider {
  readonly provider: ServerProvider;
  readonly signIn: "signed-in" | "sign-in" | "not-installed" | "off" | "unknown";
  readonly usedPercent: number | null;
}

export const OVERVIEW_TRACKS: readonly ModelTrack[] = ["daily", "complex", "review"];

export function overviewTrackRows(input: {
  readonly track: ModelTrack;
  readonly saved: ReadonlyArray<ModelSelection>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly sourceOrder?: ReadonlyArray<ServerProvider["instanceId"]> | null | undefined;
  readonly nowMs: number;
}): OverviewTrackRow[] {
  return describeTrack(input).map((row, index) => {
    // The source the app would start on: the first it may use by itself.
    const source = row.sources.find((candidate) => candidate.used) ?? row.sources[0] ?? null;
    return {
      key: `${index}:${row.model}:${source?.provider.instanceId ?? ""}`,
      name: row.name,
      source: source?.provider ?? null,
      state: source ? source.status.state : "missing",
      usedPercent: source ? providerUsedPercent(source.provider, input.nowMs, source.slug) : null,
    };
  });
}

export function overviewProviders(
  providers: ReadonlyArray<ServerProvider>,
  nowMs: number,
): OverviewProvider[] {
  return providers.map((provider) => {
    const state = sourceStatus(provider, nowMs).state;
    const signIn: OverviewProvider["signIn"] = !provider.enabled
      ? "off"
      : state === "not-installed"
        ? "not-installed"
        : provider.auth.status === "unauthenticated"
          ? "sign-in"
          : provider.auth.status === "authenticated"
            ? "signed-in"
            : "unknown";
    return { provider, signIn, usedPercent: providerUsedPercent(provider, nowMs) };
  });
}
