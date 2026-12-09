import { type SQL, sql } from "drizzle-orm";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import {
  RELAY_ADMIN_NO_FILTER,
  type RelayAdminAccountSort,
  type RelayAdminAccountsFilter,
  type RelayAdminConnectUsage,
  type RelayAdminMachineLimit,
  type RelayAdminRange,
  type RelayAdminTunnelState,
  type RelayAdminUsageWindows,
} from "@specweave-studio/contracts/relayAdmin";

import * as RelayConfiguration from "../Config.ts";
import * as RelayDb from "../db.ts";
import { FOUNDERS_PROMO_ID } from "../environments/ConnectAccounts.ts";
import { DEFAULT_MANAGED_TUNNEL_LIMIT } from "../environments/ManagedTunnelLimits.ts";
import { countByWeek, usageIso, usageWeekStarts, usageWindowStarts } from "./usageWindows.ts";

export class ConnectAdminQueryError extends Schema.TaggedError<ConnectAdminQueryError>()(
  "ConnectAdminQueryError",
  {
    operation: Schema.Literals(["overview", "usage", "list-accounts", "account"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Connect admin query '${this.operation}' failed`;
  }
}

export interface AdminOverview {
  readonly accounts: number;
  readonly linkedMachines: number;
  readonly tunnelsAllocated: number;
  readonly tunnelsReady: number;
  readonly phones: number;
  readonly founderSeatsGranted: number;
  readonly founderSeatCap: number;
  readonly freeMachineLimit: number;
  readonly globalTunnelCap: number | null;
}

/** An account as the relay's own tables know it; who it is comes from Clerk. */
export interface AdminAccountRow {
  readonly userId: string;
  readonly founderNumber: number | null;
  readonly limit: RelayAdminMachineLimit;
  readonly machineCount: number;
  readonly phoneCount: number;
  readonly firstSeenAt: string;
  readonly lastSeenAt: string;
}

export interface AdminMachineRow {
  readonly environmentId: string;
  readonly label: string;
  readonly hostname: string | null;
  readonly linkedAt: string;
  readonly updatedAt: string;
  readonly unlinkedAt: string | null;
  readonly tunnel: RelayAdminTunnelState;
  /** Cloudflare's id, for reading the live status. Never sent to the caller. */
  readonly tunnelId: string | null;
}

export interface AdminPhoneRow {
  readonly deviceId: string;
  readonly label: string;
  readonly platform: "ios" | "android";
  readonly model: string | null;
  readonly appVersion: string | null;
  readonly lastSeenAt: string | null;
}

export class ConnectAdminQueries extends Context.Service<
  ConnectAdminQueries,
  {
    readonly overview: () => Effect.Effect<AdminOverview, ConnectAdminQueryError>;
    /**
     * New accounts, accounts seen and machines linked in the windows that end
     * at `nowMs`. Counts only.
     */
    readonly usage: (
      nowMs: number,
    ) => Effect.Effect<RelayAdminConnectUsage, ConnectAdminQueryError>;
    /**
     * Accounts that match `filter`, in its sort (newest first by default). An
     * account is any user id with a Connect account row, a machine link, a
     * phone or a client key. `userIds` narrows the list to those ids (at most
     * 50). `total` counts every match, not only this page.
     */
    readonly listAccounts: (input: {
      readonly limit: number;
      readonly cursor?: string | undefined;
      readonly userIds?: ReadonlyArray<string> | undefined;
      readonly filter?: RelayAdminAccountsFilter | undefined;
    }) => Effect.Effect<
      {
        readonly accounts: ReadonlyArray<AdminAccountRow>;
        readonly nextCursor: string | null;
        readonly total: number;
      },
      ConnectAdminQueryError
    >;
    /** One account with every machine it linked (unlinked ones too) and its phones. */
    readonly account: (userId: string) => Effect.Effect<
      {
        readonly account: AdminAccountRow;
        readonly machines: ReadonlyArray<AdminMachineRow>;
        readonly phones: ReadonlyArray<AdminPhoneRow>;
      } | null,
      ConnectAdminQueryError
    >;
  }
>()("studio-relay/admin/ConnectAdminQueries") {}

type Row = Record<string, unknown>;

const text = (value: unknown): string | null =>
  typeof value === "string" && value !== "" ? value : null;
const count = (value: unknown): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
const flag = (value: unknown): boolean => value === true || Number(value) === 1;

/**
 * Every user id the relay holds anything for, with when it was first and last
 * seen. `where` narrows each table before the rows are put together.
 */
const seenUsers = (where: SQL = sql``) => sql`
  SELECT user_id, created_at AS first_seen, updated_at AS last_seen
    FROM relay_connect_accounts ${where}
  UNION ALL
  SELECT user_id, created_at, updated_at FROM relay_environment_links ${where}
  UNION ALL
  SELECT user_id, created_at, COALESCE(last_seen_at, updated_at)
    FROM relay_mobile_devices ${where}
  UNION ALL
  SELECT user_id, last_seen_at, last_seen_at FROM relay_client_keys ${where}`;

/** Only the accounts named in the `wanted` list the statement starts with. */
const ONLY_WANTED = sql`WHERE user_id IN (SELECT user_id FROM wanted)`;

/**
 * The `wanted` list: the ids as one JSON text, so a statement binds one value
 * for them however many there are.
 */
const wantedUsers = (userIds: ReadonlyArray<string>): SQL =>
  sql`WITH wanted(user_id) AS (SELECT value FROM json_each(${JSON.stringify(userIds)}))`;

const inList = (values: ReadonlyArray<string>): SQL =>
  sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );

/** Where a page ended: the sort it was read in, the last account's sort value and id. */
export interface AccountsCursor {
  readonly sort: RelayAdminAccountSort;
  readonly order: "asc" | "desc";
  readonly value: string | number;
  readonly userId: string;
}

const toBase64Url = (text: string) =>
  btoa(text).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/** The page position: the last account's first-seen time and id, newest first. */
export function encodeAccountsCursor(firstSeenAt: string, userId: string): string {
  return toBase64Url(JSON.stringify([firstSeenAt, userId]));
}

/** A position in any sort. The default sort keeps the older two-part form. */
export function encodeSortedAccountsCursor(cursor: AccountsCursor): string {
  if (cursor.sort === "first_seen" && cursor.order === "desc" && typeof cursor.value === "string") {
    return encodeAccountsCursor(cursor.value, cursor.userId);
  }
  return toBase64Url(JSON.stringify([cursor.sort, cursor.order, cursor.value, cursor.userId]));
}

/** Null for anything that is not a cursor this relay made; the list then ends. */
export function decodeSortedAccountsCursor(cursor: string | undefined): AccountsCursor | null {
  if (!cursor) return null;
  try {
    const parsed: unknown = JSON.parse(atob(cursor.replaceAll("-", "+").replaceAll("_", "/")));
    if (!Array.isArray(parsed)) return null;
    if (parsed.length === 2 && typeof parsed[0] === "string" && typeof parsed[1] === "string") {
      return { sort: "first_seen", order: "desc", value: parsed[0], userId: parsed[1] };
    }
    const [sort, order, value, userId] = parsed as ReadonlyArray<unknown>;
    // Times page by text, every other sort by number: SQLite orders any number
    // before any text, so a value of the wrong kind would restart the list.
    const timeSort = sort === "first_seen" || sort === "last_seen";
    if (
      parsed.length === 4 &&
      typeof sort === "string" &&
      Object.hasOwn(SORT_KEYS, sort) &&
      (order === "asc" || order === "desc") &&
      (timeSort
        ? typeof value === "string"
        : typeof value === "number" && Number.isFinite(value)) &&
      typeof userId === "string"
    ) {
      return {
        sort: sort as RelayAdminAccountSort,
        order,
        value: value as string | number,
        userId,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/** The older two-part reading, kept for callers that only page newest first. */
export function decodeAccountsCursor(
  cursor: string | undefined,
): readonly [firstSeenAt: string, userId: string] | null {
  const decoded = decodeSortedAccountsCursor(cursor);
  return decoded !== null &&
    decoded.sort === "first_seen" &&
    decoded.order === "desc" &&
    typeof decoded.value === "string"
    ? [decoded.value, decoded.userId]
    : null;
}

/**
 * The machine limit that "no limit" sorts and filters as: above any number a
 * filter accepts, so `limitMin` keeps unlimited accounts and `limitMax` drops them.
 */
const UNLIMITED_SORT_VALUE = 1_000_000_000;

/**
 * Each sort's key over the `matched` columns. Non-founders sort after founders
 * in both directions, so the key differs by direction.
 */
const SORT_KEYS: Record<RelayAdminAccountSort, (order: "asc" | "desc") => SQL> = {
  first_seen: () => sql`first_seen`,
  last_seen: () => sql`last_seen`,
  machines: () => sql`machines`,
  phones: () => sql`phones`,
  founder: (order) =>
    order === "asc"
      ? sql`COALESCE(founder_number, ${UNLIMITED_SORT_VALUE})`
      : sql`COALESCE(founder_number, -1)`,
  limit: () => sql`COALESCE(limit_max, ${UNLIMITED_SORT_VALUE})`,
};

const sortColumn = (sort: RelayAdminAccountSort, order: "asc" | "desc") =>
  sql`(${SORT_KEYS[sort](order)})`;

function rangeWhere(column: SQL, range: RelayAdminRange): ReadonlyArray<SQL> {
  return [
    ...(range.min === null ? [] : [sql`${column} >= ${range.min}`]),
    ...(range.max === null ? [] : [sql`${column} <= ${range.max}`]),
  ];
}

/** The filter as SQL conditions over the `matched` columns. */
export function accountFilterWhere(filter: RelayAdminAccountsFilter): ReadonlyArray<SQL> {
  const conditions: Array<SQL> = [
    ...rangeWhere(sql`machines`, filter.machines),
    ...rangeWhere(sql`phones`, filter.phones),
    ...rangeWhere(sql`founder_number`, filter.founderNumber),
    ...rangeWhere(sql`COALESCE(limit_max, ${UNLIMITED_SORT_VALUE})`, filter.limit),
  ];
  if (filter.founder === true) conditions.push(sql`founder_number IS NOT NULL`);
  if (filter.founder === false) conditions.push(sql`founder_number IS NULL`);
  if (filter.plan !== null) conditions.push(sql`limit_source = ${filter.plan}`);
  if (filter.firstSeen.from !== null) conditions.push(sql`first_seen >= ${filter.firstSeen.from}`);
  if (filter.firstSeen.before !== null) {
    conditions.push(sql`first_seen < ${filter.firstSeen.before}`);
  }
  if (filter.lastSeen.from !== null) conditions.push(sql`last_seen >= ${filter.lastSeen.from}`);
  if (filter.lastSeen.before !== null) conditions.push(sql`last_seen < ${filter.lastSeen.before}`);
  return conditions;
}

/**
 * The same rule as `ManagedTunnelLimits.resolve`, from rows read once for a
 * whole page: an override row, else max(founder, free) plus the extra links
 * of current entitlements. The founder limit applies to a founder seat, or
 * while seats are still being granted.
 */
export function resolveAdminMachineLimit(input: {
  readonly override: { readonly maxTunnels: number; readonly unlimited: boolean } | undefined;
  readonly founderLimit: number | undefined;
  readonly openPromoLimit: number | undefined;
  readonly freeLimit: number;
  /** Extra links from entitlements whose period has not ended. */
  readonly paidLinks?: number;
}): RelayAdminMachineLimit {
  const paid = Math.max(0, input.paidLinks ?? 0);
  if (input.override !== undefined) {
    if (input.override.unlimited) return { maxMachines: null, source: "override" };
    const finite = input.override.maxTunnels;
    // A malformed override refuses every link, so it reads as no machines.
    return {
      maxMachines: Number.isSafeInteger(finite) && finite >= 0 ? finite : 0,
      source: "override",
    };
  }
  const founder = input.founderLimit ?? input.openPromoLimit;
  if (founder !== undefined && founder >= input.freeLimit) {
    return { maxMachines: founder + paid, source: "founder" };
  }
  return { maxMachines: input.freeLimit + paid, source: "free" };
}

function tunnelState(row: Row): RelayAdminTunnelState {
  if (text(row.hostname) === null) return "none";
  if (text(row.tunnel_released_at) !== null) return "released";
  return text(row.tunnel_id) !== null && text(row.ready_at) !== null ? "ready" : "provisioning";
}

export const make = Effect.gen(function* () {
  const db = yield* RelayDb.RelayDb;
  const config = yield* RelayConfiguration.RelayConfiguration;
  const freeLimit = config.connectFreeTunnelLimit ?? DEFAULT_MANAGED_TUNNEL_LIMIT;

  const run = (
    operation: ConnectAdminQueryError["operation"],
    queries: ReadonlyArray<SQL>,
  ): Effect.Effect<ReadonlyArray<ReadonlyArray<Row>>, ConnectAdminQueryError> =>
    RelayDb.batch(db, queries.map(RelayDb.rawQuery)).pipe(
      Effect.mapError((cause) => new ConnectAdminQueryError({ operation, cause })),
    );

  /** Counts, founder seats and limits for the accounts of one page, in one batch. */
  const describe = Effect.fnUntraced(function* (
    operation: ConnectAdminQueryError["operation"],
    seen: ReadonlyArray<Row>,
  ) {
    if (seen.length === 0) return [] as ReadonlyArray<AdminAccountRow>;
    const ids = inList(seen.map((row) => String(row.user_id)));
    const now = DateTime.formatIso(yield* DateTime.now);
    const [machines, phones, overrides, founders, openPromos, entitlements] = yield* run(
      operation,
      [
        sql`SELECT user_id, COUNT(*) AS n FROM relay_environment_links
          WHERE revoked_at IS NULL AND user_id IN (${ids}) GROUP BY user_id`,
        sql`SELECT user_id, COUNT(*) AS n FROM relay_mobile_devices
          WHERE user_id IN (${ids}) GROUP BY user_id`,
        sql`SELECT user_id, max_tunnels, unlimited FROM relay_managed_tunnel_limits
          WHERE user_id IN (${ids})`,
        sql`SELECT a.user_id, a.founder_number, p.founder_tunnel_limit
          FROM relay_connect_accounts a
          LEFT JOIN relay_connect_promos p ON p.id = a.promo_id
          WHERE a.user_id IN (${ids})`,
        sql`SELECT founder_tunnel_limit FROM relay_connect_promos
          WHERE id = ${FOUNDERS_PROMO_ID} AND grants_open = 1 AND seats_granted < seat_cap`,
        sql`SELECT user_id, SUM(extra_links) AS n FROM relay_connect_entitlements
          WHERE user_id IN (${ids}) AND (period_end IS NULL OR period_end > ${now})
          GROUP BY user_id`,
      ],
    );
    const byUser = (rows: ReadonlyArray<Row> | undefined) =>
      new Map((rows ?? []).map((row) => [String(row.user_id), row] as const));
    const machineCounts = byUser(machines);
    const phoneCounts = byUser(phones);
    const overrideRows = byUser(overrides);
    const founderRows = byUser(founders);
    const paidRows = byUser(entitlements);
    const openPromo = openPromos?.[0];
    return seen.map((row): AdminAccountRow => {
      const userId = String(row.user_id);
      const override = overrideRows.get(userId);
      const founder = founderRows.get(userId);
      const founderNumber =
        founder?.founder_number === null || founder?.founder_number === undefined
          ? null
          : count(founder.founder_number);
      return {
        userId,
        founderNumber,
        limit: resolveAdminMachineLimit({
          override:
            override === undefined
              ? undefined
              : { maxTunnels: Number(override.max_tunnels), unlimited: flag(override.unlimited) },
          founderLimit:
            founderNumber !== null && founder?.founder_tunnel_limit != null
              ? count(founder.founder_tunnel_limit)
              : undefined,
          openPromoLimit:
            openPromo === undefined ? undefined : count(openPromo.founder_tunnel_limit),
          freeLimit,
          paidLinks: count(paidRows.get(userId)?.n),
        }),
        machineCount: count(machineCounts.get(userId)?.n),
        phoneCount: count(phoneCounts.get(userId)?.n),
        firstSeenAt: String(row.first_seen),
        lastSeenAt: String(row.last_seen),
      };
    });
  });

  /**
   * One row per account with every value a filter or sort reads. The limit
   * columns follow `resolveAdminMachineLimit`; a test holds the two together.
   */
  const matchedAccounts = (
    userIds: ReadonlyArray<string> | undefined,
    now: string,
    openPromoLimit: number | null,
  ) => {
    const wanted = userIds === undefined ? sql`` : sql`${wantedUsers(userIds)},`;
    const founderLimit = sql`CASE WHEN a.founder_number IS NOT NULL AND p.founder_tunnel_limit IS NOT NULL
                                 THEN p.founder_tunnel_limit ELSE ${openPromoLimit} END`;
    return sql`${userIds === undefined ? sql`WITH` : wanted}
      seen AS (
        SELECT user_id, MIN(first_seen) AS first_seen, MAX(last_seen) AS last_seen
        FROM (${seenUsers(userIds === undefined ? undefined : ONLY_WANTED)})
        GROUP BY user_id),
      machine_counts AS (SELECT user_id, COUNT(*) AS n FROM relay_environment_links
        WHERE revoked_at IS NULL GROUP BY user_id),
      phone_counts AS (SELECT user_id, COUNT(*) AS n FROM relay_mobile_devices GROUP BY user_id),
      paid AS (SELECT user_id, SUM(extra_links) AS n FROM relay_connect_entitlements
        WHERE period_end IS NULL OR period_end > ${now} GROUP BY user_id),
      described AS (
        SELECT s.user_id, s.first_seen, s.last_seen,
               COALESCE(mc.n, 0) AS machines, COALESCE(pc.n, 0) AS phones,
               a.founder_number, o.user_id AS override_user, o.unlimited, o.max_tunnels,
               ${founderLimit} AS founder_limit, COALESCE(paid.n, 0) AS paid_links
        FROM seen s
        LEFT JOIN machine_counts mc ON mc.user_id = s.user_id
        LEFT JOIN phone_counts pc ON pc.user_id = s.user_id
        LEFT JOIN relay_connect_accounts a ON a.user_id = s.user_id
        LEFT JOIN relay_connect_promos p ON p.id = a.promo_id
        LEFT JOIN relay_managed_tunnel_limits o ON o.user_id = s.user_id
        LEFT JOIN paid ON paid.user_id = s.user_id),
      matched AS (
        SELECT user_id, first_seen, last_seen, machines, phones, founder_number,
          CASE WHEN override_user IS NOT NULL THEN 'override'
               WHEN founder_limit IS NOT NULL AND founder_limit >= ${freeLimit} THEN 'founder'
               ELSE 'free' END AS limit_source,
          CASE WHEN override_user IS NOT NULL THEN
                 CASE WHEN unlimited = 1 THEN NULL
                      WHEN typeof(max_tunnels) = 'integer' AND max_tunnels >= 0 THEN max_tunnels
                      ELSE 0 END
               WHEN founder_limit IS NOT NULL AND founder_limit >= ${freeLimit}
                 THEN founder_limit + MAX(paid_links, 0)
               ELSE ${freeLimit} + MAX(paid_links, 0) END AS limit_max
        FROM described)`;
  };

  const listAccounts: ConnectAdminQueries["Service"]["listAccounts"] = Effect.fn(
    "relay.admin.queries.list_accounts",
  )(function* (input) {
    if (input.userIds !== undefined && input.userIds.length === 0) {
      return { accounts: [], nextCursor: null, total: 0 };
    }
    const filter = input.filter ?? RELAY_ADMIN_NO_FILTER;
    const cursor = decodeSortedAccountsCursor(input.cursor);
    // A cursor this relay did not make, or made for another sort, ends the list;
    // it never restarts it.
    if (
      input.cursor &&
      (cursor === null || cursor.sort !== filter.sort || cursor.order !== filter.order)
    ) {
      return { accounts: [], nextCursor: null, total: 0 };
    }
    const now = DateTime.formatIso(yield* DateTime.now);
    const [openPromos = []] = yield* run("list-accounts", [
      sql`SELECT founder_tunnel_limit FROM relay_connect_promos
          WHERE id = ${FOUNDERS_PROMO_ID} AND grants_open = 1 AND seats_granted < seat_cap`,
    ]);
    const openPromo = openPromos[0];
    // As `describe` reads it: an open promo without a limit counts as 0.
    const openPromoLimit = openPromo === undefined ? null : count(openPromo.founder_tunnel_limit);
    const matched = matchedAccounts(input.userIds, now, openPromoLimit);
    const key = sortColumn(filter.sort, filter.order);
    const direction = filter.order === "asc" ? sql`ASC` : sql`DESC`;
    const after =
      cursor === null
        ? []
        : filter.order === "asc"
          ? [
              sql`(${key} > ${cursor.value} OR (${key} = ${cursor.value} AND user_id > ${cursor.userId}))`,
            ]
          : [
              sql`(${key} < ${cursor.value} OR (${key} = ${cursor.value} AND user_id < ${cursor.userId}))`,
            ];
    const where = (conditions: ReadonlyArray<SQL>) =>
      conditions.length === 0 ? sql`` : sql`WHERE ${sql.join([...conditions], sql` AND `)}`;
    const conditions = accountFilterWhere(filter);
    // One row more than the page tells whether another page follows.
    const [seen = [], totals = []] = yield* run("list-accounts", [
      sql`${matched}
          SELECT user_id, first_seen, last_seen, ${key} AS sort_value FROM matched
          ${where([...conditions, ...after])}
          ORDER BY ${key} ${direction}, user_id ${direction} LIMIT ${input.limit + 1}`,
      sql`${matched} SELECT COUNT(*) AS n FROM matched ${where(conditions)}`,
    ]);
    const page = seen.slice(0, input.limit);
    const last = page.at(-1);
    const lastValue = last?.sort_value;
    return {
      accounts: yield* describe("list-accounts", page),
      nextCursor:
        seen.length > input.limit && last !== undefined
          ? encodeSortedAccountsCursor({
              sort: filter.sort,
              order: filter.order,
              value: typeof lastValue === "string" ? lastValue : count(lastValue),
              userId: String(last.user_id),
            })
          : null,
      total: count(totals[0]?.n),
    };
  });

  return ConnectAdminQueries.of({
    overview: Effect.fn("relay.admin.queries.overview")(function* () {
      const [accounts, machines, tunnels, phones, promos] = yield* run("overview", [
        sql`SELECT COUNT(DISTINCT user_id) AS n FROM (${seenUsers()})`,
        sql`SELECT COUNT(*) AS n FROM relay_environment_links WHERE revoked_at IS NULL`,
        sql`SELECT COUNT(*) AS allocated,
                   COALESCE(SUM(CASE WHEN ready_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS ready
            FROM relay_managed_endpoint_allocations
            WHERE tunnel_id IS NOT NULL AND tunnel_released_at IS NULL`,
        sql`SELECT COUNT(*) AS n FROM relay_mobile_devices`,
        sql`SELECT seat_cap, seats_granted FROM relay_connect_promos WHERE id = ${FOUNDERS_PROMO_ID}`,
      ]);
      return {
        accounts: count(accounts?.[0]?.n),
        linkedMachines: count(machines?.[0]?.n),
        tunnelsAllocated: count(tunnels?.[0]?.allocated),
        tunnelsReady: count(tunnels?.[0]?.ready),
        phones: count(phones?.[0]?.n),
        founderSeatsGranted: count(promos?.[0]?.seats_granted),
        founderSeatCap: count(promos?.[0]?.seat_cap),
        freeMachineLimit: freeLimit,
        globalTunnelCap: config.globalManagedTunnelCap ?? null,
      };
    }),
    usage: Effect.fn("relay.admin.queries.usage")(function* (nowMs) {
      // Every time the relay stores is ISO text in UTC, so text compares as time.
      const iso = usageIso;
      const starts = usageWindowStarts(nowMs);
      const now = iso(nowMs);
      const since = (column: SQL, start: number) =>
        sql`COALESCE(SUM(CASE WHEN ${column} >= ${iso(start)} AND ${column} <= ${now} THEN 1 ELSE 0 END), 0)`;
      const windows = (column: SQL) =>
        sql`${since(column, starts.day)} AS day, ${since(column, starts.week)} AS week,
            ${since(column, starts.month)} AS month`;
      const users = sql`SELECT user_id, MIN(first_seen) AS first_seen, MAX(last_seen) AS last_seen
                        FROM (${seenUsers()}) GROUP BY user_id`;
      const firstWeek = usageWeekStarts(nowMs)[0] ?? nowMs;
      const [created, active, machines, recent = []] = yield* run("usage", [
        sql`SELECT ${windows(sql`first_seen`)} FROM (${users})`,
        sql`SELECT ${windows(sql`last_seen`)} FROM (${users})`,
        sql`SELECT ${windows(sql`created_at`)} FROM relay_environment_links`,
        sql`SELECT first_seen FROM (${users}) WHERE first_seen >= ${iso(firstWeek)}`,
      ]);
      const read = (rows: ReadonlyArray<Row> | undefined): RelayAdminUsageWindows => ({
        day: count(rows?.[0]?.day),
        week: count(rows?.[0]?.week),
        month: count(rows?.[0]?.month),
      });
      return {
        created: read(created),
        active: read(active),
        machinesLinked: read(machines),
        weekly: countByWeek(
          recent.map((row) => Date.parse(String(row.first_seen))),
          nowMs,
        ),
      };
    }),
    listAccounts,
    account: Effect.fn("relay.admin.queries.account")(function* (userId) {
      const listed = yield* listAccounts({ limit: 1, userIds: [userId] }).pipe(
        Effect.mapError(
          (error) => new ConnectAdminQueryError({ operation: "account", cause: error.cause }),
        ),
      );
      const account = listed.accounts[0];
      if (account === undefined) return null;
      const [machines = [], phones = []] = yield* run("account", [
        sql`SELECT l.environment_id, l.environment_label, l.created_at, l.updated_at, l.revoked_at,
                   a.hostname, a.tunnel_id, a.ready_at, a.tunnel_released_at
            FROM relay_environment_links l
            LEFT JOIN relay_managed_endpoint_allocations a
              ON a.user_id = l.user_id AND a.environment_id = l.environment_id
            WHERE l.user_id = ${userId}
            ORDER BY (l.revoked_at IS NOT NULL), l.created_at DESC, l.environment_id`,
        sql`SELECT device_id, label, platform, model, app_version, last_seen_at
            FROM relay_mobile_devices WHERE user_id = ${userId}
            ORDER BY COALESCE(last_seen_at, updated_at) DESC, device_id`,
      ]);
      return {
        account,
        machines: machines.map((row): AdminMachineRow => {
          const tunnel = tunnelState(row);
          return {
            environmentId: String(row.environment_id),
            label: String(row.environment_label),
            hostname: text(row.hostname),
            linkedAt: String(row.created_at),
            updatedAt: String(row.updated_at),
            unlinkedAt: text(row.revoked_at),
            tunnel,
            tunnelId: tunnel === "ready" || tunnel === "provisioning" ? text(row.tunnel_id) : null,
          };
        }),
        phones: phones.map((row): AdminPhoneRow => ({
          deviceId: String(row.device_id),
          label: String(row.label),
          platform: row.platform === "android" ? "android" : "ios",
          model: text(row.model),
          appVersion: text(row.app_version),
          lastSeenAt: text(row.last_seen_at),
        })),
      };
    }),
  });
});

export const layer = Layer.effect(ConnectAdminQueries, make);
