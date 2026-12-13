// @effect-diagnostics nodeBuiltinImport:off - the test reads migration folders directly.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { describe, expect, it } from "@effect/vitest";

import { applyMigration } from "../testing/sqliteD1.ts";

// 1649's migration is additive: it runs on an empty database and on the
// schema before it, keeps every existing row, and records the slots of
// accounts with a manual override as granted rather than free.

const MIGRATION = "20261205061951_connect_guardrails";
const migrations = NodeFS.readdirSync(
  NodePath.join(import.meta.dirname, "../../migrations/d1"),
).sort();

const at = "2026-12-01T00:00:00.000Z";

describe("the connect guardrails migration", () => {
  it("runs on an empty database with every later migration", () => {
    expect(migrations).toContain(MIGRATION);
    const database = new NodeSqlite.DatabaseSync(":memory:");
    for (const entry of migrations) applyMigration(database, entry);
    const tables = database
      .prepare("select name from sqlite_master where type = 'table' order by name")
      .all()
      .map((row) => String(row.name));
    expect(tables).toEqual(
      expect.arrayContaining([
        "relay_connect_entitlements",
        "relay_connect_entitlement_events",
        "relay_tunnel_census",
      ]),
    );
  });

  it("keeps existing rows and marks overridden accounts' slots as granted", () => {
    const database = new NodeSqlite.DatabaseSync(":memory:");
    for (const entry of migrations.slice(0, migrations.indexOf(MIGRATION))) {
      applyMigration(database, entry);
    }
    const insertAllocation = database.prepare(
      `insert into relay_managed_endpoint_allocations
        (user_id, environment_id, hostname, tunnel_id, tunnel_name, dns_record_id, ready_at, generation, created_at, updated_at)
        values (?, ?, ?, ?, ?, ?, ?, 3, ?, ?)`,
    );
    insertAllocation.run("free-user", "env-1", "a.example", "cf-1", "t-1", "dns-1", at, at, at);
    insertAllocation.run("vip", "env-2", "b.example", "cf-2", "t-2", "dns-2", at, at, at);
    database
      .prepare(
        "insert into relay_managed_tunnel_limits (user_id, max_tunnels, unlimited, created_at, updated_at) values (?, 10, 0, ?, ?)",
      )
      .run("vip", at, at);
    database
      .prepare(
        `insert into relay_environment_links
          (user_id, environment_id, environment_public_key, endpoint_http_base_url, endpoint_ws_base_url,
           endpoint_provider_kind, managed_tunnels_enabled, hardware_identity, created_at, updated_at)
          values ('free-user', 'env-1', 'key', 'https://a', 'wss://a', 'cloudflare_tunnel', 1, 'hw', ?, ?)`,
      )
      .run(at, at);

    applyMigration(database, MIGRATION);

    const allocations = database
      .prepare(
        "select user_id, tunnel_id, dns_record_id, generation, pool, tunnel_deleted_at, tunnel_recorded_at from relay_managed_endpoint_allocations order by user_id",
      )
      .all();
    expect(allocations).toEqual([
      {
        user_id: "free-user",
        tunnel_id: "cf-1",
        dns_record_id: "dns-1",
        generation: 3,
        pool: "free",
        tunnel_deleted_at: null,
        tunnel_recorded_at: at,
      },
      {
        user_id: "vip",
        tunnel_id: "cf-2",
        dns_record_id: "dns-2",
        generation: 3,
        pool: "granted",
        tunnel_deleted_at: null,
        tunnel_recorded_at: at,
      },
    ]);
    const link = database
      .prepare("select hardware_identity, install_hash from relay_environment_links")
      .get();
    expect(link).toEqual({ hardware_identity: "hw", install_hash: null });
  });
});
