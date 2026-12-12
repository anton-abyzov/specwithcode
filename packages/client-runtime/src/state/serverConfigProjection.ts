import {
  gitHubCopilotIconUrlForInstanceConfig,
  type ServerConfig,
  type ServerConfigStreamEvent,
} from "@specweave-studio/contracts";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

export interface ServerConfigProjection {
  readonly config: ServerConfig;
  readonly latestEvent: ServerConfigStreamEvent;
  readonly source: "cache" | "live";
}

/**
 * Cached config keeps the provider and model catalog available across reconnects.
 * Published themes and usage-limit sources are current machine state, so a
 * cache could restore a set the machine no longer reports. Replay sends both
 * as separate events.
 */
export function withoutEnvironmentThemes(config: ServerConfig): ServerConfig {
  if (config.environmentThemes === undefined && config.usageLimitSources === undefined) {
    return config;
  }
  const { environmentThemes: _themes, usageLimitSources: _sources, ...rest } = config;
  return rest;
}

/**
 * Strips live-only fields before persisting a server config to the local cache.
 * Workspace snapshots are refreshed on demand per cwd and dominate cached size
 * on busy hosts while `provider.skills` and `provider.slashCommands` stay intact.
 */
export function stripServerConfigForCache(config: ServerConfig): ServerConfig {
  const base = withoutEnvironmentThemes(config);
  if (!base.providers?.some((provider) => provider.workspaceSnapshots !== undefined)) {
    return base;
  }
  return {
    ...base,
    providers: base.providers.map((provider) => {
      if (provider.workspaceSnapshots === undefined) return provider;
      const { workspaceSnapshots: _workspaceSnapshots, ...rest } = provider;
      return rest;
    }),
  };
}

/**
 * Copilot is named by its configured identity, not by whatever icon a snapshot
 * carries: a server from before local-install branding, or a cached snapshot,
 * omits the icon and every surface would fall back to the generic ACP mark.
 */
export function withCopilotProviderIcons(config: ServerConfig): ServerConfig {
  const instances = config.settings?.providerInstances;
  if (!instances || !config.providers) return config;
  let changed = false;
  const providers = config.providers.map((provider) => {
    if (provider.driver !== "acpRegistry" || !Object.hasOwn(instances, provider.instanceId)) {
      return provider;
    }
    const iconUrl = gitHubCopilotIconUrlForInstanceConfig(instances[provider.instanceId]?.config);
    if (iconUrl === null || provider.iconUrl === iconUrl) return provider;
    changed = true;
    return { ...provider, iconUrl };
  });
  return changed ? { ...config, providers } : config;
}

// Each status frame decodes a fresh catalog even when only a quota or
// timestamp changed. A UI callback retaining a prior frame should not keep
// another copy of every workspace's skills. Compare only with the last frame
// for this machine, without a global cache or serialized copies.
function reuseCatalogs(
  previous: ServerConfig["providers"],
  incoming: ServerConfig["providers"],
): ServerConfig["providers"] {
  if (!previous?.length || previous === incoming) return incoming;
  const byId = new Map(previous.map((provider) => [provider.instanceId, provider]));
  return incoming.map((provider) => {
    const prior = byId.get(provider.instanceId);
    if (!prior || prior.driver !== provider.driver || prior === provider) return provider;
    const { workspaceSnapshots, skills, slashCommands, models } = provider;
    const workspaces = new Map(prior.workspaceSnapshots?.map((entry) => [entry.cwd, entry]));
    return {
      ...provider,
      ...(skills && Equal.equals(skills, prior.skills) ? { skills: prior.skills } : {}),
      ...(models && Equal.equals(models, prior.models) ? { models: prior.models } : {}),
      ...(slashCommands && Equal.equals(slashCommands, prior.slashCommands)
        ? { slashCommands: prior.slashCommands }
        : {}),
      ...(workspaceSnapshots === undefined
        ? {}
        : {
            workspaceSnapshots: workspaceSnapshots.map((entry) => {
              const old = workspaces.get(entry.cwd);
              if (!old || old === entry) return entry;
              return {
                ...entry,
                skills: Equal.equals(entry.skills, old.skills) ? old.skills : entry.skills,
                slashCommands: Equal.equals(entry.slashCommands, old.slashCommands)
                  ? old.slashCommands
                  : entry.slashCommands,
              };
            }),
          }),
    };
  });
}

export function applyServerConfigProjection(
  current: Option.Option<ServerConfigProjection>,
  event: ServerConfigStreamEvent,
): Option.Option<ServerConfigProjection> {
  return Option.map(applyServerConfigEvent(current, event), (projection) => {
    const config = withCopilotProviderIcons(projection.config);
    return config === projection.config ? projection : { ...projection, config };
  });
}

/**
 * The storage status to keep when a snapshot arrives without one. A server
 * that just restarted sends its first snapshot before its first disk check,
 * and a full disk is exactly when it restarts, so the last status stays until
 * the same build reports a new one. A different build may predate the field
 * and never report one, so its snapshot clears the status.
 */
function carriedStorageStatus(
  current: Option.Option<ServerConfigProjection>,
  next: ServerConfig,
): ServerConfig["storage"] {
  if (Option.isNone(current)) return undefined;
  const previous = current.value.config;
  return previous.environment.environmentId === next.environment.environmentId &&
    previous.environment.serverVersion === next.environment.serverVersion
    ? previous.storage
    : undefined;
}

function applyServerConfigEvent(
  current: Option.Option<ServerConfigProjection>,
  event: ServerConfigStreamEvent,
): Option.Option<ServerConfigProjection> {
  switch (event.type) {
    case "snapshot": {
      // Wire snapshots never contain published themes. Keep the previous set
      // until a capable server sends its authoritative theme event. A legacy
      // server cannot send a later removal, so a downgrade must clear the set.
      const capabilities = event.config.environment.capabilities;
      const carriedThemes =
        capabilities.environmentThemes === true && Option.isSome(current)
          ? current.value.config.environmentThemes
          : undefined;
      const carriedSources =
        capabilities.usageLimitSources === true && Option.isSome(current)
          ? current.value.config.usageLimitSources
          : undefined;
      const carriedStorage =
        event.config.storage === undefined
          ? carriedStorageStatus(current, event.config)
          : undefined;
      return Option.some({
        config: {
          ...event.config,
          ...(carriedThemes === undefined ? {} : { environmentThemes: carriedThemes }),
          ...(carriedSources === undefined ? {} : { usageLimitSources: carriedSources }),
          ...(carriedStorage === undefined ? {} : { storage: carriedStorage }),
        },
        latestEvent: event,
        source: "live" as const,
      });
    }
    case "keybindingsUpdated":
      return Option.map(current, (projection) => ({
        config: {
          ...projection.config,
          keybindings: event.payload.keybindings,
          issues: event.payload.issues,
        },
        latestEvent: event,
        source: "live",
      }));
    case "providerStatuses":
      return Option.map(current, (projection) => {
        const { teamRules: _previous, ...config } = projection.config;
        return {
          config: {
            ...config,
            providers: reuseCatalogs(config.providers, event.payload.providers),
            ...(event.payload.teamRules === undefined
              ? {}
              : { teamRules: event.payload.teamRules }),
          },
          latestEvent: event,
          source: "live",
        };
      });
    case "settingsUpdated":
      return Option.map(current, (projection) => ({
        config: {
          ...projection.config,
          settings: event.payload.settings,
        },
        latestEvent: event,
        source: "live",
      }));
    case "environmentThemesUpdated":
      return Option.map(current, (projection) => ({
        config: {
          ...projection.config,
          environmentThemes: event.payload.themes.length > 0 ? event.payload.themes : undefined,
        },
        latestEvent: event,
        source: "live",
      }));
    case "usageLimitSourcesUpdated":
      return Option.map(current, (projection) => ({
        config: {
          ...projection.config,
          usageLimitSources: event.payload.sources.length > 0 ? event.payload.sources : undefined,
        },
        latestEvent: event,
        source: "live",
      }));
  }
}

const SERVER_CONFIG_CHANGES_BUFFER_CAPACITY = 2;

export interface BoundedServerConfigChannel {
  readonly publish: (projection: ServerConfigProjection) => Effect.Effect<void>;
  readonly changes: Stream.Stream<ServerConfigProjection>;
}

/** Bounded sliding channel for server config projections (avoids SubscriptionRef's unbounded PubSub). */
export const makeBoundedServerConfigChannel = (
  initial: Option.Option<ServerConfigProjection>,
  capacity = SERVER_CONFIG_CHANGES_BUFFER_CAPACITY,
) =>
  Effect.gen(function* () {
    const latest = yield* Ref.make({ revision: 0, value: initial });
    const updates = yield* PubSub.sliding<readonly [number, ServerConfigProjection]>(capacity);
    const publish = (projection: ServerConfigProjection) =>
      Ref.modify(latest, (current) => [
        current.revision + 1,
        { revision: current.revision + 1, value: Option.some(projection) },
      ]).pipe(
        Effect.flatMap((revision) => PubSub.publish(updates, [revision, projection] as const)),
        Effect.asVoid,
      );
    const changes: Stream.Stream<ServerConfigProjection> = Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(updates);
        const snapshot = yield* Ref.get(latest);
        const live = Stream.fromSubscription(subscription).pipe(
          Stream.filter(([revision]) => revision > snapshot.revision),
          Stream.map(([, projection]) => projection),
        );
        return Option.isSome(snapshot.value)
          ? Stream.concat(Stream.succeed(snapshot.value.value), live)
          : live;
      }),
    );
    return { publish, changes } satisfies BoundedServerConfigChannel;
  });
