import test from 'node:test';
import assert from 'node:assert/strict';
import { yearlyReport } from '../src/yearly-summary.js';
import { yearSummaryPage } from '../src/yearly-page.js';
import { selectDistanceFact } from '../src/distance-facts.js';
import { monthlyReport } from '../src/monthly-summary.js';

const today = '2026-06-15';
const visit = (date, distance = null) => ({ id: date, date, createdAt: date + 'T10:00:00Z', blocks: [], distance, style: '' });
const swim = (distance, repeats = 1, technique = '', times = []) => ({
  id: distance + technique, distance, repeats, technique, style: 'freestyle',
  results: times.map((timeCs, i) => ({ id: String(i), round: 1, repeat: i + 1, timeCs })),
});
const workout = (date, exercises, rounds = 1) => ({ ...visit(date), blocks: [{ id: date, rounds, exercises }] });

test('annual totals use local calendar boundaries, full prior year, and distinct empty and future months', () => {
  const entries = [visit('2025-12-31', 900), visit('2026-01-01', 525), visit('2026-01-03', 75),
    visit('2026-02-12'), visit(today, 300), visit('2026-06-16', 2500), visit('2026-12-31', 3000)];
  const report = yearlyReport(entries, 2026, today);
  assert.equal(report.trainingCount, 4);
  assert.equal(report.distance, 900);
  assert.equal(report.averageDistance, 225);
  assert.equal(report.averageSegment, null);
  assert.deepEqual(report.changes, { trainingCount: 3, distance: 0, averageDistance: -675, newRecords: 0 });
  assert.deepEqual(report.months.map(m => m.distance), [600, 0, 0, 0, 0, 300, null, null, null, null, null, null]);
  assert.equal(report.months[1].count, 1);
  assert.equal(report.months[2].count, 0);
  assert.equal(report.months[5].future, false);
  assert.equal(report.months[6].future, true);
  assert.throws(() => yearlyReport(entries, 2027, today));
});

test('one active month matches the monthly report for repetitions, techniques, styles and longest workout', () => {
  const entries = [workout('2024-02-29', [swim(50, 2, 'В ластах'), swim(50), { ...swim(100), style: 'backstroke' }], 4),
    workout('2024-02-02', [swim(50, 2, ' в  ластах ')])];
  const original = structuredClone(entries);
  const report = yearlyReport(entries, 2024, today);
  const monthly = monthlyReport(entries, '2024-02', today);
  for (const key of ['favorite', 'styles', 'averageDistance', 'averageSegment', 'longestWorkout', 'distance']) {
    assert.deepEqual(report[key], monthly[key]);
  }
  assert.equal(report.favorite.count, 10);
  assert.equal(report.averageSegment, 61);
  assert.equal(report.longestWorkout.distance, 1000);
  assert.equal(report.longestWorkout.date, '2024-02-29');
  assert.equal(report.changes, null);
  assert.equal(report.months.some(m => m.future), false);
  assert.deepEqual(entries, original);
});

test('records use the whole history, count only strict improvements, and group each discipline once', () => {
  const entries = [
    workout('2026-04-21', [swim(50, 1, '', [3801])]),
    workout('2024-03-04', [swim(50, 1, '', [4000])]),
    workout('2025-10-21', [swim(50, 1, '', [4200]), swim(100, 1, '', [8900])]),
    workout('2026-01-04', [swim(50, 4, '', [4100, 3900, 3900, 3850]), swim(50, 2, 'в ластах', [3500, 3300])]),
    workout('2026-06-16', [swim(50, 1, '', [3000])]),
  ];
  const report = yearlyReport(entries, 2026, today);
  assert.equal(report.newRecords, 5);
  assert.equal(report.changes.newRecords, 4);
  assert.equal(report.records.length, 2);
  const regular = report.records.find(record => !record.technique);
  assert.equal(regular.eventCount, 3);
  assert.equal(regular.timeCs, 3801);
  assert.equal(regular.improvementCs, 199);
  const fins = report.records.find(record => record.technique);
  assert.equal(fins.eventCount, 2);
  assert.equal(fins.improvementCs, null);
});

test('annual page defaults to the current year, preserves fractional pool lengths and handles an empty year', () => {
  const entries = [visit('2026-01-01', 75)];
  const html = yearSummaryPage(entries, null, today);
  assert.match(html, /value="2026" selected/);
  assert.match(html, /0,075 км/);
  assert.match(html, /1,5<\/strong> длины 50-метрового бассейна/);
  assert.equal((html.match(/class="year-track"/g) ?? []).length, 12);
  assert.equal((html.match(/<li class="year-high"/g) ?? []).length, 1);
  const empty = yearSummaryPage(entries, 2025, today);
  assert.match(empty, /пока нет записанных тренировок/);
  assert.doesNotMatch(empty, /year-journey/);
  assert.doesNotMatch(empty, /year-high|year-ahead|month-change|NaN|Infinity|undefined|Скачать PNG/);
});

test('distance facts distinguish a near, exact, longer, half and double distance', () => {
  const text = meters => selectDistanceFact(meters, 2026).text;
  assert.match(text(42000), /почти марафонская дистанция/);
  assert.match(text(42195), /ровно марафонская дистанция/);
  assert.match(text(42500), /больше, чем марафонская дистанция/);
  assert.match(text(37000), /половина длины Невы/);
  assert.match(text(84390), /дважды пробежать марафон/);
});

test('distance facts stay stable for the same year and handle small or missing totals', () => {
  assert.equal(selectDistanceFact(0, 2026), null);
  assert.equal(selectDistanceFact(75, 2026).lengths, 1.5);
  const fact = selectDistanceFact(81000, 2026);
  assert.match(fact.text, /Панамского канала|Берингова пролива/);
  selectDistanceFact(81000, 2025);
  assert.deepEqual(selectDistanceFact(81000, 2026), fact);
});
