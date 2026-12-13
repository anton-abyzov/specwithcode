import { teamRulesDriverRefusal } from "@specweave-studio/shared/teamRules";
import { currentTeamRules } from "../../teamRules/TeamRules.ts";
import {
  AcpRegistryOperationError,
  AcpRegistryOperationErrorReason,
  TrimmedNonEmptyString,
  type AcpRegistryManagedBinaryUninstallInput,
  type AcpRegistryManagedBinaryUninstallResult,
  type AcpRegistryPrepareInput,
  type AcpRegistryPrepareResult,
  type AcpRegistrySearchInput,
  type AcpRegistrySearchResult,
  type AcpRegistryDistribution as AcpRegistryDistributionKind,
  type AcpRegistryDistributionPreference,
  type AcpRegistrySettings,
} from "@specweave-studio/contracts";
import {
  HostProcessArchitecture,
  HostProcessEnvironment,
  HostProcessPlatform,
} from "@specweave-studio/shared/hostProcess";
import {
  mergePathEntries,
  resolveSpawnCommand,
  SpawnExecutableResolution,
} from "@specweave-studio/shared/shell";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { sha256 } from "@noble/hashes/sha2";
import { compareSemverVersions } from "@specweave-studio/shared/semver";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { nodePath } from "../../nodePath.ts";
import { collectUint8StreamText } from "../../stream/collectUint8StreamText.ts";
import * as ServerSettings from "../../serverSettings.ts";
import type { AcpSpawnInput } from "./AcpSessionRuntime.ts";
import { requiresExplicitAcpPreparation } from "./AcpExplicitPreparation.ts";
import {
  acpRegistryInstallEnvironment,
  acpRegistryLaunchArgs,
  PUBLIC_NPM_REGISTRY,
  shouldRetryOnPublicNpmRegistry,
} from "./AcpRegistryLaunchPolicy.ts";

const ACP_REGISTRY_URL = "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";

const MAX_REGISTRY_BYTES = 1024 * 1024;
const MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024;
const MAX_PACKAGE_MANIFEST_BYTES = 1024 * 1024;
const MAX_SEARCH_RESULTS = 20;
const REGISTRY_REQUEST_TIMEOUT = "30 seconds";
const ARCHIVE_REQUEST_TIMEOUT = "20 minutes";
const PACKAGE_INSTALL_TIMEOUT = "20 minutes";
const PACKAGE_QUERY_TIMEOUT = "30 seconds";

const BoundedAgentId = Schema.String.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[a-z0-9][a-z0-9._-]*$/u),
);
const BoundedName = TrimmedNonEmptyString.check(Schema.isMaxLength(160));
// Versions become install directory names, so "." and ".." must not decode.
const BoundedVersion = TrimmedNonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._+-]*$/u),
);
const BoundedDescription = Schema.String.check(Schema.isMaxLength(1_024));
const BoundedMetadata = Schema.String.check(Schema.isMaxLength(256));
const BoundedArgument = Schema.String.check(Schema.isMaxLength(1_024));
const PackageCommandName = Schema.String.check(
  Schema.isMaxLength(128),
  Schema.isPattern(/^[a-z0-9][a-z0-9._-]*$/iu),
);
const isPackageCommandName = Schema.is(PackageCommandName);
const EXACT_RUNNER_VERSION = "v?[0-9]+\\.[0-9]+\\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?";
const EXACT_NPX_PACKAGE = new RegExp(
  `^(?:@[^/@\\s]+/[^@\\s]+|[a-z0-9][a-z0-9._-]*)@${EXACT_RUNNER_VERSION}$`,
  "iu",
);
const EXACT_UVX_PACKAGE = new RegExp(`^[a-z0-9][a-z0-9._-]*(?:@|==)${EXACT_RUNNER_VERSION}$`, "iu");
const NpxPackage = Schema.String.check(
  Schema.isMaxLength(256),
  Schema.makeFilter(
    (value) =>
      EXACT_NPX_PACKAGE.test(value) || "ACP Registry npx packages must include an exact version.",
  ),
);
const UvxPackage = Schema.String.check(
  Schema.isMaxLength(256),
  Schema.makeFilter(
    (value) =>
      EXACT_UVX_PACKAGE.test(value) || "ACP Registry uvx packages must include an exact version.",
  ),
);
const HttpsUrl = Schema.String.check(
  Schema.isMaxLength(2_048),
  Schema.makeFilter((value) => {
    try {
      const url = new URL(value);
      return (
        (url.protocol === "https:" && url.username.length === 0 && url.password.length === 0) ||
        "ACP Registry URLs must use HTTPS without embedded credentials."
      );
    } catch {
      return "ACP Registry URLs must be valid absolute URLs.";
    }
  }),
);

const AcpRegistryPackageDistributionFields = {
  args: Schema.optionalKey(Schema.Array(BoundedArgument).check(Schema.isMaxLength(64))),
  env: Schema.optionalKey(Schema.Record(BoundedMetadata, BoundedArgument)),
} as const;
const AcpRegistryNpxDistribution = Schema.Struct({
  package: NpxPackage,
  ...AcpRegistryPackageDistributionFields,
});
const AcpRegistryUvxDistribution = Schema.Struct({
  package: UvxPackage,
  ...AcpRegistryPackageDistributionFields,
});

const AcpRegistryBinaryTarget = Schema.Struct({
  archive: HttpsUrl,
  cmd: BoundedArgument,
  sha256: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/iu))),
  args: Schema.optionalKey(Schema.Array(BoundedArgument).check(Schema.isMaxLength(64))),
  env: Schema.optionalKey(Schema.Record(BoundedMetadata, BoundedArgument)),
});

const AcpRegistryAgent = Schema.Struct({
  id: BoundedAgentId,
  name: BoundedName,
  version: BoundedVersion,
  description: BoundedDescription,
  authors: Schema.optionalKey(Schema.Array(BoundedMetadata).check(Schema.isMaxLength(16))),
  license: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(128))),
  website: Schema.optionalKey(HttpsUrl),
  repository: Schema.optionalKey(HttpsUrl),
  icon: Schema.optionalKey(HttpsUrl),
  distribution: Schema.Struct({
    binary: Schema.optionalKey(Schema.Record(Schema.String, AcpRegistryBinaryTarget)),
    npx: Schema.optionalKey(AcpRegistryNpxDistribution),
    uvx: Schema.optionalKey(AcpRegistryUvxDistribution),
  }),
});
export type AcpRegistryAgent = typeof AcpRegistryAgent.Type;

const NpmPackageManifest = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  bin: Schema.Union([BoundedArgument, Schema.Record(PackageCommandName, BoundedArgument)]),
});

const AcpRegistryPackageInstallReceipt = Schema.Struct({
  agentId: BoundedAgentId,
  agentVersion: BoundedVersion,
  distribution: Schema.Literals(["npx", "uvx"]),
  packageSpec: Schema.String,
  managerPath: Schema.String,
  binDirectory: Schema.String,
  executablePath: Schema.String,
  packageRoot: Schema.optional(Schema.String),
  packageVersion: Schema.optional(Schema.String),
});
type AcpRegistryPackageInstallReceipt = typeof AcpRegistryPackageInstallReceipt.Type;

const AcpRegistryIndexEnvelope = Schema.Struct({
  version: BoundedVersion,
  agents: Schema.Array(Schema.Unknown).check(Schema.isMaxLength(512)),
});
export interface AcpRegistryIndex {
  readonly version: string;
  readonly agents: ReadonlyArray<AcpRegistryAgent>;
}

const decodeRegistryIndexEnvelope = Schema.decodeUnknownEffect(AcpRegistryIndexEnvelope);
const decodeRegistryAgent = Schema.decodeUnknownOption(AcpRegistryAgent);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const decodeNpmPackageManifest = Schema.decodeUnknownEffect(
  Schema.fromJsonString(NpmPackageManifest),
);
const decodePackageInstallReceipt = Schema.decodeUnknownOption(
  Schema.fromJsonString(AcpRegistryPackageInstallReceipt),
);
const encodePackageInstallReceipt = Schema.encodeSync(
  Schema.fromJsonString(AcpRegistryPackageInstallReceipt),
);

/**
 * Whether a `path.relative` result leaves its base folder. Only `..` itself
 * or a leading `../` climbs out; a name such as `..agent` stays inside.
 */
const leavesFolder = (path: Path.Path, relative: string): boolean =>
  relative === ".." ||
  relative.startsWith(`..${path.sep}`) ||
  relative.startsWith("../") ||
  path.isAbsolute(relative);

/**
 * The environment npm installs a managed package with. On Windows names are
 * case-insensitive, so an inherited `NPM_CONFIG_PREFIX` in any spelling would
 * win over ours and install outside the managed folder; drop every spelling.
 */
export function managedNpmInstallEnvironment(
  environment: NodeJS.ProcessEnv,
  packageRoot: string,
  platform: NodeJS.Platform,
): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv =
    platform === "win32"
      ? Object.fromEntries(
          Object.entries(environment).filter(
            ([name]) => name.toLowerCase() !== "npm_config_prefix",
          ),
        )
      : { ...environment };
  next.npm_config_prefix = packageRoot;
  return next;
}

/**
 * Receipts store absolute paths. When the data folder is renamed, or replaced
 * by a symlink to a new name (~/.specweave-studio to ~/.specwithcode), the
 * stored paths no longer equal the current tools folder although the install
 * is still in place. Move the paths onto the current install root when the
 * stored bin folder ends with the same `<tools>/<agent>/<version>/<npm|python>`
 * layout, or resolves to the same real folder, and the executable exists at
 * the moved path. Every moved path is built from the current install root, so
 * a receipt can never point outside the managed tools folder. Anything else is
 * returned unchanged for the normal checks to reject.
 */
const rebasePackageReceiptPaths = (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly receipt: AcpRegistryPackageInstallReceipt;
  readonly toolsDir: string;
  readonly installRoot: string;
  readonly binDirectory: string;
}): Effect.Effect<AcpRegistryPackageInstallReceipt> =>
  Effect.gen(function* () {
    const { fileSystem, path, receipt, installRoot, binDirectory } = input;
    if (receipt.binDirectory === binDirectory) return receipt;
    const suffix = path.relative(path.dirname(input.toolsDir), binDirectory);
    const sameLayout =
      suffix !== "" &&
      !leavesFolder(path, suffix) &&
      receipt.binDirectory.endsWith(`${path.sep}${suffix}`);
    if (!sameLayout) {
      const [stored, current] = yield* Effect.all([
        fileSystem.realPath(receipt.binDirectory).pipe(Effect.option),
        fileSystem.realPath(binDirectory).pipe(Effect.option),
      ]);
      if (Option.isNone(stored) || Option.isNone(current) || stored.value !== current.value) {
        return receipt;
      }
    }
    const oldRoot = path.resolve(receipt.binDirectory, path.relative(binDirectory, installRoot));
    const rebase = (stored: string) => {
      const relative = path.relative(oldRoot, stored);
      return leavesFolder(path, relative) ? stored : path.join(installRoot, relative);
    };
    const executablePath = rebase(receipt.executablePath);
    if (path.dirname(executablePath) !== binDirectory) return receipt;
    const executableExists = yield* fileSystem
      .exists(executablePath)
      .pipe(Effect.orElseSucceed(() => false));
    if (!executableExists) return receipt;
    return {
      ...receipt,
      binDirectory,
      executablePath,
      ...(receipt.packageRoot !== undefined ? { packageRoot: rebase(receipt.packageRoot) } : {}),
    };
  });
const decodeHttpsUrl = Schema.decodeUnknownEffect(HttpsUrl);
const decodeBoundedAgentId = Schema.decodeUnknownEffect(BoundedAgentId);

export const AcpRegistryErrorReason = AcpRegistryOperationErrorReason;
export type AcpRegistryErrorReason = typeof AcpRegistryErrorReason.Type;

export class AcpRegistryError extends Schema.TaggedError<AcpRegistryError>()("AcpRegistryError", {
  reason: AcpRegistryErrorReason,
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}

export function toAcpRegistryOperationError(error: AcpRegistryError): AcpRegistryOperationError {
  return new AcpRegistryOperationError({
    reason: error.reason,
    message: error.detail,
    cause: error,
  });
}

const isAcpRegistryError = Schema.is(AcpRegistryError);

export type AcpRegistryPlatformTarget =
  | "darwin-aarch64"
  | "darwin-x86_64"
  | "linux-aarch64"
  | "linux-x86_64"
  | "windows-aarch64"
  | "windows-x86_64";

export function resolveAcpRegistryPlatformTarget(
  platform: NodeJS.Platform,
  architecture: NodeJS.Architecture,
): AcpRegistryPlatformTarget | undefined {
  const os =
    platform === "darwin"
      ? "darwin"
      : platform === "linux"
        ? "linux"
        : platform === "win32"
          ? "windows"
          : undefined;
  const arch = architecture === "arm64" ? "aarch64" : architecture === "x64" ? "x86_64" : undefined;
  return os && arch ? (`${os}-${arch}` as AcpRegistryPlatformTarget) : undefined;
}

interface ExactPackageSpec {
  readonly name: string;
  readonly version: string;
}

function parseNpxPackageSpec(packageSpec: string): ExactPackageSpec {
  const separator = packageSpec.lastIndexOf("@");
  return {
    name: packageSpec.slice(0, separator),
    version: packageSpec.slice(separator + 1).replace(/^v/iu, ""),
  };
}

function parseUvxPackageSpec(packageSpec: string): ExactPackageSpec {
  const equalsSeparator = packageSpec.lastIndexOf("==");
  const separator = equalsSeparator >= 0 ? equalsSeparator : packageSpec.lastIndexOf("@");
  const separatorLength = equalsSeparator >= 0 ? 2 : 1;
  return {
    name: packageSpec.slice(0, separator),
    version: packageSpec.slice(separator + separatorLength).replace(/^v/iu, ""),
  };
}

function packageManagerFor(distribution: AcpRegistryDistributionKind): "npm" | "uv" | undefined {
  return distribution === "npx" ? "npm" : distribution === "uvx" ? "uv" : undefined;
}

function packageCommandCandidates(
  agent: AcpRegistryAgent,
  packageName: string,
): ReadonlyArray<string> {
  const unscopedPackageName = packageName.split("/").pop() ?? packageName;
  return Array.from(
    new Set(
      [agent.id, unscopedPackageName, unscopedPackageName.replace(/-acp$/u, "")].filter(
        isPackageCommandName,
      ),
    ),
  );
}

function readEnvironmentPath(
  environment: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
): string | undefined {
  if (platform !== "win32") return environment.PATH;
  return (
    environment.PATH ??
    Object.entries(environment).find(([key]) => key.toLowerCase() === "path")?.[1]
  );
}

function withPreferredPath(
  environment: NodeJS.ProcessEnv,
  directory: string,
  platform: NodeJS.Platform,
): NodeJS.ProcessEnv {
  return {
    ...environment,
    PATH: mergePathEntries(directory, readEnvironmentPath(environment, platform), platform),
  };
}

/**
 * Directories exposing installed ACP Registry commands. The integrated
 * terminal appends them to PATH so managed package commands and
 * managed binary agents are both available by name. Best effort: unreadable
 * directories resolve to no entries.
 */
export const acpRegistryManagedBinaryDirectories = (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
  readonly cacheDir: string;
  readonly toolsDir: string;
  readonly platform: NodeJS.Platform;
  readonly architecture: NodeJS.Architecture;
}): Effect.Effect<ReadonlyArray<string>> =>
  Effect.gen(function* () {
    const target = resolveAcpRegistryPlatformTarget(input.platform, input.architecture);
    const registryDirectory = input.path.join(input.cacheDir, "acp-registry");
    const installsDirectory = input.toolsDir;
    const packageReceiptsDirectory = input.path.join(registryDirectory, "package-installs");
    const listDirectories = (directory: string) =>
      input.fileSystem.readDirectory(directory).pipe(Effect.orElseSucceed((): Array<string> => []));
    const directories: Array<string> = [];

    for (const receiptFile of (yield* listDirectories(packageReceiptsDirectory)).toSorted()) {
      const stored = yield* input.fileSystem
        .readFileString(input.path.join(packageReceiptsDirectory, receiptFile))
        .pipe(
          Effect.map(decodePackageInstallReceipt),
          Effect.orElseSucceed(() => Option.none()),
        );
      if (Option.isNone(stored)) continue;
      const installRoot = input.path.join(
        installsDirectory,
        stored.value.agentId,
        encodeURIComponent(stored.value.agentVersion),
        stored.value.distribution === "npx" ? "npm" : "python",
      );
      const expectedBinDirectory =
        stored.value.distribution === "npx" && input.platform === "win32"
          ? installRoot
          : input.path.join(installRoot, "bin");
      // A renamed or symlinked data folder keeps the install in place; list
      // it under the current tools folder rather than dropping it.
      const receipt = yield* rebasePackageReceiptPaths({
        fileSystem: input.fileSystem,
        path: input.path,
        receipt: stored.value,
        toolsDir: installsDirectory,
        installRoot,
        binDirectory: expectedBinDirectory,
      });
      if (
        receipt.binDirectory === expectedBinDirectory &&
        input.path.dirname(receipt.executablePath) === receipt.binDirectory &&
        (yield* input.fileSystem
          .exists(receipt.executablePath)
          .pipe(Effect.orElseSucceed(() => false)))
      ) {
        directories.push(receipt.binDirectory);
      }
    }

    if (target === undefined) return Array.from(new Set(directories));
    const cachedAgents = yield* input.fileSystem
      .readFileString(input.path.join(registryDirectory, "registry.json"))
      .pipe(
        Effect.flatMap(decodeJson),
        Effect.flatMap(decodeRegistryIndexEnvelope),
        Effect.map((envelope) =>
          envelope.agents.flatMap((candidate) => {
            const decoded = decodeRegistryAgent(candidate);
            return Option.isSome(decoded) ? [decoded.value] : [];
          }),
        ),
        Effect.orElseSucceed((): ReadonlyArray<AcpRegistryAgent> => []),
      );
    const cachedAgentByInstall = new Map(
      // Install directories are named by the URI-encoded version.
      cachedAgents.map(
        (agent) => [`${agent.id}\0${encodeURIComponent(agent.version)}`, agent] as const,
      ),
    );
    for (const agent of (yield* listDirectories(installsDirectory)).toSorted()) {
      const versions = (yield* listDirectories(input.path.join(installsDirectory, agent))).toSorted(
        (left, right) => right.localeCompare(left, undefined, { numeric: true }),
      );
      for (const version of versions) {
        const installRoot = input.path.join(installsDirectory, agent, version, target);
        if (yield* input.fileSystem.exists(installRoot).pipe(Effect.orElseSucceed(() => false))) {
          const binaryTarget = cachedAgentByInstall.get(`${agent}\0${version}`)?.distribution
            .binary?.[target];
          const commandSegments =
            binaryTarget === undefined ? undefined : normalizeRegistryCommandPath(binaryTarget.cmd);
          const directory =
            commandSegments === undefined
              ? installRoot
              : input.path.join(installRoot, ...commandSegments.slice(0, -1));
          if (yield* input.fileSystem.exists(directory).pipe(Effect.orElseSucceed(() => false))) {
            directories.push(directory);
          }
        }
      }
    }
    return Array.from(new Set(directories));
  });

export interface ResolvedAcpRegistryDistribution {
  readonly kind: AcpRegistryDistributionKind;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
  readonly binaryTarget?: typeof AcpRegistryBinaryTarget.Type;
  readonly packageName?: string;
}

export function resolveAcpRegistryDistribution(input: {
  readonly agent: AcpRegistryAgent;
  readonly preference: AcpRegistryDistributionPreference;
  readonly platformTarget: AcpRegistryPlatformTarget | undefined;
}): ResolvedAcpRegistryDistribution | undefined {
  const { agent, platformTarget } = input;
  const binary = platformTarget ? agent.distribution.binary?.[platformTarget] : undefined;
  const candidates: ReadonlyArray<AcpRegistryDistributionKind> =
    input.preference === "auto" ? ["binary", "npx", "uvx"] : [input.preference];

  for (const kind of candidates) {
    if (kind === "binary" && binary) {
      return {
        kind,
        args: binary.args ?? [],
        env: binary.env ?? {},
        binaryTarget: binary,
      };
    }
    if (kind === "npx" && agent.distribution.npx) {
      return {
        kind,
        args: agent.distribution.npx.args ?? [],
        env: agent.distribution.npx.env ?? {},
        packageName: agent.distribution.npx.package,
      };
    }
    if (kind === "uvx" && agent.distribution.uvx) {
      return {
        kind,
        args: agent.distribution.uvx.args ?? [],
        env: agent.distribution.uvx.env ?? {},
        packageName: agent.distribution.uvx.package,
      };
    }
  }
  return undefined;
}

export interface ResolvedAcpRegistryAgent {
  readonly agent?: AcpRegistryAgent;
  readonly distribution: AcpRegistryDistributionKind | "local";
  readonly spawn: AcpSpawnInput;
}

export type AcpRegistryInspection =
  | { readonly status: "unconfigured" }
  | { readonly status: "not_found"; readonly agentId: string }
  | {
      readonly status: "unsupported";
      readonly agentId: string;
      readonly version: string;
    }
  | {
      readonly status: "missing_runner";
      readonly agentId: string;
      readonly version: string;
      readonly distribution: AcpRegistryDistributionKind;
      readonly runner: string;
    }
  | {
      readonly status: "missing_runner";
      readonly version: null;
      readonly distribution: "local";
    }
  | {
      readonly status: "unprepared";
      readonly agentId: string;
      readonly version: string;
      readonly distribution: AcpRegistryDistributionKind;
    }
  | {
      readonly status: "ready";
      readonly agentId: string;
      readonly version: string | null;
      readonly distribution: AcpRegistryDistributionKind | "local";
      readonly documentationUrl?: string;
      /** Set when the registry lists a version that is not prepared yet; `version` is the prepared one. */
      readonly availableVersion?: string;
      readonly agentName?: string;
    };

export class AcpRegistryCatalog extends Context.Service<
  AcpRegistryCatalog,
  {
    readonly search: (
      input: AcpRegistrySearchInput,
    ) => Effect.Effect<AcpRegistrySearchResult, AcpRegistryError>;
    readonly prepare: (
      input: AcpRegistryPrepareInput,
    ) => Effect.Effect<AcpRegistryPrepareResult, AcpRegistryError>;
    readonly inspect: (
      settings: AcpRegistrySettings,
      environment?: NodeJS.ProcessEnv,
      options?: { readonly refreshIfStale?: boolean },
    ) => Effect.Effect<AcpRegistryInspection, AcpRegistryError>;
    readonly resolve: (
      settings: AcpRegistrySettings,
      cwd: string,
      environment?: NodeJS.ProcessEnv,
    ) => Effect.Effect<ResolvedAcpRegistryAgent, AcpRegistryError>;
    readonly uninstallManagedBinary: (
      input: AcpRegistryManagedBinaryUninstallInput,
    ) => Effect.Effect<AcpRegistryManagedBinaryUninstallResult, AcpRegistryError>;
  }
>()("specweave-studio/provider/acp/AcpRegistrySupport/AcpRegistryCatalog") {
  static layer(options: AcpRegistryCatalogOptions) {
    return Layer.effect(AcpRegistryCatalog, makeAcpRegistryCatalog(options));
  }
}

export interface AcpRegistryCatalogOptions {
  readonly cacheDir: string;
  readonly toolsDir: string;
  readonly registryUrl?: string;
  readonly registryCacheTtlMs?: number;
}

const INSTALL_LOCK_RETRY_COUNT = 300;
const INSTALL_LOCK_RETRY_DELAY = "100 millis";
const INSTALL_LOCK_STALE_MS = 5 * 60 * 1_000;
const PREPARED_BINARY_RESERVATION_MS = 30 * 1_000;
/** How long a cached ACP Registry index is reused before refreshing from the CDN. */
export const REGISTRY_CACHE_TTL_MS = 6 * 60 * 60 * 1_000;
const REGISTRY_OFFLINE_RETRY_MS = 5 * 60 * 1_000;
/** How long a search that found no receipt to adopt is trusted while the receipts folder is unchanged. */
export const RECEIPT_ADOPTION_MISS_TTL_MS = 5 * 60 * 1_000;

function isAlreadyExists(error: PlatformError.PlatformError): boolean {
  return error.reason._tag === "AlreadyExists";
}

function normalizeRegistryCommandPath(command: string): ReadonlyArray<string> | undefined {
  const normalized = command.trim().replaceAll("\\", "/").replace(/^\.\//u, "");
  const segments = normalized.split("/").filter((segment) => segment.length > 0);
  if (
    segments.length === 0 ||
    normalized.startsWith("/") ||
    /^[a-zA-Z]:/u.test(normalized) ||
    segments.some((segment) => segment === "." || segment === "..")
  ) {
    return undefined;
  }
  return segments;
}

function validateArchiveEntries(output: string): boolean {
  return output
    .split(/\r?\n/u)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .every((entry) => entry === "./" || normalizeRegistryCommandPath(entry) !== undefined);
}

type ArchiveKind = "raw" | "tar_bz2" | "tar_gz" | "zip";

function archiveKind(url: string): ArchiveKind {
  const pathname = new URL(url).pathname.toLowerCase();
  if (pathname.endsWith(".tar.gz") || pathname.endsWith(".tgz")) return "tar_gz";
  if (pathname.endsWith(".tar.bz2") || pathname.endsWith(".tbz2")) return "tar_bz2";
  if (pathname.endsWith(".zip")) return "zip";
  return "raw";
}

function archiveFileName(kind: ArchiveKind): string {
  switch (kind) {
    case "tar_gz":
      return "agent.tar.gz";
    case "tar_bz2":
      return "agent.tar.bz2";
    case "zip":
      return "agent.zip";
    case "raw":
      return "agent.bin";
  }
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function searchRank(agent: AcpRegistryAgent, query: string): number | undefined {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) return 100;

  const id = agent.id.toLowerCase();
  const name = agent.name.toLowerCase();
  const authors = (agent.authors ?? []).join(" ").toLowerCase();
  const description = agent.description.toLowerCase();
  const terms = normalized.split(/\s+/u);
  if (id === normalized || name === normalized) return 0;
  if (id.startsWith(normalized) || name.startsWith(normalized)) return 10;

  const identityTokens = `${id} ${name}`.split(/[^a-z0-9]+/u).filter(Boolean);
  if (terms.every((term) => identityTokens.some((token) => token.startsWith(term)))) return 20;
  if (terms.every((term) => id.includes(term) || name.includes(term))) return 30;
  if (terms.every((term) => authors.includes(term))) return 40;
  if (terms.every((term) => `${id} ${name} ${authors} ${description}`.includes(term))) return 50;
  return undefined;
}

export const makeAcpRegistryCatalog = Effect.fn("AcpRegistryCatalog.make")(function* (
  input: AcpRegistryCatalogOptions,
): Effect.fn.Return<
  AcpRegistryCatalog["Service"],
  never,
  | ChildProcessSpawner.ChildProcessSpawner
  | Crypto.Crypto
  | FileSystem.FileSystem
  | HttpClient.HttpClient
  | Path.Path
  | ServerSettings.ServerSettingsService
> {
  const crypto = yield* Crypto.Crypto;
  const sha256Hex = (data: Uint8Array) =>
    crypto.digest("SHA-256", data).pipe(Effect.map(Hex.encode), Effect.orDie);
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const httpClient = yield* HttpClient.HttpClient;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const platform = yield* HostProcessPlatform;
  const architecture = yield* HostProcessArchitecture;
  const hostEnvironment = yield* HostProcessEnvironment;
  const resolveExecutable = yield* SpawnExecutableResolution;
  const platformTarget = resolveAcpRegistryPlatformTarget(platform, architecture);
  const registryUrl = input.registryUrl ?? ACP_REGISTRY_URL;
  const registryCacheTtlMs = input.registryCacheTtlMs ?? REGISTRY_CACHE_TTL_MS;
  const registryDirectory = path.join(input.cacheDir, "acp-registry");
  const registryCachePath = path.join(registryDirectory, "registry.json");
  const installsDirectory = input.toolsDir;
  const agentInstallRoot = (agent: AcpRegistryAgent) =>
    path.join(installsDirectory, agent.id, encodeURIComponent(agent.version));
  const packageInstallRoot = (agent: AcpRegistryAgent, distribution: "npx" | "uvx") =>
    path.join(agentInstallRoot(agent), distribution === "npx" ? "npm" : "python");
  const packageBinDirectory = (agent: AcpRegistryAgent, distribution: "npx" | "uvx") =>
    distribution === "npx" && platform === "win32"
      ? packageInstallRoot(agent, distribution)
      : path.join(packageInstallRoot(agent, distribution), "bin");
  // A command inside a managed bin folder, looked up by full path rather than
  // through PATH, so a ':' or ';' in the folder cannot add search locations.
  // Windows still tries PATHEXT.
  const managedCommandPath = (binDirectory: string, command: string) =>
    (platform === "win32" ? nodePath.win32 : nodePath.posix).join(binDirectory, command);
  const packageReceiptsDirectory = path.join(registryDirectory, "package-installs");
  const registryRef = yield* Ref.make<
    { readonly registry: AcpRegistryIndex; readonly loadedAt: number } | undefined
  >(undefined);
  const registryRevision = yield* Ref.make(0);
  const registrySemaphore = yield* Semaphore.make(1);
  const installSemaphore = yield* Semaphore.make(1);
  const preparedBinaryReservations = yield* Ref.make<ReadonlyMap<string, number>>(new Map());
  // Searches for a receipt to adopt that found none, by agent, version and
  // npm path: the expiry and the receipts folder's change time they saw.
  const receiptAdoptionMisses = yield* Ref.make<
    ReadonlyMap<string, { readonly until: number; readonly folderChangedAt: number | undefined }>
  >(new Map());

  const managerBinDirectory = Effect.fn("AcpRegistryCatalog.managerBinDirectory")(function* (
    runner: string,
  ) {
    const linkedTarget = yield* fileSystem.readLink(runner).pipe(Effect.option);
    if (Option.isNone(linkedTarget)) return path.dirname(runner);
    const target = path.isAbsolute(linkedTarget.value)
      ? linkedTarget.value
      : path.resolve(path.dirname(runner), linkedTarget.value);
    // Some service installs expose npm/uv through a wrapper symlink into the
    // actual toolchain bin directory. Do not mistake npm's internal
    // `npm-cli.js` directory for the global command directory.
    return path.basename(target) === path.basename(runner)
      ? path.dirname(target)
      : path.dirname(runner);
  });

  const reservePreparedBinary = Effect.fn("AcpRegistryCatalog.reservePreparedBinary")(function* (
    agentId: string,
  ) {
    const now = yield* Clock.currentTimeMillis;
    yield* Ref.update(preparedBinaryReservations, (current) => {
      const next = new Map(Array.from(current).filter(([, expiresAt]) => expiresAt > now));
      next.set(agentId, now + PREPARED_BINARY_RESERVATION_MS);
      return next;
    });
  });

  const consumePreparedBinaryReservation = (agentId: string) =>
    Ref.update(preparedBinaryReservations, (current) => {
      if (!current.has(agentId)) return current;
      const next = new Map(current);
      next.delete(agentId);
      return next;
    });

  const hasPreparedBinaryReservation = Effect.fn("AcpRegistryCatalog.hasPreparedBinaryReservation")(
    function* (agentId: string) {
      const now = yield* Clock.currentTimeMillis;
      return yield* Ref.modify(preparedBinaryReservations, (current) => {
        const expiresAt = current.get(agentId);
        if (expiresAt === undefined || expiresAt <= now) {
          if (expiresAt === undefined) return [false, current] as const;
          const next = new Map(current);
          next.delete(agentId);
          return [false, next] as const;
        }
        return [true, current] as const;
      });
    },
  );

  const assertHttpsUrl = Effect.fn("AcpRegistryCatalog.assertHttpsUrl")(function* (
    value: string,
    detail: string,
  ) {
    const valid = yield* decodeHttpsUrl(value).pipe(Effect.option);
    if (Option.isNone(valid)) {
      return yield* new AcpRegistryError({ reason: "registry_unavailable", detail });
    }
    return value;
  });

  const decodeRegistryText = Effect.fn("AcpRegistryCatalog.decodeRegistryText")(function* (
    text: string,
  ) {
    const decoded = yield* decodeJson(text).pipe(
      Effect.mapError(
        (cause) =>
          new AcpRegistryError({
            reason: "registry_unavailable",
            detail: "ACP Registry returned invalid JSON.",
            cause,
          }),
      ),
    );
    const envelope = yield* decodeRegistryIndexEnvelope(decoded).pipe(
      Effect.mapError(
        (cause) =>
          new AcpRegistryError({
            reason: "registry_unavailable",
            detail: "ACP Registry returned an invalid index.",
            cause,
          }),
      ),
    );
    const agents = envelope.agents.flatMap((candidate) => {
      const decodedAgent = decodeRegistryAgent(candidate);
      return Option.isSome(decodedAgent) ? [decodedAgent.value] : [];
    });
    const discarded = envelope.agents.length - agents.length;
    if (discarded > 0) {
      yield* Effect.logWarning("ignored invalid ACP Registry entries", { discarded });
    }
    return { version: envelope.version, agents } satisfies AcpRegistryIndex;
  });

  const readCachedRegistry = fileSystem
    .readFileString(registryCachePath)
    .pipe(Effect.flatMap(decodeRegistryText), Effect.option);

  const writeRegistryCache = (text: string) =>
    crypto.randomUUIDv4.pipe(
      Effect.flatMap((id) => {
        const temporaryPath = `${registryCachePath}.${process.pid}-${id}.tmp`;
        return fileSystem
          .makeDirectory(registryDirectory, { recursive: true })
          .pipe(
            Effect.andThen(fileSystem.writeFileString(temporaryPath, text)),
            Effect.andThen(fileSystem.rename(temporaryPath, registryCachePath)),
            Effect.ensuring(fileSystem.remove(temporaryPath, { force: true }).pipe(Effect.ignore)),
          );
      }),
      Effect.ignore,
    );

  const fetchRegistry = Effect.fn("AcpRegistryCatalog.fetchRegistry")(function* () {
    yield* assertHttpsUrl(registryUrl, "ACP Registry index URL must use HTTPS.");
    const response = yield* httpClient.execute(HttpClientRequest.get(registryUrl)).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.mapError(
        (cause) =>
          new AcpRegistryError({
            reason: "registry_unavailable",
            detail: `Could not fetch ACP Registry index from ${registryUrl}.`,
            cause,
          }),
      ),
      Effect.timeoutOrElse({
        duration: REGISTRY_REQUEST_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new AcpRegistryError({
              reason: "registry_unavailable",
              detail: "Timed out fetching ACP Registry index.",
            }),
          ),
      }),
    );
    const collected = yield* collectUint8StreamText({
      stream: response.stream,
      maxBytes: MAX_REGISTRY_BYTES + 1,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new AcpRegistryError({
            reason: "registry_unavailable",
            detail: "Could not read ACP Registry response body.",
            cause,
          }),
      ),
      Effect.timeoutOrElse({
        duration: REGISTRY_REQUEST_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new AcpRegistryError({
              reason: "registry_unavailable",
              detail: "Timed out reading ACP Registry response body.",
            }),
          ),
      }),
    );
    if (collected.truncated || collected.bytes > MAX_REGISTRY_BYTES) {
      return yield* new AcpRegistryError({
        reason: "registry_unavailable",
        detail: `ACP Registry index exceeds ${MAX_REGISTRY_BYTES} bytes.`,
      });
    }
    if (collected.invalidUtf8) {
      return yield* new AcpRegistryError({
        reason: "registry_unavailable",
        detail: "ACP Registry index is not valid UTF-8.",
      });
    }
    const registry = yield* decodeRegistryText(collected.text);
    yield* writeRegistryCache(collected.text);
    return registry;
  });

  const readCachedRegistryMtimeMs = fileSystem.stat(registryCachePath).pipe(
    Effect.option,
    Effect.map((info) =>
      Option.getOrUndefined(
        Option.flatMap(info, (entry) => Option.map(entry.mtime, (date) => date.getTime())),
      ),
    ),
  );

  const isRegistryCacheFresh = (loadedAt: number | undefined, now: number): boolean =>
    loadedAt !== undefined && now - loadedAt < registryCacheTtlMs;

  const refreshRegistry = Effect.fn("AcpRegistryCatalog.refreshRegistry")(function* () {
    const observedRevision = yield* Ref.get(registryRevision);
    return yield* registrySemaphore.withPermits(1)(
      Effect.gen(function* () {
        const currentRevision = yield* Ref.get(registryRevision);
        const current = yield* Ref.get(registryRef);
        if (current !== undefined && currentRevision !== observedRevision) return current.registry;

        const fetched = yield* fetchRegistry().pipe(
          Effect.map((registry) => ({ registry, fromNetwork: true as const })),
          Effect.catch((networkError) =>
            readCachedRegistry.pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () => Effect.fail(networkError),
                  onSome: (registry) => Effect.succeed({ registry, fromNetwork: false as const }),
                }),
              ),
            ),
          ),
        );
        const now = yield* Clock.currentTimeMillis;
        // When offline, retry after a short backoff rather than holding a stale fallback for the full TTL.
        const loadedAt = fetched.fromNetwork
          ? now
          : now - Math.max(0, registryCacheTtlMs - REGISTRY_OFFLINE_RETRY_MS);
        yield* Ref.set(registryRef, { registry: fetched.registry, loadedAt });
        yield* Ref.update(registryRevision, (revision) => revision + 1);
        return fetched.registry;
      }),
    );
  });

  const loadCachedRegistry = Effect.fn("AcpRegistryCatalog.loadCachedRegistry")(function* () {
    const current = yield* Ref.get(registryRef);
    if (current !== undefined) return current.registry;

    const cached = yield* readCachedRegistry;
    if (Option.isNone(cached)) {
      return yield* new AcpRegistryError({
        reason: "registry_unavailable",
        detail: "No valid cached ACP Registry index is available.",
      });
    }
    const mtimeMs = yield* readCachedRegistryMtimeMs;
    const now = yield* Clock.currentTimeMillis;
    yield* Ref.set(registryRef, { registry: cached.value, loadedAt: mtimeMs ?? now });
    return cached.value;
  });

  const loadFreshCachedRegistry = Effect.fn("AcpRegistryCatalog.loadFreshCachedRegistry")(
    function* () {
      const now = yield* Clock.currentTimeMillis;
      const current = yield* Ref.get(registryRef);
      if (current !== undefined) {
        if (isRegistryCacheFresh(current.loadedAt, now)) return current.registry;
        return yield* new AcpRegistryError({
          reason: "registry_unavailable",
          detail: "Cached ACP Registry index is stale.",
        });
      }

      const [cached, mtimeMs] = yield* Effect.all([readCachedRegistry, readCachedRegistryMtimeMs]);
      if (Option.isNone(cached) || !isRegistryCacheFresh(mtimeMs, now)) {
        return yield* new AcpRegistryError({
          reason: "registry_unavailable",
          detail: "No fresh cached ACP Registry index is available.",
        });
      }
      yield* Ref.set(registryRef, { registry: cached.value, loadedAt: mtimeMs ?? now });
      return cached.value;
    },
  );

  const loadRegistry = Effect.fn("AcpRegistryCatalog.loadRegistry")(function* () {
    return yield* loadFreshCachedRegistry().pipe(Effect.catch(() => refreshRegistry()));
  });

  const runCommand = Effect.fn("AcpRegistryCatalog.runCommand")(function* (
    command: string,
    args: ReadonlyArray<string>,
    options: {
      readonly cwd?: string;
      readonly env?: NodeJS.ProcessEnv;
      readonly timeout?: Duration.Input;
      readonly truncatedOutputReason?: AcpRegistryErrorReason;
    } = {},
  ) {
    const collect = Effect.gen(function* () {
      const resolved = yield* resolveSpawnCommand(
        command,
        args,
        options.env === undefined ? {} : { env: options.env },
      );
      const child = yield* spawner.spawn(
        ChildProcess.make(resolved.command, resolved.args, {
          ...(options.cwd ? { cwd: options.cwd } : {}),
          ...(options.env === undefined ? {} : { env: options.env }),
          shell: resolved.shell,
        }),
      );
      yield* Effect.addFinalizer(() => child.kill().pipe(Effect.ignore));
      const [stdout, stderr, exitCode] = yield* Effect.all(
        [
          collectUint8StreamText({ stream: child.stdout, maxBytes: 1024 * 1024 }),
          collectUint8StreamText({ stream: child.stderr, maxBytes: 1024 * 1024 }),
          child.exitCode,
        ],
        { concurrency: "unbounded" },
      );
      if (Number(exitCode) !== 0) {
        return yield* new AcpRegistryError({
          reason: "install_failed",
          detail: `ACP Registry install command '${command}' exited with code ${Number(exitCode)}: ${stderr.text.trim()}`,
        });
      }
      // Archive listings feed validateArchiveEntries; a truncated listing would let
      // unvalidated entries past the traversal check, so oversized output is fatal.
      if (stdout.truncated) {
        return yield* new AcpRegistryError({
          reason: options.truncatedOutputReason ?? "archive_invalid",
          detail: `ACP Registry install command '${command}' produced more output than expected.`,
        });
      }
      return stdout.text;
    });
    const scoped = collect.pipe(
      Effect.scoped,
      Effect.mapError((cause) =>
        isAcpRegistryError(cause)
          ? cause
          : new AcpRegistryError({
              reason: "install_failed",
              detail: `Could not run ACP Registry install command '${command}'.`,
              cause,
            }),
      ),
    );
    return yield* options.timeout === undefined
      ? scoped
      : scoped.pipe(
          Effect.timeoutOrElse({
            duration: options.timeout,
            orElse: () =>
              Effect.fail(
                new AcpRegistryError({
                  reason: "install_failed",
                  detail: `Timed out running ACP Registry install command '${command}'.`,
                }),
              ),
          }),
        );
  });

  const packageReceiptPath = (agentId: string, distribution: "npx" | "uvx", managerPath: string) =>
    sha256Hex(new TextEncoder().encode(`${distribution}\0${managerPath}`)).pipe(
      Effect.map((digest) =>
        path.join(packageReceiptsDirectory, `${agentId}-${digest.slice(0, 16)}.json`),
      ),
    );

  const readPackageReceipt = Effect.fn("AcpRegistryCatalog.readPackageReceipt")(function* (
    agent: AcpRegistryAgent,
    distribution: "npx" | "uvx",
    packageSpec: string,
    managerPath: string,
  ) {
    const stored = yield* fileSystem
      .readFileString(yield* packageReceiptPath(agent.id, distribution, managerPath))
      .pipe(
        Effect.map(decodePackageInstallReceipt),
        Effect.orElseSucceed(() => Option.none()),
      );
    const receipt = Option.isNone(stored)
      ? stored
      : Option.some(
          stored.value.agentId === agent.id &&
            stored.value.agentVersion === agent.version &&
            stored.value.distribution === distribution
            ? yield* rebasePackageReceiptPaths({
                fileSystem,
                path,
                receipt: stored.value,
                toolsDir: installsDirectory,
                installRoot: packageInstallRoot(agent, distribution),
                binDirectory: packageBinDirectory(agent, distribution),
              })
            : stored.value,
        );
    if (
      Option.isNone(receipt) ||
      receipt.value.agentId !== agent.id ||
      receipt.value.agentVersion !== agent.version ||
      receipt.value.distribution !== distribution ||
      receipt.value.packageSpec !== packageSpec ||
      receipt.value.managerPath !== managerPath ||
      receipt.value.binDirectory !== packageBinDirectory(agent, distribution) ||
      path.dirname(receipt.value.executablePath) !== receipt.value.binDirectory
    ) {
      return Option.none<AcpRegistryPackageInstallReceipt>();
    }
    const executableExists = yield* fileSystem
      .exists(receipt.value.executablePath)
      .pipe(Effect.orElseSucceed(() => false));
    if (!executableExists) return Option.none<AcpRegistryPackageInstallReceipt>();
    if (!(yield* hasManagedPackageRuntime(agent, distribution, packageSpec)))
      return Option.none<AcpRegistryPackageInstallReceipt>();

    if (distribution === "npx") {
      const packageIdentity = parseNpxPackageSpec(packageSpec);
      if (receipt.value.packageRoot === undefined || receipt.value.packageVersion === undefined) {
        return Option.none<AcpRegistryPackageInstallReceipt>();
      }
      const manifest = yield* fileSystem
        .readFileString(path.join(receipt.value.packageRoot, "package.json"))
        .pipe(Effect.flatMap(decodeNpmPackageManifest), Effect.option);
      if (
        Option.isNone(manifest) ||
        manifest.value.name !== packageIdentity.name ||
        manifest.value.version !== packageIdentity.version ||
        receipt.value.packageVersion !== packageIdentity.version
      ) {
        return Option.none<AcpRegistryPackageInstallReceipt>();
      }
    }
    // Store the moved paths so later reads and the terminal PATH list match
    // the current folder directly. Best effort: the receipt is valid either way.
    if (Option.isSome(stored) && stored.value !== receipt.value) {
      yield* writePackageReceipt(receipt.value).pipe(Effect.ignore);
    }
    return receipt;
  });

  // A registry version bump must not strand an agent that is already prepared.
  // Validate the earlier install against its own recorded version, so the
  // versioned bin folder, executable and manifest checks still apply. The
  // launch arguments still come from the current registry entry; agents keep
  // them stable across releases (Copilot's is `--acp`).
  const readRetainedPackageReceipt = Effect.fn("AcpRegistryCatalog.readRetainedPackageReceipt")(
    function* (
      agent: AcpRegistryAgent,
      distribution: "npx" | "uvx",
      packageSpec: string,
      managerPath: string,
    ) {
      if (distribution !== "npx") return Option.none<AcpRegistryPackageInstallReceipt>();
      const stored = yield* fileSystem
        .readFileString(yield* packageReceiptPath(agent.id, distribution, managerPath))
        .pipe(
          Effect.map(decodePackageInstallReceipt),
          Effect.orElseSucceed(() => Option.none()),
        );
      if (
        Option.isNone(stored) ||
        stored.value.agentId !== agent.id ||
        stored.value.agentVersion === agent.version ||
        stored.value.distribution !== distribution ||
        stored.value.managerPath !== managerPath ||
        parseNpxPackageSpec(stored.value.packageSpec).name !== parseNpxPackageSpec(packageSpec).name
      ) {
        return Option.none<AcpRegistryPackageInstallReceipt>();
      }
      return yield* readPackageReceipt(
        { ...agent, version: stored.value.agentVersion },
        distribution,
        stored.value.packageSpec,
        managerPath,
      );
    },
  );

  const writePackageReceipt = Effect.fn("AcpRegistryCatalog.writePackageReceipt")(
    function* (receipt: AcpRegistryPackageInstallReceipt) {
      const receiptPath = yield* packageReceiptPath(
        receipt.agentId,
        receipt.distribution,
        receipt.managerPath,
      );
      // Readers can run at the same time (inspect and launch on first use), so
      // never remove the receipt first: rename replaces it in one step, and a
      // unique temporary name keeps parallel writers apart.
      const temporaryPath = `${receiptPath}.${process.pid}-${yield* crypto.randomUUIDv4}.tmp`;
      yield* fileSystem.makeDirectory(packageReceiptsDirectory, { recursive: true });
      yield* fileSystem
        .writeFileString(temporaryPath, `${encodePackageInstallReceipt(receipt)}\n`)
        .pipe(
          Effect.andThen(fileSystem.rename(temporaryPath, receiptPath)),
          Effect.ensuring(fileSystem.remove(temporaryPath, { force: true }).pipe(Effect.ignore)),
        );
      // A new receipt can be the one an earlier search did not find.
      yield* Ref.set(receiptAdoptionMisses, new Map());
    },
    Effect.mapError((cause) =>
      isAcpRegistryError(cause)
        ? cause
        : new AcpRegistryError({
            reason: "install_failed",
            detail: "Could not record the globally installed ACP Registry command.",
            cause,
          }),
    ),
  );

  const parsePackageManagerPath = Effect.fn("AcpRegistryCatalog.parsePackageManagerPath")(
    function* (managerPath: string, output: string) {
      const lines = output
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (lines.length !== 1 || !path.isAbsolute(lines[0]!)) {
        return yield* new AcpRegistryError({
          reason: "install_failed",
          detail: `ACP Registry package manager '${managerPath}' returned an invalid global path.`,
        });
      }
      return lines[0]!;
    },
  );

  const npmCommandName = (
    agent: AcpRegistryAgent,
    packageName: string,
    manifest: typeof NpmPackageManifest.Type,
  ): string | undefined => {
    const packageBaseName = packageName.split("/").pop() ?? packageName;
    if (typeof manifest.bin === "string") return packageBaseName;
    const entries = Object.entries(manifest.bin).toSorted(([left], [right]) =>
      compareText(left, right),
    );
    if (entries.length === 1) return entries[0]![0];
    if (manifest.bin[packageBaseName] !== undefined) return packageBaseName;
    if (manifest.bin[agent.id] !== undefined) return agent.id;
    return new Set(entries.map(([, commandPath]) => commandPath)).size === 1
      ? entries[0]?.[0]
      : undefined;
  };

  type NpmGlobalPackageInspection =
    | { readonly receipt: AcpRegistryPackageInstallReceipt }
    | { readonly miss: string };

  // Says why an installed package is not usable, so a failed install can name it.
  const inspectNpmGlobalPackage = Effect.fn("AcpRegistryCatalog.inspectNpmGlobalPackage")(
    function* (
      agent: AcpRegistryAgent,
      packageSpec: string,
      managerPath: string,
      environment: NodeJS.ProcessEnv,
    ) {
      const packageIdentity = parseNpxPackageSpec(packageSpec);
      const commandOptions = {
        env: environment,
        timeout: PACKAGE_QUERY_TIMEOUT,
        truncatedOutputReason: "install_failed" as const,
      } as const;
      const globalRoot = yield* runCommand(managerPath, ["root", "--global"], commandOptions).pipe(
        Effect.flatMap((output) => parsePackageManagerPath(managerPath, output)),
      );
      const globalPrefix = yield* runCommand(
        managerPath,
        ["prefix", "--global"],
        commandOptions,
      ).pipe(Effect.flatMap((output) => parsePackageManagerPath(managerPath, output)));
      const packageRoot = path.join(globalRoot, ...packageIdentity.name.split("/"));
      const manifestPath = path.join(packageRoot, "package.json");
      const manifestInfo = yield* fileSystem.stat(manifestPath).pipe(Effect.option);
      if (Option.isNone(manifestInfo) || manifestInfo.value.size > MAX_PACKAGE_MANIFEST_BYTES) {
        return {
          miss: `npm reported no ${packageIdentity.name} in its global folder ${globalRoot}.`,
        } satisfies NpmGlobalPackageInspection;
      }
      const manifest = yield* fileSystem
        .readFileString(manifestPath)
        .pipe(Effect.flatMap(decodeNpmPackageManifest), Effect.option);
      if (Option.isNone(manifest)) {
        return {
          miss: `${manifestPath} could not be read as a package manifest.`,
        } satisfies NpmGlobalPackageInspection;
      }
      if (
        manifest.value.name !== packageIdentity.name ||
        manifest.value.version !== packageIdentity.version
      ) {
        return {
          miss: `${manifestPath} does not describe ${packageIdentity.name}@${packageIdentity.version}.`,
        } satisfies NpmGlobalPackageInspection;
      }
      const commandName = npmCommandName(agent, packageIdentity.name, manifest.value);
      if (commandName === undefined) {
        return {
          miss: `${packageIdentity.name} declares no single command in its package.json "bin".`,
        } satisfies NpmGlobalPackageInspection;
      }
      if (!(yield* hasManagedPackageRuntime(agent, "npx", packageSpec))) {
        return {
          miss: `${packageIdentity.name}'s install script did not create its native binary. Check that npm can run install scripts (ignore-scripts) and that its platform package installed, then retry.`,
        } satisfies NpmGlobalPackageInspection;
      }
      const binDirectory = platform === "win32" ? globalPrefix : path.join(globalPrefix, "bin");
      // A full path, not PATH, so a ':' or ';' in the managed folder cannot split it.
      const executablePath = resolveExecutable(
        managedCommandPath(binDirectory, commandName),
        platform,
        environment,
      );
      if (executablePath === undefined || path.dirname(executablePath) !== binDirectory) {
        return {
          miss: `npm did not link the '${commandName}' command into ${binDirectory}.`,
        } satisfies NpmGlobalPackageInspection;
      }
      return {
        receipt: {
          agentId: agent.id,
          agentVersion: agent.version,
          distribution: "npx" as const,
          packageSpec,
          managerPath,
          binDirectory,
          executablePath,
          packageRoot,
          packageVersion: manifest.value.version,
        },
      } satisfies NpmGlobalPackageInspection;
    },
  );

  const discoverNpmGlobalPackage = (
    agent: AcpRegistryAgent,
    packageSpec: string,
    managerPath: string,
    environment: NodeJS.ProcessEnv,
  ) =>
    inspectNpmGlobalPackage(agent, packageSpec, managerPath, environment).pipe(
      Effect.map((inspection) =>
        "receipt" in inspection ? Option.some(inspection.receipt) : Option.none(),
      ),
    );

  const discoverUvGlobalPackage = Effect.fn("AcpRegistryCatalog.discoverUvGlobalPackage")(
    function* (
      agent: AcpRegistryAgent,
      packageSpec: string,
      managerPath: string,
      environment: NodeJS.ProcessEnv,
    ) {
      const packageIdentity = parseUvxPackageSpec(packageSpec);
      const installedTools = yield* runCommand(managerPath, ["tool", "list"], {
        env: environment,
        timeout: PACKAGE_QUERY_TIMEOUT,
        truncatedOutputReason: "install_failed",
      });
      const normalizedPackageName = packageIdentity.name.toLowerCase().replace(/[._-]+/gu, "-");
      const exactVersionInstalled = installedTools.split(/\r?\n/u).some((line) => {
        const match = /^(\S+) v(\S+)(?:\s|$)/u.exec(line);
        return (
          match?.[1]?.toLowerCase().replace(/[._-]+/gu, "-") === normalizedPackageName &&
          match[2] === packageIdentity.version
        );
      });
      if (!exactVersionInstalled) return Option.none<AcpRegistryPackageInstallReceipt>();
      const binDirectory = yield* runCommand(managerPath, ["tool", "dir", "--bin"], {
        env: environment,
        timeout: PACKAGE_QUERY_TIMEOUT,
        truncatedOutputReason: "install_failed",
      }).pipe(Effect.flatMap((output) => parsePackageManagerPath(managerPath, output)));
      // Only the managed bin directory: a same-named command on the user's PATH
      // is not this tool.
      const executablePath = packageCommandCandidates(agent, packageIdentity.name)
        .map((candidate) =>
          resolveExecutable(managedCommandPath(binDirectory, candidate), platform, environment),
        )
        .find((candidate): candidate is string => candidate !== undefined);
      return executablePath === undefined
        ? Option.none<AcpRegistryPackageInstallReceipt>()
        : Option.some<AcpRegistryPackageInstallReceipt>({
            agentId: agent.id,
            agentVersion: agent.version,
            distribution: "uvx" as const,
            packageSpec,
            managerPath,
            binDirectory,
            executablePath,
            packageVersion: packageIdentity.version,
          });
    },
  );

  // Version managers such as fnm put a per-shell symlink folder on PATH
  // (/run/user/<uid>/fnm_multishells/<pid>_<ts>/bin), so the same npm resolves
  // to a new path after every restart. Receipts key on the manager path, so key
  // them on the real folder; it holds node too, so npm still runs from there.
  const stableManagerPath = (managerPath: string) =>
    fileSystem.realPath(path.dirname(managerPath)).pipe(
      Effect.map((directory) => path.join(directory, path.basename(managerPath))),
      Effect.orElseSucceed(() => managerPath),
    );

  // Receipts written before the key moved to the real folder name npm by the
  // path PATH gave it. Carry a valid one over instead of reading it as
  // unprepared, which would stop an installed agent from launching.
  const readValidPackageReceipt = (
    agent: AcpRegistryAgent,
    distribution: "npx" | "uvx",
    packageSpec: string,
    managerPath: string,
  ) =>
    readPackageReceipt(agent, distribution, packageSpec, managerPath).pipe(
      Effect.flatMap((found) =>
        Option.isSome(found)
          ? Effect.succeed(found)
          : readRetainedPackageReceipt(agent, distribution, packageSpec, managerPath),
      ),
    );

  // The prepared package lives in its own bin folder, but its receipt is keyed
  // by the npm that installed it. Version managers such as nvm keep npm under
  // the Node version (~/.nvm/versions/node/v22.x/bin/npm), so switching Node
  // moves the key and a prepared agent would read as unprepared. Adopt the
  // newest receipt another npm path wrote, once it passes the same checks as
  // the current one (executable, bin folder, package manifest).
  const adoptReceiptFromOtherManager = (
    agent: AcpRegistryAgent,
    distribution: "npx" | "uvx",
    packageSpec: string,
    managerPath: string,
  ) =>
    Effect.gen(function* () {
      const prefix = `${agent.id}-`;
      const names = (yield* fileSystem
        .readDirectory(packageReceiptsDirectory)
        .pipe(Effect.orElseSucceed((): Array<string> => []))).filter(
        (name) =>
          name.startsWith(prefix) && /^[0-9a-f]{16}\.json$/u.test(name.slice(prefix.length)),
      );
      let newest:
        | { readonly receipt: AcpRegistryPackageInstallReceipt; readonly at: number }
        | undefined;
      for (const name of names) {
        const file = path.join(packageReceiptsDirectory, name);
        const stored = yield* fileSystem.readFileString(file).pipe(
          Effect.map(decodePackageInstallReceipt),
          Effect.orElseSucceed(() => Option.none()),
        );
        if (
          Option.isNone(stored) ||
          stored.value.agentId !== agent.id ||
          stored.value.distribution !== distribution ||
          stored.value.managerPath === managerPath ||
          // The file must be the one its own manager path names, never a copy.
          (yield* packageReceiptPath(agent.id, distribution, stored.value.managerPath)) !== file
        ) {
          continue;
        }
        const valid = yield* readValidPackageReceipt(
          agent,
          distribution,
          packageSpec,
          stored.value.managerPath,
        );
        if (Option.isNone(valid)) continue;
        const at = yield* fileSystem.stat(file).pipe(
          Effect.map((info) =>
            Option.getOrElse(
              Option.map(info.mtime, (date) => date.getTime()),
              () => 0,
            ),
          ),
          Effect.orElseSucceed(() => 0),
        );
        if (newest === undefined || at > newest.at) newest = { receipt: valid.value, at };
      }
      if (newest === undefined) return false;
      yield* writePackageReceipt({ ...newest.receipt, managerPath });
      return true;
    });

  const receiptsFolderChangedAt = fileSystem.stat(packageReceiptsDirectory).pipe(
    Effect.map((info) =>
      Option.getOrUndefined(Option.map(info.mtime, (changedAt) => changedAt.getTime())),
    ),
    Effect.orElseSucceed(() => undefined),
  );

  // Receipts written before the key moved to the real folder name npm by the
  // path PATH gave it. Carry a valid one over instead of reading it as
  // unprepared, which would stop an installed agent from launching. When
  // there is none, a receipt written under another npm path is adopted.
  const migrateLegacyReceipt = (
    agent: AcpRegistryAgent,
    distribution: "npx" | "uvx",
    packageSpec: string,
    resolvedManagerPath: string,
    managerPath: string,
  ) =>
    Effect.gen(function* () {
      // A valid receipt for this npm needs nothing. One that exists but no
      // longer passes the checks is replaced by a valid one found elsewhere.
      const current = yield* readValidPackageReceipt(agent, distribution, packageSpec, managerPath);
      if (Option.isSome(current)) return;
      // An unprepared agent has no receipt anywhere. Its next inspect does not
      // search the receipts again until the folder changes or a few minutes pass.
      const missKey = [
        agent.id,
        agent.version,
        distribution,
        managerPath,
        resolvedManagerPath,
      ].join("\u0000");
      const now = yield* Clock.currentTimeMillis;
      const folderChangedAt = yield* receiptsFolderChangedAt;
      const miss = (yield* Ref.get(receiptAdoptionMisses)).get(missKey);
      if (miss !== undefined && miss.until > now && miss.folderChangedAt === folderChangedAt)
        return;
      if (resolvedManagerPath !== managerPath) {
        const legacy = yield* readValidPackageReceipt(
          agent,
          distribution,
          packageSpec,
          resolvedManagerPath,
        );
        if (Option.isSome(legacy)) {
          yield* writePackageReceipt({ ...legacy.value, managerPath });
          return;
        }
      }
      if (yield* adoptReceiptFromOtherManager(agent, distribution, packageSpec, managerPath))
        return;
      yield* Ref.update(receiptAdoptionMisses, (misses) => {
        const next = new Map(Array.from(misses).filter(([, entry]) => entry.until > now));
        next.set(missKey, { until: now + RECEIPT_ADOPTION_MISS_TTL_MS, folderChangedAt });
        return next;
      });
    }).pipe(Effect.ignore);

  const ensureGlobalPackage = Effect.fn("AcpRegistryCatalog.ensureGlobalPackage")(function* (
    agent: AcpRegistryAgent,
    distribution: "npx" | "uvx",
    packageSpec: string,
    environment: NodeJS.ProcessEnv,
    allowInstall = true,
  ) {
    const managerName = packageManagerFor(distribution)!;
    const resolvedManagerPath = resolveExecutable(
      managerName,
      platform,
      requiresExplicitAcpPreparation(agent.id, packageSpec) ? hostEnvironment : environment,
    );
    if (resolvedManagerPath === undefined) {
      return yield* new AcpRegistryError({
        reason: "runner_unavailable",
        detail: `ACP Registry agent ${agent.id} requires '${managerName}', but it is not available on this environment's PATH.`,
      });
    }
    const managerPath = yield* stableManagerPath(resolvedManagerPath);
    yield* migrateLegacyReceipt(agent, distribution, packageSpec, resolvedManagerPath, managerPath);
    const receipt = yield* readPackageReceipt(agent, distribution, packageSpec, managerPath);
    if (Option.isSome(receipt) && distribution === "npx") return receipt.value;
    if (!allowInstall) {
      const retained = yield* readRetainedPackageReceipt(
        agent,
        distribution,
        packageSpec,
        managerPath,
      );
      if (Option.isSome(retained)) {
        yield* Effect.logWarning(
          "launching the prepared ACP Registry agent version; the registry version is not prepared",
          {
            agentId: agent.id,
            preparedVersion: retained.value.agentVersion,
            registryVersion: agent.version,
          },
        );
        return retained.value;
      }
      return yield* new AcpRegistryError({
        reason: "runner_unavailable",
        detail: `${agent.name} ${agent.version} is not prepared. Use Install / update agent in Settings → Providers.`,
      });
    }

    const packageRoot = packageInstallRoot(agent, distribution);
    yield* fileSystem.makeDirectory(packageRoot, { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new AcpRegistryError({
            reason: "install_failed",
            detail: `Could not create the managed install directory for ${agent.id}.`,
            cause,
          }),
      ),
    );
    const packageEnvironment =
      distribution === "npx"
        ? managedNpmInstallEnvironment(environment, packageRoot, platform)
        : {
            ...environment,
            UV_TOOL_DIR: packageRoot,
            UV_TOOL_BIN_DIR: packageBinDirectory(agent, distribution),
          };
    if (Option.isSome(receipt)) {
      const installed = yield* discoverUvGlobalPackage(
        agent,
        packageSpec,
        managerPath,
        packageEnvironment,
      );
      if (Option.isSome(installed)) return installed.value;
    }

    const discover =
      distribution === "npx"
        ? () => discoverNpmGlobalPackage(agent, packageSpec, managerPath, packageEnvironment)
        : () => discoverUvGlobalPackage(agent, packageSpec, managerPath, packageEnvironment);
    const existing = yield* discover();
    if (Option.isSome(existing)) {
      yield* writePackageReceipt(existing.value);
      return existing.value;
    }

    const managerDirectory = yield* managerBinDirectory(managerPath);
    const installEnvironment = withPreferredPath(packageEnvironment, managerDirectory, platform);
    if (distribution === "npx") {
      const npmEnvironment = acpRegistryInstallEnvironment(
        packageSpec,
        installEnvironment,
        path.join(packageRoot, ".grok-install"),
      );
      const npmInstall = (env: NodeJS.ProcessEnv) =>
        // The user chose this agent, so its own install script runs even when
        // their npm config ignores scripts: Grok builds its binary there.
        runCommand(managerPath, ["install", "--global", packageSpec, "--ignore-scripts=false"], {
          env,
          timeout: PACKAGE_INSTALL_TIMEOUT,
          truncatedOutputReason: "install_failed",
        });
      yield* npmInstall(npmEnvironment).pipe(
        Effect.catchIf(
          (error) => shouldRetryOnPublicNpmRegistry(error.detail, npmEnvironment),
          (refused) =>
            Effect.logWarning("ACP Registry npm install refused; retrying on npmjs", {
              packageSpec,
              detail: refused.detail,
            }).pipe(
              Effect.andThen(
                npmInstall({ ...npmEnvironment, npm_config_registry: PUBLIC_NPM_REGISTRY }),
              ),
              Effect.mapError(
                (retry) =>
                  new AcpRegistryError({
                    reason: retry.reason,
                    detail: `${retry.detail}\nYour default npm registry refused first: ${refused.detail}`,
                  }),
              ),
            ),
        ),
      );
    } else {
      yield* runCommand(managerPath, ["tool", "install", "--force", packageSpec], {
        env: installEnvironment,
        timeout: PACKAGE_INSTALL_TIMEOUT,
        truncatedOutputReason: "install_failed",
      });
    }

    if (distribution === "npx") {
      const installed = yield* inspectNpmGlobalPackage(
        agent,
        packageSpec,
        managerPath,
        packageEnvironment,
      );
      if ("miss" in installed) {
        return yield* new AcpRegistryError({
          reason: "install_failed",
          detail: `ACP Registry installed ${packageSpec}, but could not resolve its command: ${installed.miss}`,
        });
      }
      yield* writePackageReceipt(installed.receipt);
      return installed.receipt;
    }

    const installed = yield* discoverUvGlobalPackage(
      agent,
      packageSpec,
      managerPath,
      packageEnvironment,
    );
    if (Option.isNone(installed)) {
      return yield* new AcpRegistryError({
        reason: "install_failed",
        detail: `ACP Registry installed ${packageSpec}, but could not resolve its global command.`,
      });
    }
    yield* writePackageReceipt(installed.value);
    return installed.value;
  });

  const acquireInstallLock = Effect.fn("AcpRegistryCatalog.acquireInstallLock")(function* (
    lockPath: string,
  ) {
    for (let attempt = 0; attempt < INSTALL_LOCK_RETRY_COUNT; attempt += 1) {
      const acquired = yield* fileSystem.writeFileString(lockPath, "", { flag: "wx" }).pipe(
        Effect.as(true),
        Effect.catch((error) =>
          isAlreadyExists(error) ? Effect.succeed(false) : Effect.fail(error),
        ),
      );
      if (acquired) return;
      const now = yield* Clock.currentTimeMillis;
      const lockInfo = yield* fileSystem.stat(lockPath).pipe(Effect.option);
      const mtime = Option.flatMap(lockInfo, (info) => info.mtime);
      if (Option.isSome(mtime) && now - mtime.value.getTime() > INSTALL_LOCK_STALE_MS) {
        yield* fileSystem.remove(lockPath, { force: true });
        continue;
      }
      yield* Effect.sleep(INSTALL_LOCK_RETRY_DELAY);
    }
    return yield* new AcpRegistryError({
      reason: "install_failed",
      detail: `Timed out waiting for ACP Registry install lock ${lockPath}.`,
    });
  });

  const assertExecutableInRoot = Effect.fn("AcpRegistryCatalog.assertExecutableInRoot")(function* (
    root: string,
    executablePath: string,
    options?: { readonly makeExecutable?: boolean },
  ) {
    const rootRealPath = yield* fileSystem.realPath(root);
    const executableRealPath = yield* fileSystem.realPath(executablePath);
    const relative = path.relative(rootRealPath, executableRealPath);
    if (leavesFolder(path, relative)) {
      return yield* new AcpRegistryError({
        reason: "archive_invalid",
        detail: "ACP Registry archive command resolves outside its installation directory.",
      });
    }
    // chmod follows symlinks, so the mode changes only once the real path is known to be inside.
    if (options?.makeExecutable && platform !== "win32") {
      yield* fileSystem.chmod(executableRealPath, 0o755);
    }
    const info = yield* fileSystem.stat(executableRealPath);
    const hasExecutableMode = platform === "win32" || (info.mode & 0o111) !== 0;
    if (info.type !== "File" || !hasExecutableMode) {
      return yield* new AcpRegistryError({
        reason: "archive_invalid",
        detail: "ACP Registry archive command is not a regular executable file.",
      });
    }
    return executableRealPath;
  });

  // A legacy npm wrapper is insufficient: it can launch the user's unrelated global Grok.
  const hasManagedPackageRuntime = (
    agent: AcpRegistryAgent,
    distribution: "npx" | "uvx",
    packageSpec: string,
  ) =>
    distribution === "npx" && packageSpec.startsWith("@xai-official/grok@")
      ? assertExecutableInRoot(
          packageInstallRoot(agent, distribution),
          path.join(
            packageInstallRoot(agent, distribution),
            ".grok-install",
            "bin",
            platform === "win32" ? "grok.exe" : "grok",
          ),
        ).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        )
      : Effect.succeed(true);

  const binaryPaths = (agent: AcpRegistryAgent, target: typeof AcpRegistryBinaryTarget.Type) => {
    const commandSegments = normalizeRegistryCommandPath(target.cmd);
    if (platformTarget === undefined || commandSegments === undefined) return undefined;
    const installRoot = path.join(agentInstallRoot(agent), platformTarget);
    return {
      commandSegments,
      installRoot,
      executablePath: path.join(installRoot, ...commandSegments),
    };
  };

  // A registry version bump must not strand a binary agent that is already
  // prepared, as it does not for package agents. Use the newest earlier version
  // folder whose executable for this platform is still in place.
  const findRetainedBinary = Effect.fn("AcpRegistryCatalog.findRetainedBinary")(function* (
    agent: AcpRegistryAgent,
    target: typeof AcpRegistryBinaryTarget.Type,
  ) {
    const versions = yield* fileSystem
      .readDirectory(path.join(installsDirectory, agent.id))
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const candidates = versions
      .flatMap((entry) => {
        try {
          const version = decodeURIComponent(entry);
          // Only folders this catalog wrote, and only earlier versions: a pulled
          // newer release must not outrank the registry's current one.
          return encodeURIComponent(version) === entry &&
            compareSemverVersions(version, agent.version) < 0
            ? [version]
            : [];
        } catch {
          return [];
        }
      })
      .toSorted((left, right) => compareSemverVersions(right, left));
    for (const version of candidates) {
      const paths = binaryPaths({ ...agent, version }, target);
      if (paths === undefined) continue;
      const exists = yield* fileSystem
        .exists(paths.executablePath)
        .pipe(Effect.orElseSucceed(() => false));
      if (!exists) continue;
      const valid = yield* assertExecutableInRoot(paths.installRoot, paths.executablePath).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
      if (valid) return Option.some({ version, executablePath: paths.executablePath });
    }
    return Option.none<{ readonly version: string; readonly executablePath: string }>();
  });

  const installBinary = Effect.fn("AcpRegistryCatalog.installBinary")(function* (
    agent: AcpRegistryAgent,
    target: typeof AcpRegistryBinaryTarget.Type,
  ) {
    if (platformTarget === undefined) {
      return yield* new AcpRegistryError({
        reason: "unsupported_platform",
        detail: `ACP Registry does not support platform ${platform}-${architecture}.`,
      });
    }
    const paths = binaryPaths(agent, target);
    if (paths === undefined) {
      return yield* new AcpRegistryError({
        reason: "archive_invalid",
        detail: `ACP Registry agent ${agent.id} declares an unsafe command path '${target.cmd}'.`,
      });
    }
    const { commandSegments, installRoot, executablePath } = paths;
    if (yield* fileSystem.exists(executablePath).pipe(Effect.orElseSucceed(() => false))) {
      return yield* assertExecutableInRoot(installRoot, executablePath).pipe(
        Effect.mapError((cause) =>
          isAcpRegistryError(cause)
            ? cause
            : new AcpRegistryError({
                reason: "install_failed",
                detail: `Could not validate cached ACP Registry agent ${agent.id}.`,
                cause,
              }),
        ),
      );
    }

    yield* fileSystem.makeDirectory(path.dirname(installRoot), { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new AcpRegistryError({
            reason: "install_failed",
            detail: `Could not create ACP Registry cache for ${agent.id}.`,
            cause,
          }),
      ),
    );
    const lockPath = `${installRoot}.lock`;
    yield* acquireInstallLock(lockPath).pipe(
      Effect.mapError((cause) =>
        isAcpRegistryError(cause)
          ? cause
          : new AcpRegistryError({
              reason: "install_failed",
              detail: `Could not acquire install lock for ACP Registry agent ${agent.id}.`,
              cause,
            }),
      ),
    );

    return yield* Effect.gen(function* () {
      if (yield* fileSystem.exists(executablePath).pipe(Effect.orElseSucceed(() => false))) {
        return yield* assertExecutableInRoot(installRoot, executablePath);
      }
      const temporaryRoot = yield* fileSystem.makeTempDirectoryScoped({
        directory: path.dirname(installRoot),
        prefix: `.${agent.id}-install-`,
      });
      const extractionRoot = path.join(temporaryRoot, "extracted");
      yield* fileSystem.makeDirectory(extractionRoot, { recursive: true });
      const kind = archiveKind(target.archive);
      const archivePath = path.join(temporaryRoot, archiveFileName(kind));
      const response = yield* httpClient.execute(HttpClientRequest.get(target.archive)).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.mapError(
          (cause) =>
            new AcpRegistryError({
              reason: "download_failed",
              detail: `Could not download ACP Registry agent ${agent.id} ${agent.version}.`,
              cause,
            }),
        ),
        Effect.timeoutOrElse({
          duration: ARCHIVE_REQUEST_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new AcpRegistryError({
                reason: "download_failed",
                detail: `Timed out downloading ACP Registry agent ${agent.id} ${agent.version}.`,
              }),
            ),
        }),
      );
      // Hash while streaming: archives can be up to MAX_ARCHIVE_BYTES, and
      // Effect's Crypto only digests a whole buffer.
      const hash = sha256.create();
      let downloadedBytes = 0;
      yield* response.stream.pipe(
        Stream.tap((chunk) => {
          if (downloadedBytes + chunk.byteLength > MAX_ARCHIVE_BYTES) {
            return Effect.fail(
              new AcpRegistryError({
                reason: "archive_invalid",
                detail: `ACP Registry agent ${agent.id} archive exceeds ${MAX_ARCHIVE_BYTES} bytes.`,
              }),
            );
          }
          downloadedBytes += chunk.byteLength;
          hash.update(chunk);
          return Effect.void;
        }),
        Stream.run(fileSystem.sink(archivePath)),
        Effect.mapError((cause) =>
          isAcpRegistryError(cause)
            ? cause
            : new AcpRegistryError({
                reason: "download_failed",
                detail: `Could not save ACP Registry agent ${agent.id} ${agent.version}.`,
                cause,
              }),
        ),
        Effect.timeoutOrElse({
          duration: ARCHIVE_REQUEST_TIMEOUT,
          orElse: () =>
            Effect.fail(
              new AcpRegistryError({
                reason: "download_failed",
                detail: `Timed out reading ACP Registry agent ${agent.id} download.`,
              }),
            ),
        }),
      );
      if (target.sha256 !== undefined) {
        const actual = Hex.encode(hash.digest());
        if (actual !== target.sha256.toLowerCase()) {
          return yield* new AcpRegistryError({
            reason: "checksum_mismatch",
            detail: `ACP Registry agent ${agent.id} download did not match its declared SHA-256.`,
          });
        }
      }

      if (kind === "raw") {
        const targetPath = path.join(extractionRoot, ...commandSegments);
        yield* fileSystem.makeDirectory(path.dirname(targetPath), { recursive: true });
        yield* fileSystem.rename(archivePath, targetPath);
      } else {
        const listArgs =
          kind === "tar_gz"
            ? ["-tzf", archivePath]
            : kind === "tar_bz2"
              ? ["-tjf", archivePath]
              : platform === "win32"
                ? ["-tf", archivePath]
                : undefined;
        const entries =
          listArgs === undefined
            ? yield* runCommand("unzip", ["-Z1", archivePath])
            : yield* runCommand("tar", listArgs);
        if (!validateArchiveEntries(entries)) {
          return yield* new AcpRegistryError({
            reason: "archive_invalid",
            detail: `ACP Registry agent ${agent.id} archive contains an unsafe path.`,
          });
        }
        if (kind === "zip" && platform !== "win32") {
          yield* runCommand("unzip", ["-q", archivePath, "-d", extractionRoot]);
        } else {
          const extractFlag = kind === "tar_gz" ? "-xzf" : kind === "tar_bz2" ? "-xjf" : "-xf";
          yield* runCommand("tar", [extractFlag, archivePath, "-C", extractionRoot]);
        }
      }

      const stagedExecutable = path.join(extractionRoot, ...commandSegments);
      if (!(yield* fileSystem.exists(stagedExecutable).pipe(Effect.orElseSucceed(() => false)))) {
        return yield* new AcpRegistryError({
          reason: "archive_invalid",
          detail: `ACP Registry archive for ${agent.id} did not contain '${target.cmd}'.`,
        });
      }
      yield* assertExecutableInRoot(extractionRoot, stagedExecutable, { makeExecutable: true });
      yield* fileSystem.remove(installRoot, { recursive: true, force: true });
      yield* fileSystem.rename(extractionRoot, installRoot);
      return yield* assertExecutableInRoot(installRoot, executablePath);
    }).pipe(
      Effect.scoped,
      Effect.ensuring(fileSystem.remove(lockPath, { force: true }).pipe(Effect.ignore)),
      Effect.mapError((cause) =>
        isAcpRegistryError(cause)
          ? cause
          : new AcpRegistryError({
              reason: "install_failed",
              detail: `Could not install ACP Registry agent ${agent.id}.`,
              cause,
            }),
      ),
    );
  });

  const findAgent = Effect.fn("AcpRegistryCatalog.findAgent")(function* (
    registry: AcpRegistryIndex,
    agentId: string,
  ) {
    const agent = registry.agents.find((candidate) => candidate.id === agentId.trim());
    if (agent === undefined) {
      return yield* new AcpRegistryError({
        reason: "agent_not_found",
        detail: `ACP Registry does not contain agent '${agentId.trim()}'.`,
      });
    }
    return agent;
  });

  const compatibleDistribution = Effect.fn("AcpRegistryCatalog.compatibleDistribution")(function* (
    agent: AcpRegistryAgent,
    preference: AcpRegistryDistributionPreference,
  ) {
    const distribution = resolveAcpRegistryDistribution({
      agent,
      preference,
      platformTarget,
    });
    if (distribution === undefined) {
      return yield* new AcpRegistryError({
        reason: platformTarget === undefined ? "unsupported_platform" : "unsupported_distribution",
        detail: `ACP Registry agent ${agent.id} has no ${preference === "auto" ? "compatible" : preference} distribution for ${platform}-${architecture}.`,
      });
    }
    return distribution;
  });

  const search: AcpRegistryCatalog["Service"]["search"] = (input) =>
    Effect.gen(function* () {
      const registry = yield* refreshRegistry();
      const ranked = registry.agents.flatMap((agent) => {
        const distribution = resolveAcpRegistryDistribution({
          agent,
          preference: "auto",
          platformTarget,
        });
        const rank = searchRank(agent, input.query);
        const packageManager =
          distribution === undefined ? undefined : packageManagerFor(distribution.kind);
        const packageManagerAvailable =
          packageManager === undefined ||
          resolveExecutable(packageManager, platform, hostEnvironment) !== undefined;
        return distribution === undefined || rank === undefined || !packageManagerAvailable
          ? []
          : [{ agent, distribution, rank }];
      });
      ranked.sort(
        (left, right) =>
          left.rank - right.rank ||
          compareText(left.agent.name.toLowerCase(), right.agent.name.toLowerCase()) ||
          compareText(left.agent.id, right.agent.id),
      );
      return {
        agents: ranked.slice(0, MAX_SEARCH_RESULTS).map(({ agent, distribution }) => ({
          id: agent.id,
          name: agent.name,
          version: agent.version,
          description: agent.description,
          authors: agent.authors ?? [],
          license: agent.license ?? null,
          website: agent.website ?? null,
          repository: agent.repository ?? null,
          icon: agent.icon ?? null,
          distribution: distribution.kind,
          integrity:
            distribution.kind === "binary" && distribution.binaryTarget?.sha256 !== undefined
              ? "sha256"
              : "registry",
        })),
      } satisfies AcpRegistrySearchResult;
    });

  // A prepared package command lives in a versioned tools folder that only
  // Persi terminals have on PATH. Link it into the user's own command
  // folder so a system terminal or SSH session on this machine runs it by name
  // too. A command the user put there themselves is never replaced.
  const SHIM_MARKER = "@rem SpecWithCode managed command";
  /** A link or shim this code made earlier, which it may update. */
  const isManagedUserCommand = (commandPath: string) =>
    platform === "win32"
      ? fileSystem.readFileString(commandPath).pipe(
          Effect.map((content) => content.startsWith(SHIM_MARKER)),
          Effect.orElseSucceed(() => false),
        )
      : fileSystem.readLink(commandPath).pipe(
          Effect.map((target) => target.startsWith(`${installsDirectory}${path.sep}`)),
          Effect.orElseSucceed(() => false),
        );
  const exposeUserCommand = (executablePath: string) =>
    Effect.gen(function* () {
      const command = path.basename(executablePath);
      // A command the machine already has elsewhere on PATH stays the one it runs.
      const existing = resolveExecutable(command, platform, hostEnvironment);
      if (
        existing !== undefined &&
        !existing.startsWith(`${installsDirectory}${path.sep}`) &&
        !(yield* isManagedUserCommand(existing))
      ) {
        return;
      }
      if (platform === "win32") {
        // On PATH for every Windows 10+ user without editing the environment.
        const localAppData = hostEnvironment.LOCALAPPDATA;
        if (!localAppData) return;
        const directory = path.join(localAppData, "Microsoft", "WindowsApps");
        if (!(yield* fileSystem.exists(directory))) return;
        const shim = path.join(directory, `${command.replace(/\.(?:cmd|bat|exe)$/iu, "")}.cmd`);
        const current = yield* fileSystem.readFileString(shim).pipe(Effect.option);
        if (Option.isSome(current) && !current.value.startsWith(SHIM_MARKER)) return;
        yield* fileSystem.writeFileString(
          shim,
          `${SHIM_MARKER}\r\n@call "${executablePath}" %*\r\n`,
        );
        return;
      }
      const home = hostEnvironment.HOME;
      if (!home) return;
      const directory = path.join(home, ".local", "bin");
      const link = path.join(directory, command);
      const current = yield* fileSystem.readLink(link).pipe(Effect.option);
      if (Option.isSome(current)) {
        if (current.value === executablePath) return;
        if (!current.value.startsWith(`${installsDirectory}${path.sep}`)) return;
        yield* fileSystem.remove(link);
      } else if (yield* fileSystem.exists(link)) {
        return;
      }
      yield* fileSystem.makeDirectory(directory, { recursive: true });
      yield* fileSystem.symlink(executablePath, link);
    }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("could not expose the prepared ACP command to system terminals", {
          executablePath,
          cause,
        }),
      ),
    );

  const prepare: AcpRegistryCatalog["Service"]["prepare"] = (input) =>
    Effect.gen(function* () {
      // Installing runs the package's own scripts, which rules can forbid.
      const refusal = teamRulesDriverRefusal(yield* currentTeamRules, "acpRegistry");
      if (refusal !== null) {
        return yield* new AcpRegistryError({
          reason: "provider_configuration_failed",
          detail: refusal.message,
        });
      }
      const registry = yield* refreshRegistry();
      const agent = yield* findAgent(registry, input.agentId);
      const distribution = yield* compatibleDistribution(agent, "auto");
      let executablePath: string | undefined;
      if (distribution.kind === "binary") {
        // A PATH executable can be a different version with different ACP
        // capabilities. Only an explicit command override opts into that copy.
        yield* installSemaphore.withPermits(1)(
          installBinary(agent, distribution.binaryTarget!).pipe(
            Effect.tap(() => reservePreparedBinary(agent.id)),
          ),
        );
      } else {
        const receipt = yield* installSemaphore.withPermits(1)(
          ensureGlobalPackage(agent, distribution.kind, distribution.packageName!, hostEnvironment),
        );
        // Grok's npm wrapper can launch an unrelated global Grok; the managed
        // native binary is what this install actually runs.
        executablePath = receipt.packageSpec.startsWith("@xai-official/grok@")
          ? yield* assertExecutableInRoot(
              packageInstallRoot(agent, "npx"),
              path.join(
                packageInstallRoot(agent, "npx"),
                ".grok-install",
                "bin",
                platform === "win32" ? "grok.exe" : "grok",
              ),
            ).pipe(Effect.orElseSucceed(() => receipt.executablePath))
          : receipt.executablePath;
        yield* exposeUserCommand(executablePath);
      }
      return {
        agentId: agent.id,
        version: agent.version,
        distribution: distribution.kind,
        prepared: true,
        ...(executablePath ? { executablePath } : {}),
      } satisfies AcpRegistryPrepareResult;
    });

  const validateLocalExecutable = (command: string) =>
    platform === "win32" && /\.(?:cmd|bat)$/iu.test(command)
      ? Effect.fail(
          new AcpRegistryError({
            reason: "runner_unavailable",
            detail:
              "Local ACP commands launch without a shell. For a Windows batch wrapper, configure the underlying executable (for example node.exe) and pass the script path as an argument.",
          }),
        )
      : Effect.void;

  const inspect: AcpRegistryCatalog["Service"]["inspect"] = (settings, environment, options) =>
    Effect.gen(function* () {
      if (settings.source === "local") {
        const command = settings.commandPath.trim();
        if (!command) return { status: "unconfigured" } as const;
        const executable = resolveExecutable(command, platform, environment ?? hostEnvironment);
        if (executable !== undefined) yield* validateLocalExecutable(executable);
        return executable === undefined
          ? ({
              status: "missing_runner",
              version: null,
              distribution: "local",
            } as const)
          : ({ status: "ready", agentId: command, version: null, distribution: "local" } as const);
      }
      const agentId = settings.agentId.trim();
      if (agentId.length === 0) return { status: "unconfigured" } as const;
      const registry = options?.refreshIfStale
        ? yield* loadRegistry()
        : yield* loadCachedRegistry();
      const agent = registry.agents.find((candidate) => candidate.id === agentId);
      if (agent === undefined) return { status: "not_found", agentId } as const;
      const documentationUrl = agent.website ?? agent.repository;
      const distribution = resolveAcpRegistryDistribution({
        agent,
        preference: settings.distribution,
        platformTarget,
      });
      if (distribution === undefined) {
        return { status: "unsupported", agentId, version: agent.version } as const;
      }

      const commandOverride = settings.commandPath.trim();
      if (commandOverride.length > 0) {
        const available =
          resolveExecutable(commandOverride, platform, environment ?? hostEnvironment) !==
          undefined;
        return available
          ? ({
              status: "ready",
              agentId,
              // The catalog version does not describe an overridden executable.
              version: null,
              distribution: distribution.kind,
              ...(documentationUrl ? { documentationUrl } : {}),
            } as const)
          : ({
              status: "missing_runner",
              agentId,
              version: agent.version,
              distribution: distribution.kind,
              runner: commandOverride,
            } as const);
      }

      if (distribution.kind === "binary") {
        return yield* installSemaphore.withPermits(1)(
          Effect.gen(function* () {
            const paths = binaryPaths(agent, distribution.binaryTarget!);
            if (paths === undefined) {
              return { status: "unsupported", agentId, version: agent.version } as const;
            }
            yield* consumePreparedBinaryReservation(agent.id);
            const exists = yield* fileSystem
              .exists(paths.executablePath)
              .pipe(Effect.orElseSucceed(() => false));
            if (!exists) {
              const retained = yield* findRetainedBinary(agent, distribution.binaryTarget!);
              if (Option.isSome(retained)) {
                return {
                  status: "ready",
                  agentId,
                  agentName: agent.name,
                  version: retained.value.version,
                  availableVersion: agent.version,
                  distribution: "binary",
                  ...(documentationUrl ? { documentationUrl } : {}),
                } as const;
              }
              return {
                status: "unprepared",
                agentId,
                version: agent.version,
                distribution: "binary",
              } as const;
            }
            yield* assertExecutableInRoot(paths.installRoot, paths.executablePath).pipe(
              Effect.mapError((cause) =>
                isAcpRegistryError(cause)
                  ? cause
                  : new AcpRegistryError({
                      reason: "install_failed",
                      detail: `Could not validate cached ACP Registry agent ${agent.id}.`,
                      cause,
                    }),
              ),
            );
            return {
              status: "ready",
              agentId,
              version: agent.version,
              distribution: "binary",
              ...(documentationUrl ? { documentationUrl } : {}),
            } as const;
          }),
        );
      }

      const runner = packageManagerFor(distribution.kind)!;
      const resolvedManagerPath = resolveExecutable(
        runner,
        platform,
        requiresExplicitAcpPreparation(agent.id, distribution.packageName)
          ? hostEnvironment
          : (environment ?? hostEnvironment),
      );
      const managerPath =
        resolvedManagerPath === undefined
          ? undefined
          : yield* stableManagerPath(resolvedManagerPath);
      if (resolvedManagerPath !== undefined && managerPath !== undefined) {
        yield* migrateLegacyReceipt(
          agent,
          distribution.kind,
          distribution.packageName!,
          resolvedManagerPath,
          managerPath,
        );
      }
      const available = managerPath !== undefined;
      if (managerPath && requiresExplicitAcpPreparation(agent.id, distribution.packageName)) {
        const receipt = yield* readPackageReceipt(
          agent,
          distribution.kind,
          distribution.packageName!,
          managerPath,
        );
        if (Option.isNone(receipt)) {
          const retained = yield* readRetainedPackageReceipt(
            agent,
            distribution.kind,
            distribution.packageName!,
            managerPath,
          );
          if (Option.isNone(retained)) {
            return {
              status: "unprepared",
              agentId,
              version: agent.version,
              distribution: distribution.kind,
            } as const;
          }
          return {
            status: "ready",
            agentId,
            agentName: agent.name,
            version: retained.value.agentVersion,
            availableVersion: agent.version,
            distribution: distribution.kind,
            ...(documentationUrl ? { documentationUrl } : {}),
          } as const;
        }
      }
      return available
        ? ({
            status: "ready",
            agentId,
            version: agent.version,
            distribution: distribution.kind,
            ...(documentationUrl ? { documentationUrl } : {}),
          } as const)
        : ({
            status: "missing_runner",
            agentId,
            version: agent.version,
            distribution: distribution.kind,
            runner,
          } as const);
    });

  const resolve: AcpRegistryCatalog["Service"]["resolve"] = (settings, cwd, environment) =>
    Effect.gen(function* () {
      if (settings.source === "local") {
        const executable = settings.commandPath.trim();
        if (!executable) {
          return yield* new AcpRegistryError({
            reason: "agent_not_configured",
            detail: "Local ACP provider requires an executable.",
          });
        }
        const env = environment ?? hostEnvironment;
        const command = resolveExecutable(executable, platform, env);
        if (command === undefined) {
          return yield* new AcpRegistryError({
            reason: "runner_unavailable",
            detail: "Local ACP executable is not available on this environment's PATH.",
          });
        }
        yield* validateLocalExecutable(command);
        return {
          distribution: "local",
          spawn: { command, args: settings.commandArgs, cwd, env, shell: false },
        } satisfies ResolvedAcpRegistryAgent;
      }
      const agentId = settings.agentId.trim();
      if (agentId.length === 0) {
        return yield* new AcpRegistryError({
          reason: "agent_not_configured",
          detail: "ACP Registry provider requires a registry agent ID.",
        });
      }
      const registry = yield* loadRegistry();
      const agent = yield* findAgent(registry, agentId);
      const distribution = yield* compatibleDistribution(agent, settings.distribution);

      let command: string;
      let args: ReadonlyArray<string>;
      let commandBinDirectory: string | undefined;
      const effectiveEnvironment = environment ?? hostEnvironment;
      const commandOverride = settings.commandPath.trim();
      if (commandOverride.length > 0) {
        const resolvedOverride = resolveExecutable(commandOverride, platform, effectiveEnvironment);
        if (resolvedOverride === undefined) {
          return yield* new AcpRegistryError({
            reason: "runner_unavailable",
            detail: `ACP Registry agent ${agent.id} requires '${commandOverride}', but it is not available on this provider instance's PATH.`,
          });
        }
        command = resolvedOverride;
        args = distribution.args;
      } else if (distribution.kind === "npx" || distribution.kind === "uvx") {
        const installed = yield* installSemaphore.withPermits(1)(
          ensureGlobalPackage(
            agent,
            distribution.kind,
            distribution.packageName!,
            effectiveEnvironment,
            !requiresExplicitAcpPreparation(agent.id, distribution.packageName),
          ),
        );
        // A retained earlier install lives under its own version's folder.
        const installedRoot = packageInstallRoot(
          { ...agent, version: installed.agentVersion },
          distribution.kind,
        );
        command = distribution.packageName?.startsWith("@xai-official/grok@")
          ? yield* assertExecutableInRoot(
              installedRoot,
              path.join(
                installedRoot,
                ".grok-install",
                "bin",
                platform === "win32" ? "grok.exe" : "grok",
              ),
            ).pipe(
              Effect.mapError(
                (cause) =>
                  new AcpRegistryError({
                    reason: "install_failed",
                    detail:
                      "The managed Grok native executable is missing or invalid. Prepare the provider again.",
                    cause,
                  }),
              ),
            )
          : installed.executablePath;
        args = distribution.args;
        commandBinDirectory = installed.binDirectory;
      } else {
        const target = distribution.binaryTarget!;
        command = yield* installSemaphore.withPermits(1)(
          Effect.gen(function* () {
            const current = binaryPaths(agent, target);
            const currentExists =
              current !== undefined &&
              (yield* fileSystem
                .exists(current.executablePath)
                .pipe(Effect.orElseSucceed(() => false)));
            if (!currentExists) {
              const retained = yield* findRetainedBinary(agent, target);
              if (Option.isSome(retained)) {
                yield* Effect.logWarning(
                  "launching the prepared ACP Registry agent version; the registry version is not prepared",
                  {
                    agentId: agent.id,
                    preparedVersion: retained.value.version,
                    registryVersion: agent.version,
                  },
                );
                return retained.value.executablePath;
              }
            }
            return yield* installBinary(agent, target);
          }).pipe(Effect.tap(() => consumePreparedBinaryReservation(agent.id))),
        );
        args = distribution.args;
      }

      const baseSpawnEnvironment = {
        ...effectiveEnvironment,
        ...distribution.env,
      };
      // A bin folder holding the PATH delimiter would split into other search
      // locations; the agent starts by full path, so leave PATH as it is.
      const spawnEnvironment =
        commandBinDirectory === undefined ||
        commandBinDirectory.includes(platform === "win32" ? ";" : ":")
          ? baseSpawnEnvironment
          : withPreferredPath(baseSpawnEnvironment, commandBinDirectory, platform);

      return {
        agent,
        distribution: distribution.kind,
        spawn: {
          command,
          args: acpRegistryLaunchArgs(agent.id, distribution.packageName, args),
          cwd,
          env: spawnEnvironment,
        },
      } satisfies ResolvedAcpRegistryAgent;
    });

  const uninstallManagedBinary: AcpRegistryCatalog["Service"]["uninstallManagedBinary"] = (input) =>
    serverSettings
      .withSettingsSnapshot((settings) =>
        installSemaphore.withPermits(1)(
          Effect.gen(function* () {
            const safeAgentId = yield* decodeBoundedAgentId(input.agentId).pipe(
              Effect.mapError(
                (cause) =>
                  new AcpRegistryError({
                    reason: "install_failed",
                    detail: "ACP Registry managed binary uninstall received an invalid agent ID.",
                    cause,
                  }),
              ),
            );
            const isReferenced = Object.values(settings.providerInstances).some((instance) => {
              if (
                instance.driver !== "acpRegistry" ||
                instance.config === null ||
                typeof instance.config !== "object"
              )
                return false;
              const config = instance.config as Record<string, unknown>;
              return (
                config.source !== "local" &&
                typeof config.agentId === "string" &&
                config.agentId.trim() === safeAgentId
              );
            });
            if (isReferenced) {
              yield* consumePreparedBinaryReservation(safeAgentId);
              return { agentId: safeAgentId, removed: false };
            }
            if (yield* hasPreparedBinaryReservation(safeAgentId)) {
              return { agentId: safeAgentId, removed: false };
            }
            const agentRoot = path.join(installsDirectory, safeAgentId);
            const existed = yield* fileSystem.exists(agentRoot).pipe(
              Effect.mapError(
                (cause) =>
                  new AcpRegistryError({
                    reason: "install_failed",
                    detail: `Could not inspect the managed binary cache for ACP Registry agent ${safeAgentId}.`,
                    cause,
                  }),
              ),
            );
            if (!existed) return { agentId: safeAgentId, removed: false };

            let removed = false;
            yield* Effect.gen(function* () {
              for (const version of yield* fileSystem.readDirectory(agentRoot)) {
                const versionRoot = path.join(agentRoot, version);
                for (const entry of yield* fileSystem.readDirectory(versionRoot)) {
                  if (!/^(?:darwin|linux|windows)-(?:aarch64|x86_64)$/u.test(entry)) continue;
                  yield* fileSystem.remove(path.join(versionRoot, entry), {
                    recursive: true,
                    force: true,
                  });
                  removed = true;
                }
                if ((yield* fileSystem.readDirectory(versionRoot)).length === 0)
                  yield* fileSystem.remove(versionRoot, { recursive: true });
              }
              if ((yield* fileSystem.readDirectory(agentRoot)).length === 0)
                yield* fileSystem.remove(agentRoot, { recursive: true });
            }).pipe(
              Effect.mapError(
                (cause) =>
                  new AcpRegistryError({
                    reason: "install_failed",
                    detail: `Could not remove managed binaries for ACP Registry agent ${safeAgentId}.`,
                    cause,
                  }),
              ),
            );
            return { agentId: safeAgentId, removed };
          }),
        ),
      )
      .pipe(
        Effect.catchTags({
          ServerSettingsError: (cause) =>
            new AcpRegistryError({
              reason: "install_failed",
              detail:
                "Could not read provider settings while checking managed ACP binary references.",
              cause,
            }),
        }),
      );

  return AcpRegistryCatalog.of({
    search,
    prepare,
    inspect,
    resolve,
    uninstallManagedBinary,
  });
});
