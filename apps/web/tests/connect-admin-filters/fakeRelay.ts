import {
  parseRelayAdminAccountsFilter,
  type RelayAdminAccount,
  type RelayAdminAccountsFilterParams,
} from "@specweave-studio/contracts/relayAdmin";

// Sample accounts only: made-up names at example.test, never real owner data.
const NOW = Date.parse("2026-12-08T15:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();
const NAMES = [
  "Avery Stone",
  "Blake Rivers",
  "Casey Moreau",
  "Devon Park",
  "Emery Quinn",
  "Finley Hart",
  "Gray Ellison",
  "Harper Lane",
  "Indigo Shaw",
  "Jordan Vale",
  "Kai Brennan",
  "Logan Reyes",
  "Morgan Pike",
  "Noel Carter",
  "Oakley Dunn",
  "Parker Wells",
  "Quinn Abbott",
  "Reese Holt",
];
const MACHINES = [3, 1, 2, 0, 4, 1, 2, 1, 0, 2, 1, 5, 1, 2, 0, 1, 3, 1];
const ACCOUNTS: ReadonlyArray<RelayAdminAccount> = NAMES.map((name, index) => {
  const founder = index % 3 !== 2 ? 40 + index * 4 : null;
  const machines = MACHINES[index]!;
  return {
    userId: `user_sample${String(index + 1).padStart(2, "0")}`,
    email: `${name.split(" ")[0]!.toLowerCase()}@example.test`,
    name,
    founderNumber: founder,
    limit:
      founder === null
        ? { maxMachines: Math.max(3, machines), source: machines > 3 ? "override" : "free" }
        : { maxMachines: 10, source: "founder" },
    machineCount: machines,
    phoneCount: [1, 0, 2, 1, 1, 0, 0, 1, 0, 1, 0, 2, 0, 1, 0, 0, 1, 0][index]!,
    firstSeenAt: iso(60 - index * 3),
    lastSeenAt: iso([1, 20, 2, 40, 0, 9, 5, 31, 50, 3, 12, 1, 25, 6, 44, 15, 2, 18][index]!),
  };
});

/** The relay's filter and sort, in memory. */
function answer(params: RelayAdminAccountsFilterParams | undefined) {
  const filter = parseRelayAdminAccountsFilter(params);
  const inRange = (value: number, range: { min: number | null; max: number | null }) =>
    (range.min === null || value >= range.min) && (range.max === null || value <= range.max);
  const limitOf = (account: RelayAdminAccount) => account.limit.maxMachines ?? 1e9;
  const matched = ACCOUNTS.filter(
    (account) =>
      inRange(account.machineCount, filter.machines) &&
      inRange(account.phoneCount, filter.phones) &&
      (filter.founder === null || (account.founderNumber !== null) === filter.founder) &&
      (filter.founderNumber.min === null && filter.founderNumber.max === null
        ? true
        : account.founderNumber !== null && inRange(account.founderNumber, filter.founderNumber)) &&
      (filter.plan === null || account.limit.source === filter.plan) &&
      inRange(limitOf(account), filter.limit) &&
      (filter.firstSeen.from === null || account.firstSeenAt >= filter.firstSeen.from) &&
      (filter.firstSeen.before === null || account.firstSeenAt < filter.firstSeen.before) &&
      (filter.lastSeen.from === null || account.lastSeenAt >= filter.lastSeen.from) &&
      (filter.lastSeen.before === null || account.lastSeenAt < filter.lastSeen.before),
  );
  const key = (account: RelayAdminAccount): string | number => {
    switch (filter.sort) {
      case "first_seen":
        return account.firstSeenAt;
      case "last_seen":
        return account.lastSeenAt;
      case "machines":
        return account.machineCount;
      case "phones":
        return account.phoneCount;
      case "founder":
        return account.founderNumber ?? (filter.order === "asc" ? 1e9 : -1);
      case "limit":
        return limitOf(account);
    }
  };
  const sorted = matched.toSorted((a, b) => {
    const [x, y] = [key(a), key(b)];
    const cmp = x < y ? -1 : x > y ? 1 : a.userId < b.userId ? -1 : 1;
    return filter.order === "asc" ? cmp : -cmp;
  });
  return {
    ok: true as const,
    value: {
      accounts: sorted,
      nextCursor: null,
      identities: "read" as const,
      searchTruncated: false,
      total: sorted.length,
    },
  };
}

export const useConnectAdminOwner = () => ({ state: "owner" as const, retry: () => {} });

export function readConnectAdmin(read: (client: unknown, token: string) => unknown) {
  const client = {
    overview: () => ({
      ok: true,
      value: {
        accounts: ACCOUNTS.length,
        linkedMachines: 30,
        tunnelsAllocated: 24,
        tunnelsReady: 22,
        phones: 11,
        founderSeatsGranted: 12,
        founderSeatCap: 300,
        freeMachineLimit: 3,
        globalTunnelCap: null,
      },
    }),
    listAccounts: (input: { filter?: RelayAdminAccountsFilterParams }) => answer(input.filter),
    searchAccounts: (input: { filter?: RelayAdminAccountsFilterParams }) => answer(input.filter),
    listActions: () => ({ ok: true, value: { actions: [] } }),
    account: () => ({ ok: false, failure: { kind: "failed", status: null, traceId: null } }),
  };
  return Promise.resolve(read(client, "fixture-token"));
}
