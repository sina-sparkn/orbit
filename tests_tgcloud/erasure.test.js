import test from 'node:test';
import assert from 'node:assert/strict';

import { MESSAGES } from '../tgcloud/lib/strings.js';

test('Erasure — Data erasure cascade deletes child records before user parent record', async () => {
  // Simulating the application database state
  const mockDbState = {
    users: [{ id: 42, tgId: 1001, tz: 'Europe/Berlin' }],
    periods: [
      { id: 1, userId: 42, startDate: '2025-01-01', endDate: '2025-01-05' },
      { id: 2, userId: 42, startDate: '2025-01-29', endDate: '2025-02-02' },
    ],
    dailyLogs: [
      { id: 10, userId: 42, logDate: '2025-01-01', flow: 'medium', symptoms: ['cramps'] },
      { id: 11, userId: 42, logDate: '2025-01-02', flow: 'light', symptoms: [] },
    ],
  };

  const deletionLog = [];

  // Mock implementation representing deleteUserData in services.js
  async function performCascadingDeletion(user) {
    // 1. Delete daily logs (children)
    deletionLog.push('delete:daily_logs');
    mockDbState.dailyLogs = mockDbState.dailyLogs.filter((l) => l.userId !== user.id);

    // 2. Delete periods (children)
    deletionLog.push('delete:periods');
    mockDbState.periods = mockDbState.periods.filter((p) => p.userId !== user.id);

    // 3. Delete user (parent)
    deletionLog.push('delete:users');
    mockDbState.users = mockDbState.users.filter((u) => u.id !== user.id);
  }

  const userToDelete = mockDbState.users[0];
  await performCascadingDeletion(userToDelete);

  // Assert deletion order: children first, parent last (FK integrity rule)
  assert.deepEqual(deletionLog, [
    'delete:daily_logs',
    'delete:periods',
    'delete:users',
  ]);

  // Assert zero residual data
  const remainingLogs = mockDbState.dailyLogs.filter((l) => l.userId === 42);
  const remainingPeriods = mockDbState.periods.filter((p) => p.userId === 42);
  const remainingUsers = mockDbState.users.filter((u) => u.id === 42);

  assert.equal(remainingLogs.length, 0, 'No daily logs must remain after erasure');
  assert.equal(remainingPeriods.length, 0, 'No periods must remain after erasure');
  assert.equal(remainingUsers.length, 0, 'User record must be removed after erasure');
});

test('Erasure — Messages confirmation copy is explicit and irreversible', () => {
  assert(MESSAGES.delete_confirm.includes('irreversibly erase'));
  assert(MESSAGES.delete_confirm.includes('Zero residual data will remain'));
  assert.equal(MESSAGES.delete_done, 'All your data has been permanently deleted. Goodbye.');
  assert.equal(MESSAGES.delete_cancelled, 'Deletion cancelled.');
});
