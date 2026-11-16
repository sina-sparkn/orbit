import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import * as schema from '../tgcloud/schema.js';

test('CI Check — Migrations applied to a fresh DB match schema.js columns exactly', () => {
  // 1. Initialize a fresh in-memory SQLite database
  const db = new DatabaseSync(':memory:');

  // 2. Discover and execute all migrations in order
  const migrationsDir = path.resolve('migrations/sql');
  assert(fs.existsSync(migrationsDir), `Migrations directory must exist at ${migrationsDir}`);

  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  assert(migrationFiles.length > 0, 'Must have at least one migration SQL file');

  for (const file of migrationFiles) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    db.exec(sql);
  }

  // 3. Extract table and column definitions from tgcloud/schema.js
  const schemaTables = {};
  for (const [exportName, tableObj] of Object.entries(schema)) {
    if (tableObj && tableObj._name && tableObj._columns) {
      const tableName = tableObj._name;
      const columns = new Set();
      for (const [key, col] of Object.entries(tableObj._columns)) {
        columns.add(col.name || key);
      }
      schemaTables[tableName] = { exportName, columns };
    }
  }

  assert(Object.keys(schemaTables).length > 0, 'schema.js must export database tables');

  // 4. Introspect SQLite database and compare with schema.js
  for (const [tableName, { exportName, columns: expectedCols }] of Object.entries(schemaTables)) {
    const tableInfo = db.prepare(`PRAGMA table_info(${tableName})`).all();

    assert(
      tableInfo && tableInfo.length > 0,
      `Table "${tableName}" (exported as ${exportName}) was not created by migrations!`
    );

    const actualCols = new Set(tableInfo.map((row) => row.name));

    // Check for missing columns in migrations
    const missingInDb = [];
    for (const col of expectedCols) {
      if (!actualCols.has(col)) {
        missingInDb.push(col);
      }
    }

    assert.equal(
      missingInDb.length,
      0,
      `Schema mismatch: Table "${tableName}" in schema.js defines columns missing from migrations: [${missingInDb.join(', ')}]. ` +
      `Create a new migration in migrations/sql/ to add these columns before deploying.`
    );

    // Check for extra columns in migrations not declared in schema.js
    const extraInDb = [];
    for (const col of actualCols) {
      if (!expectedCols.has(col)) {
        extraInDb.push(col);
      }
    }

    assert.equal(
      extraInDb.length,
      0,
      `Schema mismatch: Table "${tableName}" in migrations has columns missing from schema.js: [${extraInDb.join(', ')}]. ` +
      `Update tgcloud/schema.js to declare these columns.`
    );
  }
});
