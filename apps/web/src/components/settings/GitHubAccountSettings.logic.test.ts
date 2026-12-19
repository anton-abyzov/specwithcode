import { describe, expect, it } from "vite-plus/test";

import { groupGitHubAccounts, nextGitHubHosts } from "./GitHubAccountSettings.logic";

describe("groupGitHubAccounts", () => {
  it("groups logins by host, keeping broken and environment logins out of the picker", () => {
    expect(
      groupGitHubAccounts([
        { host: "github.com", account: "personal", active: true, authenticated: true },
        { host: "github.com", account: "work", active: false, authenticated: true },
        { host: "github.com", account: "old", active: false, authenticated: false, error: "bad" },
        {
          host: "github.com",
          account: "bot",
          active: false,
          authenticated: true,
          environmentVariable: "GH_TOKEN",
        },
        { host: "ghe.acme.test", account: "jm", active: false, authenticated: true },
      ]),
    ).toEqual([
      {
        host: "github.com",
        activeAccount: "personal",
        selectable: ["personal", "work"],
        broken: [
          { host: "github.com", account: "old", active: false, authenticated: false, error: "bad" },
        ],
        environmentVariable: "GH_TOKEN",
      },
      {
        host: "ghe.acme.test",
        activeAccount: "jm",
        selectable: ["jm"],
        broken: [],
        environmentVariable: null,
      },
    ]);
  });
});

describe("nextGitHubHosts", () => {
  it("retains repository choices through host toggles and clearing the default", () => {
    const repositoryAccounts = { "team/web": "work" };
    const current = { "github.com": { enabled: true, repositoryAccounts } };
    const disabled = nextGitHubHosts(current, "github.com", {
      enabled: false,
      account: "personal",
    });
    expect(disabled["github.com"]?.repositoryAccounts).toEqual(repositoryAccounts);
    expect(nextGitHubHosts(disabled, "github.com", { enabled: true, account: null })).toEqual(
      current,
    );
  });

  it("pins an account, keeps other hosts, and drops a host back on gh's defaults", () => {
    const other = { "ghe.acme.test": { enabled: false } };
    const pinned = nextGitHubHosts(other, "github.com", { account: "work" });
    expect(pinned).toEqual({ ...other, "github.com": { enabled: true, account: "work" } });

    const disabled = nextGitHubHosts(pinned, "github.com", { enabled: false });
    expect(disabled["github.com"]).toEqual({ enabled: false, account: "work" });

    expect(nextGitHubHosts(disabled, "github.com", { enabled: true, account: null })).toEqual(
      other,
    );
  });
});

it("keeps unavailable rules removable after the last stored login disappears", () => {
  const saved = { "example.test": { enabled: false, repositoryAccounts: { "org/*": "old" } } };
  expect(groupGitHubAccounts([], saved)[0]).toMatchObject({ host: "example.test", selectable: [] });
  expect(
    nextGitHubHosts(saved, "example.test", { rule: { target: "org/*", login: null } }),
  ).toEqual({ "example.test": { enabled: false } });
});

it("normalizes repository keys and preserves defaults, owner rules and sibling hosts", () => {
  const current = {
    "github.com": { enabled: true, account: "personal", repositoryAccounts: { "org/*": "work" } },
    "other.test": { enabled: false },
  };
  const add = nextGitHubHosts(current, "github.com", {
    rule: { target: " Org/Client ", login: "second" },
  });
  expect(add["github.com"]?.repositoryAccounts).toEqual({
    "org/*": "work",
    "org/client": "second",
  });
  const edit = nextGitHubHosts(add, "github.com", {
    rule: { target: "ORG/client", login: "third" },
  });
  expect(edit["github.com"]?.repositoryAccounts?.["org/client"]).toBe("third");
  expect(
    nextGitHubHosts(edit, "github.com", { rule: { target: "org/client", login: null } }),
  ).toEqual(current);
  expect(current["github.com"].repositoryAccounts).toEqual({ "org/*": "work" });
});

it("rejects paths, partial wildcards and URLs", () => {
  for (const target of [
    "",
    "a",
    "org/..",
    "org/a/b",
    "https://github.com/a/b",
    "org/re*",
    "*/repo",
    "a//b",
  ]) {
    expect(nextGitHubHosts({}, "github.com", { rule: { target, login: "second" } })).toEqual({});
  }
  expect(
    nextGitHubHosts(
      { "github.com": { enabled: true, repositoryAccounts: { "team/*": "work" } } },
      "github.com",
      { rule: { target: "team/*", login: null } },
    ),
  ).toEqual({});
});
