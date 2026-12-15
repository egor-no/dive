import test from 'node:test';
import assert from 'node:assert/strict';
import { validateWorkout, validateExercise, blockDistance, executionSequence, totalDistance, timedResults,
  personalBests, recordKey, paceSeries, parseBackup, backupJSON, copyExercise, copyWorkout, regularity } from '../src/domain.js';
import { resultDraft, resultPage, resultOverview, repetitionSummary, resizeDraft, changeResultMode,
  readResultDraft, resultsEditorHTML, mountResultsEditor } from '../src/results-editor.js';
import { editorHTML, exerciseNeedsDeleteConfirmation } from '../src/editor.js';
import { statisticsData } from '../src/statistics.js';
import { achievementHistory, savedRecordNotices } from '../src/achievements.js';
import { monthlySummary } from '../src/monthly-summary.js';
import { readWorkouts, writeWorkouts, STORAGE_KEY } from '../src/storage.js';

const TODAY = '2026-10-31';
const result = (id, round, repeat, timeCs) => ({ id, round, repeat, timeCs });
const exercise = (extra = {}) => ({ id: 'e1', distance: 50, repeats: 2, style: 'freestyle', technique: '',
  description: 'В режиме 1:30', plannedTimeCs: 9000, restAfterCs: 2000, resultMode: 'each', results: [], ...extra });
const block = (extra = {}) => ({ id: 'b1', title: 'Основная часть', rounds: 4, restBetweenCs: 3000,
  restAfterCs: 4000, exercises: [exercise(), exercise({ id: 'e2', distance: 100, repeats: 1, style: 'breaststroke' })], ...extra });
const workout = (extra = {}) => ({ id: 'w1', date: '2026-10-30', title: 'Повторы', status: 'PLANNED',
  blocks: [block()], distance: null, durationCs: 360000, style: '', comment: 'Хорошо', createdAt: '2026-10-30T08:00:00Z', ...extra });

test('v3 loads as v4 without writing or changing any historical field, time, ID or record', () => {
  const old = workout({ legacy: { manualDurationCs: 12345 } });
  old.blocks[0].exercises = [
    exercise({ resultMode: 'rounds', results: [result('old-1', 1, null, 5101), result('old-3', 3, null, 4999)], legacy: { id: 'old-e', timed: true, durationCs: 6000 } }),
    exercise({ id: 'e2', resultMode: 'best', results: [result('old-best', null, null, 4800)] }),
  ];
  for (const e of old.blocks[0].exercises) {
    delete e.repeats;
    e.results.forEach(r => delete r.repeat);
  }
  let raw = JSON.stringify({ version: 3, workouts: [old] });
  const original = raw;
  let writes = 0;
  const storage = { getItem: key => { assert.equal(key, STORAGE_KEY); return raw; }, setItem: (key, value) => { writes++; raw = value; } };
  const [loaded] = readWorkouts(storage);
  assert.equal(writes, 0);
  assert.equal(raw, original);
  const stripped = structuredClone(loaded);
  for (const e of stripped.blocks[0].exercises) {
    assert.equal(e.repeats, 1); delete e.repeats;
    e.results.forEach(r => { assert.equal(r.repeat, null); delete r.repeat; });
  }
  assert.deepEqual(stripped, old);
  assert.equal(totalDistance(loaded), totalDistance(old));
  assert.deepEqual(personalBests([loaded]), personalBests([old]));
  assert.deepEqual(regularity([loaded], TODAY), regularity([old], TODAY));
  writeWorkouts(storage, [loaded]);
  assert.equal(writes, 1);
  assert.equal(JSON.parse(raw).version, 4);
  assert.deepEqual(readWorkouts(storage), [loaded]);
});

test('two levels give 800 m and execute each exercise repeatedly before the next one', () => {
  const w = validateWorkout(workout(), TODAY);
  const sequence = [...executionSequence(w.blocks[0])];
  assert.equal(totalDistance(w), 800);
  assert.equal(blockDistance(w.blocks[0]), 800);
  assert.deepEqual(sequence.map(s => s.distance), Array(4).fill([50, 50, 100]).flat());
  assert.deepEqual(sequence.slice(0, 3).map(s => [s.round, s.exerciseId, s.repeat]), [[1, 'e1', 1], [1, 'e1', 2], [1, 'e2', 1]]);
  assert.deepEqual(sequence.map(s => s.restAfterCs), [2000,2000,3000,2000,2000,3000,2000,2000,3000,2000,2000,4000]);
});

test('three result modes retain distinct valid slots, sparse times and single-swim distances', () => {
  for (const [mode, results] of [
    ['best', [result('best', null, null, 5000)]],
    ['rounds', [result('r1', 1, null, 5100), result('r4', 4, null, 5000)]],
    ['each', [result('r1-2', 1, 2, 5100), result('r4-1', 4, 1, 5000)]],
  ]) {
    const w = validateWorkout(workout({ blocks: [block({ exercises: [exercise({ resultMode: mode, results })] })] }), TODAY);
    assert.equal(timedResults([w]).length, results.length);
    assert.equal(totalDistance(w), 400);
    assert.equal(personalBests([w])[0].distance, 50);
    assert.equal(personalBests([w])[0].timeCs, 5000);
    assert.deepEqual(parseBackup(backupJSON([w]), TODAY), [w]);
    assert.equal(JSON.parse(backupJSON([w])).version, 4);
    assert.deepEqual(validateExercise(exercise({ resultMode: mode }), 4).results, []);
  }
});

test('validation rejects conflicting positions, out-of-range repeats and unsafe counts', () => {
  for (const repeats of [0, -1, 1.5, null, '2', Number.MAX_SAFE_INTEGER]) {
    assert.throws(() => validateExercise(exercise({ repeats }), 4));
  }
  for (const results of [[result('r', 1, null, 5000)], [result('r', 1, 3, 5000)],
    [result('r', 5, 1, 5000)], [result('r', 1, 1, 5000), result('other', 1, 1, 4900)]]) {
    assert.throws(() => validateExercise(exercise({ results }), 4));
  }
  assert.throws(() => validateExercise(exercise({ resultMode: 'rounds', results: [result('r', 1, 1, 5000)] }), 4));
  assert.throws(() => validateExercise(exercise({ resultMode: 'best', results: [result('r', 1, null, 5000)] }), 4));
  assert.throws(() => validateExercise(exercise({ resultMode: 'best', results: [result('r', null, 1, 5000)] }), 4));
});

test('increases and safe reductions preserve times; unsafe reductions and mode changes are blocked', () => {
  const draft = resultDraft(exercise({ results: [result('saved', 2, 2, 5012)] }));
  const before = structuredClone(draft);
  assert.deepEqual(resizeDraft(draft, 8, 5), draft);
  assert.deepEqual(resizeDraft(draft, 2, 2), draft);
  assert.throws(() => resizeDraft(draft, 1, 2), /записанные времена/);
  assert.throws(() => resizeDraft(draft, 4, 1), /записанные времена/);
  assert.throws(() => changeResultMode(draft, 'best'), /Режим нельзя изменить/);
  assert.throws(() => changeResultMode(draft, 'rounds'), /Выберите/);
  assert.deepEqual(draft, before);
  const invalid = { mode: 'each', entries: [{ round: 4, repeat: 3, value: 'не закончено' }] };
  assert.throws(() => resizeDraft(invalid, 4, 2));
  assert.throws(() => changeResultMode(invalid, 'best'));
  for (const mode of ['best', 'rounds', 'each']) {
    const empty = { mode, entries: [] };
    for (const next of ['best', 'each']) assert.deepEqual(changeResultMode(empty, next), { mode: next, entries: [] });
    assert.throws(() => changeResultMode(empty, 'rounds'), /Выберите/);
    assert.deepEqual(empty, { mode, entries: [] });
  }
});

test('each-mode pages select a pass, preserve gaps and limit large repeat lists', () => {
  const draft = resultDraft(exercise({ repeats: 35, results: [result('saved', 2, 35, 5012)] }));
  assert.equal(resultPage(draft, 4, 0, 35, 2).slots.length, 16);
  const last = resultPage(draft, 4, 2, 35, 2).slots;
  assert.deepEqual(last.map(s => s.repeat), [33,34,35]);
  assert.equal(last[2].value, '0:50.12');
  assert.ok(resultPage(draft, 4, 2, 35, 1).slots.every(s => s.value === ''));
  assert.equal(resultOverview(draft, 4, 35).count, 1);
  assert.match(resultOverview(draft, 4, 35).label, /1 из 140/);
  assert.equal(resultPage(draft, 4, 0, 1000000).slots.length, 16);
});

test('summaries use only filled times; plan repeats never multiply measured values', () => {
  const e = exercise({ repeats: 20, results: [result('r1', 1, 1, 5001), result('r2', 2, 3, 5000)] });
  assert.deepEqual(repetitionSummary(e), { count: 2, totalCs: 10001, bestCs: 5000, worstCs: 5001, spreadCs: 1 });
  assert.equal(repetitionSummary({ ...e, resultMode: 'best' }), null);
  assert.equal(resultOverview(resultDraft({ ...e, resultMode: 'rounds' }), 4, 20).count, 2);
});

test('period statistics, favorites and monthly summary use both levels even without any times', () => {
  const w = validateWorkout(workout(), TODAY);
  for (const period of ['week', 'month', 'all']) {
    const data = statisticsData([w], period, TODAY);
    assert.equal(data.stats.distance, 800);
    assert.equal(data.stats.total, 1);
    assert.equal(data.favorites[0].count, 8);
    assert.equal(data.favorites[0].totalDistance, 400);
  }
  const month = monthlySummary([w], '2026-10', TODAY);
  assert.equal(month.distance, 800);
  assert.equal(month.favorite.count, 8);
  assert.equal(month.newRecords, 0);
});

test('record history follows pass, exercise and repetition order, not storage-array order', () => {
  const a = exercise({ results: [result('a22', 2, 2, 5600), result('a12', 1, 2, 5800), result('a21', 2, 1, 5600), result('a11', 1, 1, 6000)] });
  const b = exercise({ id: 'e2', repeats: 1, results: [result('b21', 2, 1, 5500), result('b11', 1, 1, 5700)] });
  const w = validateWorkout(workout({ blocks: [block({ rounds: 2, exercises: [a,b] })] }), TODAY);
  const key = recordKey(a);
  assert.deepEqual(paceSeries([w], key).map(r => r.resultId), ['a11','a12','b11','a21','a22','b21']);
  const history = achievementHistory([w], key, TODAY);
  assert.deepEqual(history.events.map(r => r.resultId), ['b21','a21','b11','a12','a11']);
  assert.equal(history.daily.length, 1);
  assert.equal(history.best.timeCs, 5500);
  assert.equal(monthlySummary([w], '2026-10', TODAY).newRecords, 5);
});

test('new repeat in an already filled pass can notify, edits and repeated saves cannot', () => {
  const before = validateWorkout(workout({ blocks: [block({ exercises: [exercise({ results: [result('r1', 1, 1, 6000)] })] })] }), TODAY);
  const after = structuredClone(before);
  after.blocks[0].exercises[0].results.push(result('r2', 1, 2, 5901));
  const notices = savedRecordNotices([before], [after], after.id, TODAY);
  assert.equal(notices.length, 1); assert.equal(notices[0].improvementCs, 99);
  assert.deepEqual(savedRecordNotices([after], [after], after.id, TODAY), []);
  const edited = structuredClone(after);
  edited.blocks[0].exercises[0].results[1] = result('replacement', 1, 2, 5800);
  assert.deepEqual(savedRecordNotices([after], [edited], edited.id, TODAY), []);
});

test('duplication keeps repetition plans but no measured times or identities', () => {
  const original = exercise({ results: [result('r1', 2, 2, 5012)] });
  const copy = copyExercise(original);
  assert.equal(copy.repeats, 2); assert.equal(copy.resultMode, 'each');
  assert.notEqual(copy.id, original.id); assert.deepEqual(copy.results, []);
  const clonedWorkout = copyWorkout(workout({ blocks: [block({ exercises: [original] })] }), { today: TODAY });
  assert.equal(clonedWorkout.blocks[0].rounds, 4);
  assert.equal(clonedWorkout.blocks[0].exercises[0].repeats, 2);
  assert.deepEqual(timedResults([clonedWorkout]), []);
  assert.equal(exerciseNeedsDeleteConfirmation({ repeats: '2' }, { mode: 'rounds', entries: [] }), true);
});

test('one execution hides mode controls, keeps best/each and normalizes legacy rounds to best', () => {
  assert.match(editorHTML(workout()), /name="exercise-repeats" value="2"/);
  for (const [mode, expected] of [['best', 'best'], ['rounds', 'best'], ['each', 'each']]) {
    const e = exercise({ repeats: 1, resultMode: mode });
    const single = resultsEditorHTML(e, 1);
    const multiple = resultsEditorHTML({ ...e, repeats: 2 }, 1);
    assert.match(single, /class="result-mode-label" hidden/);
    assert.match(single, /class="result-round-navigation" hidden/);
    assert.doesNotMatch(multiple, /class="result-mode-label" hidden/);
    for (const html of [single, multiple]) {
      assert.match(html, new RegExp(`value="${expected}" selected`));
      assert.doesNotMatch(html, /value="rounds"/);
    }
    assert.deepEqual(mountResultsEditor(resultRoot(), e, 1).read(), { resultMode: expected, results: [] });
  }
});

// Minimal DOM boundary for the real result controller; no browser or external library.
function resultRoot() {
  const node = () => ({ value: '', hidden: false, disabled: false, dataset: {}, textContent: '' });
  const input = node();
  const navNodes = { input, span: node(), '[data-results-round="prev"]': node(), '[data-results-round="next"]': node() };
  const pageNodes = { span: node(), '[data-results-page="prev"]': node(), '[data-results-page="next"]': node() };
  const nodes = { '.result-grid': node(), '[name="result-mode"]': node(), '.result-count': node(),
    '.result-mode-label': node(), '.result-change-error': node(),
    '.result-round-navigation': { ...node(), querySelector: s => navNodes[s] },
    '.result-pages': { ...node(), querySelector: s => pageNodes[s] } };
  const handlers = {};
  return { dataset: {}, querySelector: s => nodes[s], addEventListener: (name, handler) => { handlers[name] = handler; },
    fire: (name, target) => handlers[name]({ target }), nodes, input };
}

test('result controller navigates passes, saves independent repetitions and blocks destructive mode changes', () => {
  const root = resultRoot();
  const controller = mountResultsEditor(root, exercise(), 3);
  root.fire('input', { name: 'result-time', dataset: { round: '1', repeat: '2' }, value: '50.12' });
  root.input.value = '2'; root.fire('change', root.input);
  assert.match(root.nodes['.result-grid'].innerHTML, /data-round="2" data-repeat="1"/);
  assert.match(root.nodes['.result-grid'].innerHTML, /Повтор 2/);
  root.fire('input', { name: 'result-time', dataset: { round: '2', repeat: '1' }, value: '49.99' });
  const saved = controller.read().results;
  assert.deepEqual(saved.map(r => [r.round, r.repeat, r.timeCs]), [[1,2,5012],[2,1,4999]]);
  assert.equal(new Set(saved.map(r => r.id)).size, 2);
  const select = root.nodes['[name="result-mode"]']; select.value = 'best';
  root.fire('change', select);
  assert.equal(select.value, 'each');
  assert.match(root.nodes['.result-change-error'].textContent, /Режим нельзя изменить/);
  assert.equal(controller.getDraft().entries.length, 2);
  assert.throws(() => controller.setRepeats(1));
  assert.throws(() => controller.setRounds(1));
  controller.setRepeats(3); controller.setRounds(4);
  assert.equal(controller.overview().count, 2);
  const reopened = resultRoot();
  const reread = mountResultsEditor(reopened, { ...exercise(), repeats: 3, results: saved }, 4).read();
  assert.deepEqual(reread.results, saved);
  assert.deepEqual(readResultDraft(controller.getDraft()).results.map(r => r.timeCs), [5012,4999]);
});
