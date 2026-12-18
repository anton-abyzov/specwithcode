/**
 * UsageMachineReport - what this machine recorded per subscription account.
 *
 * Reads the same transcripts as the usage summary, names each record's account
 * from the spans this service keeps (which account every provider instance was
 * signed in to, and when), and marks a session as Persi's when a thread
 * owns its native id. Providers that keep no transcript are read from the turns
 * Persi recorded. Clients merge the reports of every machine they reach.
 *
 * The spans are kept in `<stateDir>/usage-account-spans.json`, written at most
 * once a minute and on shutdown, with the limit readings that name the time
 * before them, so attribution does not fade as the limit history prunes. A
 * file rather than a table: it is small and costs only attribution detail to
 * lose. Claude sessions name their owner in the session file; which account
 * each owner is lives in `<stateDir>/usage-claude-session-owners.json`.
 *
 * @module usage/UsageMachineReport
 */
import {
  ClaudeSettings,
  ModelSelection,
  ProviderDriverKind,
  TurnTokenUsage,
  USAGE_MACHINE_REPORT_HOURLY_DAYS,
  USAGE_MACHINE_REPORT_MAX_DAYS,
  USAGE_MACHINE_REPORT_VERSION,
  UsageReadError,
  WS_METHODS,
  WsUsageMachineReportRpcGroup,
  type ServerProvider,
  type UsageDay,
  type UsageMachineAccount,
  type UsageMachineReport as UsageMachineReportResult,
  type UsageMachineReportInput,
} from "@specweave-studio/contracts";
import {
  isDeepSeekUsageSource,
  unknownUsageAccountKey,
  usageAccountKey,
  usageAccountKeyDriver,
} from "@specweave-studio/shared/usageAccountKey";
import { fingerprintKey } from "@specweave-studio/shared/usageMerge";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import { withReadSnapshot } from "@specweave-studio/shared/nodeSqliteClient";

import { writeFileStringAtomically } from "../atomicWrite.ts";
import * as ServerConfig from "../config.ts";
import { RpcInstrumentation } from "../observability/RpcInstrumentation.ts";
import { HostProcessEnvironment } from "@specweave-studio/shared/hostProcess";
import { claudeAccountConfigPath } from "../provider/loginWatch.ts";
import { resolveClaudeHomePath } from "../provider/Drivers/ClaudeHome.ts";
import { mergeProviderInstanceEnvironment } from "../provider/ProviderInstanceEnvironment.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import { reportingDriver, readRecordedTurns, uniqueTurns } from "./recordedUsage.ts";
import { totalsForTurn } from "./projectUsageAggregation.ts";
import {
  CLAUDE_SESSION_OWNERS_FILE,
  SESSION_HEAD_BYTES,
  decodeSessionOwnersFile,
  encodeSessionOwnersFile,
  learnOwnersFromVotes,
  observeSignedInOwner,
  parseSessionOwner,
  signedInOwnerOf,
} from "./claudeSessionOwners.ts";
import {
  CLAUDE_SHARED_OWNERS_FILE,
  decodeSharedOwnersFile,
  resolveOwnerAccount,
} from "./claudeSharedOwners.ts";
import {
  type AccountReading,
  type AccountSpan,
  USAGE_ACCOUNT_SPANS_FILE,
  decodeReadingsFile,
  decodeSpansFile,
  encodeSpansFile,
  keepReadings,
  makeAccountResolver,
  pruneSpans,
  recordSighting,
} from "./usageAccountSpans.ts";
import { makeDayFormatter, resolveModelAliases } from "./usageAggregation.ts";
import { UsageLimitHistory } from "./UsageLimitHistory.ts";
import { MachineReportBuilder } from "./usageMachineReportCore.ts";
import { createOverrideRateTable, parseRateTable, type RateTable } from "./usagePricing.ts";
import * as UsageService from "./UsageService.ts";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/**
 * Drivers whose usage the transcript scan already covers. Their recorded turns
 * are left out, or every in-app turn would count twice. Cursor is not here:
 * its scan source is the account's history from the vendor, the same on every
 * machine, so only recorded turns say which machine used it.
 */
export const TRANSCRIPT_DRIVERS = [
  "claudeAgent",
  "codex",
  "grok",
  "opencode",
  "antigravity",
] as const;

/** The driver behind a transcript provider kind. */
export function driverOfProvider(provider: string): string {
  return provider === "claude" ? "claudeAgent" : provider;
}

export const decodeRates = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Struct({ fetchedAtMs: Schema.Number, document: Schema.Unknown })),
);
const decodeTurnUsage = Schema.decodeUnknownOption(Schema.fromJsonString(TurnTokenUsage));
const decodeSelection = Schema.decodeUnknownOption(Schema.fromJsonString(ModelSelection));
const decodeDriver = Schema.decodeUnknownOption(ProviderDriverKind);

export class UsageMachineReport extends Context.Service<
  UsageMachineReport,
  {
    readonly read: (
      input: UsageMachineReportInput,
    ) => Effect.Effect<UsageMachineReportResult, UsageReadError>;
  }
>()("specweave-studio/usage/UsageMachineReport") {}

/** Days between two `YYYY-MM-DD` days, inclusive of both. Null when either is not a date. */
function daySpan(sinceDay: string, untilDay: string): number | null {
  const since = Date.parse(`${sinceDay}T00:00:00Z`);
  const until = Date.parse(`${untilDay}T00:00:00Z`);
  if (Number.isNaN(since) || Number.isNaN(until)) return null;
  return Math.round((until - since) / DAY_MS) + 1;
}

/** @public Service construction is part of the canonical Effect module API. */
export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const history = yield* UsageLimitHistory;
  const usage = yield* UsageService.UsageService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const sql = yield* SqlClient.SqlClient;
  const filePath = path.join(config.stateDir, USAGE_ACCOUNT_SPANS_FILE);

  const spansRaw = yield* fs.readFileString(filePath).pipe(Effect.orElseSucceed(() => ""));
  const spans = decodeSpansFile(spansRaw);
  const keptReadings = decodeReadingsFile(spansRaw);
  const ownersPath = path.join(config.stateDir, CLAUDE_SESSION_OWNERS_FILE);
  const sessionOwners = decodeSessionOwnersFile(
    yield* fs.readFileString(ownersPath).pipe(Effect.orElseSucceed(() => "")),
  );
  // Bumped on every stored change; a save marks the version it wrote, so a
  // change during a write, or a failed write, is saved by the next flush.
  let version = 0;
  let savedVersion = 0;

  const ownerLock = yield* Semaphore.make(1);
  let ownerVersion = 0;
  let savedOwnerVersion = 0;
  const saveOwners = ownerLock.withPermit(
    Effect.gen(function* () {
      if (ownerVersion === savedOwnerVersion) return;
      const writing = ownerVersion;
      yield* writeFileStringAtomically({
        filePath: ownersPath,
        contents: encodeSessionOwnersFile(sessionOwners),
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.tap(() =>
          Effect.sync(() => {
            savedOwnerVersion = writing;
          }),
        ),
        Effect.catchCause((cause) => {
          return Effect.logWarning("could not save Claude session owners", { cause });
        }),
      );
    }),
  );

  const hostEnvironment = yield* HostProcessEnvironment;
  const decodeClaude = Schema.decodeOption(ClaudeSettings);
  // Observe sign-ins even when this machine has no transcripts and never opens Usage.
  const observeOwners = (current: ReadonlyArray<ServerProvider>) =>
    Effect.gen(function* () {
      const signedIn = current.filter(
        (provider) =>
          provider.driver === "claudeAgent" &&
          !isDeepSeekUsageSource(provider) &&
          provider.auth.status === "authenticated" &&
          provider.auth.email,
      );
      if (!signedIn.length) return;
      const config = yield* settings.getSettings;
      for (const provider of signedIn) {
        const explicit = config.providerInstances[provider.instanceId];
        if (explicit ? explicit.driver !== "claudeAgent" : provider.instanceId !== "claudeAgent")
          continue;
        const decoded = decodeClaude(
          explicit ? (explicit.config ?? {}) : config.providers.claudeAgent,
        );
        if (Option.isNone(decoded)) continue;
        const environment = mergeProviderInstanceEnvironment(
          explicit?.environment,
          hostEnvironment,
        );
        const home = yield* resolveClaudeHomePath(decoded.value, environment).pipe(
          Effect.provideService(Path.Path, path),
        );
        // Match ClaudeDriver. An old file inside the default .claude directory
        // must never shadow the active account in the user's home.
        const accountPath = yield* claudeAccountConfigPath(
          decoded.value.homePath.trim() || environment.CLAUDE_CONFIG_DIR?.trim() ? home : undefined,
        ).pipe(Effect.provideService(Path.Path, path));
        const account = signedInOwnerOf(
          yield* fs.readFileString(accountPath).pipe(Effect.orElseSucceed(() => "")),
        );
        if (
          observeSignedInOwner(
            sessionOwners,
            account,
            provider.auth.email,
            usageAccountKey(provider),
          )
        )
          ownerVersion += 1;
      }
    }).pipe(Effect.ignoreCause({ log: true }));

  const sight = (current: ReadonlyArray<ServerProvider>) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      for (const provider of current) {
        // Only a signed-in instance names an account; a signed-out one keeps its last span.
        if (
          provider.auth.status !== "authenticated" &&
          (provider.auth.status === "unauthenticated" ||
            !provider.usageLimits?.subscriptionKey?.startsWith("copilot:sha256:"))
        )
          continue;
        if (recordSighting(spans, provider.instanceId, usageAccountKey(provider), now)) {
          version += 1;
        }
      }
      yield* observeOwners(current);
      yield* saveOwners;
    });

  const flush = Effect.gen(function* () {
    if (version === savedVersion) return;
    const writing = version;
    pruneSpans(spans, yield* Clock.currentTimeMillis);
    yield* writeFileStringAtomically({
      filePath,
      contents: encodeSpansFile(spans, keptReadings),
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(Path.Path, path),
      Effect.andThen(
        Effect.sync(() => {
          savedVersion = writing;
        }),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("could not save usage account spans", { cause }),
      ),
    );
  });

  /** Limit readings of each driver, from the history (14 days). */
  const readHistoryReadings = Effect.gen(function* () {
    const byDriver = new Map<string, AccountReading[]>();
    const limitHistory = yield* history.read({ sinceHours: USAGE_MACHINE_REPORT_HOURLY_DAYS * 24 });
    for (const series of limitHistory.series) {
      const list = byDriver.get(series.driver) ?? [];
      for (const sample of series.samples) {
        const at = Date.parse(sample.at);
        if (!Number.isNaN(at)) list.push({ at, accountKey: series.accountKey });
      }
      byDriver.set(series.driver, list);
    }
    return byDriver;
  });

  /** Keeps the history's readings past its 14 days. Returns them by driver. */
  const keepHistoryReadings = Effect.gen(function* () {
    const byDriver = yield* readHistoryReadings;
    const now = yield* Clock.currentTimeMillis;
    for (const [driver, list] of byDriver) {
      if (keepReadings(keptReadings, driver, list, now)) version += 1;
    }
    return byDriver;
  });

  // The registry stream carries changes only, so seed it with what is there now.
  const sightings = yield* Stream.concat(
    Stream.fromEffect(providers.getProviders),
    providers.streamChanges,
  ).pipe(Stream.runForEach(sight), Effect.ignoreCause({ log: true }), Effect.forkScoped);
  let ticks = 0;
  const ticker = yield* Effect.forever(
    // A quiet registry still means the same accounts are signed in.
    Effect.sleep("60 seconds").pipe(
      Effect.andThen(providers.getProviders),
      Effect.flatMap(sight),
      // Hourly, so a machine nobody asks for a report still keeps its readings.
      Effect.andThen(
        Effect.suspend(() =>
          (ticks += 1) % 60 === 1
            ? keepHistoryReadings.pipe(Effect.asVoid, Effect.ignoreCause({ log: true }))
            : Effect.void,
        ),
      ),
      Effect.andThen(flush),
    ),
  ).pipe(Effect.forkScoped);
  // Stop both writers before retrying outstanding writes, including after sign-out.
  yield* Effect.addFinalizer(() =>
    Fiber.interrupt(sightings).pipe(
      Effect.andThen(Fiber.interrupt(ticker)),
      Effect.andThen(saveOwners),
      Effect.andThen(flush),
    ),
  );

  const failed = (detail: string) => (cause: unknown) =>
    new UsageReadError({ reason: "scanFailed", detail, cause });

  /** The first bytes of a file, or "" when it cannot be read. */
  const readHead = (file: string) =>
    fs.open(file, { flag: "r" }).pipe(
      Effect.flatMap((handle) => handle.readAlloc(SESSION_HEAD_BYTES)),
      Effect.map((bytes) => (Option.isSome(bytes) ? new TextDecoder().decode(bytes.value) : "")),
      Effect.scoped,
      Effect.orElseSucceed(() => ""),
    );

  /**
   * The owner of each wanted session in a Claude `projects` folder. A file's
   * owner line never changes, so each file is read once.
   */
  const ownersIn = (dir: string, wanted: ReadonlySet<string>) =>
    Effect.gen(function* () {
      const found = new Map<string, string>();
      let changed = false;
      const seen = new Set<string>();
      const projects = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => []));
      for (const project of projects) {
        const folder = path.join(dir, project);
        const names = yield* fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => []));
        for (const name of names) {
          if (!name.endsWith(".jsonl")) continue;
          const sessionId = name.slice(0, -".jsonl".length);
          const file = path.join(folder, name);
          seen.add(file);
          if (!wanted.has(sessionId)) continue;
          let owner = sessionOwners.files.get(file);
          if (owner === undefined) {
            const parsed = parseSessionOwner(yield* readHead(file));
            // A head too short to say is read again next time.
            if (parsed === undefined) continue;
            owner = parsed === null ? null : parsed.owner;
            sessionOwners.files.set(file, owner);
            changed = true;
          }
          if (owner !== null) found.set(sessionId, owner);
        }
      }
      // Files that are gone are forgotten, so the file stays as small as the folder.
      const prefix = dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`;
      for (const file of [...sessionOwners.files.keys()]) {
        if (file.startsWith(prefix) && !seen.has(file)) {
          sessionOwners.files.delete(file);
          changed = true;
        }
      }
      return { found, changed };
    });

  const read = Effect.fn("UsageMachineReport.read")(function* (input: UsageMachineReportInput) {
    const days = daySpan(input.sinceDay, input.untilDay);
    if (days === null || days < 1) {
      return yield* new UsageReadError({
        reason: "invalidWindow",
        detail: `sinceDay '${input.sinceDay}' is after untilDay '${input.untilDay}'`,
      });
    }
    if (days > USAGE_MACHINE_REPORT_MAX_DAYS) {
      return yield* new UsageReadError({
        reason: "invalidWindow",
        detail: `A machine report covers at most ${USAGE_MACHINE_REPORT_MAX_DAYS} days`,
      });
    }

    const now = yield* Clock.currentTimeMillis;
    const hourlySinceMs =
      Math.floor((now - USAGE_MACHINE_REPORT_HOURLY_DAYS * DAY_MS) / HOUR_MS) * HOUR_MS;
    // The scan reaches back far enough for the hourly series whatever range was asked.
    const hourlySinceDay = makeDayFormatter(input.timeZone)(hourlySinceMs);
    const scanSinceDay = (
      hourlySinceDay < input.sinceDay ? hourlySinceDay : input.sinceDay
    ) as UsageDay;

    const current = yield* providers.getProviders;
    yield* sight(current);
    const instances = new Map(current.map((provider) => [provider.instanceId as string, provider]));
    const instancesByDriver = new Map<string, ServerProvider[]>();
    for (const provider of current) {
      const driver = isDeepSeekUsageSource(provider) ? "deepseek" : provider.driver;
      const list = instancesByDriver.get(driver) ?? [];
      list.push(provider);
      instancesByDriver.set(driver, list);
    }
    const currentSettings = yield* settings.getSettings.pipe(
      Effect.mapError(failed("Server settings could not be read.")),
    );
    const configured = currentSettings.providerInstances as Readonly<
      Record<string, { readonly driver: string; readonly displayName?: string | undefined }>
    >;

    const signedInKey = (provider: ServerProvider | undefined): string | null =>
      provider !== undefined &&
      (provider.auth.status === "authenticated" ||
        (provider.auth.status !== "unauthenticated" &&
          provider.usageLimits?.subscriptionKey?.startsWith("copilot:sha256:")))
        ? usageAccountKey(provider)
        : null;

    // Limit readings stand in for the time before spans were recorded. Kept
    // readings outlive the history, so a session they named keeps its account.
    const readingsByDriver = yield* keepHistoryReadings;
    // Every live reading counts; kept ones, thinned to one an hour, only reach back before them.
    for (const [driver, kept] of keptReadings) {
      const live = readingsByDriver.get(driver) ?? [];
      const firstLive = live.reduce((first, reading) => Math.min(first, reading.at), Infinity);
      readingsByDriver.set(driver, [...kept.filter((reading) => reading.at < firstLive), ...live]);
    }
    for (const list of readingsByDriver.values()) list.sort((a, b) => a.at - b.at);

    const resolverFor = (
      driver: string,
      instanceIds: readonly string[],
      unknownAccountKey = unknownUsageAccountKey(driver),
    ) => {
      const driverInstances = instancesByDriver.get(driver) ?? [];
      // A folder no instance owns (OpenCode, Antigravity) belongs to the driver's instances.
      const owners =
        instanceIds.length > 0 ? instanceIds : driverInstances.map((p) => p.instanceId);
      const signedIn = owners.flatMap((id) => {
        const key = signedInKey(instances.get(id));
        return key === null ? [] : [key];
      });
      return makeAccountResolver({
        spans: owners.map((id): readonly AccountSpan[] => spans.get(id) ?? []),
        readings: driverInstances.length <= 1 ? (readingsByDriver.get(driver) ?? []) : null,
        currentAccountKey:
          driver !== "acpRegistry" && new Set(signedIn).size === 1 ? signedIn[0]! : null,
        unknownAccountKey,
      });
    };

    // One snapshot for session ownership, project names and recorded turns.
    const scanSinceIso = `${scanSinceDay}T00:00:00.000Z`;
    // A day starts up to 14 hours before its UTC date, so read a day of slack.
    const turnsSinceIso = DateTime.formatIso(
      DateTime.makeUnsafe(Date.parse(scanSinceIso) - DAY_MS),
    );
    // A read snapshot on a WAL reader: the report never takes the write lock.
    const snapshot = yield* withReadSnapshot(
      sql,
      Effect.gen(function* () {
        const owned = yield* sql<{
          readonly native_id: string | null;
          readonly project_id: string | null;
        }>`
            SELECT json_extract(p.payload_json, '$.nativeThreadRef.nativeId') AS native_id,
                   t.project_id AS project_id
            FROM orchestration_v2_projection_provider_threads p
            LEFT JOIN orchestration_v2_projection_threads t ON t.thread_id = p.thread_id
            UNION
            SELECT json_extract(a.payload_json, '$.nativeThreadId') AS native_id,
                   t.project_id AS project_id
            FROM orchestration_v2_projection_run_attempts a
            LEFT JOIN orchestration_v2_projection_threads t ON t.thread_id = a.thread_id
          `;
        const projects = yield* sql<{ readonly project_id: string; readonly title: string }>`
            SELECT project_id, title FROM projection_projects
          `;
        const turns = yield* readRecordedTurns(
          sql,
          turnsSinceIso,
          DateTime.formatIso(
            DateTime.makeUnsafe(Date.parse(input.untilDay + "T00:00:00Z") + 2 * DAY_MS),
          ),
        );
        return { owned, projects, turns };
      }),
    ).pipe(Effect.mapError(failed("Persi's own records could not be read.")));

    const ownedSessions = new Map<string, string | null>();
    for (const row of snapshot.owned) {
      if (typeof row.native_id !== "string" || row.native_id.length === 0) continue;
      // A session two rows name keeps the row that knows its project.
      if (ownedSessions.get(row.native_id) == null) {
        ownedSessions.set(row.native_id, row.project_id ?? null);
      }
    }

    const builder = new MachineReportBuilder({
      timeZone: input.timeZone,
      sinceDay: input.sinceDay,
      untilDay: input.untilDay,
      hourlySinceMs,
      ownedSessions,
    });

    const claudeSources = new Map<number, string>();
    yield* usage.visitRecords(
      { sinceDay: scanSinceDay, untilDay: input.untilDay, timeZone: input.timeZone },
      {
        recordedTurns: snapshot.turns,
        onSource: (index, source) => {
          // Cursor's source is the vendor's account history, the same on every machine.
          if (source.provider === "cursor") return;
          const ownedBySession = source.provider === "claude";
          if (ownedBySession) {
            claudeSources.set(index, source.dir);
          }
          builder.setSource(index, {
            ownedBySession,
            key: fingerprintKey({
              hostId: source.hostId,
              provider: source.provider,
              resolvedHomePath: source.dir,
              volumeId: source.volumeId,
            }),
            provider: source.provider,
            resolve: resolverFor(driverOfProvider(source.provider), source.instanceIds),
          });
        },
        onRecord: (record, sourceIndex, model, costUsd, unpriced) =>
          builder.addRecord(record, sourceIndex, model, costUsd, unpriced),
      },
    );

    // Recorded turns of providers without transcripts, priced from the cached table.
    const rates: RateTable = yield* fs
      .readFileString(path.join(config.stateDir, "usage-model-rates.json"))
      .pipe(
        Effect.flatMap(decodeRates),
        Effect.map((cached) => parseRateTable(cached.document)),
        Effect.orElseSucceed((): RateTable => new Map()),
      );
    const priceOverrides = createOverrideRateTable(currentSettings.usagePriceOverrides);
    const modelAliases = resolveModelAliases(currentSettings.usageModelAliases);
    const turnResolvers = new Map<string, ReturnType<typeof makeAccountResolver>>();
    for (const row of uniqueTurns(snapshot.turns)) {
      const instanceId = row.instance;
      const at = Date.parse(row.at);
      if (instanceId === null || Number.isNaN(at)) continue;
      const driver = reportingDriver(
        currentSettings.providerInstances,
        instanceId,
        row.driver ?? instances.get(instanceId)?.driver,
      );
      // A second instance of a transcript provider is scanned from its folder.
      if ((TRANSCRIPT_DRIVERS as readonly string[]).includes(driver)) continue;
      let resolve = turnResolvers.get(instanceId);
      if (resolve === undefined) {
        // With nobody signed in, the instance itself is what the turns share.
        resolve =
          driver === "deepseek"
            ? () => ({ accountKey: `deepseek:instance:${instanceId}`, rule: "unknown" as const })
            : resolverFor(driver, [instanceId], `${driver}:instance:${instanceId}`);
        turnResolvers.set(instanceId, resolve);
      }
      const turnUsage = Option.getOrUndefined(decodeTurnUsage(row.usage ?? ""));
      const selected = Option.getOrUndefined(decodeSelection(row.selection ?? ""));
      const selection = selected?.instanceId === instanceId ? selected : undefined;
      const totals = totalsForTurn(turnUsage, selection, rates, priceOverrides, modelAliases);
      builder.addTurn({
        atMs: at,
        account: resolve(at),
        model:
          selection === undefined
            ? "unknown"
            : (modelAliases.get(selection.model) ?? selection.model),
        tokens: totals.totalTokens,
        costUsd: totals.equivalentCostUsd,
        projectId: row.project ?? null,
        sessionKey: row.thread,
      });
    }

    // Claude sessions name their owner; learn which account each owner is.
    let ownersChanged = false;
    const ownerBySession = new Map<number, ReadonlyMap<string, string>>();
    for (const [index, sessions] of builder.ownedSessions()) {
      const source = claudeSources.get(index);
      if (source === undefined) continue;
      const { found, changed } = yield* ownersIn(source, sessions);
      ownerBySession.set(index, found);
      if (changed) ownersChanged = true;
    }
    const votes = new Map<string, Map<string, number>>();
    for (const vote of builder.sessionVotes()) {
      const owner = ownerBySession.get(vote.source)?.get(vote.sessionId);
      if (owner === undefined) continue;
      const byAccount = votes.get(owner) ?? new Map<string, number>();
      byAccount.set(vote.accountKey, (byAccount.get(vote.accountKey) ?? 0) + vote.requests);
      votes.set(owner, byAccount);
    }
    if (learnOwnersFromVotes(sessionOwners, votes)) ownersChanged = true;
    if (ownersChanged) ownerVersion += 1;
    yield* saveOwners;

    // What the owner's other machines saw signed in (ClaudeOwnerSync keeps it).
    const sharedOwners = decodeSharedOwnersFile(
      yield* fs
        .readFileString(path.join(config.stateDir, CLAUDE_SHARED_OWNERS_FILE))
        .pipe(Effect.orElseSucceed(() => "")),
    );
    const built = builder.finish((index, sessionId) =>
      resolveOwnerAccount(sessionOwners, sharedOwners, ownerBySession.get(index)?.get(sessionId)),
    );

    const accounts = new Map<string, UsageMachineAccount>();
    const account = (accountKey: string): UsageMachineAccount | null => {
      const existing = accounts.get(accountKey);
      if (existing !== undefined) return existing;
      const driver = Option.getOrUndefined(decodeDriver(usageAccountKeyDriver(accountKey)));
      if (driver === undefined) return null;
      const created: UsageMachineAccount = {
        accountKey,
        driver,
        identity: built.identities.get(accountKey) ?? "current",
        signedIn: false,
      };
      accounts.set(accountKey, created);
      return created;
    };
    for (const accountKey of built.identities.keys()) {
      const entry = account(accountKey);
      // An instance's key carries no name a person knows; its configured name does.
      const instanceId = accountKey.split(":instance:")[1];
      const label =
        instanceId === undefined ? undefined : configured[instanceId]?.displayName?.trim();
      if (entry !== null && label) {
        accounts.set(accountKey, { ...entry, label: label as NonNullable<typeof entry.label> });
      }
    }
    // An account signed in here is listed even with no usage, so a client knows
    // this machine holds it and was heard from.
    for (const provider of current) {
      const accountKey = signedInKey(provider);
      if (accountKey === null) continue;
      const entry = account(accountKey);
      if (entry === null) continue;
      accounts.set(accountKey, {
        ...entry,
        signedIn: true,
        ...(provider.displayName === undefined ? {} : { label: provider.displayName }),
      });
    }

    const usedProjects = new Set(built.cells.flatMap((cell) => cell.projectId ?? []));
    const readAt = yield* DateTime.now;
    return {
      version: USAGE_MACHINE_REPORT_VERSION,
      readAt: DateTime.formatIso(readAt),
      timeZone: input.timeZone,
      sinceDay: input.sinceDay,
      untilDay: input.untilDay,
      accounts: [...accounts.values()].sort((a, b) => a.accountKey.localeCompare(b.accountKey)),
      sources: built.sources,
      projects: snapshot.projects
        .filter((project) => usedProjects.has(project.project_id) && project.title.trim() !== "")
        .map((project) => ({ projectId: project.project_id, title: project.title.trim() })),
      cells: built.cells,
      hourly: built.hourly,
      hourlySinceMs,
    } satisfies UsageMachineReportResult;
  });

  return {
    read: (input) =>
      read(input).pipe(
        Effect.catchDefect((defect) =>
          Effect.fail(
            failed("The machine report could not be built.")(Cause.squash(Cause.die(defect))),
          ),
        ),
      ),
  } satisfies UsageMachineReport["Service"];
});

export const layer = Layer.effect(UsageMachineReport, make);

export const layerRpcHandlers = WsUsageMachineReportRpcGroup.middleware(RpcInstrumentation).toLayer(
  Effect.gen(function* () {
    const report = yield* UsageMachineReport;
    return {
      [WS_METHODS.usageMachineReport]: (input) => report.read(input),
    };
  }),
);
