import { expect, it } from "vite-plus/test";

import { draftFromCatalog, draftServer, missingSecrets } from "./addServer.logic";
import { catalogEntry, SERVER_CATALOG } from "./serverCatalog";
import { parseServerPaste, SERVER_NAME } from "./serverPaste";

it("lists Higgsfield with its web address", () => {
  expect(catalogEntry("higgsfield")).toMatchObject({
    url: "https://mcp.higgsfield.ai/mcp",
    signInKind: "browser",
    popular: true,
  });
});

it.each(SERVER_CATALOG)("$name records the vendor page and the day it was checked", (entry) => {
  expect(entry.source).toMatch(/^https:\/\/[^\s]+$/);
  expect(entry.checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(Number.isNaN(Date.parse(entry.checked))).toBe(false);
  expect(entry.name.length).toBeGreaterThan(0);
  expect(entry.line.length).toBeGreaterThan(0);
  expect(entry.signIn.length).toBeGreaterThan(0);
  expect(SERVER_NAME.test(entry.id)).toBe(true);
});

it.each(SERVER_CATALOG)("$name is a web address the paste box would also accept", (entry) => {
  const parsed = parseServerPaste(entry.url);
  expect(parsed.ok && parsed.server.kind).toBe("http");
});

it("has no two entries with one name or one address", () => {
  expect(new Set(SERVER_CATALOG.map((entry) => entry.id)).size).toBe(SERVER_CATALOG.length);
  expect(new Set(SERVER_CATALOG.map((entry) => entry.url)).size).toBe(SERVER_CATALOG.length);
});

it("asks for a token only where the vendor needs one, and sends it with its prefix", () => {
  const github = draftFromCatalog(catalogEntry("github")!);
  expect(missingSecrets(github)).toEqual(["Authorization"]);
  const filled = { ...github, server: { ...github.server, headers: { Authorization: " abc " } } };
  expect(missingSecrets(filled)).toEqual([]);
  expect(draftServer(filled).headers).toEqual({ Authorization: "Bearer abc" });
  const pasted = {
    ...github,
    server: { ...github.server, headers: { Authorization: "bearer x" } },
  };
  expect(draftServer(pasted).headers).toEqual({ Authorization: "bearer x" });
  const higgsfield = draftFromCatalog(catalogEntry("higgsfield")!);
  expect(missingSecrets(higgsfield)).toEqual([]);
  expect(draftServer(higgsfield)).toEqual({ url: "https://mcp.higgsfield.ai/mcp" });
});
