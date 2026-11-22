import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLegacyResultMode, parseBackup, backupJSON, personalBests, recordKey, totalDistance } from '../src/domain.js';
import { readWorkouts, writeWorkouts, STORAGE_KEY } from '../src/storage.js';
import { availableResultModes, legacyResultsNotice, resultsEditorHTML, mountResultsEditor } from '../src/results-editor.js';
import { achievementHistory } from '../src/achievements.js';

const TODAY = '2026-11-22';
const exercise = (results = [], extra = {}) => ({ id: 'exercise', distance: 50, repeats: 2,
  style: 'freestyle', technique: 'В ластах', description: 'В режиме 1:30', plannedTimeCs: 9000,
  restAfterCs: 2000, resultMode: 'rounds', results, ...extra });
const time = (id, round, timeCs) => ({ id, round, repeat: null, timeCs });
const workout = exercises => ({ id: 'workout', date: TODAY, createdAt: `${TODAY}T08:00:00Z`,
  title: 'Техника', status: 'PLANNED', distance: null, durationCs: 180000, comment: 'Хорошо', style: '',
  blocks: [{ id: 'block', title: 'Основная часть', rounds: 4, restBetweenCs: 3000, restAfterCs: 6000, exercises }] });

test('zero results changes only the legacy mode, without mutating its source', () => {
  const source = exercise(); const before = structuredClone(source);
  assert.deepEqual(normalizeLegacyResultMode(source), { ...source, resultMode: 'best' });
  assert.deepEqual(source, before);
});

test('one result retains its ID, exact time and all exercise settings', () => {
  const source = exercise([time('saved-id', 3, 4983)], { legacy: { id: 'older', timed: true, durationCs: 7000 } });
  const before = structuredClone(source);
  const normalized = normalizeLegacyResultMode(source);
  assert.deepEqual(normalized, { ...source, resultMode: 'best', results: [time('saved-id', null, 4983)] });
  assert.deepEqual(source, before);
  assert.equal(normalizeLegacyResultMode(normalized), normalized);
});

test('multiple results remain intact, with the same records and achievement history', () => {
  const source = exercise([time('third', 3, 4900), time('first', 1, 5000)]);
  assert.equal(normalizeLegacyResultMode(source), source);
  const original = workout([source]); const before = structuredClone(original);
  const [loaded] = parseBackup(JSON.stringify({ version: 3, workouts: [original] }), TODAY);
  assert.deepEqual(loaded, original);
  assert.deepEqual(personalBests([loaded]), personalBests([original]));
  assert.deepEqual(achievementHistory([loaded], recordKey(source), TODAY), achievementHistory([original], recordKey(source), TODAY));
  assert.match(legacyResultsNotice([loaded]), /прежними временами: 1/);
  assert.deepEqual(original, before);
});

test('best and each are untouched; old JSON imports normalize only eligible rounds exercises', () => {
  const best = exercise([time('best-result', null, 4800)], { id: 'best', resultMode: 'best' });
  const each = exercise([{ ...time('each-result', 2, 4700), repeat: 2 }], { id: 'each', resultMode: 'each' });
  assert.equal(normalizeLegacyResultMode(best), best);
  assert.equal(normalizeLegacyResultMode(each), each);
  for (const version of [3, 4]) {
    const original = workout([exercise(), exercise([time('single', 4, 4600)], { id: 'single-exercise' }), best, each]);
    const [loaded] = parseBackup(JSON.stringify({ version, workouts: [original] }), TODAY);
    assert.deepEqual(loaded, { ...original, blocks: [{ ...original.blocks[0], exercises: original.blocks[0].exercises.map(normalizeLegacyResultMode) }] });
    assert.equal(totalDistance(loaded), totalDistance(original));
    assert.equal(legacyResultsNotice([loaded]), '');
  }
  const oldV1 = { id: 'old', type: 'timed', date: TODAY, distance: 50, duration: 48, style: 'freestyle', comment: '', createdAt: `${TODAY}T08:00:00Z` };
  const oldV2 = { id: 'old', date: TODAY, title: '', distance: null, duration: null, style: '', comment: '', createdAt: oldV1.createdAt,
    exercises: [{ id: 'old-exercise', distance: 50, style: 'freestyle', description: '', timed: true, result: 48, duration: null }] };
  for (const [version, entry] of [[1, oldV1], [2, oldV2]]) {
    const e = parseBackup(JSON.stringify({ version, workouts: [entry] }), TODAY)[0].blocks[0].exercises[0];
    assert.equal(e.resultMode, 'best'); assert.equal(e.results[0].timeCs, 4800);
    assert.equal(e.results[0].round, null); assert.equal(e.results[0].repeat, null);
  }
});

test('loading never writes storage; explicit save and reopening retain normalized and untouched results', () => {
  const original = workout([exercise(), exercise([time('one', 3, 4901)], { id: 'one-exercise' }),
    exercise([time('r1', 1, 5000), time('r3', 3, 4800)], { id: 'many' })]);
  // Actual v3 backups have neither exercise.repeats nor result.repeat.
  original.blocks[0].exercises.forEach(e => { delete e.repeats; e.results.forEach(r => delete r.repeat); });
  let raw = JSON.stringify({ version: 3, workouts: [original] }); const before = raw;
  let writes = 0;
  const storage = { getItem: key => { assert.equal(key, STORAGE_KEY); return raw; },
    setItem: (key, value) => { assert.equal(key, STORAGE_KEY); writes++; raw = value; } };
  const loaded = readWorkouts(storage);
  assert.equal(raw, before); assert.equal(writes, 0);
  const exercises = loaded[0].blocks[0].exercises;
  assert.deepEqual(exercises.map(e => e.resultMode), ['best', 'best', 'rounds']);
  assert.deepEqual(exercises[1].results, [time('one', null, 4901)]);
  assert.deepEqual(exercises[2].results, [time('r1', 1, 5000), time('r3', 3, 4800)]);
  writeWorkouts(storage, loaded);
  assert.equal(writes, 1);
  assert.deepEqual(readWorkouts(storage), loaded);
  assert.equal(writes, 1);
  assert.deepEqual(parseBackup(backupJSON(loaded), TODAY), loaded);
});

test('only two choices remain; unconverted results have a notice and a safe read-only viewer', () => {
  const source = exercise([time('r1', 1, 5000), time('r3', 3, 4900)]);
  for (const mode of ['best', 'each', 'rounds']) assert.deepEqual(Object.keys(availableResultModes(mode)), ['best', 'each']);
  const html = resultsEditorHTML(source, 4);
  assert.doesNotMatch(html, /option value="rounds"/);
  assert.match(html, /class="result-mode-label" hidden/);
  assert.match(html, /не объединены и доступны только для просмотра/);
  const nodes = new Map(); const handlers = {};
  const get = selector => {
    if (!nodes.has(selector)) nodes.set(selector, { dataset: {}, querySelector: child => get(`${selector} ${child}`) });
    return nodes.get(selector);
  };
  const root = { dataset: {}, querySelector: get, addEventListener: (name, handler) => { handlers[name] = handler; } };
  const controller = mountResultsEditor(root, source, 4);
  assert.match(get('.result-grid').innerHTML, /readonly/);
  assert.equal(get('.result-mode-label').hidden, true);
  handlers.input({ target: { name: 'result-time', dataset: { round: '1', repeat: '' }, value: '1' } });
  assert.deepEqual(controller.read(), { resultMode: 'rounds', results: source.results });
  const single = exercise([time('single', 2, 4812)]);
  assert.match(resultsEditorHTML(single, 4), /value="best" selected/);
});
