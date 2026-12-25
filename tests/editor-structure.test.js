import test from 'node:test';
import assert from 'node:assert/strict';
import { copyBlock, validateWorkout, totalDistance, parseBackup, backupJSON } from '../src/domain.js';
import { newBlock, editorHTML } from '../src/editor.js';
import { resultDraft, readResultDraft, availableResultModes, changeResultMode, resultsEditorHTML } from '../src/results-editor.js';
import { moveProgramItem } from '../src/editor-move.js';

const TODAY = '2026-11-22';
const exercise = (id, extra = {}) => ({ id, distance: 50, style: 'freestyle', technique: 'В ластах',
  description: 'В режиме 1:30', repeats: 2, plannedTimeCs: 7000, restAfterCs: 2000,
  resultMode: 'each', results: [], ...extra });
const result = (id, round, repeat, timeCs) => ({ id, round, repeat, timeCs });
const block = (id, rounds, exercises) => ({ id, title: id, rounds, restBetweenCs: 3000, restAfterCs: 6000, exercises });
const program = () => [
  block('b1', 3, [exercise('a', { results: [result('a1', 1, 2, 5100), result('a3', 3, 1, 5000)] }),
    exercise('b', { resultMode: 'best', results: [result('b-best', null, null, 4900)] })]),
  block('b2', 1, [exercise('c')]),
];
const workout = blocks => ({ id: 'w', date: TODAY, createdAt: `${TODAY}T08:00:00Z`, title: 'Программа',
  comment: 'Хорошо', status: 'COMPLETED', distance: null, durationCs: null, style: '', blocks });

test('editor escapes unvalidated draft counters in attributes and result navigation', () => {
  const input = '1"><span data-dom-probe>&lt;</span>';
  const escaped = '1&quot;&gt;&lt;span data-dom-probe&gt;&amp;lt;&lt;/span&gt;';
  const draft = { blocks: [block('b', input, [exercise('e', { repeats: input })])] };
  const html = editorHTML(workout([]), { draft });
  assert.doesNotMatch(html, /<span data-dom-probe>/);
  for (const name of ['data-rounds', 'data-repeats', 'max']) {
    assert.ok(html.includes(`${name}="${escaped}"`), name);
  }
  assert.ok(html.includes(`<span>из ${escaped}</span>`));
});

test('only best/each are selectable and multiple legacy round times stay read-only without conversion', () => {
  const fresh = newBlock().exercises[0];
  assert.equal(fresh.resultMode, 'best');
  for (const mode of ['best', 'each']) {
    assert.deepEqual(Object.keys(availableResultModes(mode)), ['best', 'each']);
    assert.doesNotMatch(resultsEditorHTML({ ...fresh, resultMode: mode }, 4), /value="rounds"/);
    assert.throws(() => changeResultMode({ mode, entries: [] }, 'rounds'));
  }
  const old = exercise('legacy', { resultMode: 'rounds', results: [result('old1', 1, null, 5001), result('old3', 3, null, 4999)] });
  const html = resultsEditorHTML(old, 3);
  assert.doesNotMatch(html, /value="rounds"/);
  assert.match(html, /class="result-mode-label" hidden/);
  assert.match(html, /не объединены и доступны только для просмотра/);
  assert.match(html, /Лучшее: 49\.99 с · 2 из 3/);
  const draft = resultDraft(old);
  assert.throws(() => changeResultMode(draft, 'best'), /Режим нельзя изменить/);
  assert.throws(() => changeResultMode(draft, 'each'), /Режим нельзя изменить/);
  assert.deepEqual(readResultDraft(draft), { resultMode: 'rounds', results: old.results });
  const original = workout([block('legacy-block', 3, [old])]);
  assert.deepEqual(parseBackup(backupJSON([original]), TODAY), [original]);
});

test('duplicated block preserves its whole plan with fresh IDs and no measured data', () => {
  const source = program()[0];
  source.exercises[0].legacy = { id: 'old-e', timed: true, durationCs: 5400 };
  source.exercises.push(exercise('legacy', { resultMode: 'rounds', results: [result('old-time', 2, null, 4800)] }));
  const before = structuredClone(source);
  let serial = 0;
  const copy = copyBlock(source, { createId: () => `copy-${++serial}` });
  for (const key of ['title', 'rounds', 'restBetweenCs', 'restAfterCs']) assert.equal(copy[key], source[key]);
  copy.exercises.forEach((e, index) => {
    const original = source.exercises[index];
    for (const key of ['distance', 'style', 'technique', 'description', 'repeats', 'plannedTimeCs', 'restAfterCs', 'resultMode']) assert.equal(e[key], original[key]);
    assert.notEqual(e.id, original.id); assert.deepEqual(e.results, []); assert.equal(e.legacy, undefined);
  });
  assert.equal(new Set([source.id, ...source.exercises.map(e => e.id), copy.id, ...copy.exercises.map(e => e.id)]).size, 8);
  assert.doesNotThrow(() => validateWorkout(workout([source, copy]), TODAY));
  copy.exercises[0].technique = 'Ногами'; copy.exercises.reverse(); copy.title = 'Другая';
  assert.deepEqual(source, before);
  const html = editorHTML(workout([source]));
  assert.match(html, /data-edit="block-duplicate"/);
  assert.match(html, /data-drag="block"/);
  assert.equal((html.match(/data-drag="exercise"/g) || []).length, 3);
});

test('block order moves as a whole and survives save plus JSON export/import', () => {
  const original = program();
  const before = structuredClone(original);
  const moved = moveProgramItem(original, { kind: 'block', id: 'b1', beforeId: null });
  assert.deepEqual(moved.map(b => b.id), ['b2','b1']);
  assert.equal(moved[1], original[0]);
  assert.deepEqual(original, before);
  const saved = validateWorkout(workout(moved), TODAY);
  assert.deepEqual(parseBackup(backupJSON([saved]), TODAY), [saved]);
  assert.deepEqual(moveProgramItem(moved, { kind: 'block', id: 'b1', beforeId: 'b2' }), original);
});

test('exercise reorder preserves IDs, time positions and other blocks', () => {
  const original = program();
  const before = structuredClone(original);
  const moved = moveProgramItem(original, { kind: 'exercise', id: 'a', targetBlockId: 'b1' });
  assert.deepEqual(moved[0].exercises.map(e => e.id), ['b','a']);
  assert.equal(moved[0].exercises[1], original[0].exercises[0]);
  assert.equal(moved[1], original[1]);
  assert.equal(totalDistance(workout(moved)), totalDistance(workout(original)));
  assert.deepEqual(original, before);
  const saved = validateWorkout(workout(moved), TODAY);
  assert.deepEqual(parseBackup(backupJSON([saved]), TODAY), [saved]);
});

test('compatible cross-block moves retain best, each and legacy rounds times without copying', () => {
  for (const [mode, times] of [
    ['best', [result('best', null, null, 5000)]],
    ['rounds', [result('legacy', 1, null, 5000)]],
    ['each', [result('each', 1, 2, 5000)]],
  ]) {
    const original = program();
    original[0].exercises[0] = exercise('a', { resultMode: mode, results: times });
    const before = structuredClone(original);
    const moved = moveProgramItem(original, { kind: 'exercise', id: 'a', targetBlockId: 'b2', beforeId: 'c' });
    assert.deepEqual(moved[0].exercises.map(e => e.id), ['b']);
    assert.deepEqual(moved[1].exercises.map(e => e.id), ['a','c']);
    assert.equal(moved[1].exercises[0], original[0].exercises[0]);
    assert.deepEqual(moved[1].exercises[0].results, times);
    assert.equal(totalDistance(workout(moved)), 500);
    assert.deepEqual(original, before);
    const saved = validateWorkout(workout(moved), TODAY);
    const expected = structuredClone(saved);
    if (mode === 'rounds') {
      const legacy = expected.blocks[1].exercises[0];
      legacy.resultMode = 'best';
      legacy.results = [result('legacy', null, null, 5000)];
    }
    assert.deepEqual(parseBackup(backupJSON([saved]), TODAY), [expected]);
  }
});

test('incompatible transfer leaves all blocks, arrays and times untouched, including raw unfinished input', () => {
  for (const mode of ['each', 'rounds']) {
    const original = program();
    original[0].exercises[0] = exercise('a', { resultMode: mode, results: [result('later', 3, mode === 'each' ? 2 : null, 4999)] });
    const before = structuredClone(original);
    assert.throws(() => moveProgramItem(original, { kind: 'exercise', id: 'a', targetBlockId: 'b2' }), /Перенос отменён/);
    assert.deepEqual(original, before);
  }
  const original = program();
  assert.throws(() => moveProgramItem(original, { kind: 'exercise', id: 'a', targetBlockId: 'b2' },
    () => ({ mode: 'each', entries: [{ id: null, round: 3, repeat: 2, value: 'не закончено' }] })), /Перенос отменён/);
});

test('empty results allow moving the last exercise without silently deleting source block settings', () => {
  const original = program();
  const moved = moveProgramItem(original, { kind: 'exercise', id: 'c', targetBlockId: 'b1', beforeId: 'a' });
  assert.deepEqual(moved[0].exercises.map(e => e.id), ['c','a','b']);
  assert.deepEqual(moved[1], { ...original[1], exercises: [] });
  assert.throws(() => validateWorkout(workout(moved), TODAY), /Добавьте хотя бы одно упражнение или удалите пустой блок/);
  assert.deepEqual(moveProgramItem(moved, { kind: 'exercise', id: 'c', targetBlockId: 'b2' }), original);
});

test('stale or invalid insertion targets cannot remove an exercise', () => {
  const original = program();
  const before = structuredClone(original);
  for (const beforeId of ['absent', 'b']) assert.throws(() => moveProgramItem(original, { kind: 'exercise', id: 'b', targetBlockId: 'b2', beforeId }));
  assert.deepEqual(original, before);
});
