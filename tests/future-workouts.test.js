import test from 'node:test';
import assert from 'node:assert/strict';
import { backupJSON, personalBests, previousResult, timedResults, validateWorkout } from '../src/domain.js';
import { statisticsData } from '../src/statistics.js';
import { achievementsData, achievementHistory, savedRecordNotices } from '../src/achievements.js';
import { monthlyReport } from '../src/monthly-summary.js';
import { yearlyReport } from '../src/yearly-summary.js';
import { workoutCardData } from '../src/workout-card.js';
import { diaryDisclosure } from './diary-disclosure.js';
import { STORAGE_KEY } from '../src/storage.js';

const swim = (id, date, timeCs) => validateWorkout({
  id, date, createdAt: date + 'T10:00:00Z', title: id, comment: '',
  blocks: [{ id: 'block', title: 'Серия', rounds: 1, exercises: [{
    id: 'exercise', style: 'freestyle', distance: 50, technique: '', description: '', resultMode: 'best',
    results: [{ id: id + '-time', timeCs, round: null, repeat: null }],
  }] }],
});

test('a faster future swim cannot displace a record until its local calendar day', () => {
  const today = swim('today', '2099-06-29', 4001);
  const tomorrow = swim('tomorrow', '2099-06-30', 3999);
  const later = swim('later', '2099-07-01', 3500);
  const workouts = [later, today, tomorrow];
  const original = structuredClone(workouts);
  assert.deepEqual(personalBests(workouts, '2099-06-28'), []);
  assert.deepEqual(personalBests(workouts, today.date), timedResults([today]));
  assert.deepEqual(personalBests(workouts, tomorrow.date), timedResults([tomorrow]));
  assert.equal(previousResult(workouts, timedResults([later])[0], today.date).resultId, 'today-time');
  assert.deepEqual(workouts, original);
});

test('statistics, achievements, workout cards and both reports agree at the end of a month', () => {
  const old = swim('old', '2099-06-29', 4500);
  const today = swim('today', '2099-06-30', 4000);
  const future = swim('future', '2099-07-01', 3000);
  const entries = [future, old, today];
  const cutoff = today.date;
  for (const period of ['week', 'month', 'all']) {
    assert.equal(statisticsData(entries, period, cutoff).records[0].resultId, 'today-time');
  }
  const { standard } = achievementsData(entries, cutoff);
  assert.equal(standard[0].disciplines[0].record.resultId, 'today-time');
  const history = achievementHistory(entries, '50:freestyle', cutoff);
  assert.deepEqual(history.events.map(event => event.resultId), ['today-time', 'old-time']);
  assert.deepEqual(history.daily.map(point => point.date), [old.date, today.date]);
  assert.equal(savedRecordNotices([old, future], entries, today.id, cutoff)[0].improvementCs, 500);
  assert.equal(workoutCardData(entries, today.id, cutoff).results[0].improvementCs, 500);
  for (const report of [monthlyReport(entries, '2099-06', cutoff), yearlyReport(entries, 2099, cutoff)]) {
    assert.equal(report.trainingCount, 2);
    assert.equal(report.distance, 100);
    assert.equal(report.newRecords, 2);
    assert.equal(report.records[0].resultId, 'today-time');
  }
});

test('dashboard and diary keep future entries visible only in the calendar and diary, without badges', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2099, 5, 29, 0, 5).getTime() });
  const future = swim('future', '2099-06-30', 3500);
  const current = swim('today', '2099-06-29', 4000);
  const entries = [future, swim('third', '2099-06-27', 5000), current, swim('second', '2099-06-28', 4500)];
  assert.deepEqual(personalBests(entries), timedResults([current]));

  // Exercise the actual HTML renderers with a read-only diary and no browser.
  const images = [], visible = [];
  const app = {
    querySelector(selector) {
      assert.equal(selector, '.journal-rhythm');
      return { append: image => visible.push(image.src) };
    },
  };
  const modalRoot = { querySelector: () => null };
  let onToggle;
  const document = {
    querySelector: selector => selector === '#modal-root' ? modalRoot : app, body: { append() {} },
    addEventListener(type, listener, capture) {
      if (type === 'toggle') {
        assert.equal(capture, true, 'The native toggle event does not bubble');
        onToggle = listener;
      }
    },
    createElement(tag) {
      const element = { setAttribute() {}, addEventListener() {} };
      if (tag === 'img') images.push(element);
      return element;
    },
  };
  const location = { hash: '#dashboard' };
  let raw = backupJSON(entries);
  const localStorage = { getItem: key => key === STORAGE_KEY ? raw : null };
  for (const [key, value] of Object.entries({ document, location, localStorage, indexedDB: { async databases() { return []; } }, window: { addEventListener() {} } })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (original) Object.defineProperty(globalThis, key, original); else delete globalThis[key]; });
  }
  t.mock.method(globalThis, 'setInterval', () => 0);
  await import('../src/app.js?future-dashboard');
  const pair = ['/src/rhythm-today.webp', '/src/rhythm-due.webp'];
  assert.deepEqual(images.map(image => image.src), pair);
  assert.deepEqual(visible, [pair[0]]);
  const recent = app.innerHTML.split('class="journal-recent"')[1];
  assert.deepEqual([...recent.matchAll(/data-action="detail" data-id="([^"]+)"/g)].map(match => match[1]),
    ['today', 'second', 'third']);
  assert.match(app.innerHTML, /class="day has-workout [^"]*future" data-action="day" data-date="2099-06-30"/);

  location.hash = '#diary';
  await import('../src/app.js?future-diary');
  assert.equal(images.length, 2);
  const rows = app.innerHTML.split('class="diary-entry"').slice(1);
  assert.match(rows[0], /data-id="future"/);
  assert.doesNotMatch(rows[0], /0:35\.00/);
  assert.doesNotMatch(rows[0], /record-marker/);
  const futureExercises = diaryDisclosure(rows[0], onToggle).toggle(true);
  assert.match(futureExercises, /0:35\.00/);
  assert.doesNotMatch(futureExercises, /record-marker/);
  assert.match(rows[1], /data-id="today"/);
  assert.equal(rows[1].match(/record-marker/g).length, 1);
  assert.equal(diaryDisclosure(rows[1], onToggle).toggle(true).match(/record-marker/g).length, 1);

  raw = backupJSON([future]);
  images.length = visible.length = 0;
  location.hash = '#dashboard';
  await import('../src/app.js?future-only');
  assert.deepEqual(images.map(image => image.src), pair);
  assert.deepEqual(visible, []);
  assert.doesNotMatch(app.innerHTML, /class="recent-list"/);
  assert.match(app.innerHTML, /Здесь начинается ваша история/);

  images.length = 0;
  raw = backupJSON([swim('first', '2099-06-21', 5000), swim('last', '2099-06-23', 4500)]);
  await import('../src/app.js?overdue-dashboard');
  assert.deepEqual(images.map(image => image.src), pair);
  assert.deepEqual(visible, [pair[1]]);
});
