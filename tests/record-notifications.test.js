import test from 'node:test';
import assert from 'node:assert/strict';
import { savedRecordNotices, savedWorkoutNotices } from '../src/achievements.js';
import { personalBests, recordKey } from '../src/domain.js';
import { resultDraft, withExerciseResults } from '../src/results-editor.js';

const TODAY = '2026-11-16';
let serial = 0;
const exercise = (times = [], changes = {}) => ({ id: `e-${++serial}`, distance: 100, style: 'freestyle', technique: '',
  description: '', plannedTimeCs: null, restAfterCs: null, resultMode: 'rounds',
  results: times.map((timeCs, index) => ({ id: `r-${++serial}`, round: index + 1, timeCs })), ...changes });
const block = (exercises, rounds = 4) => ({ id: `b-${++serial}`, title: '', rounds, exercises, restBetweenCs: null, restAfterCs: null });
const workout = (date, blocks = [], changes = {}) => ({ id: `w-${++serial}`, date, blocks, status: 'COMPLETED', title: '',
  distance: null, durationCs: null, style: '', comment: '', createdAt: `${date}T08:00:00Z`, ...changes });
const swim = (date, times, changes = {}) => workout(date, [block([exercise(times, changes)])]);
const notices = (before, after, savedId) => savedRecordNotices(before, after, savedId, TODAY);

test('first saved result is a quiet first result, with no invented previous time or improvement', () => {
  const fresh = swim(TODAY, [8000, 7500]);
  const before = structuredClone(fresh);
  const result = notices([], [fresh], fresh.id);
  assert.equal(result.length, 1);
  assert.equal(result[0].kind, 'first');
  assert.equal(result[0].timeCs, 7500);
  assert.equal(result[0].previousTimeCs, null);
  assert.equal(result[0].improvementCs, null);
  assert.equal(result[0].resultId, personalBests([fresh])[0].resultId);
  assert.deepEqual(fresh, before);
});

test('new strict improvement uses the existing normalized record key and exact hundredths', () => {
  const old = swim('2026-09-01', [9001], { technique: ' С ЛЁГКИМИ  ЛАСТАМИ ' });
  const slower = swim('2026-10-01', [9500], { technique: 'с легкими ластами' });
  const plain = swim('2026-10-02', [5000]);
  const future = swim('2026-11-17', [1000], { technique: 'с легкими ластами' });
  const fresh = swim(TODAY, [9000], { technique: 'с легкими ластами' });
  const before = [slower, old, plain, future];
  const result = notices(before, [...before, fresh], fresh.id);
  assert.equal(result.length, 1);
  assert.equal(recordKey(result[0]), '100:freestyle:с легкими ластами');
  assert.equal(result[0].kind, 'record');
  assert.equal(result[0].previousTimeCs, 9001);
  assert.equal(result[0].improvementCs, 1);
});

test('equal, slower and backfilled results never beat a faster existing all-time record', () => {
  const old = swim('2026-11-10', [7000]);
  for (const time of [7000, 7001, 8000]) {
    const fresh = swim('2026-09-01', [time]);
    assert.deepEqual(notices([old], [fresh, old], fresh.id), []);
  }
  const trueBest = swim('2026-09-01', [6999]);
  const result = notices([old], [trueBest, old], trueBest.id);
  assert.equal(result.length, 1);
  assert.equal(result[0].improvementCs, 1);
});

test('ordinary edits and repeated saves of existing results do not congratulate corrections', () => {
  const original = swim('2026-10-01', [8000, 8500]);
  const unchanged = structuredClone(original);
  unchanged.title = 'Новое название'; unchanged.comment = 'Другой комментарий';
  unchanged.date = '2026-10-02'; unchanged.blocks[0].exercises[0].results.reverse();
  assert.deepEqual(notices([original], [unchanged], original.id), []);
  const draft = resultDraft(original.blocks[0].exercises[0]);
  draft.entries[0].value = '1:10.00';
  const corrected = withExerciseResults(original, original.blocks[0].exercises[0].id, draft);
  assert.deepEqual(notices([original], [corrected], original.id), []);
  assert.deepEqual(notices([corrected], [structuredClone(corrected)], original.id), []);
  corrected.blocks[0].exercises[0].results[0].id = 'replacement-id';
  assert.deepEqual(notices([original], [corrected], original.id), []);
});

test('a newly filled round in a saved exercise notifies once and compares against its own old results too', () => {
  const original = swim('2026-10-01', [8000]);
  const e = original.blocks[0].exercises[0];
  const draft = resultDraft(e);
  draft.entries.push({ id: null, round: 3, value: '1:19.99' });
  const updated = withExerciseResults(original, e.id, draft, () => 'new-round');
  const result = notices([original], [updated], original.id);
  assert.equal(result.length, 1);
  assert.equal(result[0].previousTimeCs, 8000);
  assert.equal(result[0].improvementCs, 1);
  assert.equal(result[0].resultId, 'new-round');
  const resaved = withExerciseResults(updated, e.id, resultDraft(updated.blocks[0].exercises[0]));
  assert.deepEqual(notices([updated], [resaved], original.id), []);
});

test('mode conversion and reclassification of filled results never create false record notifications', () => {
  const original = swim('2026-10-01', [8000]);
  for (const changes of [
    { resultMode: 'best', results: [{ id: 'converted', round: null, timeCs: 7000 }] },
    { distance: 200, results: [{ id: 'changed-distance', round: 2, timeCs: 7000 }] },
    { style: 'breaststroke', results: [{ id: 'changed-style', round: 2, timeCs: 7000 }] },
    { technique: 'ногами с доской', results: [{ id: 'changed-technique', round: 2, timeCs: 7000 }] },
  ]) {
    const updated = structuredClone(original);
    Object.assign(updated.blocks[0].exercises[0], changes);
    assert.deepEqual(notices([original], [updated], original.id), []);
  }
  const empty = swim('2026-10-01', []);
  const filled = structuredClone(empty);
  Object.assign(filled.blocks[0].exercises[0], { resultMode: 'best', results: [{ id: 'first-best', round: null, timeCs: 7000 }] });
  assert.equal(notices([empty], [filled], filled.id)[0].kind, 'first');
});

test('one save produces one final achievement per discipline, independently of array order', () => {
  const old = swim('2026-09-01', [8000]);
  const oldBreaststroke = swim('2026-09-02', [10000], { style: 'breaststroke' });
  const a = exercise([7900, 7500, 7800]); a.results.reverse();
  const b = exercise([9500, 9100], { style: 'breaststroke' });
  const c = exercise([9000], { technique: 'ногами с доской' });
  const fresh = workout(TODAY, [block([b, a]), block([exercise([7600]), c])]);
  const before = [oldBreaststroke, old];
  const after = [fresh, old, oldBreaststroke];
  const snapshot = structuredClone(after);
  const result = notices(before, after, fresh.id);
  assert.equal(result.length, 3);
  assert.equal(new Set(result.map(recordKey)).size, 3);
  const byKey = new Map(result.map(item => [recordKey(item), item]));
  assert.equal(byKey.get('100:freestyle').timeCs, 7500);
  assert.equal(byKey.get('100:freestyle').improvementCs, 500);
  assert.equal(byKey.get('100:breaststroke').timeCs, 9100);
  assert.equal(byKey.get('100:breaststroke').improvementCs, 900);
  assert.equal(byKey.get('100:freestyle:ногами с доской').kind, 'first');
  assert.deepEqual(result.map(item => item.resultId), personalBests(after).map(item => item.resultId));
  assert.deepEqual(after, snapshot);
});

test('deleting or worsening old results cannot turn a slower new result into a celebrated record', () => {
  const original = swim('2026-10-01', [6000]);
  const updated = structuredClone(original);
  updated.blocks[0].exercises[0].results = [{ id: 'new-but-slower', round: 2, timeCs: 6500 }];
  assert.deepEqual(notices([original], [updated], original.id), []);
  const oldOther = swim('2026-10-02', [8000]);
  updated.blocks[0].exercises[0].results = [];
  assert.deepEqual(notices([original, oldOther], [updated, oldOther], original.id), []);
});

test('loading identical history, future workouts and saves without new measured results stay quiet', () => {
  const old = swim('2026-10-01', [8000]);
  assert.deepEqual(notices([old], [structuredClone(old)], old.id), []);
  assert.deepEqual(notices([], [old], undefined), []);
  const future = swim('2026-11-17', [5000]);
  assert.deepEqual(notices([old], [old, future], future.id), []);
  const noTime = workout(TODAY, [block([exercise([], { plannedTimeCs: 5000 })])]);
  assert.deepEqual(notices([old], [old, noTime], noTime.id), []);
  assert.deepEqual(notices([old], [], old.id), []);
});

const added = (before, saved, today = TODAY) =>
  savedWorkoutNotices(before, [...before, saved], saved.id, today);

test('monthly distance needs a known maximum and a strict increase, including untimed repeats', () => {
  const saved = workout(TODAY, [block([exercise([], { repeats: 2 })], 4)]);
  const prior = distance => workout(TODAY, [], { distance });
  assert.deepEqual(added([], saved), []);
  assert.deepEqual(added([prior(null)], saved), []);
  assert.deepEqual(added([prior(800)], saved), []);
  assert.deepEqual(added([prior(850), prior(600)], saved), []);
  const future = workout('2026-11-18', [], { distance: 2000, status: 'PLANNED' });
  assert.deepEqual(added([prior(700), future, prior(600)], saved),
    [{ kind: 'longest-month', distance: 800, previousDistance: 700 }]);
});

test('year needs an earlier month in the same year and replaces only a strict monthly win', () => {
  const earlier = workout('2026-09-30', [], { distance: 1200 });
  const recent = workout('2026-11-15', [], { distance: 600 });
  const lastYear = workout('2025-12-31', [], { distance: 3000 });
  const saved = workout(TODAY, [], { distance: 1300 });
  const annual = [{ kind: 'longest-year', distance: 1300, previousDistance: 1200 }];
  assert.deepEqual(added([earlier, lastYear], saved), annual);
  assert.deepEqual(added([earlier, recent, lastYear], saved), annual);
  assert.deepEqual(added([recent, lastYear], saved), [{ kind: 'longest-month', distance: 1300, previousDistance: 600 }]);
  assert.deepEqual(added([earlier, recent], { ...saved, distance: 1200 }),
    [{ kind: 'longest-month', distance: 1200, previousDistance: 600 }]);
  assert.deepEqual(added([lastYear], workout('2026-01-01', [], { distance: 4000 }), '2026-01-01'), []);
});

test('return follows the dashboard threshold before saving, only once and only today', () => {
  // An average interval of 2.5 days triggers the reminder on day 3.
  const before = ['2026-11-08', '2026-11-10', '2026-11-13', '2026-11-13', '2026-11-20'].map(date => workout(date));
  const saved = workout(TODAY);
  assert.deepEqual(added(before, saved), [{ kind: 'return' }]);
  assert.deepEqual(added(before, workout('2026-11-15'), '2026-11-15'), []);
  assert.deepEqual(added(before, workout('2026-11-15')), []);
  assert.deepEqual(added([...before, saved], workout(TODAY)), []);
  assert.deepEqual(added([], saved), []);
  assert.deepEqual(added([before[0]], saved), []);
  assert.deepEqual(added([workout('2026-11-12'), workout('2026-11-14')], saved), [{ kind: 'return' }]);
});

test('record, yearly distance and return share one queue; edits, repeated saves and future dates add nothing', () => {
  const before = [workout('2026-10-30', [block([exercise([8000])], 5)]), workout('2026-11-03', [], { distance: 400 })];
  const saved = workout(TODAY, [block([exercise([7900], { repeats: 2 })])]);
  const after = [...before, saved];
  const items = added(before, saved);
  assert.deepEqual(items.map(item => item.kind), ['record', 'longest-year', 'return']);
  assert.equal(items[0].improvementCs, 100);
  assert.equal(items[1].previousDistance, 500);
  assert.deepEqual(savedWorkoutNotices(after, structuredClone(after), saved.id, TODAY), []);
  const edited = { ...before[1], date: TODAY, distance: 1000 };
  assert.deepEqual(savedWorkoutNotices(before, [before[0], edited], edited.id, TODAY), []);
  assert.deepEqual(added(before, { ...saved, date: '2026-11-17', status: 'PLANNED' }), []);
});
