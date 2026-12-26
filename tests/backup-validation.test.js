import test from 'node:test';
import assert from 'node:assert/strict';
import { backupJSON, copyWorkout, parseBackup, totalDistance } from '../src/domain.js';
import { applyWorkoutChange, parseStoredWorkouts } from '../src/storage.js';

const result = { id: 'r', round: 1, repeat: 1, timeCs: 3871 };
const exercise = { id: 'e', distance: 100, style: 'freestyle', technique: '', description: '',
  resultMode: 'each', repeats: 1, results: [result] };
const block = { id: 'b', title: 'Блок', rounds: 1, exercises: [exercise] };
const workout = { id: 'w', date: '2020-01-01', createdAt: '2020-01-01T10:00:00Z',
  title: '', comment: '', blocks: [block] };
const read = blocks => parseBackup(backupJSON([{ ...workout, blocks }]))[0];
const raw = fields => JSON.stringify({ version: 4, workouts: [{ ...workout, ...fields }] });

test('JSON preflight handles escaped keys, duplicate fields and literal text separately', () => {
  for (const key of ['__proto__', 'constructor', 'prototype', 'proto', '\\u005f_proto__', 'constr\\u0075ctor']) {
    assert.throws(() => parseBackup(raw({ extra: [{}] }).replace('[{}]', '[{"' + key + '":1}]')), /запрещённое/);
  }
  assert.throws(() => parseBackup('{"version":4,"workouts":[1],"work\\u006futs":[]}'), /повторяется имя/);
  const comment = '["__proto__": 1e999, "prototype", "constructor"] \\ "' + '{'.repeat(50);
  const item = parseBackup(raw({ comment, extra: { coefficient: -0.125, path: '[]' } }))[0];
  assert.equal(item.comment, comment);
  assert.deepEqual(parseBackup(backupJSON([item])), [item]);
});

test('nesting and array/object width limits cover extra JSON before normalization', () => {
  const nested = n => '{"version":4,"workouts":[],"extra":' + '['.repeat(n) + '0' + ']'.repeat(n) + '}';
  assert.deepEqual(parseBackup(nested(31)), []);
  assert.throws(() => parseBackup(nested(32)), /32 уровня/);
  assert.throws(() => parseBackup(raw({ extra: Array(100001).fill(0) })), /много элементов/);
  const wide = Object.fromEntries(Array.from({ length: 4097 }, (_, i) => [i, true]));
  assert.throws(() => parseBackup(raw({ extra: wide })), /много элементов/);
});

test('small compact files cannot expand into unbounded structures or indentation', () => {
  const group = '[' + '0,'.repeat(99999) + '0]';
  const groups = count => Array(count).fill(group).join(',');
  const nested = (count, depth) => '{"version":4,"workouts":[],"extra":' + '['.repeat(depth) + groups(count) + ']'.repeat(depth) + '}';
  assert.throws(() => parseBackup(nested(40, 1)), /сложная структура/);
  assert.throws(() => parseBackup(nested(11, 30)), /после форматирования JSON.*64 МиБ/);
});

test('import rejects unsafe numbers, rounding to valid integers and invalid types', () => {
  for (const value of ['1e999', '1e-999', '1.00000000000000001', '9007199254740993', '1'.repeat(129)]) {
    assert.throws(() => parseBackup(raw({}).replace('"rounds":1', '"rounds":' + value)), /точность|числа/);
  }
  assert.equal(parseBackup(raw({}).replace('"rounds":1', '"rounds":1.00e2'))[0].blocks[0].rounds, 100);
  for (const value of [0, -1, 1.1, '1', null, [], {}, Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => read([{ ...block, rounds: value }]));
    for (const change of [{ repeats: value }, { distance: value }, { results: [{ ...result, timeCs: value }] }]) {
      assert.throws(() => read([{ ...block, exercises: [{ ...exercise, ...change }] }]));
    }
  }
  assert.throws(() => parseBackup(raw({ legacy: [] })), /старой тренировки/);
  assert.throws(() => read([{ ...block, exercises: {} }]));
  assert.throws(() => read([{ ...block, exercises: [{ ...exercise, results: {} }] }]));
});

test('execution limit includes every block and bounds worst-case exact distance and time', () => {
  const max = { ...exercise, repeats: 100, distance: 100000, results: [{ ...result, timeCs: 60480000 }] };
  const full = { ...block, rounds: 100, exercises: [max] };
  const entry = read([full]);
  assert.equal(totalDistance(entry), 1_000_000_000);
  assert.deepEqual(parseBackup(backupJSON([entry])), [entry]);
  assert.throws(() => read([full, { ...block, id: 'other' }]), /10 000 выполнений/);
  assert.throws(() => read([{ ...full, rounds: 101 }]), /10 000 выполнений/);
  for (const change of [{ distance: 100001 }, { results: [{ ...result, timeCs: 60480001 }] }]) {
    assert.throws(() => read([{ ...block, exercises: [{ ...exercise, ...change }] }]));
  }
});

test('block, exercise and result budgets apply across a workout, including exact limits', () => {
  const blocks = Array.from({ length: 256 }, (_, i) => ({
    ...block, id: 'b' + i, exercises: [0, 1].map(j => ({
      ...exercise, id: 'e' + i + '_' + j, repeats: 2, results: [1, 2].map(repeat => ({
        ...result, id: 'r' + i + '_' + j + '_' + repeat, repeat,
      })),
    })),
  }));
  const full = read(blocks);
  assert.deepEqual(parseBackup(backupJSON([full])), [full]);
  assert.throws(() => read([...blocks, block]), /256 блоков/);
  const last = blocks.at(-1).exercises;
  last.push({ ...exercise, results: [] });
  assert.throws(() => read(blocks), /512 упражнений/);
  last.pop();
  last[1].repeats = 3;
  last[1].results.push({ ...result, repeat: 3 });
  assert.throws(() => read(blocks), /1 024 результатов/);
});

test('duplicate IDs fail within their scope but separate workouts can reuse nested IDs', () => {
  assert.throws(() => parseBackup(backupJSON([workout, workout])), /повторяется/);
  for (const id of ['b', 'e', 'w']) {
    assert.throws(() => read([{ ...block, exercises: [{ ...exercise, results: [{ ...result, id }] }] }]), /идентификатор/);
  }
  assert.equal(parseBackup(backupJSON([workout, { ...workout, id: 'other' }])).length, 2);
});

test('v2 checks style type and expansion into blocks before migration', () => {
  const old = { id: 'old', distance: 100, style: 'freestyle', description: '', timed: true, result: 55 };
  const load = exercises => parseBackup(JSON.stringify({ version: 2, workouts: [{ ...workout, exercises }] }));
  assert.throws(() => load([{ ...old, style: ['freestyle'] }]), /стиль/);
  const exercises = Array.from({ length: 256 }, (_, i) => ({ ...old, id: 'old' + i }));
  const migrated = load(exercises);
  assert.equal(migrated[0].blocks.length, 256);
  assert.deepEqual(parseBackup(backupJSON(migrated)), migrated);
  assert.throws(() => load([...exercises, old]), /256 блоков/);
});

test('old diary remains readable and reducible even when new programs would exceed import limits', () => {
  const source = raw({ blocks: [{ ...block, rounds: 10001 }] });
  assert.throws(() => parseBackup(source), /10 000 выполнений/);
  const [old] = parseStoredWorkouts(source);
  assert.equal(old.blocks[0].rounds, 10001);
  assert.deepEqual(old.blocks[0].exercises[0].results, [result]);
  assert.throws(() => applyWorkoutChange([], { after: old }), /10 000 выполнений/);
  const [reduced] = applyWorkoutChange([old], { before: old, after: workout });
  assert.deepEqual(parseBackup(backupJSON([reduced])), [reduced]);
  assert.equal(old.blocks[0].rounds, 10001);
});

test('historical edits cannot trade one exceeded limit for another or grant a copy an exception', () => {
  const results = Array.from({ length: 1026 }, (_, i) => ({ ...result, id: 'r' + i, repeat: i + 1 }));
  const [old] = parseStoredWorkouts(raw({ blocks: [{ ...block, exercises: [{ ...exercise, repeats: 10003, results }] }] }));
  const edit = (before, repeats, times) => applyWorkoutChange([before], { before, after: {
    ...before, blocks: [{ ...block, exercises: [{ ...exercise, repeats, results: times }] }],
  } })[0];
  const less = edit(old, 10001, results.slice(0, 1025));
  assert.equal(less.blocks[0].exercises[0].results.length, 1025);
  assert.throws(() => edit(less, 10000, results), /превышен лимит результатов/);
  assert.throws(() => edit(less, 10002, []), /превышен лимит выполнений/);
  const within = edit(less, 10001, results.slice(0, 1024));
  assert.throws(() => edit(within, 10000, results), /1 024 результатов/);
  assert.throws(() => applyWorkoutChange([within], { after: copyWorkout(within) }), /10 000 выполнений/);
  assert.throws(() => parseBackup(backupJSON([within])), /10 000 выполнений/);
  assert.throws(() => edit(within, 10001, [{ ...result, timeCs: 0 }]), /Результат/);
  assert.throws(() => edit(within, 10001, [{ ...result, id: block.id }]), /идентификатор/);
  assert.throws(() => applyWorkoutChange([within], { before: old, after: old }), /вкладке/);
});

test('historical block and exercise limits are independent totals across the program', () => {
  const blocks = Array.from({ length: 257 }, (_, i) => ({
    ...block, id: 'b' + i, exercises: [0, 1].map(j => ({ ...exercise, id: 'e' + i + '_' + j, results: [] })),
  }));
  const [before] = parseStoredWorkouts(raw({ blocks }));
  const edit = next => applyWorkoutChange([before], { before, after: { ...before, blocks: next } })[0];
  assert.deepEqual(edit(blocks), before);
  const split = structuredClone(blocks);
  split.push({ ...block, exercises: [split[0].exercises.pop()] });
  assert.throws(() => edit(split), /превышен лимит блоков/);
  const added = structuredClone(blocks);
  added[0].exercises.push(exercise);
  assert.throws(() => edit(added), /превышен лимит упражнений/);
  const reduced = edit(blocks.slice(1));
  assert.deepEqual(parseBackup(backupJSON([reduced])), [reduced]);
});

test('historical execution exceptions cannot increase unsafe distances or bypass integer checks', () => {
  const huge = { ...block, rounds: 1_000_000_000_000 };
  const [before] = parseStoredWorkouts(raw({ blocks: [huge] }));
  const edit = changes => applyWorkoutChange([before], { before, after: { ...before,
    blocks: [{ ...huge, exercises: [{ ...exercise, ...changes }] }],
  } })[0];
  assert.deepEqual(edit({}), before);
  assert.equal(totalDistance(edit({ distance: 50 })), 50_000_000_000_000);
  assert.throws(() => edit({ distance: 101 }), /точности/);
  assert.throws(() => edit({ distance: 100000 }), /дистанция блока/);
  assert.throws(() => edit({ repeats: 100000 }), /точного расчёта/);
  assert.throws(() => edit({ repeats: 0.5 }), /целым числом/);
});
