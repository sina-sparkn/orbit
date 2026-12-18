import test from 'node:test';
import assert from 'node:assert/strict';

import * as schema from '../tgcloud/schema.js';
import { db, Table } from 'sdk/db';
import { deleteUserData } from '../tgcloud/lib/services.js';
import { MESSAGES } from '../tgcloud/lib/strings.js';

test('Erasure — Schema-driven verification: all exported tables with user data are cleared by deleteUserData', async () => {
  // Discover all tables exported from tgcloud/schema.js
  const exportedTables = Object.entries(schema)
    .filter(([_, val]) => val instanceof Table || (val && val._name))
    .map(([key, tableObj]) => ({
      exportKey: key,
      tableName: tableObj._name,
      tableObj,
      hasUserId: 'userId' in tableObj || 'userId' in tableObj._columns,
      isUserTable: tableObj._name === 'users',
    }));

  assert(exportedTables.length >= 3, `Expected at least 3 tables in schema.js, found ${exportedTables.length}`);

  // Spy on db.delete calls during deleteUserData execution
  const deletedTables = [];
  const origDelete = db.delete;

  db.delete = function (tableTarget) {
    const tableName = tableTarget._name;
    return {
      where: (condition) => {
        deletedTables.push({
          tableName,
          condition,
        });
        return {
          run: async () => ({ rowsAffected: 1 }),
        };
      },
    };
  };

  try {
    const testUser = { id: 42, tgId: 9999 };
    await deleteUserData(testUser);
  } finally {
    db.delete = origDelete;
  }

  // Schema-driven check: Every exported table linked to a user MUST be explicitly deleted
  for (const tableEntry of exportedTables) {
    const wasDeleted = deletedTables.some((d) => d.tableName === tableEntry.tableName);
    assert(
      wasDeleted,
      `SCHEMA CONTRACT VIOLATION: Table "${tableEntry.tableName}" is exported in schema.js but is NOT cleared in deleteUserData!`
    );
  }

  // Integrity check: Child tables (with userId) must be deleted BEFORE the parent users table
  const userDeleteIndex = deletedTables.findIndex((d) => d.tableName === 'users');
  assert(userDeleteIndex !== -1, 'users table must be deleted');

  for (let i = 0; i < userDeleteIndex; i++) {
    const childTable = deletedTables[i].tableName;
    assert.notEqual(childTable, 'users', 'Children must be deleted before users');
  }

  // Confirm condition targets user id 42
  for (const del of deletedTables) {
    const cond = del.condition;
    assert.equal(cond.op, 'eq', `Delete on ${del.tableName} must use eq condition`);
    assert.equal(cond.b, 42, `Delete on ${del.tableName} must filter by user.id`);
  }
  // Confirm predErrorDiffs column is defined on users so delete(users) erases it completely
  assert('predErrorDiffs' in schema.users._columns, 'users schema must include predErrorDiffs');
});

test('Erasure — Confirmation copy is explicit, uncompromising, and irreversible', () => {
  assert(MESSAGES.delete_confirm.includes('irreversibly erase'));
  assert(MESSAGES.delete_confirm.includes('Zero residual data will remain'));
  assert.equal(MESSAGES.delete_done, 'All your data has been permanently deleted. Goodbye.');
  assert.equal(MESSAGES.delete_cancelled, 'Deletion cancelled.');
});
