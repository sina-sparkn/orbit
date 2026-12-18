import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import * as schema from '../tgcloud/schema.js';
import { db, Table } from 'sdk/db';
import { deleteUserData, exportUserData } from '../tgcloud/lib/services.js';
import { MESSAGES } from '../tgcloud/lib/strings.js';

function createSqliteDbAdapter() {
  const sqlite = new DatabaseSync(':memory:');
  const migrationsDir = path.resolve('migrations/sql');
  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
  }

  const colSqlName = (col) => (typeof col === 'string' ? col : col?.name || String(col));
  const buildWhere = (cond) => {
    if (!cond) return { sql: '1=1', params: [] };
    if (cond.op === 'eq') {
      return { sql: `"${colSqlName(cond.a)}" = ?`, params: [cond.b] };
    }
    if (cond.op === 'and') {
      const parts = (cond.conditions || []).map(buildWhere);
      return {
        sql: parts.map((p) => `(${p.sql})`).join(' AND '),
        params: parts.flatMap((p) => p.params),
      };
    }
    throw new Error(`Unsupported condition op in test adapter: ${cond.op}`);
  };

  const toCamelRow = (tbl, row) => {
    if (!row) return undefined;
    const out = {};
    for (const [jsKey, col] of Object.entries(tbl._columns || {})) {
      const sqlKey = col.name || jsKey;
      if (sqlKey in row) {
        const val = row[sqlKey];
        if (col.type === 'json' && typeof val === 'string') {
          try { out[jsKey] = JSON.parse(val); } catch { out[jsKey] = val; }
        } else {
          out[jsKey] = val;
        }
      }
    }
    return out;
  };

  const adapter = {
    select: () => ({
      from: (tbl) => ({
        where: (cond) => {
          const w = buildWhere(cond);
          return {
            get: async () => toCamelRow(tbl, sqlite.prepare(`SELECT * FROM "${tbl._name}" WHERE ${w.sql} LIMIT 1`).get(...w.params)),
            all: async () => sqlite.prepare(`SELECT * FROM "${tbl._name}" WHERE ${w.sql}`).all(...w.params).map((r) => toCamelRow(tbl, r)),
          };
        },
        all: async () => sqlite.prepare(`SELECT * FROM "${tbl._name}"`).all().map((r) => toCamelRow(tbl, r)),
      }),
    }),
    update: (tbl) => ({
      set: (patch) => ({
        where: (cond) => ({
          run: async () => {
            const w = buildWhere(cond);
            const entries = Object.entries(patch).map(([jsKey, val]) => {
              const col = tbl._columns?.[jsKey];
              return [col?.name || jsKey, val];
            });
            const setSql = entries.map(([k]) => `"${k}" = ?`).join(', ');
            const res = sqlite.prepare(`UPDATE "${tbl._name}" SET ${setSql} WHERE ${w.sql}`).run(
              ...entries.map(([, v]) => v),
              ...w.params,
            );
            return { rowsAffected: res.changes };
          },
        }),
      }),
    }),
    delete: (tbl) => ({
      where: (cond) => ({
        run: async () => {
          const w = buildWhere(cond);
          const res = sqlite.prepare(`DELETE FROM "${tbl._name}" WHERE ${w.sql}`).run(...w.params);
          return { rowsAffected: res.changes };
        },
      }),
    }),
    insert: (tbl) => ({
      values: (vals) => ({
        run: async () => {
          const entries = Object.entries(vals).map(([jsKey, val]) => {
            const col = tbl._columns?.[jsKey];
            const sqlVal = col?.type === 'json' && val != null ? JSON.stringify(val) : val;
            return [col?.name || jsKey, sqlVal];
          });
          const cols = entries.map(([k]) => `"${k}"`).join(', ');
          const qs = entries.map(() => '?').join(', ');
          const res = sqlite.prepare(`INSERT INTO "${tbl._name}" (${cols}) VALUES (${qs})`).run(
            ...entries.map(([, v]) => v),
          );
          return { lastInsertRowid: res.lastInsertRowid };
        },
      }),
    }),
  };

  return { sqlite, adapter };
}

test('Erasure — Schema-driven verification: deleteUserData deletes all rows across real SQLite tables and export-after-erasure is empty', async () => {
  const exportedTables = Object.entries(schema)
    .filter(([_, val]) => val instanceof Table || (val && val._name))
    .map(([key, tableObj]) => ({
      exportKey: key,
      tableName: tableObj._name,
      tableObj,
      hasUserId: 'userId' in tableObj || 'userId' in tableObj._columns,
      isUserTable: tableObj._name === 'users',
    }));

  assert(exportedTables.length >= 6, `Expected at least 6 tables in schema.js, found ${exportedTables.length}`);

  const { sqlite, adapter } = createSqliteDbAdapter();

  // Verify the specific Stage 1-8 sensitive columns exist in the migrated SQLite schema
  const userCols = sqlite.prepare("PRAGMA table_info('users')").all().map((c) => c.name);
  assert(userCols.includes('pred_error_diffs'));
  assert(userCols.includes('is_breastfeeding'));
  assert(userCols.includes('pcos_diagnosed'));

  const periodCols = sqlite.prepare("PRAGMA table_info('periods')").all().map((c) => c.name);
  assert(periodCols.includes('gap_status'));

  const logCols = sqlite.prepare("PRAGMA table_info('daily_logs')").all().map((c) => c.name);
  assert(logCols.includes('bbt_temp'));
  assert(logCols.includes('temp_disturbance'));
  assert(logCols.includes('lh_result'));

  // Seed user 42 (target for erasure) AND bystander user 99 (must remain untouched)
  sqlite.prepare(`
    INSERT INTO users (id, tg_id, tz, lang, consent_at, consent_version, is_breastfeeding, pcos_diagnosed, pred_error_diffs, created_at)
    VALUES
      (42, 9999, 'UTC', 'en', '2026-01-01T00:00:00Z', '1.0', 'true', 'true', '[1,2,0]', '2026-01-01T00:00:00Z'),
      (99, 8888, 'UTC', 'fa', '2026-01-01T00:00:00Z', '1.0', 'false', 'false', '[3]', '2026-01-01T00:00:00Z')
  `).run();

  sqlite.prepare(`
    INSERT INTO periods (user_id, start_date, end_date, gap_status)
    VALUES
      (42, '2026-01-01', '2026-01-05', 'pending'),
      (42, '2026-02-26', '2026-03-02', 'missed_confirmed'),
      (99, '2026-01-01', '2026-01-05', NULL)
  `).run();

  sqlite.prepare(`
    INSERT INTO daily_logs (user_id, log_date, flow, bbt_temp, temp_disturbance, lh_result, note)
    VALUES
      (42, '2026-01-12', 'spotting', '36.65', 'fever', 'positive', 'private'),
      (99, '2026-01-12', 'light', '36.30', 'none', 'negative', 'keep')
  `).run();

  sqlite.prepare(`
    INSERT INTO processed_updates (update_id, user_id, processed_at)
    VALUES
      (1001, 42, '2026-01-12T00:00:00Z'),
      (1002, 99, '2026-01-12T00:00:00Z')
  `).run();

  sqlite.prepare(`
    INSERT INTO partner_shares (user_id, code, partner_tg_id, is_active, created_at)
    VALUES
      (42, 'ORBIT-AAA111', 7777, 1, '2026-01-01T00:00:00Z'),
      (99, 'ORBIT-BBB222', 9999, 1, '2026-01-01T00:00:00Z')
  `).run();

  sqlite.prepare(`
    INSERT INTO pending_relay_cancellations (user_id, tg_id, attempts, next_retry_at, last_error, created_at)
    VALUES
      (42, 9999, 1, '2026-01-13T00:00:00Z', 'timeout', '2026-01-12T00:00:00Z'),
      (99, 8888, 1, '2026-01-13T00:00:00Z', 'timeout', '2026-01-12T00:00:00Z')
  `).run();

  const origDb = { select: db.select, insert: db.insert, update: db.update, delete: db.delete };
  const deletedOrder = [];

  db.select = adapter.select;
  db.insert = adapter.insert;
  db.update = adapter.update;
  db.delete = (tbl) => ({
    where: (cond) => ({
      run: async () => {
        deletedOrder.push({ tableName: tbl._name, cond });
        return adapter.delete(tbl).where(cond).run();
      },
    }),
  });

  try {
    const testUser = { id: 42, tgId: 9999 };

    // Pre-erasure export contains the new sensitive fields
    const beforeExport = await exportUserData({
      id: 42,
      tgId: 9999,
      isBreastfeeding: 'true',
      pcosDiagnosed: 'true',
      predErrorDiffs: [1, 2, 0],
    });
    assert.equal(beforeExport.userProfile.isBreastfeeding, true);
    assert.equal(beforeExport.userProfile.pcosDiagnosed, true);
    assert.deepEqual(beforeExport.userProfile.predErrorDiffs, [1, 2, 0]);
    assert.equal(beforeExport.periods.length, 2);
    assert.equal(beforeExport.periods[0].gapStatus, 'pending');
    assert.equal(beforeExport.dailyLogs.length, 1);
    assert.equal(beforeExport.dailyLogs[0].bbtTemp, 36.65);
    assert.equal(beforeExport.dailyLogs[0].tempDisturbance, 'fever');
    assert.equal(beforeExport.dailyLogs[0].lhResult, 'positive');

    const delRes = await deleteUserData(testUser);
    assert.equal(delRes.ok, true);
    assert.equal(delRes.completelyDeleted, true);

    // Every exported table must have been deleted and children BEFORE users
    const userDeleteIdx = deletedOrder.findIndex((d) => d.tableName === 'users');
    assert(userDeleteIdx !== -1, 'users table must be deleted');
    for (const tableEntry of exportedTables) {
      const idx = deletedOrder.findIndex((d) => d.tableName === tableEntry.tableName);
      assert(idx !== -1, `SCHEMA CONTRACT VIOLATION: Table "${tableEntry.tableName}" was NOT deleted!`);
      if (!tableEntry.isUserTable) {
        assert(idx < userDeleteIdx, `Child table "${tableEntry.tableName}" must be deleted before users`);
      }
      // Assert zero rows remain in SQLite for user 42
      const idCol = tableEntry.isUserTable ? 'id' : 'user_id';
      const remaining = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM "${tableEntry.tableName}" WHERE "${idCol}" = 42`).get().cnt;
      assert.equal(remaining, 0, `Table "${tableEntry.tableName}" still has ${remaining} row(s) for deleted user 42`);

      // Assert bystander user 99 is completely untouched
      const bystander = sqlite.prepare(`SELECT COUNT(*) AS cnt FROM "${tableEntry.tableName}" WHERE "${idCol}" = 99`).get().cnt;
      assert(bystander >= 1, `Bystander user 99 row in "${tableEntry.tableName}" must remain intact`);
    }

    // Partner view referencing deleted user's tgId must be revoked
    const partnerRow = sqlite.prepare('SELECT partner_tg_id FROM partner_shares WHERE user_id = 99').get();
    assert.equal(partnerRow.partner_tg_id, null);

    // Export-after-erasure must contain zero periods and zero dailyLogs, and users row must not exist
    const postUserRow = sqlite.prepare('SELECT * FROM users WHERE id = 42').get();
    assert.equal(postUserRow, undefined);

    const afterExport = await exportUserData(testUser);
    assert.deepEqual(afterExport.periods, []);
    assert.deepEqual(afterExport.dailyLogs, []);
  } finally {
    Object.assign(db, origDb);
  }
});

test('Erasure — Confirmation copy is explicit, uncompromising, and irreversible', () => {
  assert(MESSAGES.delete_confirm.includes('irreversibly erase'));
  assert(MESSAGES.delete_confirm.includes('Zero residual data will remain'));
  assert.equal(MESSAGES.delete_done, 'All your data has been permanently deleted. Goodbye.');
  assert.equal(MESSAGES.delete_cancelled, 'Deletion cancelled.');
});
