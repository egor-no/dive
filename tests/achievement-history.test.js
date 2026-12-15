import test from 'node:test';
import assert from 'node:assert/strict';
import { achievementHistory, savedRecordNotices } from '../src/achievements.js';
import { personalBests, recordKey } from '../src/domain.js';
import { monthlySummary } from '../src/monthly-summary.js';
import { yearlyReport } from '../src/yearly-summary.js';
import { workoutCardData } from '../src/workout-card.js';
import { statisticsData } from '../src/statistics.js';

const TODAY = '2026-11-08';
const KEY = '100:freestyle';
let serial = 0;
const exercise = (times, changes = {}) => ({ id: `e-${++serial}`, distance: 100, style: 'freestyle', technique: '',
  description: '', plannedTimeCs: null, restAfterCs: null, resultMode: 'rounds',
  results: times.map((timeCs, index) => ({ id: `r-${++serial}`, round: index + 1, timeCs })), ...changes });
const block = (exercises, rounds = 1) => ({ id: `b-${++serial}`, title: 'Блок', rounds, exercises, restBetweenCs: null, restAfterCs: null });
const workout = (date, blocks, changes = {}) => ({ id: `w-${++serial}`, date, blocks, status: 'COMPLETED', title: '',
  comment: '', distance: null, durationCs: null, style: '', createdAt: `${date}T08:00:00Z`, ...changes });
const swim = (date, timeCs, changes = {}) => workout(date, [block([exercise([timeCs], changes)])]);

test('empty and single-result histories contain no invented events or chart points', () => {
  const plannedOnly = workout('2026-10-01', [block([exercise([], { plannedTimeCs: 5000 })])]);
  assert.deepEqual(achievementHistory([plannedOnly], KEY, TODAY), { first: null, best: null, improvementCs: null, events: [], daily: [] });
  const one = swim('2026-10-02', 8051);
  const history = achievementHistory([plannedOnly, one], KEY, TODAY);
  assert.equal(history.first.timeCs, 8051);
  assert.equal(history.best.timeCs, 8051);
  assert.equal(history.improvementCs, 0);
  assert.equal(history.events.length, 1);
  assert.equal(history.events[0].improvementCs, null);
  assert.equal(history.events[0].id, one.id);
  assert.equal(history.daily.length, 1);
  assert.equal(history.daily[0].date, '2026-10-02');
});

test('timeline contains only strict improvements, retains exact hundredths, and chart includes slower/tied days', () => {
  const entries = [swim('2026-10-01', 10001), swim('2026-10-02', 10000), swim('2026-10-03', 10000),
    swim('2026-10-04', 11000), swim('2026-10-06', 9999)];
  const before = structuredClone(entries);
  const history = achievementHistory(entries, KEY, TODAY);
  assert.deepEqual(history.events.map(e => [e.date, e.timeCs, e.improvementCs]), [
    ['2026-10-06', 9999, 1], ['2026-10-02', 10000, 1], ['2026-10-01', 10001, null],
  ]);
  assert.equal(history.improvementCs, 2);
  assert.deepEqual(history.daily.map(p => [p.date, p.timeCs]), entries.map(w => [w.date, w.blocks[0].exercises[0].results[0].timeCs]));
  assert.equal(history.best.resultId, personalBests(entries)[0].resultId);
  assert.deepEqual(entries, before);
});

test('same-day ordering follows workout creation, blocks, rounds and exercises before daily reduction', () => {
  const a = exercise([8000, 7700]);
  a.results.reverse(); // Storage array order is not execution order.
  const b = exercise([7900, 7800]);
  const middle = workout('2026-10-17', [block([a, b], 2), block([exercise([7600])])], { createdAt: '2026-10-17T09:00:00Z' });
  const early = swim('2026-10-17', 9000);
  const late = workout('2026-10-17', [block([exercise([7500])])], { createdAt: '2026-10-17T10:00:00Z' });
  const entries = [late, middle, early];
  const history = achievementHistory(entries, KEY, TODAY);
  assert.deepEqual(history.events.map(e => e.timeCs), [7500, 7600, 7700, 7900, 8000, 9000]);
  assert.deepEqual(history.events.map(e => e.improvementCs), [100, 100, 200, 100, 1000, null]);
  assert.equal(history.first.id, early.id);
  assert.equal(history.best.id, late.id);
  assert.equal(history.best.resultId, personalBests(entries)[0].resultId);
  assert.equal(history.daily.length, 1);
  assert.equal(history.daily[0].timeCs, 7500);
});

test('normalized techniques share history while ordinary strokes, other styles and distances stay separate', () => {
  const key = '100:freestyle:ногами с доской';
  const entries = [swim('2026-09-01', 9000, { technique: ' НОГАМИ  С ДОСКОЙ ' }),
    swim('2026-10-01', 8500, { technique: 'ногами с доской' }), swim('2026-10-02', 3000),
    swim('2026-10-02', 4000, { distance: 50, technique: 'ногами с доской' }),
    swim('2026-10-02', 5000, { style: 'breaststroke', technique: 'ногами с доской' })];
  const history = achievementHistory(entries, key, TODAY);
  assert.equal(history.first.date, '2026-09-01');
  assert.deepEqual(history.events.map(e => e.timeCs), [8500, 9000]);
  assert.ok(history.daily.every(p => recordKey(p) === key));
  assert.equal(history.best.resultId, personalBests(entries).find(r => recordKey(r) === key).resultId);
});

test('future and invalid results are excluded and best-only results keep their original identity', () => {
  const invalid = workout('2026-10-01', [block([exercise([0, -1, 123.5, null, Infinity, NaN, 60480001, 6000])], 8)]);
  const bestOnly = exercise([], { resultMode: 'best', results: [{ id: 'best-only', round: null, timeCs: 5001 }] });
  const entries = [invalid, workout(TODAY, [block([bestOnly], 4)]), swim('2026-11-09', 3000)];
  const history = achievementHistory(entries, KEY, TODAY);
  assert.deepEqual(history.events.map(e => e.timeCs), [5001, 6000]);
  assert.equal(history.improvementCs, 999);
  assert.equal(history.best.resultId, 'best-only');
  assert.equal(history.best.round, null);
  assert.deepEqual(history.daily.map(p => [p.date, p.timeCs]), [['2026-10-01', 6000], [TODAY, 5001]]);
});

test('record history, reports, card and save agree on the winner but use their own baselines', () => {
  const early = { ...swim('2026-10-17', 8002), createdAt: '2026-10-17T10:00:00+05:00' };
  const repeats = exercise([8002, 8001, 8001, 8000]);
  repeats.results.reverse();
  const late = workout('2026-10-17', [block([repeats], 4)], { createdAt: '2026-10-17T03:00:00-03:00' });
  const before = [swim('2026-11-09', 5000), early, swim('2026-09-30', 8100), swim('2026-02-01', 8003),
    swim('2025-12-31', 9000), swim('2024-01-01', 8004)];
  const entries = [late, ...before];
  const original = structuredClone(entries);
  const history = achievementHistory(entries, KEY, TODAY);
  const month = monthlySummary(entries, '2026-10', TODAY);
  const year = yearlyReport(entries, 2026, TODAY);
  const card = workoutCardData(entries, late.id, TODAY);
  const notices = savedRecordNotices(before, entries, late.id, TODAY);
  assert.deepEqual(history.events.map(e => [e.timeCs, e.improvementCs]),
    [[8000, 1], [8001, 1], [8002, 1], [8003, 1], [8004, null]]);
  assert.equal(history.improvementCs, 4);
  for (const [report, count, baseline] of [[month, 3, 8003], [year, 4, 8004]]) {
    assert.equal(report.newRecords, count);
    assert.equal(report.records.length, 1);
    assert.equal(report.records[0].eventCount, count);
    assert.equal(report.records[0].previousBestCs, baseline);
    assert.equal(report.records[0].improvementCs, baseline - 8000);
  }
  assert.equal(year.changes.newRecords, 4); // No improvement in 2025.
  assert.equal(card.kind, 'records');
  assert.equal(notices.length, 1);
  assert.equal(notices[0].kind, 'record');
  for (const item of [card.results[0], notices[0]]) {
    assert.equal(item.previousTimeCs, 8002);
    assert.equal(item.improvementCs, 2);
  }
  for (const item of [history.best, month.records[0], year.records[0], card.results[0], notices[0]]) {
    assert.equal(item.resultId, personalBests(entries, TODAY)[0].resultId);
  }
  assert.deepEqual(entries, original);
});

test('first technique result stays distinct across sections and a later tie never replaces it', () => {
  const old = [swim('2025-10-01', 5000), swim('2025-10-01', 4500, { distance: 50, technique: 'в ластах' }),
    swim('2025-10-01', 5200, { style: 'backstroke', technique: 'в ластах' })];
  const first = workout('2026-10-01', [block([exercise([6201, 6200], { technique: ' В  ЛАСТАХ ' })], 2)]);
  const tie = swim('2026-10-02', 6200, { technique: 'в ластах' });
  const entries = [tie, first, ...old];
  const history = achievementHistory(entries, '100:freestyle:в ластах', TODAY);
  assert.deepEqual(history.events.map(e => e.improvementCs), [1, null]);
  assert.equal(history.daily.length, 2);
  for (const report of [monthlySummary(entries, '2026-10', TODAY), yearlyReport(entries, 2026, TODAY)]) {
    assert.equal(report.newRecords, 2);
    assert.equal(report.records.length, 1);
    assert.equal(report.records[0].id, first.id);
    assert.equal(report.records[0].previousBestCs, null);
    assert.equal(report.records[0].improvementCs, null);
  }
  const notice = savedRecordNotices(old, [first, ...old], first.id, TODAY)[0];
  assert.equal(notice.kind, 'first');
  assert.equal(notice.improvementCs, null);
  assert.equal(workoutCardData(entries, first.id, TODAY).results[0].improvementCs, null);
  assert.equal(workoutCardData(entries, tie.id, TODAY).kind, 'bests');
  assert.deepEqual(savedRecordNotices([first, ...old], entries, tie.id, TODAY), []);
});

test('a backfilled record belongs to its original period without triggering a present-day notice', () => {
  const past = swim('2025-10-15', 8500);
  const newer = swim('2025-12-01', 8000);
  const slower = swim(TODAY, 9000);
  const before = [newer, slower];
  const entries = [past, ...before];
  assert.equal(monthlySummary(entries, '2025-10', TODAY).newRecords, 1);
  assert.equal(workoutCardData(entries, past.id, TODAY).kind, 'records');
  assert.deepEqual(savedRecordNotices(before, entries, past.id, TODAY), []);
  assert.equal(statisticsData(entries, 'month', TODAY).records[0].id, slower.id);
  assert.equal(yearlyReport(entries, 2026, TODAY).newRecords, 0);
  assert.equal(personalBests(entries, TODAY)[0].id, newer.id);
});
