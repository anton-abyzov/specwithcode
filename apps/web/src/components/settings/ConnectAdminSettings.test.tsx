import type {
  RelayAdminAccount,
  RelayAdminAccountResponse,
  RelayAdminAccountsResponse,
  RelayAdminMachine,
  RelayAdminOverviewResponse,
} from "@specweave-studio/contracts/relayAdmin";
import { act, type ReactNode, useState } from "react";
import { create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ConnectAdminFailure, ConnectAdminRead } from "~/cloud/connectAdminState";
import { ToggleGroup } from "../ui/toggle-group";
import { ConnectAdminSettings } from "./ConnectAdminSettings";
import type { AdminAccountsView } from "./ConnectAdminFilters.logic";
import {
  accountListOf,
  appendAccountPage,
  failureCopy,
  failureIsFinal,
} from "./ConnectAdminSettings.logic";

type Call =
  | { readonly kind: "overview" }
  | {
      readonly kind: "list";
      readonly cursor?: string;
      readonly filter?: Record<string, string>;
    }
  | { readonly kind: "search"; readonly query: string; readonly filter?: Record<string, string> }
  | { readonly kind: "account"; readonly userId: string };

const state = vi.hoisted(() => ({
  owner: "owner" as "checking" | "owner" | "not-owner" | "failed",
  retryOwner: vi.fn(),
  calls: [] as Array<unknown>,
  answer: (_call: unknown): unknown => undefined,
}));

vi.mock("~/cloud/connectAdminState", () => ({
  useConnectAdminOwner: () => ({ state: state.owner, retry: state.retryOwner }),
  readConnectAdmin: (
    read: (client: unknown, clerkToken: string) => unknown,
  ): Promise<ConnectAdminRead<unknown>> => {
    const record = (call: Call) => {
      state.calls.push(call);
      return call;
    };
    const client = {
      overview: () => record({ kind: "overview" }),
      // A filter is recorded only when it narrows or sorts, so plain calls read as before.
      listAccounts: (input: { cursor?: string; filter?: Record<string, string> }) =>
        record({
          kind: "list",
          ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
          ...(input.filter && Object.keys(input.filter).length > 0 ? { filter: input.filter } : {}),
        }),
      searchAccounts: (input: { query: string; filter?: Record<string, string> }) =>
        record({
          kind: "search",
          query: input.query,
          ...(input.filter && Object.keys(input.filter).length > 0 ? { filter: input.filter } : {}),
        }),
      account: (input: { userId: string }) => record({ kind: "account", userId: input.userId }),
      // The recent changes have their own tests in ConnectAdminActions.test.tsx.
      listActions: () => ({ kind: "actions" }),
    };
    const call = read(client, "clerk-token") as { readonly kind: string };
    if (call.kind === "actions") return Promise.resolve({ ok: true, value: { actions: [] } });
    return Promise.resolve(state.answer(call) as ConnectAdminRead<unknown>);
  },
}));
// The usage section reads on its own and has its own tests in ConnectAdminUsage.test.tsx.
vi.mock("./ConnectAdminUsage", () => ({
  ConnectAdminUsage: ({ refreshKey }: { refreshKey: number }) => (
    <div data-testid="connect-admin-usage-slot" data-refresh={refreshKey} />
  ),
}));
vi.mock("./settingsLayout", async (original) => ({
  ...(await original<typeof import("./settingsLayout")>()),
  SettingsPageContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));

const ok = <A,>(value: A): ConnectAdminRead<A> => ({ ok: true, value });
const fail = (kind: ConnectAdminFailure["kind"], status: number | null = null) => ({
  ok: false as const,
  failure: { kind, status, traceId: status === 503 ? "trace-503" : null },
});

const overview: RelayAdminOverviewResponse = {
  accounts: 3,
  linkedMachines: 5,
  tunnelsAllocated: 4,
  tunnelsReady: 2,
  phones: 1,
  founderSeatsGranted: 7,
  founderSeatCap: 300,
  freeMachineLimit: 2,
  globalTunnelCap: null,
};

const account = (
  userId: string,
  overrides: Partial<RelayAdminAccount> = {},
): RelayAdminAccount => ({
  userId,
  email: `${userId}@example.test`,
  name: `Person ${userId}`,
  founderNumber: null,
  limit: { maxMachines: 2, source: "free" },
  machineCount: 1,
  phoneCount: 0,
  firstSeenAt: "2026-11-01T10:00:00.000Z",
  lastSeenAt: "2026-11-10T10:00:00.000Z",
  ...overrides,
});

const page = (
  accounts: ReadonlyArray<RelayAdminAccount>,
  overrides: Partial<RelayAdminAccountsResponse> = {},
): RelayAdminAccountsResponse => ({
  accounts,
  nextCursor: null,
  identities: "read",
  searchTruncated: false,
  ...overrides,
});

const machine = (overrides: Partial<RelayAdminMachine> = {}): RelayAdminMachine => ({
  environmentId: "env-1",
  label: "Studio Mac",
  hostname: "abc.connect.example.test",
  linkedAt: "2026-11-02T10:00:00.000Z",
  updatedAt: "2026-11-09T10:00:00.000Z",
  unlinkedAt: null,
  tunnel: "ready",
  live: "healthy",
  liveChangedAt: null,
  ...overrides,
});

const detailOf = (user: RelayAdminAccount): RelayAdminAccountResponse => ({
  account: user,
  machines: [machine(), machine({ environmentId: "env-2", label: "Old PC", live: "down" })],
  phones: [
    {
      deviceId: "phone-1",
      label: "Pocket",
      platform: "ios",
      model: "iPhone 16",
      appVersion: "0.1.1",
      lastSeenAt: null,
    },
  ],
});

let renderer: ReactTestRenderer | null = null;

async function mount() {
  await act(async () => {
    renderer = create(<ConnectAdminSettings />);
  });
  return renderer!;
}

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === "string" ? node : node.children.map(textOf).join("");
const pageText = () => textOf(renderer!.root);
const buttons = (label: string) =>
  renderer!.root.findAll((node) => node.type === "button" && textOf(node).includes(label));
const press = async (label: string, index = 0) => {
  await act(async () => {
    buttons(label)[index]!.props.onClick();
  });
};

beforeEach(() => {
  state.owner = "owner";
  state.calls = [];
  state.retryOwner.mockClear();
  state.answer = (call) => {
    const { kind } = call as Call;
    if (kind === "overview") return ok(overview);
    if (kind === "account") return ok(detailOf(account("user_a")));
    return ok(page([account("user_a"), account("user_b")]));
  };
});

afterEach(() => {
  act(() => renderer?.unmount());
  renderer = null;
});

describe("ConnectAdminSettings", () => {
  it("shows nothing of the page and asks the relay nothing for a non-owner", async () => {
    state.owner = "not-owner";
    await mount();
    expect(pageText()).toContain("This page is only for the owners of Persi Connect.");
    expect(state.calls).toEqual([]);
  });

  it("says a failed list failed, never that there are no accounts, and retries", async () => {
    state.answer = (call) =>
      (call as Call).kind === "overview" ? ok(overview) : fail("unavailable", 503);
    await mount();
    expect(pageText()).toContain("Persi Connect could not read its data");
    expect(pageText()).toContain("HTTP 503 · trace trace-503");
    expect(pageText()).not.toContain("No one has signed in");

    state.answer = (call) =>
      (call as Call).kind === "overview" ? ok(overview) : ok(page([account("user_a")]));
    await press("Try again");
    expect(pageText()).toContain("Person user_a");
    expect(pageText()).not.toContain("could not read its data");
  });

  it("searches on submit, warns about a cut-off answer and returns to the list", async () => {
    await mount();
    const input = renderer!.root.findByProps({ type: "search" });
    await act(async () => {
      input.props.onChange({ target: { value: "  person@example.test " } });
    });
    state.answer = (call) =>
      (call as Call).kind === "search"
        ? ok(page([account("user_b")], { searchTruncated: true, identities: "unavailable" }))
        : ok(page([account("user_a")]));
    await act(async () => {
      renderer!.root.findByType("form").props.onSubmit({ preventDefault: () => undefined });
    });
    expect(state.calls.at(-1)).toEqual({ kind: "search", query: "person@example.test" });
    expect(pageText()).toContain("More accounts match than are shown. Narrow the search.");
    expect(pageText()).toContain("Names and emails could not be read from Clerk.");
    expect(pageText()).not.toContain("Person user_a");

    await press("Show all");
    expect(state.calls.at(-1)).toEqual({ kind: "list" });
    expect(pageText()).toContain("Person user_a");
  });

  it("loads the next page after the ones on screen and keeps them on a failure", async () => {
    state.answer = (call) => {
      const read = call as Call;
      if (read.kind === "overview") return ok(overview);
      if (read.kind === "list" && read.cursor === "next-1") return fail("timeout");
      return ok(page([account("user_a")], { nextCursor: "next-1" }));
    };
    await mount();
    await press("Load more");
    expect(state.calls.at(-1)).toEqual({ kind: "list", cursor: "next-1" });
    expect(pageText()).toContain("Persi Connect did not answer in time");
    expect(pageText()).toContain("Person user_a");

    state.answer = () => ok(page([account("user_c")]));
    await press("Try again");
    expect(pageText()).toContain("Person user_a");
    expect(pageText()).toContain("Person user_c");
    expect(buttons("Load more")).toHaveLength(0);
  });

  it("reads the list with the URL's filters, pages with them and shows how many match", async () => {
    const changes: Array<unknown> = [];
    state.answer = (call) => {
      const { kind } = call as Call;
      if (kind === "overview") return ok(overview);
      return ok(
        page([account("user_a", { machineCount: 3 })], {
          total: 12,
          nextCursor: (call as { cursor?: string }).cursor === undefined ? "next-1" : null,
        }),
      );
    };
    await act(async () => {
      renderer = create(
        <ConnectAdminSettings
          view={{ machines: "3-", by: "machines" }}
          onViewChange={(view) => changes.push(view)}
        />,
      );
    });
    const filter = { machinesMin: "3", sort: "machines", order: "desc" };
    expect(state.calls).toContainEqual({ kind: "list", filter });
    expect(pageText()).toContain("Machines: 3 or more");
    expect(pageText()).toContain("Matching accounts: 12");
    await press("Load more");
    expect(state.calls).toContainEqual({ kind: "list", cursor: "next-1", filter });
    // Removing the chip asks the route for the view without it; the sort stays.
    await act(async () => {
      renderer!.root
        .findByProps({ "aria-label": "Remove filter Machines: 3 or more" })
        .props.onClick();
    });
    expect(changes).toEqual([{ by: "machines" }]);
    await press("Clear filters");
    expect(changes.at(-1)).toEqual({ by: "machines" });
  });

  it("shows a quick filter as pressed, not as a chip, and reads once per change", async () => {
    function Page() {
      const [view, set] = useState<AdminAccountsView>({ machines: "2-" });
      return <ConnectAdminSettings view={view} onViewChange={set} />;
    }
    await act(async () => {
      renderer = create(<Page />);
    });
    const group = () => renderer!.root.findByType(ToggleGroup);
    expect(group().props.value).toEqual(["machines"]);
    expect(
      renderer!.root.findAllByProps({ "aria-label": "Remove filter Machines: 2 or more" }),
    ).toHaveLength(0);
    expect(pageText()).toContain("2+ machines");

    // With a search on, a quick filter runs that search once more, with the filter.
    const input = renderer!.root.findByProps({ type: "search" });
    await act(async () => {
      input.props.onChange({ target: { value: "person" } });
    });
    const typed = state.calls.length;
    expect(typed).toBeGreaterThan(0);
    await act(async () => {
      renderer!.root.findByType("form").props.onSubmit({ preventDefault: () => undefined });
    });
    expect(state.calls.slice(typed)).toEqual([
      { kind: "search", query: "person", filter: expect.objectContaining({ machinesMin: "2" }) },
    ]);
    const searched = state.calls.length;
    await act(async () => {
      group().props.onValueChange(["machines", "founder"]);
    });
    const after = state.calls.slice(searched);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      kind: "search",
      query: "person",
      filter: { machinesMin: "2", founder: "yes" },
    });
    // Typing alone reads nothing.
    await act(async () => {
      renderer!.root.findByProps({ type: "search" }).props.onChange({ target: { value: "other" } });
    });
    expect(state.calls).toHaveLength(searched + 1);
  });

  it("offers Clear filters when the filters match no one", async () => {
    const changes: Array<unknown> = [];
    state.answer = (call) => ((call as Call).kind === "overview" ? ok(overview) : ok(page([])));
    await act(async () => {
      renderer = create(
        <ConnectAdminSettings
          view={{ plan: "free", by: "machines" }}
          onViewChange={(view) => changes.push(view)}
        />,
      );
    });
    expect(pageText()).toContain("No account matches these filters.");
    expect(buttons("Clear filters")).toHaveLength(2);
    await press("Clear filters", 1);
    expect(changes).toEqual([{ by: "machines" }]);
  });

  it("clears the search box on Escape, then leaves it, and keeps Settings open", async () => {
    await mount();
    const input = () => renderer!.root.findByProps({ type: "search" });
    await act(async () => {
      input().props.onChange({ target: { value: "person" } });
    });
    const key = () => ({
      key: "Escape",
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      currentTarget: { blur: vi.fn() },
      nativeEvent: { isComposing: false },
    });
    const first = key();
    await act(async () => {
      input().props.onKeyDown(first);
    });
    expect(input().props.value).toBe("");
    expect(first.stopPropagation).toHaveBeenCalled();
    expect(first.currentTarget.blur).not.toHaveBeenCalled();
    const second = key();
    await act(async () => {
      input().props.onKeyDown(second);
    });
    expect(second.currentTarget.blur).toHaveBeenCalled();
  });
});

describe("Connect admin page logic", () => {
  it("appends a page without repeating an account that moved", () => {
    const first = accountListOf(page([account("user_a"), account("user_b")], { nextCursor: "n" }));
    const merged = appendAccountPage(
      first,
      page([account("user_b", { machineCount: 4 }), account("user_c")], {
        identities: "unavailable",
      }),
    );
    expect(merged.accounts.map((entry) => [entry.userId, entry.machineCount])).toEqual([
      ["user_a", 1],
      ["user_b", 4],
      ["user_c", 1],
    ]);
    expect(merged.nextCursor).toBeNull();
    expect(merged.identitiesRead).toBe(false);
  });

  it("has copy for every failure and retries only what a retry can fix", () => {
    const kinds = [
      "signed_out",
      "session_unread",
      "not_owner",
      "account_not_found",
      "unavailable",
      "timeout",
      "network",
      "failed",
    ] as const;
    for (const kind of kinds) {
      const copy = failureCopy({ kind, status: null, traceId: null });
      expect(copy.title.length, kind).toBeGreaterThan(0);
      expect(copy.description.length, kind).toBeGreaterThan(0);
    }
    expect(kinds.filter((kind) => failureIsFinal({ kind, status: null, traceId: null }))).toEqual([
      "signed_out",
      "not_owner",
    ]);
  });
});
