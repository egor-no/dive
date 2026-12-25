import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVE_BYTES, ARCHIVE_BYTES, MAX_BACKUP_BYTES, MAX_WORKOUTS, MIB, SNAPSHOT_BYTES, SNAPSHOT_LIMIT,
  archiveWarning, checkBackupSize, checkDiaryLimits, diaryBytes, diaryState, diaryWarning } from '../src/storage-limits.js';

test('inclusive diary, snapshot and external JSON limits are independent', () => {
  assert.deepEqual([MAX_WORKOUTS, MAX_BACKUP_BYTES, ACTIVE_BYTES, SNAPSHOT_BYTES, ARCHIVE_BYTES, SNAPSHOT_LIMIT],
    [10000, 64 * MIB, 32 * MIB, 32 * MIB, 96 * MIB, 5]);
  const full = { count: MAX_WORKOUTS, active: ACTIVE_BYTES, backup: MAX_BACKUP_BYTES };
  checkDiaryLimits(full);
  checkBackupSize(full.backup);
  assert.throws(() => checkBackupSize(full.backup + 1), /64 МиБ/);
  for (const key of Object.keys(full)) {
    const exceeded = { ...full, [key]: full[key] + 1 };
    assert.throws(() => checkDiaryLimits(exceeded));
    assert.throws(() => checkDiaryLimits(exceeded, full));
    assert.throws(() => checkDiaryLimits(exceeded, exceeded));
    checkDiaryLimits(exceeded, { ...exceeded, [key]: exceeded[key] + 1 });
  }
});

test('active size includes UTF-8 IDs twice, revision, migration and legacy metadata', () => {
  const rows = [{ id: 'первый' }, { id: 'второй' }];
  const state = diaryState(rows, 'migration', 2);
  assert.deepEqual(state.order, rows.map(row => row.id));
  assert.equal(diaryBytes(rows, state), Buffer.byteLength(JSON.stringify({ state, rows })));
  assert.ok(diaryBytes(rows, state) > diaryBytes(rows, diaryState(rows, null)));
});

test('each warning starts at the first integer at or above 80 percent', () => {
  for (const [key, limit] of Object.entries({ count: MAX_WORKOUTS, active: ACTIVE_BYTES, backup: MAX_BACKUP_BYTES })) {
    const boundary = Math.ceil(limit * 0.8);
    assert.equal(diaryWarning({ [key]: boundary - 1 }), '');
    assert.match(diaryWarning({ [key]: boundary }), /80%/);
  }
  for (const [limit, count] of [[SNAPSHOT_BYTES, 1], [ARCHIVE_BYTES, 3]]) {
    const boundary = Math.ceil(0.8 * limit);
    const entries = Array.from({ length: count }, () => ({ bytes: Math.floor((boundary - 1) / count) }));
    entries[0].bytes += (boundary - 1) % count;
    const kind = count === 1 ? /отдельного/ : /объём архива/;
    assert.doesNotMatch(archiveWarning(entries), kind);
    entries[0].bytes++;
    assert.match(archiveWarning(entries), kind);
  }
  assert.equal(archiveWarning(Array(3).fill({ bytes: 1 })), '');
  assert.match(archiveWarning(Array(4).fill({ bytes: 1 })), /количество/);
});
