import test from 'node:test';
import assert from 'node:assert/strict';
import { backupJSON, validateWorkout } from '../src/domain.js';
import { commitWorkouts, MIGRATION_KEY, STORAGE_KEY } from '../src/storage.js';
import { isolatedSnapshots } from './isolated-snapshots.js';

const workout = id => validateWorkout({ id, date: '2026-01-01', title: '', comment: '', blocks: [],
  distance: 500, createdAt: '2026-01-01T10:00:00Z' });

// Two independent callers share only the lock queue and the stored string.
function diary(initial = null) {
  let tail = Promise.resolve();
  let locked = false;
  const locks = {
    request(key, options, task) {
      assert.equal(key, STORAGE_KEY);
      assert.equal(options.mode, 'exclusive');
      const pending = tail.then(async () => {
        locked = true;
        try { return await task(); } finally { locked = false; }
      });
      tail = pending.catch(() => {});
      return pending;
    },
  };
  const storage = {
    raw: initial, writes: 0,
    getItem(key) { assert.ok(locked); if (key === MIGRATION_KEY) return null; assert.equal(key, STORAGE_KEY); return this.raw; },
    setItem(key, value) { assert.equal(key, STORAGE_KEY); assert.ok(locked); this.raw = value; this.writes++; },
  };
  const factory = isolatedSnapshots();
  return { storage, save: change => commitWorkouts(storage, change, locks, { getFactory: () => factory }) };
}

test('concurrent creates keep both workouts even before a storage event arrives', async () => {
  const { storage, save } = diary();
  const a = workout('a'), b = workout('b');
  const [, second] = await Promise.all([save({ after: a }), save({ after: b })]);
  assert.deepEqual(second.previous, [a]);
  assert.deepEqual(JSON.parse(storage.raw).workouts, [a, b]);
  await assert.rejects(save({ after: a }), /другой вкладке/);
  assert.equal(storage.writes, 2);
});

test('concurrent edits of different workouts merge, and deleting one preserves the other', async () => {
  const a = workout('a'), b = workout('b');
  const { storage, save } = diary(backupJSON([a, b]));
  const first = { ...a, distance: 700 }, second = { ...b, comment: 'Брасс' };
  await Promise.all([save({ before: a, after: first }), save({ before: b, after: second })]);
  assert.deepEqual(JSON.parse(storage.raw).workouts, [first, second]);
  await save({ before: first });
  assert.deepEqual(JSON.parse(storage.raw).workouts, [second]);
  await assert.rejects(save({ before: a, after: first }), /другой вкладке/);
  assert.equal(storage.writes, 3);
});

test('stale edit and delete cannot overwrite a same-ID change made while queued', async () => {
  const before = workout('a');
  const { storage, save } = diary(backupJSON([before]));
  const changed = { ...before, comment: 'Исправлено' };
  const results = await Promise.allSettled([
    save({ before, after: changed }),
    save({ before, after: { ...before, distance: 800 } }),
    save({ before }),
  ]);
  assert.equal(results[0].status, 'fulfilled');
  for (const result of results.slice(1)) assert.match(result.reason.message, /другой вкладке/);
  assert.deepEqual(JSON.parse(storage.raw).workouts, [changed]);
  assert.equal(storage.writes, 1);
});

test('import cannot replace a diary changed since preview, even during recovery', async () => {
  const { storage, save } = diary('broken');
  const replacement = { type: 'import', expectedRaw: 'broken', workouts: [workout('a')] };
  await save(replacement);
  const recovered = storage.raw;
  await assert.rejects(save(replacement), /Импорт отменён/);
  assert.equal(storage.raw, recovered);
  assert.equal(storage.writes, 1);
});

test('switching a formatted diary to compact JSON does not invalidate a pending import', async () => {
  const before = workout('a');
  const expectedRaw = JSON.stringify({ version: 4, exportedAt: '2020-01-01T00:00:00Z', workouts: [before] }, null, 2);
  const { storage, save } = diary(expectedRaw);
  await save({ before, after: before });
  assert.equal(storage.raw.includes('\n'), false);
  const replacement = [workout('b')];
  await save({ type: 'import', expectedRaw, workouts: replacement });
  assert.deepEqual(JSON.parse(storage.raw).workouts, replacement);
  await assert.rejects(save({ type: 'import', expectedRaw, workouts: [] }), /Импорт отменён/);
  assert.equal(storage.writes, 2);
});

test('two different damaged sources cannot be treated as a formatting change', async () => {
  const { storage, save } = diary('{"workouts":[]}');
  await assert.rejects(save({ type: 'import', expectedRaw: '{ "workouts": [] }', workouts: [] }), /Импорт отменён/);
  assert.equal(storage.writes, 0);
});

test('unavailable or rejected locks never fall back to an unlocked write', async () => {
  const { storage } = diary();
  for (const change of [{ after: workout('a') }, { type: 'import', expectedRaw: null, workouts: [] }]) {
    await assert.rejects(commitWorkouts(storage, change, null), /Web Locks/);
    const denied = { request: async () => { throw new Error('Access denied'); } };
    await assert.rejects(commitWorkouts(storage, change, denied), /Access denied/);
  }
  assert.equal(storage.writes, 0);
});

test('unreadable data and a change during validation both prevent a write', async () => {
  const { storage, save } = diary('broken');
  await assert.rejects(save({ after: workout('a') }), /JSON/);
  assert.equal(storage.raw, 'broken');
  const other = backupJSON([workout('b')]);
  storage.getItem = key => {
    if (key === MIGRATION_KEY) return null;
    const current = storage.raw; storage.raw = other; return current;
  };
  storage.raw = null;
  await assert.rejects(save({ after: workout('a') }), /другой вкладке/);
  assert.equal(storage.raw, other);
  assert.equal(storage.writes, 0);
});
