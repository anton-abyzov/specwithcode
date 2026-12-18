"""Server migrations that only add schema objects, and the schema delta a restart may show for them.

The stopped-clone page proof (page_continuity) compares the database after the restart with the
stopped clone. A release whose migration only creates new tables or indexes changes sqlite_schema,
and that proof used to refuse any change there ('schema'), so the update read the whole database
instead (M4, 22 GB: 1.0.177 and 1.0.178, migrations 070 and 071, about 9 minutes each).

DECLARED lists, for each additive migration, the effect_sql_migrations row it records and the exact
sqlite_schema entries it creates (type, name, tbl_name, sql as SQLite stores it: from CREATE, with IF
NOT EXISTS dropped). test-page-continuity.py checks each entry against the server's migration
source (apps/server/src/persistence/Migrations) and against SQLite itself. A migration that is not
listed here, or one that alters, drops, renames or rewrites anything, never matches: the proof
refuses and the update takes the full read, as before.

delta() proves the schema delta between the stopped clone and the live database:
  - every sqlite_schema entry of the clone is in the live database unchanged (type, name, tbl_name,
    rootpage, sql): no table or index altered, dropped, renamed or moved;
  - every effect_sql_migrations row of the clone is unchanged, and each new row is a declared
    additive migration with its declared name;
  - the entries the live database adds are exactly the objects those new migrations declare (an
    object a declared IF NOT EXISTS migration found already present must be there unchanged);
  - only tables and indexes are added, each with a b-tree root page, none named like a protected
    authority or log table.
Rows written to the new tables after activation are new data; the page proof still checks every
page of every pre-existing b-tree as before.

REBUILT lists, for each migration that rebuilds a table only to change a constraint SQLite cannot
alter (CREATE _next, copy, DROP, RENAME), the exact sqlite_schema SQL of the table before and after,
its columns (PRAGMA table_xinfo, the same on both sides) and the indexes SQLite recreates for it.
delta() then also accepts exactly those entries changed (new root pages, the declared SQL on each
side) when that migration's row is among the added ones; the page proof (page_continuity) requires
the table's typed rows equal row for row, its new index to hold exactly those rows, every page of
the new trees written after the stop and every page of the old trees freed or reused, and the full
read's schema check (update_migration.assert_migration_protected_schema) accepts the same change
and nothing else (recorded_rebuilds).
"""
import re

MIGRATIONS_TABLE = 'effect_sql_migrations'


class Undeclared(Exception):
    """The schema delta is not exactly what declared additive migrations create."""


def normalized(sql):
    """`sql` with each run of ASCII whitespace outside quoted text written as one space."""
    if sql is None:
        return None
    out, quote, space = [], None, False
    for char in sql.strip(' \t\n\f\r'):
        if quote:
            out.append(char)
            if char == quote:
                quote = None
            continue
        if char in ' \t\n\f\r':
            space = True
            continue
        if space and out:
            out.append(' ')
        space = False
        out.append(char)
        if char in '\'"`[':
            quote = ']' if char == '[' else char
    return ''.join(out)


DECLARED = {
    # 068_ActiveTurnItemIndexes.ts
    68: ('ActiveTurnItemIndexes', (
        ('index', 'orchestration_v2_projection_turn_items_active_ordinal_idx', 'orchestration_v2_projection_turn_items',
         "CREATE INDEX orchestration_v2_projection_turn_items_active_ordinal_idx ON "
         "orchestration_v2_projection_turn_items(thread_id, ordinal, turn_item_id) WHERE status IN ('pending', 'running', 'waiting')"),
        ('index', 'orchestration_v2_projection_turn_items_active_run_idx', 'orchestration_v2_projection_turn_items',
         "CREATE INDEX orchestration_v2_projection_turn_items_active_run_idx ON "
         "orchestration_v2_projection_turn_items(thread_id, run_id) WHERE status IN ('pending', 'running', 'waiting')"),
    )),
    # 070_ThreadHistoryCompactions.ts
    70: ('ThreadHistoryCompactions', (
        ('table', 'orchestration_v2_thread_history_compactions', 'orchestration_v2_thread_history_compactions',
         "CREATE TABLE orchestration_v2_thread_history_compactions ( thread_id TEXT PRIMARY KEY, "
         "kind TEXT NOT NULL CHECK (kind IN ('deleted', 'archived')), through_sequence INTEGER NOT NULL, "
         "compacted_at TEXT NOT NULL, completed_at TEXT )"),
        ('index', 'sqlite_autoindex_orchestration_v2_thread_history_compactions_1',
         'orchestration_v2_thread_history_compactions', None),
    )),
    # 071_HotReadPartialIndexes.ts
    71: ('HotReadPartialIndexes', (
        ('index', 'orchestration_v2_projection_nodes_active_idx', 'orchestration_v2_projection_nodes',
         "CREATE INDEX orchestration_v2_projection_nodes_active_idx ON orchestration_v2_projection_nodes(thread_id) "
         "WHERE status IN ('pending','starting','running','waiting')"),
        ('index', 'orchestration_v2_projection_nodes_active_root_idx', 'orchestration_v2_projection_nodes',
         "CREATE INDEX orchestration_v2_projection_nodes_active_root_idx ON orchestration_v2_projection_nodes(thread_id, run_id) "
         "WHERE kind = 'root_turn' AND status IN ('pending', 'running', 'waiting')"),
    )),
    # 073_TeamRulesRecords.ts
    73: ('TeamRulesRecords', (
        ('table', 'team_rules_command_actors', 'team_rules_command_actors',
         "CREATE TABLE team_rules_command_actors ( command_id TEXT PRIMARY KEY, person TEXT NOT NULL, "
         "os_user TEXT, device_json TEXT NOT NULL )"),
        ('index', 'sqlite_autoindex_team_rules_command_actors_1', 'team_rules_command_actors', None),
        ('table', 'team_rules_settings_changes', 'team_rules_settings_changes',
         "CREATE TABLE team_rules_settings_changes ( sequence INTEGER PRIMARY KEY AUTOINCREMENT, "
         "occurred_at TEXT NOT NULL, paths_json TEXT NOT NULL, person TEXT, os_user TEXT, device_json TEXT )"),
    )),
    # 074_ShellReadIndexes.ts
    74: ('ShellReadIndexes', (
        ('index', 'orchestration_v2_projection_nodes_live_subagent_idx', 'orchestration_v2_projection_nodes',
         "CREATE INDEX orchestration_v2_projection_nodes_live_subagent_idx ON "
         "orchestration_v2_projection_nodes(run_id, thread_id) WHERE kind = 'subagent' AND status IN ('pending', 'running', 'waiting')"),
        ('index', 'orchestration_v2_projection_runs_active_latest_idx', 'orchestration_v2_projection_runs',
         "CREATE INDEX orchestration_v2_projection_runs_active_latest_idx ON "
         "orchestration_v2_projection_runs(thread_id, ordinal DESC, run_id DESC) WHERE status IN ('preparing', 'starting', 'running')"),
        ('index', 'orchestration_v2_projection_runs_working_latest_idx', 'orchestration_v2_projection_runs',
         "CREATE INDEX orchestration_v2_projection_runs_working_latest_idx ON "
         "orchestration_v2_projection_runs(thread_id, ordinal DESC, run_id DESC) WHERE status IN ('preparing', 'starting', 'running', 'waiting')"),
        ('index', 'orchestration_v2_projection_messages_fallback_notice_idx', 'orchestration_v2_projection_messages',
         "CREATE INDEX orchestration_v2_projection_messages_fallback_notice_idx ON "
         "orchestration_v2_projection_messages(thread_id, created_at DESC, message_id DESC) "
         "WHERE message_id LIKE 'limit-fallback:%' OR message_id LIKE 'provider-fallback:%'"),
    )),
    # 075_DevicePairingCreators.ts
    75: ('DevicePairingCreators', (
        ('table', 'device_pairing_creators', 'device_pairing_creators',
         "CREATE TABLE device_pairing_creators ( pairing_link_id TEXT PRIMARY KEY, "
         "device_key TEXT NOT NULL, approval TEXT NOT NULL )"),
        ('index', 'sqlite_autoindex_device_pairing_creators_1', 'device_pairing_creators', None),
    )),
    # 076_ScheduledTaskRunners.ts
    76: ('ScheduledTaskRunners', (
        ('table', 'scheduled_task_runners', 'scheduled_task_runners',
         "CREATE TABLE scheduled_task_runners ( task_id TEXT PRIMARY KEY, state TEXT NOT NULL, "
         "runner_environment_id TEXT NOT NULL, runner_label TEXT, revision INTEGER NOT NULL DEFAULT 0, "
         "acked_json TEXT NOT NULL DEFAULT '[]', operation_id TEXT, operation_json TEXT, "
         "updated_at TEXT NOT NULL, asked_json TEXT NOT NULL DEFAULT '[]', copy_enabled INTEGER, installed_revision INTEGER )"),
        ('index', 'sqlite_autoindex_scheduled_task_runners_1', 'scheduled_task_runners', None),
        ('table', 'scheduled_task_revisions', 'scheduled_task_revisions',
         "CREATE TABLE scheduled_task_revisions ( task_id TEXT PRIMARY KEY, "
         "revision INTEGER NOT NULL DEFAULT 0 )"),
        ('index', 'sqlite_autoindex_scheduled_task_revisions_1', 'scheduled_task_revisions', None),
        ('table', 'scheduled_task_runner_receipts', 'scheduled_task_runner_receipts',
         "CREATE TABLE scheduled_task_runner_receipts ( receipt_key TEXT PRIMARY KEY, "
         "task_id TEXT NOT NULL, answer_json TEXT NOT NULL, created_at TEXT NOT NULL )"),
        ('index', 'sqlite_autoindex_scheduled_task_runner_receipts_1', 'scheduled_task_runner_receipts', None),
    )),
    # 077_ScheduledTaskCopyDefinitions.ts
    77: ('ScheduledTaskCopyDefinitions', (
        ('table', 'scheduled_task_copy_definitions', 'scheduled_task_copy_definitions',
         "CREATE TABLE scheduled_task_copy_definitions ( task_id TEXT PRIMARY KEY, "
         "definition_hash TEXT NOT NULL )"),
        ('index', 'sqlite_autoindex_scheduled_task_copy_definitions_1', 'scheduled_task_copy_definitions', None),
    )),
    # 079_ProjectMemoryStats.ts
    79: ('ProjectMemoryStats', (
        ('table', 'project_memory_stats', 'project_memory_stats',
         "CREATE TABLE project_memory_stats ( project_id TEXT NOT NULL, name TEXT NOT NULL, "
         "read_count INTEGER NOT NULL DEFAULT 0, last_read_at TEXT NOT NULL, "
         "PRIMARY KEY (project_id, name) ) STRICT"),
        ('index', 'sqlite_autoindex_project_memory_stats_1', 'project_memory_stats', None),
        ('table', 'project_memory_dream', 'project_memory_dream',
         "CREATE TABLE project_memory_dream ( project_id TEXT PRIMARY KEY, "
         "set_up_at TEXT NOT NULL ) STRICT"),
        ('index', 'sqlite_autoindex_project_memory_dream_1', 'project_memory_dream', None),
    )),
    # 080_ReportBlockerVerdict.ts
    80: ('ReportBlockerVerdict', (
        ('table', 'orchestration_v2_projection_blocker_verdicts', 'orchestration_v2_projection_blocker_verdicts',
         "CREATE TABLE orchestration_v2_projection_blocker_verdicts ( message_id TEXT PRIMARY KEY, "
         "thread_id TEXT NOT NULL, created_at TEXT NOT NULL, verdict TEXT NOT NULL )"),
        ('index', 'sqlite_autoindex_orchestration_v2_projection_blocker_verdicts_1', 'orchestration_v2_projection_blocker_verdicts', None),
        ('index', 'orchestration_v2_projection_blocker_verdicts_thread_idx', 'orchestration_v2_projection_blocker_verdicts',
         "CREATE INDEX orchestration_v2_projection_blocker_verdicts_thread_idx ON "
         "orchestration_v2_projection_blocker_verdicts (thread_id, created_at DESC, message_id DESC)"),
    )),
    # 081_ShellThreadArchiveIndexes.ts
    81: ('ShellThreadArchiveIndexes', (
        ('index', 'orchestration_v2_projection_threads_live_updated_idx', 'orchestration_v2_projection_threads',
         "CREATE INDEX orchestration_v2_projection_threads_live_updated_idx ON "
         "orchestration_v2_projection_threads(updated_at ASC, thread_id ASC) WHERE deleted_at IS NULL"),
        ('index', 'orchestration_v2_projection_threads_active_updated_idx', 'orchestration_v2_projection_threads',
         "CREATE INDEX orchestration_v2_projection_threads_active_updated_idx ON "
         "orchestration_v2_projection_threads(updated_at ASC, thread_id ASC) WHERE deleted_at IS NULL AND archived_at IS NULL"),
        ('index', 'orchestration_v2_projection_threads_archived_updated_idx', 'orchestration_v2_projection_threads',
         "CREATE INDEX orchestration_v2_projection_threads_archived_updated_idx ON "
         "orchestration_v2_projection_threads(updated_at ASC, thread_id ASC) WHERE deleted_at IS NULL AND archived_at IS NOT NULL"),
    )),
    82: ('ShareGrantsAndEvents', (
        ('table', 'share_grants', 'share_grants',
         "CREATE TABLE share_grants ( grant_id TEXT PRIMARY KEY NOT NULL, bundle_id TEXT NOT NULL, root_hash "
         "TEXT NOT NULL, channel TEXT NOT NULL, permission TEXT NOT NULL, principal_ref TEXT, created_at "
         "INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER, expired_at INTEGER, "
         "passcode_hash TEXT, deleted_at INTEGER )"),
        ('index', 'sqlite_autoindex_share_grants_1', 'share_grants', None),
        ('index', 'share_grants_bundle', 'share_grants',
         "CREATE INDEX share_grants_bundle ON share_grants(bundle_id)"),
        ('table', 'share_events', 'share_events',
         "CREATE TABLE share_events ( id INTEGER PRIMARY KEY, bundle_id TEXT, grant_id TEXT, kind TEXT NOT "
         "NULL, at INTEGER NOT NULL, client_key TEXT, outcome TEXT, toggle_source TEXT )"),
        ('index', 'share_events_bundle', 'share_events',
         "CREATE INDEX share_events_bundle ON share_events(bundle_id, id)"),
        ('index', 'share_events_grant', 'share_events',
         "CREATE INDEX share_events_grant ON share_events(grant_id, id)"),
        ('index', 'share_events_deleted', 'share_events',
         "CREATE INDEX share_events_deleted ON share_events(at) WHERE kind = 'deleted'"),
        ('index', 'share_events_toggle', 'share_events',
         "CREATE INDEX share_events_toggle ON share_events(id) WHERE kind='web_links_toggled'"),
        ('index', 'share_events_eviction', 'share_events',
         "CREATE INDEX share_events_eviction ON share_events( (kind NOT IN "
         "('first_opened','refused','passcode_failed','passcode_locked')), at, id )"),
        ('table', 'share_access_rollup', 'share_access_rollup',
         "CREATE TABLE share_access_rollup ( grant_id TEXT NOT NULL, client_key TEXT NOT NULL, hour INTEGER "
         "NOT NULL, bundle_id TEXT NOT NULL, opens INTEGER NOT NULL, files INTEGER NOT NULL, zip_starts "
         "INTEGER NOT NULL, bytes_sent INTEGER NOT NULL, last_opened_at INTEGER, deleted_at INTEGER, PRIMARY KEY (grant_id, "
         "client_key, hour, bundle_id) )"),
        ('index', 'sqlite_autoindex_share_access_rollup_1', 'share_access_rollup', None),
        ('index', 'share_rollup_bundle', 'share_access_rollup',
         "CREATE INDEX share_rollup_bundle ON share_access_rollup(bundle_id, hour)"),
        ('table', 'share_link_misses', 'share_link_misses',
         "CREATE TABLE share_link_misses ( grant_id TEXT NOT NULL, client_key TEXT NOT NULL, window_start "
         "INTEGER NOT NULL, failures INTEGER NOT NULL, blocked_until INTEGER NOT NULL, PRIMARY KEY "
         "(grant_id, client_key) )"),
        ('index', 'sqlite_autoindex_share_link_misses_1', 'share_link_misses', None),
    )),
}

# Server migrations the page proof refuses (a rebuild, alter, drop or rename): an update that runs
# one takes the full read of the stopped clone and the live database, which spills its sorted
# runs to disk (database_continuity.SortedRuns). Each server migration since FIRST_TRACKED is in
# DECLARED or here; test-page-continuity.py fails a release that adds one to neither, so the helper
# shipped with a release always knows whether that release's migrations keep the page proof.
FULL_READ = {
    # 069_AuthSessionProofKeyThumbprint.ts: alters auth_sessions (a widening the full read accepts).
    69: 'AuthSessionProofKeyThumbprint',
    # 078_ProjectWorkspaceRootOptional.ts: makes projection_projects.workspace_root nullable
    # (add a column, copy, drop the old one, rename) and replaces its index with a partial one.
    78: 'ProjectWorkspaceRootOptional',
}
FIRST_TRACKED = 68

_COMPACTIONS = 'orchestration_v2_thread_history_compactions'


def _declared_sql(number, kind, name):
    """The SQL DECLARED[number] holds for the (kind, name) entry, looked up by name, not position."""
    found = [sql for entry_kind, entry_name, _, sql in DECLARED[number][1] if (entry_kind, entry_name) == (kind, name)]
    assert len(found) == 1, (number, kind, name)
    return found[0]


# Declared rebuilds: {migration: (name, {table: {'before', 'after', 'columns', 'indexes'}})}. 'before'
# and 'after' are the table's sqlite_schema SQL (normalized) on each side; ALTER TABLE RENAME writes
# the new name quoted. 'columns' is PRAGMA table_xinfo on both sides; 'indexes' the indexes SQLite
# itself keeps for the table (sql NULL), which the rebuild recreates under the same names.
REBUILT = {
    # 072_RetentionHorizon.ts: rebuilds the table 070 created to widen its kind CHECK to 'horizon'.
    72: ('RetentionHorizon', {
        _COMPACTIONS: {
            'before': _declared_sql(70, 'table', _COMPACTIONS),
            'after': "CREATE TABLE \"orchestration_v2_thread_history_compactions\" ( thread_id TEXT PRIMARY KEY, "
                     "kind TEXT NOT NULL CHECK (kind IN ('deleted', 'archived', 'horizon')), through_sequence INTEGER NOT NULL, "
                     "compacted_at TEXT NOT NULL, completed_at TEXT )",
            'columns': [[0, 'thread_id', 'TEXT', 0, None, 1, 0], [1, 'kind', 'TEXT', 1, None, 0, 0],
                        [2, 'through_sequence', 'INTEGER', 1, None, 0, 0], [3, 'compacted_at', 'TEXT', 1, None, 0, 0],
                        [4, 'completed_at', 'TEXT', 0, None, 0, 0]],
            'indexes': ('sqlite_autoindex_orchestration_v2_thread_history_compactions_1',),
        },
    }),
}


# Populated fixtures for each migration the page proof refuses or accepts only as a declared rebuild:
# {migration: {table: (row, ...)}}, the rows the table holds before that migration runs, each a
# {column: value} mapping (a test writes only the columns its fixture table has). The updater never
# reads them. test-update-migration-coverage.py requires one for every FULL_READ and REBUILT entry
# and every table such a migration alters or rebuilds, and test-full-read-completes.py runs each
# migration's own SQL over them through update.apply, in page mode and in the full read.
_SESSION_ROW = {'subject': 'owner', 'scopes': 'operate', 'method': 'browser-session-cookie',
                'issued_at': '2026-10-21T00:00:00Z', 'expires_at': '2026-12-30T00:00:00Z'}
FIXTURES = {
    78: {'projection_projects': tuple({'project_id': 'fixture-project-%02d' % index,
                                       'title': 'Fixture %d' % index,
                                       'workspace_root': '/fixtures/project-%02d' % index,
                                       'scripts_json': '[]',
                                       'created_at': '2026-11-%02dT10:00:00Z' % (1 + index),
                                       'updated_at': '2026-11-%02dT11:00:00Z' % (1 + index),
                                       'deleted_at': '2026-11-30T00:00:00Z' if index % 4 == 0 else None,
                                       'auto_pull': index % 2}
                                      for index in range(12))},
    69: {'auth_sessions': tuple(dict(_SESSION_ROW, session_id='fixture-session-%d' % index,
                                     last_connected_at=None if index % 3 == 0 else '2026-10-22T13:%02d:00Z' % index,
                                     revoked_at='2026-10-23T00:00:00Z' if index % 4 == 0 else None)
                                for index in range(12))},
    72: {_COMPACTIONS: tuple({'thread_id': 'fixture-thread-%03d' % index,
                              'kind': 'archived' if index % 3 == 0 else 'deleted',
                              'through_sequence': index * 11,
                              'compacted_at': '2026-10-%02dT10:00:00Z' % (1 + index % 28),
                              'completed_at': None if index % 5 == 0 else '2026-11-01T00:00:00Z'}
                             for index in range(48))},
}


def full_read_pending(live_max, full_read=None):
    """The FULL_READ migrations a database whose newest effect_sql_migrations row is `live_max`
    has not run yet, sorted. None (no migrations table, or it cannot tell) counts none: a database
    the helper cannot place would otherwise be refused for room it may never need. `full_read`
    replaces FULL_READ with another release's numbers (disk_room.py --full-read)."""
    numbers = FULL_READ if full_read is None else set(full_read)
    return [] if live_max is None else sorted(number for number in numbers if number > live_max)


def newest(db):
    """The newest migration id `db` recorded, or None when it has no migrations table."""
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (MIGRATIONS_TABLE,)).fetchone():
        return None
    value = db.execute('SELECT max(migration_id) FROM ' + MIGRATIONS_TABLE).fetchone()[0]
    return value if type(value) is int else None


# Never added by an additive migration the page proof accepts: they carry authority or history
# with their own proofs (update_read.AUTHORITY_TABLES and LOG_TABLES, and SQLite's own tables).
_PROTECTED = re.compile(r'^(?:auth_|provider_session_runtime$|scheduled_task|orchestration_events$|'
                        r'orchestration_command_receipts$|orchestration_v2_events$|orchestration_v2_command_receipts$|'
                        r'sqlite_(?!autoindex_)|' + MIGRATIONS_TABLE + '$)')


def _migrations(db):
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (MIGRATIONS_TABLE,)).fetchone():
        return {}
    rows = {}
    for row in db.execute('SELECT migration_id, created_at, name FROM ' + MIGRATIONS_TABLE + ' NOT INDEXED'):
        if type(row[0]) is not int or row[0] in rows:
            raise Undeclared('migration-row')
        rows[row[0]] = tuple(row)
    return rows


def _columns(db, table):
    return [list(row) for row in db.execute('PRAGMA table_xinfo(' + table + ')')]


def delta(old_master, new_master, old_db, new_db):
    """{'migrations': [ids], 'objects': {name: (type, tbl_name, rootpage)},
    'rebuilt': {name: (type, tbl_name, old rootpage, new rootpage)}} the live database added or
    rebuilt, proven as above; raises Undeclared otherwise. `*_master`: (type, name, tbl_name,
    rootpage, sql) rows of sqlite_master from each database."""
    old = {(row[0], row[1]): tuple(row) for row in old_master}
    new = {(row[0], row[1]): tuple(row) for row in new_master}
    if len(old) != len(old_master) or len(new) != len(new_master):
        raise Undeclared('schema-duplicate')
    before, after = _migrations(old_db), _migrations(new_db)
    for key, row in before.items():
        if after.get(key) != row:
            raise Undeclared('migration-row-changed')
    added_ids = sorted(set(after) - set(before))
    # Entries a declared rebuild among the added migrations may change, and how.
    rebuilding = {}
    for number in added_ids:
        if number in REBUILT and after[number][2] == REBUILT[number][0]:
            for table, declared in REBUILT[number][1].items():
                rebuilding[('table', table)] = (table, declared['before'], declared['after'], declared)
                for index in declared['indexes']:
                    rebuilding[('index', index)] = (table, None, None, declared)
    rebuilt = {}
    for key, row in old.items():
        if new.get(key) == row:
            continue
        if key not in rebuilding or key not in new:
            raise Undeclared('schema-existing-changed')
        table, sql_before, sql_after, declared = rebuilding[key]
        current = new[key]
        if row[2] != table or current[2] != table or normalized(row[4]) != sql_before:
            raise Undeclared('schema-existing-changed')
        if normalized(current[4]) != sql_after:
            raise Undeclared('rebuild-sql:' + key[1])
        if _PROTECTED.match(key[1]) or _PROTECTED.match(table):
            raise Undeclared('schema-protected:' + key[1])
        if type(current[3]) is not int or current[3] < 2 or current[3] == row[3]:
            raise Undeclared('rebuild-root:' + key[1])
        rebuilt[key[1]] = (key[0], table, row[3], current[3])
    for key, (table, _, _, declared) in rebuilding.items():
        if key[0] == 'table' and key in old:
            # Every entry of a declared rebuild of an existing table changes together: the table
            # and each of its indexes, and nothing else on that table.
            names = {table} | set(declared['indexes'])
            if set(rebuilt) & names != names or \
                    {k[1] for k in new if new[k][2] == table} != {k[1] for k in old if old[k][2] == table}:
                raise Undeclared('rebuild-partial:' + table)
            for db in (old_db, new_db):
                if _columns(db, table) != declared['columns']:
                    raise Undeclared('rebuild-columns:' + table)
    if not added_ids:
        raise Undeclared('schema-without-migration')
    if before and added_ids[0] <= max(before):
        raise Undeclared('migration-out-of-order')
    expected = {}
    for number in added_ids:
        declared = DECLARED.get(number)
        if declared is None:
            if number in REBUILT and after[number][2] == REBUILT[number][0]:
                continue
            raise Undeclared('migration-undeclared:%d' % number)
        if after[number][2] != declared[0]:
            raise Undeclared('migration-undeclared:%d' % number)
        for kind, name, table, sql in declared[1]:
            expected[(kind, name)] = (table, sql)
    for key, (table, _, sql_after, _) in rebuilding.items():
        # A table created and rebuilt in this same update (070 and 072 both pending) is added in
        # its rebuilt form.
        if key in expected and key not in old:
            expected[key] = (table, sql_after)
    added = {key: row for key, row in new.items() if key not in old}
    objects = {}
    for key, row in added.items():
        kind, name, table, root, sql = row
        if key not in expected:
            raise Undeclared('schema-undeclared:' + name)
        if kind not in ('table', 'index') or type(root) is not int or root < 2:
            raise Undeclared('schema-kind:' + name)
        if _PROTECTED.match(name) or _PROTECTED.match(table):
            raise Undeclared('schema-protected:' + name)
        if (table, normalized(sql)) != (expected[key][0], expected[key][1]):
            raise Undeclared('schema-sql:' + name)
        if kind == 'index' and ('table', table) not in new:
            raise Undeclared('schema-index-table:' + name)
        objects[name] = (kind, table, root)
    for key, (table, sql) in expected.items():
        if key in added:
            continue
        # IF NOT EXISTS found it already there: only the same object counts.
        present = old.get(key)
        if present is None or (present[2], normalized(present[4])) != (table, sql):
            raise Undeclared('schema-missing:' + key[1])
    for key, (table, _, _, _) in rebuilding.items():
        if key[0] == 'table' and key not in old and key not in added:
            raise Undeclared('rebuild-missing:' + table)
    if not objects and not rebuilt:
        raise Undeclared('schema-without-objects')
    return {'migrations': added_ids, 'objects': objects, 'rebuilt': rebuilt}


def recorded_rebuilds(db, structure):
    """{table: [migration id, name]} of each declared rebuild `db` records: its effect_sql_migrations
    row and the table's declared SQL after it (structure: database_continuity.schema(db)). The full
    read's schema check accepts exactly these (update_migration.assert_migration_protected_schema)."""
    rows = {}
    try:
        rows = _migrations(db)
    except Undeclared:
        return {}
    sql = {item[1]: item[3] for item in structure['objects'] if item[0] == 'table'}
    found = {}
    for number, (name, tables) in REBUILT.items():
        if rows.get(number, (None, None, None))[2] != name:
            continue
        for table, declared in tables.items():
            if normalized(sql.get(table)) == declared['after']:
                found[table] = [number, name]
    return found


def rebuild_accepted(table, old_sql, new_sql, old_columns, new_columns, recorded):
    """True when `table` changed from its declared SQL before a rebuild to the declared SQL after it,
    with the declared columns on both sides, and the database after records that migration's row."""
    for number, (name, tables) in REBUILT.items():
        declared = tables.get(table)
        if declared is None:
            continue
        if (recorded or {}).get(table) == [number, name] and normalized(old_sql) == declared['before'] \
                and normalized(new_sql) == declared['after'] \
                and old_columns == declared['columns'] and new_columns == declared['columns']:
            return True
    return False


def without(structure, objects, rebuilt=()):
    """database_continuity.schema(db) without the added `objects`: what the stopped clone held.
    The schema entries of `rebuilt` objects (their SQL proven on each side by delta()) are left out
    too, from either database; their columns and foreign keys stay compared."""
    tables = {name for name, (kind, _, _) in objects.items() if kind == 'table'}
    return {'objects': [item for item in structure['objects'] if item[1] not in objects and item[1] not in rebuilt],
            'columns': {table: value for table, value in structure['columns'].items() if table not in tables},
            'foreignKeys': {table: value for table, value in structure['foreignKeys'].items() if table not in tables}}
