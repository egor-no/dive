import test from 'node:test';
import assert from 'node:assert/strict';
import { monthKey } from '../src/domain.js';
import { favoriteDistances, styleDistances } from '../src/statistics.js';
import { latestSummaryMonth, monthlySummary, monthlyReport } from '../src/monthly-summary.js';
import { yearlyReport } from '../src/yearly-summary.js';
import { monthSummaryPage, resetSummaryMonth } from '../src/monthly-page.js';
import { STYLE_COLORS, workoutCardData } from '../src/workout-card.js';

let serial = 0;
const exercise = (changes = {}) => ({ id: `e-${++serial}`, distance: 50, repeats: 1, style: 'freestyle', technique: '',
  description: '', plannedTimeCs: null, restAfterCs: null, resultMode: 'best', results: [], ...changes });
const block = (exercises, rounds = 1) => ({ id: `b-${++serial}`, title: '', rounds, exercises, restBetweenCs: null, restAfterCs: null });
const workout = (date, blocks = [], changes = {}) => ({ id: `w-${++serial}`, date, blocks, status: 'COMPLETED', title: '',
  comment: '', distance: null, durationCs: null, style: '', createdAt: `${date}T08:00:00Z`, ...changes });
const october = entries => monthlyReport(entries, '2026-10', '2026-11-15');
const timedBlock = times => block([exercise({ distance: 100, resultMode: 'each', results: times.map((timeCs, i) => ({
  id: `r-${++serial}`, round: i + 1, repeat: 1, timeCs,
})) })], times.length);

test('absolute comparisons handle gains, losses, zeroes and a previous visit with unknown distance', () => {
  const previous = workout('2026-09-01', [], { distance: 1000 });
  const data = october([previous, workout('2026-10-01', [], { distance: 1500 }), workout('2026-10-02')]);
  assert.deepEqual(data.changes, { distance: 500, trainingCount: 1, averageDistance: -250, newRecords: 0 });
  assert.deepEqual(october([previous]).changes, { distance: -1000, trainingCount: -1, averageDistance: -1000, newRecords: 0 });
  assert.deepEqual(october([previous, workout('2026-10-01', [], { distance: 1000 })]).changes,
    { distance: 0, trainingCount: 0, averageDistance: 0, newRecords: 0 });
  assert.deepEqual(october([workout('2026-09-01'), workout('2026-10-01', [], { distance: 100 })]).changes,
    { distance: 100, trainingCount: 0, averageDistance: 100, newRecords: 0 });
  assert.equal(october([workout('2026-08-31', [], { distance: 999 }), workout('2026-10-01')]).changes, null);
  assert.equal(october([]).changes, null);
});

test('record comparison counts chronological events in both months using all earlier history', () => {
  const entries = [workout('2026-08-01', [timedBlock([10000])]),
    workout('2026-09-01', [timedBlock([9000, 8900])]), workout('2026-09-02'),
    workout('2026-10-01', [timedBlock([8800, 8700, 8600])]), workout('2026-11-01', [timedBlock([8000])])];
  const data = october(entries);
  assert.equal(data.records.length, 1); assert.equal(data.newRecords, 3);
  assert.equal(data.changes.newRecords, 1);
  assert.equal(data.changes.trainingCount, -1);
  assert.equal(data.changes.distance, 100);
  assert.equal(data.changes.averageDistance, 200);
  const summary = monthlySummary(entries, '2026-10', '2026-11-15');
  for (const key of Object.keys(summary)) assert.deepEqual(data[key], summary[key]);
});

test('month and year read each historical time once across disciplines and compare both periods', () => {
  const today = '2026-01-31';
  const timed = (technique, timeCs, style = 'freestyle') => exercise({ technique, style,
    results: [{ id: `r-${++serial}`, round: null, repeat: null, timeCs }] });
  const old = workout('2023-08-03', [timedBlock([8001])]);
  const previous = workout('2025-12-31', [timedBlock([8100, 8001]),
    block([timed('В ластах', 4101), timed('', 4500, 'backstroke')])]);
  const current = workout(today, [block([timed('С доской', 5000), timed(' в  ЛАСТАХ ', 4100)]),
    timedBlock([8001, 8000, 7999, 7999])]);
  const future = workout('2026-02-01', [timedBlock([3000])]);
  const entries = [future, previous, current, old];
  const reads = new Map();
  for (const entry of entries) for (const b of entry.blocks) for (const e of b.exercises) {
    for (const result of e.results) {
      const time = result.timeCs;
      Object.defineProperty(result, 'timeCs', { get() {
        reads.set(result.id, (reads.get(result.id) ?? 0) + 1);
        return time;
      } });
    }
  }
  for (const annual of [false, true]) {
    reads.clear();
    const report = annual ? yearlyReport(entries, 2026, today) : monthlyReport(entries, '2026-01', today);
    assert.equal(reads.size, 11);
    assert.ok([...reads.values()].every(count => count === 1));
    assert.ok(!reads.has(future.blocks[0].exercises[0].results[0].id));
    assert.equal(report.newRecords, 4);
    assert.equal(report.changes.newRecords, 2);
    assert.deepEqual(report.records.map(r => r.technique), annual ? [' в  ЛАСТАХ ', 'С доской', ''] : ['С доской', ' в  ЛАСТАХ ', '']);
    const best = report.records.find(r => r.distance === 100);
    assert.deepEqual([best.previousBestCs, best.timeCs, best.improvementCs, best.eventCount, best.pace],
      [8001, 7999, 2, 2, 79.99]);
    assert.equal(report.records.find(r => r.technique === 'С доской').improvementCs, null);
  }
});

test('reports reuse visit distances for totals, comparisons, longest workout and monthly bars', () => {
  const today = '2026-01-31';
  const entries = [workout('2025-12-05'), workout('2026-01-01'), workout('2026-01-02'), workout(today)];
  const distances = [300, 500, 500, null];
  const reads = distances.map(() => 0);
  entries.forEach((entry, i) => Object.defineProperty(entry, 'distance', { get() { reads[i]++; return distances[i]; } }));
  for (const annual of [false, true]) {
    reads.fill(0);
    const report = annual ? yearlyReport(entries, 2026, today) : monthlyReport(entries, '2026-01', today);
    assert.deepEqual(reads, [1, 1, 1, 1]);
    assert.equal(report.distance, 1000);
    assert.equal(report.changes.distance, 700);
    assert.equal(report.longestWorkout.id, entries[2].id);
    assert.equal(report.averageSegment, null);
    assert.deepEqual(report.styles, [{ style: 'unknown', distance: 1000 }]);
    if (annual) assert.deepEqual(report.months[0], { key: '2026-01', count: 3, distance: 1000, future: false });
  }
});

test('monthly details count every execution, merge techniques only for style totals, and use strict month boundaries', () => {
  const main = workout('2026-10-01', [block([exercise({ repeats: 2 }), exercise({ distance: 100, style: 'breaststroke' })], 4)], { status: 'PLANNED' });
  const variety = workout('2026-10-31', [block([exercise({ technique: 'В ластах' }), exercise({ distance: 200, style: 'backstroke' }), exercise({ distance: 400, style: 'medley' })])]);
  const legacy = workout('2026-10-02', [], { distance: 300, style: 'butterfly' });
  const selected = [main, variety, legacy, workout('2026-10-03')];
  const entries = [workout('2026-09-30', [block([exercise({ distance: 10000 })], 20)]), ...selected,
    workout('2026-11-01', [block([exercise({ distance: 10000 })], 30)])];
  const before = structuredClone(entries), data = october(entries);
  assert.equal(data.trainingCount, 4); assert.equal(data.distance, 1750);
  assert.deepEqual(data.favorite, favoriteDistances(selected)[0]); assert.equal(data.favorite.count, 8);
  assert.equal(data.averageSegment, 97); // 1450 m / 15 executions, not only the top 3 disciplines or legacy totals.
  assert.deepEqual(data.longestWorkout, { id: main.id, date: main.date, distance: 800 });
  assert.deepEqual(data.styles, [
    { style: 'freestyle', distance: 450 }, { style: 'breaststroke', distance: 400 },
    { style: 'backstroke', distance: 200 }, { style: 'medley', distance: 400 }, { style: 'butterfly', distance: 300 },
  ]);
  assert.equal(data.styles.reduce((sum, item) => sum + item.distance, 0), data.distance);
  assert.deepEqual(workoutCardData([main], main.id, '2026-11-15').styles, styleDistances([main]));
  assert.deepEqual(entries, before);
});

test('empty/legacy records never invent executions; longest-workout ties use the latest visit', () => {
  const entries = [workout('2026-10-01', [], { distance: 600 }), workout('2026-10-20', [], { distance: 600 }), workout('2026-10-31')];
  const data = october(entries);
  assert.equal(data.averageSegment, null); assert.equal(data.favorite, null);
  assert.deepEqual(data.longestWorkout, { id: entries[1].id, date: entries[1].date, distance: 600 });
  assert.deepEqual(data.styles, [{ style: 'unknown', distance: 1200 }]);
  const empty = october([]);
  assert.equal(empty.averageSegment, null); assert.equal(empty.longestWorkout, null); assert.deepEqual(empty.styles, []);
});

test('previous calendar month crosses years and comparisons recalculate after historical edits', () => {
  const previous = workout('2026-12-31', [], { distance: 100 });
  const current = workout('2027-01-01', [], { distance: 200 });
  const report = () => monthlyReport([previous, current], '2027-01', '2027-01-31');
  assert.equal(report().changes.distance, 100);
  previous.distance = 300;
  assert.equal(report().changes.distance, -100);
  assert.equal(monthlyReport([], '1900-01', '1900-01-31').changes, null);
  assert.throws(() => monthlyReport([], '2027-02', '2027-02-27'), /завершённый месяц/);
});

test('monthly page places new details between share and records, uses shared colors and escapes technique', () => {
  resetSummaryMonth();
  const month = latestSummaryMonth(), previous = monthKey(-1, `${month}-01`);
  const html = monthSummaryPage([workout(`${previous}-01`, [], { distance: 400 }),
    workout(`${month}-01`, [block([exercise({ repeats: 2, technique: '<скольжение>' }), exercise({ distance: 100, style: 'breaststroke' })], 4)])]);
  assert.equal((html.match(/class="month-change"/g) || []).length, 4);
  assert.match(html, /\+400 м/); assert.match(html, /к прошлому месяцу/);
  assert.match(html, /Без изменений/);
  assert.ok(html.indexOf('id="share-month"') < html.indexOf('id="month-training-heading"'));
  assert.ok(html.indexOf('id="month-training-heading"') < html.indexOf('id="month-records-heading"'));
  assert.match(html, /&lt;скольжение&gt;/); assert.doesNotMatch(html, /<скольжение>/);
  assert.match(html, /8 раз/);
  for (const style of ['freestyle', 'breaststroke']) assert.ok(html.includes(`width:50%;background:${STYLE_COLORS[style]}`));
  const withoutPrevious = monthSummaryPage([workout(`${month}-01`)]);
  assert.doesNotMatch(withoutPrevious, /class="month-change"|к прошлому месяцу/);
  assert.match(withoutPrevious, /Пока нет дистанций для распределения по стилям/);
});
