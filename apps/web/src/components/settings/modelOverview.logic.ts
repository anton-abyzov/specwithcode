import type { ModelSelection, ModelTrack, ServerProvider } from "@specweave-studio/contracts";
import {
  describeTrack,
  sourceStatus,
  type SourceState,
} from "@specweave-studio/shared/modelTrackRules";
import { providerUsedPercent } from "@specweave-studio/shared/providerFallback";
import {
  providerBillsPerToken,
  providerUsageReading,
  type ProviderUsageReading,
} from "@specweave-studio/shared/providerUsageReading";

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
  /**
   * "ready" is an installed, ready agent that cannot prove its sign-in (ACP
   * agents signed in outside the app); "unknown" is one not ready yet.
   */
  readonly signIn: "signed-in" | "sign-in" | "not-installed" | "off" | "ready" | "unknown";
  /** The account-wide reading the card words, the same one Tracks reads. */
  readonly reading: ProviderUsageReading;
  /** Billed per token (a balance always is): marked on the card in every reading kind. */
  readonly perToken: boolean;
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
    const reading = providerUsageReading(provider, nowMs);
    // A usage read with windows means the account answered: it is signed in.
    const accountRead = reading.kind === "room" || reading.kind === "spent";
    const signIn: OverviewProvider["signIn"] = !provider.enabled
      ? "off"
      : state === "not-installed"
        ? "not-installed"
        : provider.auth.status === "unauthenticated"
          ? "sign-in"
          : provider.auth.status === "authenticated"
            ? "signed-in"
            : provider.installed && provider.status === "ready"
              ? accountRead
                ? "signed-in"
                : "ready"
              : "unknown";
    const perToken = reading.kind === "balance" || providerBillsPerToken(provider);
    return { provider, signIn, reading, perToken };
  });
}
