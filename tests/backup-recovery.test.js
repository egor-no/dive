import test from 'node:test';
import assert from 'node:assert/strict';
import { Session } from 'node:inspector/promises';
import { backupJSON, parseBackup, validateWorkout } from '../src/domain.js';
import { checkBackupSize, MAX_BACKUP_MIB, MIGRATION_KEY, readWorkouts, STORAGE_KEY } from '../src/storage.js';
import { diaryDisclosure } from './diary-disclosure.js';
import { isolatedSnapshots } from './isolated-snapshots.js';

const damaged = '  {"version":4,"workouts":[{"title":"Заплыв"\n';
const workout = { id: 'swim', date: '2020-01-01', createdAt: '2020-01-01T10:00:00Z',
  title: '', status: 'COMPLETED', blocks: [], comment: '', distance: 500, durationCs: null, style: '' };
const valid = backupJSON([workout]);
const emptyCopy = () => new Blob([backupJSON([])]);

// Exercise the actual settings, import and download handlers with an in-memory diary.
async function openSettings(t, initial, { webLocks = true, searchTimers = false, marker = null, factory = isolatedSnapshots() } = {}) {
  const downloads = [], writes = [];
  let locked = false;
  const storage = {
    raw: initial,
    getItem(key) {
      if (key === MIGRATION_KEY) return marker;
      assert.equal(key, STORAGE_KEY);
      if (this.raw instanceof Error) throw this.raw;
      return this.raw;
    },
    setItem(key, value) {
      assert.equal(key, STORAGE_KEY);
      assert.ok(locked, 'Writes must hold the exclusive diary lock');
      writes.push(value);
      this.raw = value;
    },
  };
  const elements = new Map();
  function select(selector) {
    if (!elements.has(selector)) elements.set(selector, { ...node(), ownerDocument: document });
    const element = elements.get(selector);
    if (selector === '[data-backup-controls]') {
      const match = select('#modal-root').innerHTML.match(/data-backup-controls="(\w+)"/);
      if (!match) return null;
      element.dataset = { backupControls: match[1] };
    }
    if (selector === '#empty-import-warning' && !select('#modal-root').innerHTML.includes('id="empty-import-warning"')) return null;
    return element;
  }
  function node() {
    return {
      listeners: {}, addEventListener(type, listener) { this.listeners[type] = listener; },
      removeEventListener(type, listener) { if (this.listeners[type] === listener) delete this.listeners[type]; },
      classList: { add() {}, remove() {} }, append(child) { this.lastElementChild = child; }, remove() {}, setAttribute() {}, replaceChildren() {},
      dataset: {}, children: [], validity: {}, value: '', isConnected: true, focus() {}, insertAdjacentHTML() {},
      showModal() {
        // A new dialog replaces the previous confirmation button in the browser.
        const button = select('#modal-root').innerHTML.match(/id="confirm-import"[^>]*>/);
        if (button) select('#confirm-import').disabled = button[0].includes('disabled');
      }, close() {}, querySelector: select, querySelectorAll: () => [],
      click() { downloads.push({ name: this.download, blob: this.href }); },
    };
  }
  const document = { ...node(), body: node(), createElement: node };
  const window = { ...node(), cancelAnimationFrame() {}, dispatchEvent(event) { this.listeners[event.type]?.(event); } };
  document.defaultView = window;
  const navigator = webLocks ? { locks: { async request(key, options, task) {
    assert.equal(key, STORAGE_KEY);
    assert.equal(options.mode, 'exclusive');
    locked = true;
    try { return await task(); } finally { locked = false; }
  } } } : {};
  const globals = { document, window, navigator, location: { hash: '#diary' }, localStorage: storage, indexedDB: factory };
  if (marker) globals.BroadcastChannel = class { close() {} };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => { if (original) Object.defineProperty(globalThis, key, original); else delete globalThis[key]; });
  }
  t.mock.method(globalThis, 'setInterval', () => 0);
  if (searchTimers) t.mock.timers.enable({ apis: ['setTimeout'] });
  else t.mock.method(globalThis, 'setTimeout', () => 0);
  t.mock.method(URL, 'createObjectURL', blob => blob);
  await import(`../src/app.js?backup=${encodeURIComponent(t.name)}`);
  const click = (action, id, exerciseId) => document.listeners.click({
    preventDefault() {}, stopPropagation() {}, target: { closest: () => ({ dataset: { action, id, exerciseId } }) },
  });
  click('settings');
  return {
    downloads, writes, storage, click, select, html: () => select('#modal-root').innerHTML,
    preview: (file = new Blob([valid])) => select('#import-file').listeners.change({ target: { files: [file] } }),
    history: file => select('#history-file').listeners.change({ target: { files: [file] } }),
    consent(checked) {
      const checkbox = select('#confirm-empty-import');
      checkbox.checked = checked;
      checkbox.listeners.change();
    },
    confirm: () => select('#confirm-import').listeners.click(),
    async changeStorage(raw) {
      storage.raw = raw;
      await window.listeners.storage({ key: STORAGE_KEY });
      return select('[data-backup-controls]')?.innerHTML;
    },
  };
}

test('diary search updates only the results, preserves the selection and combines with the month filter', async t => {
  const ui = await openSettings(t, backupJSON([
    { ...workout, title: 'Утро' },
    { ...workout, id: 'second', date: '2020-01-02', title: 'Вечер' },
    { ...workout, id: 'third', date: '2020-02-01', comment: 'Раннее утро' },
  ]), { searchTimers: true });
  ui.click('close-modal');
  const app = ui.select('#app');
  assert.match(app.innerHTML, /id="diary-results"/);
  Object.defineProperty(app, 'innerHTML', { writable: false }); // Any full render must fail.
  const updates = [];
  Object.defineProperty(ui.select('#diary-results'), 'innerHTML', { set(html) { updates.push(html); } });
  const input = ui.select('#diary-search');
  const month = ui.select('#diary-month');
  input.id = 'diary-search';
  month.id = 'diary-month';
  input.focus = () => assert.fail('The search field should not need refocusing');
  const search = value => {
    input.value = value;
    document.listeners.input({ target: input });
  };
  const ids = () => diaryIds(updates.at(-1));

  search('У');
  t.mock.timers.tick(100);
  input.selectionStart = 1;
  input.selectionEnd = 3;
  search('УТРО');
  t.mock.timers.tick(100);
  assert.equal(updates.length, 0);
  t.mock.timers.tick(150);
  assert.equal(updates.length, 1);
  assert.deepEqual([input.selectionStart, input.selectionEnd], [1, 3]);
  assert.deepEqual(ids(), ['third', 'swim']);
  assert.match(updates.at(-1), /class="diary-count">2 записи/);
  assert.equal(updates.at(-1).match(/class="diary-group"/g).length, 2);

  month.value = '2020-01';
  document.listeners.change({ target: month });
  assert.deepEqual(ids(), ['swim']);
  search('нет совпадений');
  search('');
  assert.deepEqual(ids(), ['second', 'swim']);
  t.mock.timers.tick(300);
  assert.equal(updates.length, 3);
  search('нет совпадений');
  t.mock.timers.tick(300);
  assert.deepEqual(ids(), []);
  assert.match(updates.at(-1), /class="diary-count">0 записей/);
  assert.match(updates.at(-1), /Таких записей пока нет/);
  assert.match(updates.at(-1), /data-action="reset-filters"/);
  ui.click('reset-filters');
  assert.equal(input.value, '');
  assert.equal(month.value, '');
  assert.deepEqual(ids(), ['third', 'second', 'swim']);
});

test('diary search cancels pending updates on navigation and keeps the query on return', async t => {
  const ui = await openSettings(t, valid, { searchTimers: true });
  window.scrollTo = () => {};
  document.listeners.input({ target: { id: 'diary-search', value: 'нет совпадений' } });
  location.hash = '#dashboard';
  window.listeners.hashchange();
  assert.doesNotMatch(ui.select('#app').innerHTML, /id="diary-results"/);
  Object.defineProperty(ui.select('#diary-results'), 'innerHTML', { writable: false });
  t.mock.timers.tick(300);
  location.hash = '#diary';
  window.listeners.hashchange();
  assert.match(ui.select('#app').innerHTML, /id="diary-search"[^>]*value="нет совпадений"/);
  assert.match(ui.select('#app').innerHTML, /Таких записей пока нет/);
});

async function diaryMarkerRow(t, mode, timeCs) {
  const entry = (id, date, time) => validateWorkout({ ...workout, id, date,
    blocks: [{ id: 'b', title: 'Серия', rounds: 2, exercises: [{
      id: 'e', distance: 50, repeats: 2, style: 'freestyle', technique: '', description: '',
      plannedTimeCs: 3200, resultMode: mode, results: time === null ? [] : [{
        id: 'r', timeCs: time, round: mode === 'each' ? 2 : null, repeat: mode === 'each' ? 2 : null,
      }],
    }] }],
  });
  const ui = await openSettings(t, backupJSON([entry('prior', '2020-01-01', 4000), entry('target', '2020-01-02', timeCs)]));
  const row = ui.select('#app').innerHTML.split('class="diary-entry"').find(html => html.includes('data-id="target"'));
  assert.ok(row);
  return row;
}

test('diary marker: a personal best shows only the trophy', async t => {
  const row = await diaryMarkerRow(t, 'best', 3999);
  assert.match(row, /class="record-marker" aria-label="Личный рекорд"/);
  assert.doesNotMatch(row, /time-marker|Есть замеры времени/);
});

for (const mode of ['best', 'each']) {
  test('diary marker: a saved time without a record shows only the stopwatch in ' + mode, async t => {
    const row = await diaryMarkerRow(t, mode, 4100);
    assert.match(row, /class="workout-title-icons"><span class="time-marker"[^>]*title="Есть замеры времени"[^>]*><svg/);
    assert.doesNotMatch(row, /record-marker|Личный рекорд/);
  });
}

test('diary marker: planned time alone shows neither icon', async t => {
  const row = await diaryMarkerRow(t, 'each', null);
  assert.doesNotMatch(row, /record-marker|time-marker|workout-title-icons/);
});

test('diary renders exercises on first opening only and searches unrendered exercises', async t => {
  const source = validateWorkout({ ...workout, blocks: [{ id: 'b', title: 'Разминка', rounds: 1,
    exercises: [{ id: 'e', distance: 50, repeats: 2, style: 'freestyle', technique: 'В ластах',
      description: 'Ровный темп', resultMode: 'each', results: [
        { id: 'r1', round: 1, repeat: 1, timeCs: 4100 },
        { id: 'r2', round: 1, repeat: 2, timeCs: 3900 },
      ] }] }] });
  const ui = await openSettings(t, backupJSON([source, { ...workout, id: 'other' }]), { searchTimers: true });
  ui.click('close-modal');
  const page = ui.select('#app').innerHTML;
  assert.equal(page.match(/class="exercise-disclosure"/g).length, 1);
  assert.doesNotMatch(page, /diary-exercise|quick-results|Разминка|Ровный темп|В ластах|0:39\.00|repetition-summary/);
  document.listeners.input({ target: { id: 'diary-search', value: 'ЛАСТАХ' } });
  t.mock.timers.tick(300);
  const filtered = ui.select('#diary-results').innerHTML;
  assert.match(filtered, /class="diary-count">1 запись/);
  assert.doesNotMatch(filtered, /data-id="other"|diary-exercise|repetition-summary/);
  const details = diaryDisclosure(filtered, document.listeners.toggle);
  assert.equal(details.toggle(false), '');
  const opened = details.toggle(true);
  assert.match(opened, /Разминка/);
  assert.match(opened, /data-action="quick-results" data-id="swim" data-exercise-id="e"/);
  assert.match(opened, /В ластах/);
  assert.match(opened, /Ровный темп/);
  assert.match(opened, /2 из 2 результатов/);
  assert.match(opened, /record-marker/);
  assert.match(opened, /repetition-summary/);
  assert.match(opened, /0:39\.00/);
  assert.match(opened, /0:41\.00/);
  details.toggle(false);
  assert.equal(details.toggle(true), opened);
});

async function profileDiary(t) {
  // Count calls to the real ES module function. Each snapshot resets the counters.
  const session = new Session();
  session.connect();
  t.after(() => session.disconnect());
  await session.post('Profiler.enable');
  await session.post('Profiler.startPreciseCoverage', { callCount: true });
  function calls(result, file, name) {
    const url = new URL('../src/' + file, import.meta.url).href;
    const script = result.find(script => script.url.split('?')[0] === url);
    return script?.functions.find(fn => fn.functionName === name)?.ranges[0].count ?? 0;
  }
  return { session, calls };
}

test('workout details collect history once for 1024 results and skip it without times', async t => {
  const results = Array.from({ length: 1024 }, (_, i) => ({ id: 'r' + i, round: 1, repeat: i + 1, timeCs: 4000 + i }));
  const target = validateWorkout({ ...workout, id: 'timed', blocks: [{ id: 'b', title: 'Блок', rounds: 1, exercises: [{
    id: 'e', distance: 50, style: 'freestyle', technique: '', description: '', repeats: 1024,
    resultMode: 'each', results: results.reverse(),
  }] }] });
  const untimed = structuredClone(target);
  untimed.id = 'untimed';
  untimed.blocks[0].exercises[0].results = [];
  const { session, calls } = await profileDiary(t);
  const ui = await openSettings(t, backupJSON([target, untimed]));
  await session.post('Profiler.takePreciseCoverage');
  await ui.click('detail', target.id);
  const { result } = await session.post('Profiler.takePreciseCoverage');
  assert.equal(calls(result, 'domain.js', 'timedResults'), 1);
  assert.equal(calls(result, 'domain.js', 'collectRecords'), 1);
  assert.equal(calls(result, 'domain.js', 'previousResult'), 0);
  assert.equal((ui.html().match(/Предыдущий:/g) ?? []).length, 1023);
  assert.match(ui.html(), /Повтор 2 · 0:40\.01<p>Дольше на 0:00\.01\. Предыдущий: 0:40\.00/);
  assert.equal((ui.html().match(/record-marker/g) ?? []).length, 1);
  await ui.click('detail', untimed.id);
  const empty = await session.post('Profiler.takePreciseCoverage');
  assert.equal(calls(empty.result, 'domain.js', 'timedResults'), 0);
  assert.doesNotMatch(ui.html(), /Предыдущий:|record-marker/);
});

// 25 March entries followed by 20 February entries. The record is on the second page.
function pagedWorkouts() {
  return Array.from({ length: 45 }, (_, i) => validateWorkout({
    ...workout, id: 'swim-' + i, date: new Date(Date.UTC(2020, 2, 25 - i)).toISOString().slice(0, 10),
    title: i < 20 ? 'Разминка' : 'Спринт',
    blocks: [{ id: 'b', title: 'Серия', rounds: 1, exercises: [{
      id: 'e', distance: 100, style: 'freestyle', technique: '', description: '', resultMode: 'best',
      results: [{ id: 'r', round: null, repeat: null, timeCs: i === 39 ? 3900 : 4500 + i }],
    }] }],
  }));
}

function diaryIds(html) {
  return [...html.matchAll(/class="workout-row\b[^"]*" data-action="detail" data-id="([^"]+)"/g)].map(m => m[1]);
}

test('diary pagination appends only new rows, continues months and reuses personal bests', async t => {
  const entries = pagedWorkouts();
  const { session, calls } = await profileDiary(t);
  const ui = await openSettings(t, backupJSON([...entries].reverse()));
  ui.click('close-modal');
  const app = ui.select('#app');
  const first = app.innerHTML;
  assert.match(first, /class="diary-count">45 записей/);
  assert.match(first, /id="diary-more">Показать ещё/);
  assert.match(first, /2\s?500 м<\/span>/);
  assert.doesNotMatch(first, /record-marker|id="diary-list-2020-02"/);
  assert.deepEqual(diaryIds(first), entries.slice(0, 20).map(w => w.id));
  Object.defineProperty(app, 'innerHTML', { writable: false });
  Object.defineProperty(ui.select('#diary-results'), 'innerHTML', { writable: false });
  const button = ui.select('#diary-more');
  const added = [];
  for (const [element, position] of [[ui.select('#diary-list-2020-03'), 'beforeend'],
    [button, 'beforebegin'], [ui.select('#diary-list-2020-02'), 'beforeend']]) {
    element.insertAdjacentHTML = (where, html) => {
      assert.equal(where, position);
      added.push(html);
    };
  }
  const removed = t.mock.method(button, 'remove');
  const { result: initial } = await session.post('Profiler.takePreciseCoverage');
  assert.equal(calls(initial, 'domain.js', 'personalBests'), 1);
  assert.equal(calls(initial, 'app.js', 'workoutRow'), 20);
  button.listeners.click();
  const { result: more } = await session.post('Profiler.takePreciseCoverage');
  assert.equal(calls(more, 'app.js', 'workoutRow'), 20);
  assert.equal(calls(more, 'domain.js', 'personalBests'), 0);
  assert.equal(calls(more, 'app.js', 'exerciseList'), 0);
  assert.equal(removed.mock.callCount(), 0);
  assert.equal(diaryIds(added[0]).length, 5);
  assert.equal(diaryIds(added[1]).length, 15);
  assert.match(added[1], /id="diary-list-2020-02"/);
  const record = added[1].split('class="diary-entry"').at(-1);
  assert.match(record, /record-marker/);
  assert.match(diaryDisclosure(record, document.listeners.toggle).toggle(true), /record-marker/);
  button.listeners.click();
  const { result: last } = await session.post('Profiler.takePreciseCoverage');
  assert.equal(calls(last, 'app.js', 'workoutRow'), 5);
  assert.equal(calls(last, 'domain.js', 'personalBests'), 0);
  assert.equal(removed.mock.callCount(), 1);
  const all = first + added.join('');
  assert.equal(all.match(/class="diary-group"/g).length, 2);
  assert.deepEqual(diaryIds(all), entries.map(w => w.id));
});

test('diary pagination filters the full history and resets on search, clear and month changes', async t => {
  const entries = pagedWorkouts();
  const ui = await openSettings(t, backupJSON(entries), { searchTimers: true });
  ui.click('close-modal');
  const more = () => ui.select('#diary-more').listeners.click();
  const results = () => ui.select('#diary-results').innerHTML;
  const search = value => document.listeners.input({ target: { id: 'diary-search', value } });
  const month = value => document.listeners.change({ target: { id: 'diary-month', value } });
  more();
  search('СПРИНТ');
  t.mock.timers.tick(200);
  assert.match(results(), /class="diary-count">25 записей/);
  assert.deepEqual(diaryIds(results()), entries.slice(20, 40).map(w => w.id));
  assert.match(results(), /id="diary-more"/);
  search('Спринт');
  more(); // A click on the previous results during the search debounce must not raise the new limit.
  t.mock.timers.tick(200);
  assert.deepEqual(diaryIds(results()), entries.slice(20, 40).map(w => w.id));
  more();
  search('');
  assert.deepEqual(diaryIds(results()), entries.slice(0, 20).map(w => w.id));
  more();
  month('2020-03');
  assert.match(results(), /class="diary-count">25 записей/);
  assert.equal(diaryIds(results()).length, 20);
  assert.match(results(), /id="diary-more"/);
  month('2020-02');
  assert.deepEqual(diaryIds(results()), entries.slice(25).map(w => w.id));
  assert.doesNotMatch(results(), /id="diary-more"/);
  search('Разминка');
  t.mock.timers.tick(200);
  assert.match(results(), /Таких записей пока нет/);
  ui.click('reset-filters');
  assert.equal(diaryIds(results()).length, 20);
  assert.match(results(), /class="diary-count">45 записей/);
});

test('diary pagination reopens a quick edit even if another tab moves it past the visible limit', async t => {
  const entries = pagedWorkouts();
  const ui = await openSettings(t, backupJSON(entries));
  ui.click('close-modal');
  ui.select('#diary-more').listeners.click();
  ui.click('quick-results', 'swim-39', 'e');
  ui.select('.inline-results').listeners.input({ target: { name: 'result-time', value: '51.00' } });
  ui.storage.raw = backupJSON([{ ...workout, id: 'new', date: '2020-04-01' }, ...entries]);
  await ui.select('#quick-results-form').listeners.submit({ preventDefault() {} });
  const page = ui.select('#app').innerHTML;
  assert.equal(diaryIds(page)[40], 'swim-39');
  assert.equal(ui.select('details.exercise-disclosure[data-id="swim-39"]').open, true);
  const saved = page.split('class="diary-entry"')[41];
  assert.match(diaryDisclosure(saved, document.listeners.toggle).toggle(true), /0:51\.00/);
  assert.doesNotMatch(saved, /record-marker/);
});

test('diary calculates personal bests once per render and refreshes badges after filtering, storage changes and import', async t => {
  const entries = Array.from({ length: 10 }, (_, i) => validateWorkout({
    ...workout, id: 'swim-' + i, date: i < 5 ? '2020-01-01' : '2020-02-01',
    blocks: [{ id: 'b', title: 'Серия', rounds: 1, exercises: [{
      id: 'e', distance: 50, style: 'freestyle', technique: '', description: '', resultMode: 'best',
      results: [{ id: 'r', round: null, repeat: null, timeCs: 5000 - i }],
    }] }],
  }));
  const { session, calls } = await profileDiary(t);
  const ui = await openSettings(t, backupJSON(entries), { searchTimers: true });
  async function checkRender(rowCount, winner, root) {
    const { result } = await session.post('Profiler.takePreciseCoverage');
    assert.equal(calls(result, 'domain.js', 'personalBests'), 1);
    assert.equal(calls(result, 'app.js', 'exerciseList'), 0);
    if (root === '#diary-results') {
      assert.equal(calls(result, 'domain.js', 'summary'), 0);
    }
    checkBadges(rowCount, winner, root);
    const { result: openings } = await session.post('Profiler.takePreciseCoverage');
    assert.equal(calls(openings, 'app.js', 'exerciseList'), rowCount);
    assert.equal(calls(openings, 'domain.js', 'personalBests'), 0);
  }
  function checkBadges(rowCount, winner, root = '#app') {
    const rows = ui.select(root).innerHTML.split('class="diary-entry"').slice(1);
    assert.equal(rows.length, rowCount);
    for (const row of rows) {
      const id = row.match(/data-action="detail" data-id="([^"]+)"/)[1];
      assert.equal((row.match(/record-marker/g) ?? []).length, id === winner ? 1 : 0, id);
      const details = diaryDisclosure(row, document.listeners.toggle);
      assert.equal(details.dataset.id, id);
      const exercises = details.toggle(true);
      assert.equal((exercises.match(/record-marker/g) ?? []).length, id === winner ? 1 : 0, id);
      details.toggle(false);
      assert.equal(details.toggle(true), exercises);
    }
    if (winner) assert.ok(rows.some(row => row.includes(`data-id="${winner}"`)));
  }
  await checkRender(10, 'swim-9');
  document.listeners.input({ target: { id: 'diary-search', value: '5' } });
  document.listeners.input({ target: { id: 'diary-search', value: '50' } });
  t.mock.timers.tick(300);
  await checkRender(10, 'swim-9', '#diary-results');
  document.listeners.change({ target: { id: 'diary-month', value: '2020-01' } });
  await checkRender(5, null, '#diary-results'); // The actual record is outside the filter.
  const edited = structuredClone(entries);
  edited[0].blocks[0].exercises[0].results[0].timeCs = 4000;
  await ui.changeStorage(backupJSON(edited));
  await checkRender(5, 'swim-0');
  await ui.preview(new Blob([backupJSON(entries)]));
  await ui.confirm();
  await checkRender(10, 'swim-9');

  // Explicit saves also compare records for notifications, independently of rendering.
  await session.post('Profiler.stopPreciseCoverage');
  ui.click('quick-results', 'swim-9', 'e');
  ui.select('.inline-results').listeners.input({ target: { name: 'result-time', value: '51.00' } });
  await ui.select('#quick-results-form').listeners.submit({ preventDefault() {} });
  checkBadges(10, 'swim-8');
  assert.equal(ui.select('details.exercise-disclosure[data-id="swim-9"]').open, true);
  const saved = ui.select('#app').innerHTML.split('class="diary-entry"').find(row => row.includes('data-id="swim-9"'));
  assert.match(diaryDisclosure(saved, document.listeners.toggle).toggle(true), /0:51\.00/);
  ui.click('detail', 'swim-8');
  assert.equal(ui.html().match(/record-marker/g)?.length, 1);
  ui.select('[data-action="delete"]').listeners.click();
  await ui.select('#confirm-delete').listeners.click();
  checkBadges(9, 'swim-7');
  await ui.changeStorage(backupJSON([...readWorkouts(ui.storage), entries[8]]));
  checkBadges(10, 'swim-8');
});

test('create, edit and delete through the app preserve a concurrent addition on disk', async t => {
  const ui = await openSettings(t, null);
  ui.click('add');
  ui.select('#create-empty').listeners.click();
  ui.select('[name="date"]').value = workout.date;
  ui.select('[name="distance"]').value = '850';
  ui.select('[name="title"]').value = 'Разминка';
  ui.storage.raw = valid; // Another tab saved before the first storage event arrived.
  await ui.select('#workout-form').listeners.submit({ preventDefault() {} });
  assert.equal(ui.html(), '');
  const [other, created] = readWorkouts(ui.storage);
  assert.deepEqual(other, workout);
  assert.notEqual(created.id, workout.id);
  assert.equal(created.distance, 850);
  assert.equal(created.title, 'Разминка');

  ui.click('edit', created.id);
  ui.select('[name="distance"]').value = '925';
  ui.select('[name="comment"]').value = 'Спокойный темп';
  await ui.select('#workout-form').listeners.submit({ preventDefault() {} });
  assert.equal(ui.html(), '');
  assert.deepEqual(readWorkouts(ui.storage), [workout, { ...created, distance: 925, comment: 'Спокойный темп' }]);

  ui.click('detail', created.id);
  ui.select('[data-action="delete"]').listeners.click();
  assert.equal(ui.writes.length, 2);
  await ui.select('#confirm-delete').listeners.click();
  assert.equal(ui.writes.length, 3);
  assert.deepEqual(readWorkouts(ui.storage), [workout]);
});

test('trash in settings restores a workout and requires confirmation for permanent removal and clearing', async t => {
  const ui = await openSettings(t, valid);
  assert.match(ui.html(), /data-action="trash"/);
  const remove = async () => {
    await ui.click('detail', workout.id);
    ui.select('[data-action="delete"]').listeners.click();
    assert.match(ui.html(), /30 дней/);
    await ui.select('#confirm-delete').listeners.click();
    await ui.click('trash');
  };
  const list = ui.select('#trash-list');
  const action = key => list.listeners.click({ target: { closest: () => ({
    dataset: { [key]: list.innerHTML.match(/data-restore="([^"]+)"/)[1] },
  }) } });
  await remove();
  assert.match(list.innerHTML, /500 м/);
  await action('restore');
  assert.deepEqual(readWorkouts(ui.storage), [workout]);
  assert.match(list.innerHTML, /Корзина пуста/);
  await remove();
  await action('purge');
  assert.equal(ui.select('#modal-title').textContent, 'Удалить тренировку навсегда?');
  await ui.click('trash'); // Cancel.
  assert.match(list.innerHTML, /data-restore/);
  await action('purge');
  await ui.select('#confirm-purge').listeners.click();
  assert.match(list.innerHTML, /Корзина пуста/);
  await ui.changeStorage(valid);
  await remove();
  ui.select('#clear-trash').listeners.click();
  assert.equal(ui.select('#modal-title').textContent, 'Очистить корзину?');
  await ui.click('trash');
  assert.match(list.innerHTML, /data-restore/);
  ui.select('#clear-trash').listeners.click();
  await ui.select('#confirm-purge').listeners.click();
  assert.match(list.innerHTML, /Корзина пуста/);
  assert.deepEqual(readWorkouts(ui.storage), []);
});

test('quick results survive a quota error and retry with the original IDs and exact times', async t => {
  const source = validateWorkout({ ...workout, status: 'PLANNED', blocks: [{ id: 'b', title: 'Серия', rounds: 1,
    exercises: [{ id: 'e', distance: 50, repeats: 2, style: 'freestyle', technique: '', description: '',
      resultMode: 'each', results: [{ id: 'r1', round: 1, repeat: 1, timeCs: 4100 },
        { id: 'r2', round: 1, repeat: 2, timeCs: 3900 }] }] }] });
  const ui = await openSettings(t, backupJSON([source]));
  ui.click('quick-results', source.id, 'e');
  ui.select('.inline-results').listeners.input({ target: { name: 'result-time', value: '38,07',
    dataset: { round: '1', repeat: '2' } } });
  const save = () => ui.select('#quick-results-form').listeners.submit({ preventDefault() {} });
  const originalWrite = ui.storage.setItem;
  ui.storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  await save();
  assert.match(ui.select('#quick-error').textContent, /недостаточно места/);
  assert.match(ui.html(), /quick-results-form/);
  assert.deepEqual(readWorkouts(ui.storage), [source]);
  ui.storage.setItem = originalWrite;
  await save();
  assert.equal(ui.html(), '');
  assert.equal(ui.writes.length, 1);
  const expected = structuredClone(source);
  expected.blocks[0].exercises[0].results[1].timeCs = 3807;
  assert.deepEqual(readWorkouts(ui.storage), [expected]);
});

test('overlapping diary reads refresh the open library only with the latest snapshot', async t => {
  const ui = await openSettings(t, valid);
  await ui.click('library');
  const updates = [];
  Object.defineProperty(ui.select('.favorite-library-results'), 'innerHTML', { set(html) { updates.push(html); } });
  const source = name => backupJSON([{ ...workout, blocks: [{ id: 'b', title: 'Серия', rounds: 1,
    favorite: true, favoriteName: name, exercises: [{ id: 'e', distance: 50,
      style: 'freestyle', technique: '', description: '', resultMode: 'best', results: [] }] }] }]);
  await Promise.all([ui.changeStorage(source('Старое название')), ui.changeStorage(source('Новое название'))]);
  assert.equal(updates.length, 1);
  assert.match(updates[0], /Новое название/);
  assert.doesNotMatch(updates[0], /Старое название/);
  assert.equal(ui.writes.length, 0);
});

test('an open workout card receives the updated diary and stops downloads on a read failure', async t => {
  const ui = await openSettings(t, valid);
  document.fonts = { ready: Promise.resolve() };
  const original = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  globalThis.Image = class { set src(value) { this.onload(); } };
  t.after(() => { if (original) Object.defineProperty(globalThis, 'Image', original); else delete globalThis.Image; });
  const canvas = ui.select('#workout-card-canvas');
  canvas.getContext = () => new Proxy({ measureText: text => ({ width: String(text).length * 10 }) },
    { get: (ctx, key) => ctx[key] ?? (() => {}) });
  canvas.setAttribute = (key, value) => { canvas[key] = value; };
  await ui.click('share-workout', workout.id);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(canvas['aria-label'], /500 м/);
  await ui.changeStorage(backupJSON([{ ...workout, distance: 700 }]));
  assert.match(canvas['aria-label'], /700 м/);
  assert.equal(ui.select('#download-workout').disabled, false);
  await ui.changeStorage(damaged);
  assert.equal(ui.select('#download-workout').disabled, true);
  assert.match(ui.select('.month-share-error').textContent, /Не удалось прочитать дневник/);
  assert.equal(ui.writes.length, 0);
});

test('removing a library favorite only updates its source through the protected writer', async t => {
  const source = validateWorkout({ ...workout, blocks: [{ id: 'b', title: 'Серия', rounds: 1,
    favorite: true, favoriteName: 'Избранный блок', exercises: [{ id: 'e', distance: 50,
      style: 'freestyle', technique: '', description: '', resultMode: 'best', results: [] }] }] });
  const ui = await openSettings(t, backupJSON([source]));
  ui.click('library');
  const library = document.body.lastElementChild;
  const key = ui.select('.favorite-library-results').innerHTML.match(/data-favorite-key="([^"]+)"/)[1];
  const button = { dataset: { libraryAction: 'remove' }, closest: () => ({ dataset: { favoriteKey: key } }) };
  const other = { ...workout, id: 'other' };
  ui.storage.raw = backupJSON([source, other]);
  await library.listeners.click({ target: { closest: selector => selector === '[data-library-action]' ? button : null } });
  const expected = structuredClone(source);
  delete expected.blocks[0].favorite;
  delete expected.blocks[0].favoriteName;
  assert.deepEqual(readWorkouts(ui.storage), [expected, other]);
  assert.equal(ui.writes.length, 1);
});

test('v2 import keeps the timed swim, legacy duration and result ID across a v4 backup restore', async t => {
  const ui = await openSettings(t, null);
  const legacy = { id: 'old', date: workout.date, createdAt: workout.createdAt, title: 'Интервалы', comment: '',
    distance: null, duration: 1800, style: '', exercises: [{ id: 'e1', distance: 100, style: 'freestyle',
      description: 'Спринт', timed: true, result: 108, duration: 300 }] };
  await ui.preview(new Blob([JSON.stringify({ version: 2, workouts: [legacy] })]));
  await ui.confirm();
  const [saved] = readWorkouts(ui.storage);
  assert.equal(saved.durationCs, 30000);
  assert.equal(saved.legacy.manualDurationCs, 180000);
  const exercise = saved.blocks[0].exercises[0];
  assert.equal(exercise.resultMode, 'best');
  assert.equal(exercise.results.length, 1);
  assert.equal(exercise.results[0].timeCs, 10800);
  assert.equal(exercise.results[0].round, null);
  assert.ok(exercise.results[0].id);
  ui.click('settings');
  await ui.click('export');
  await ui.changeStorage(valid);
  await ui.preview(ui.downloads[0].blob);
  await ui.confirm();
  assert.deepEqual(readWorkouts(ui.storage), [saved]);
});

test('without Web Locks the app can export but cannot import or discard an edited draft on save', async t => {
  const ui = await openSettings(t, valid, { webLocks: false });
  assert.match(ui.select('#app').innerHTML, /Без Web Locks/);
  await ui.click('export');
  assert.deepEqual(JSON.parse(await ui.downloads[0].blob.text()).workouts, [workout]);
  await ui.preview(new Blob([backupJSON([{ ...workout, distance: 900 }])]));
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /Web Locks/);
  ui.click('close-modal');
  ui.click('edit', workout.id);
  ui.select('[name="date"]').value = workout.date;
  ui.select('[name="title"]').value = 'Оставить в форме';
  await ui.select('#workout-form').listeners.submit({ preventDefault() {} });
  assert.match(ui.select('#form-error').textContent, /Web Locks/);
  assert.match(ui.html(), /workout-form/);
  assert.equal(ui.select('[name="title"]').value, 'Оставить в форме');
  assert.equal(ui.storage.raw, valid);
  assert.deepEqual(ui.writes, []);
});

test('import compares all saved dates and known distances and offers the current backup', async t => {
  const current = [{ ...workout, id: 'later', date: '2021-02-03', distance: 200 }, workout];
  const ui = await openSettings(t, backupJSON(current));
  const incoming = [
    { ...workout, id: 'future', date: '2099-05-01', distance: 100 },
    { ...workout, id: 'unknown', date: '2022-06-04', distance: null },
    { ...workout, id: 'earlier', date: '2019-03-02', distance: 350 },
  ];
  await ui.preview(new Blob([backupJSON(incoming)]));
  const html = ui.html();
  assert.match(html, /полностью заменит текущий дневник.*только тренировки из файла/);
  assert.match(html, /Текущий дневник[\s\S]*?>2<\/strong> тренировки[\s\S]*?01\.01\.2020 — 03\.02\.2021[\s\S]*?700 м/);
  assert.match(html, /Копия из файла[\s\S]*?>3<\/strong> тренировки[\s\S]*?02\.03\.2019 — 01\.05\.2099[\s\S]*?Известная дистанция[\s\S]*?450 м/);
  assert.doesNotMatch(html, /confirm-empty-import/);
  await ui.click('export');
  assert.deepEqual(JSON.parse(await ui.downloads[0].blob.text()).workouts, current);
  assert.deepEqual(ui.writes, []);
});

test('settings show a snapshot preview and restore only after confirmation', async t => {
  const ui = await openSettings(t, valid);
  assert.match(ui.html(), /data-action="snapshots"/);
  await ui.preview(new Blob([backupJSON([{ ...workout, distance: 700 }])]));
  await ui.confirm();
  await ui.click('snapshots');
  const list = ui.select('#snapshot-list').innerHTML;
  assert.match(list, /Перед импортом · 1 тренировка/);
  const id = list.match(/data-action="snapshot-preview" data-id="(\d+)"/)[1];
  await ui.click('snapshot-preview', id);
  assert.match(ui.html(), /Восстановление полностью заменит текущий дневник/);
  assert.match(ui.html(), /Выбранный снимок[\s\S]*?500 м/);
  assert.equal(readWorkouts(ui.storage)[0].distance, 700);
  await ui.confirm();
  assert.equal(ui.storage.raw, valid);
  await ui.click('snapshots');
  assert.match(ui.select('#snapshot-list').innerHTML, /Перед восстановлением/);
});

test('empty import over a populated diary needs separate consent and a final click', async t => {
  const ui = await openSettings(t, valid);
  await ui.preview(emptyCopy());
  assert.match(ui.html(), /Резервная копия пуста/);
  assert.match(ui.html(), /id="confirm-import" disabled/);
  await ui.confirm();
  assert.equal(ui.storage.raw, valid);
  ui.consent(true);
  assert.equal(ui.select('#confirm-import').disabled, false);
  ui.consent(false);
  assert.equal(ui.select('#confirm-import').disabled, true);
  await ui.confirm();
  assert.deepEqual(ui.writes, []);
  ui.consent(true);
  assert.deepEqual(ui.writes, []);
  await ui.confirm();
  assert.equal(ui.writes.length, 1);
  assert.deepEqual(readWorkouts(ui.storage), []);
});

test('an empty diary needs no extra consent for an empty backup', async t => {
  const ui = await openSettings(t, null);
  await ui.preview(emptyCopy());
  assert.match(ui.html(), /id="empty-import-warning" hidden/);
  assert.doesNotMatch(ui.html(), /id="confirm-import" disabled/);
  assert.equal(ui.html().match(/0<\/strong> тренировок/g).length, 2);
  await ui.confirm();
  assert.deepEqual(readWorkouts(ui.storage), []);
});

test('an empty preview starts requiring consent if another tab adds the first workout', async t => {
  const ui = await openSettings(t, null);
  await ui.preview(emptyCopy());
  await ui.changeStorage(valid);
  assert.equal(ui.select('#empty-import-warning').hidden, false);
  assert.equal(ui.select('#confirm-import').disabled, true);
  await ui.confirm();
  assert.equal(ui.select('#import-confirm-error').textContent, undefined);
  ui.consent(true);
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /Импорт отменён/);
  assert.equal(ui.storage.raw, valid);
  assert.deepEqual(ui.writes, []);
});
test('cancelling even after empty-copy consent leaves the original diary intact', async t => {
  const ui = await openSettings(t, valid);
  await ui.preview(emptyCopy());
  ui.consent(true);
  assert.match(ui.html(), /data-action="settings">Отмена/);
  ui.click('settings');
  assert.doesNotMatch(ui.html(), /id="confirm-import"/);
  assert.equal(ui.storage.raw, valid);
  assert.deepEqual(ui.writes, []);
  await ui.click('export');
  assert.deepEqual(JSON.parse(await ui.downloads[0].blob.text()).workouts, [workout]);
});

test('empty-copy consent cannot overwrite a change before the storage event arrives', async t => {
  const ui = await openSettings(t, valid);
  await ui.preview(emptyCopy());
  ui.consent(true);
  const changed = backupJSON([{ ...workout, comment: 'Изменено после предпросмотра' }]);
  ui.storage.raw = changed;
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /Импорт отменён/);
  assert.equal(ui.storage.raw, changed);
  assert.deepEqual(ui.writes, []);
});

test('failed empty-copy write preserves the original and keeps the preview open', async t => {
  const ui = await openSettings(t, valid);
  await ui.preview(emptyCopy());
  ui.consent(true);
  ui.storage.setItem = () => { throw new Error('Write failed'); };
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /Изменения не сохранены/);
  assert.match(ui.html(), /id="confirm-import"/);
  assert.equal(ui.storage.raw, valid);
  await ui.click('export');
  assert.deepEqual(JSON.parse(await ui.downloads[0].blob.text()).workouts, [workout]);
});

test('damaged storage is never presented as empty and needs consent before clearing', async t => {
  const ui = await openSettings(t, damaged);
  await ui.preview(emptyCopy());
  assert.match(ui.html(), /Текущий дневник[\s\S]*?Сведения недоступны/);
  assert.match(ui.html(), /data-action="export-raw"/);
  assert.doesNotMatch(ui.html(), /data-action="export"/);
  await ui.confirm();
  assert.deepEqual(ui.writes, []);
  assert.equal(ui.storage.raw, damaged);
  ui.consent(true);
  await ui.confirm();
  assert.deepEqual(readWorkouts(ui.storage), []);
});

test('old formatted storage remains untouched until a save, which writes compact JSON', async t => {
  const formatted = JSON.stringify({ version: 4, exportedAt: '2020-01-01T10:00:00Z', workouts: [workout] }, null, 2);
  const ui = await openSettings(t, formatted);
  assert.deepEqual(readWorkouts(ui.storage), [workout]);
  assert.equal(ui.storage.raw, formatted);
  assert.deepEqual(ui.writes, []);
  await ui.preview();
  await ui.confirm();
  assert.equal(ui.writes.length, 1);
  assert.equal(ui.storage.raw, JSON.stringify(JSON.parse(ui.storage.raw)));
  assert.ok(ui.storage.raw.length < formatted.length);
  assert.equal(JSON.parse(ui.storage.raw).version, 4);
  assert.deepEqual(readWorkouts(ui.storage), [workout]);
});

test('readable UTF-8 export above 5 MiB can be restored without losing data', async t => {
  const entries = Array.from({ length: 1300 }, (_, i) => ({ ...workout, id: 'swim-' + i, comment: 'ю'.repeat(2000) }));
  entries[0] = validateWorkout({ ...workout, comment: 'Привет!\nВторая строка', blocks: [
    { id: 'block', title: 'Разминка', rounds: 2, exercises: [
      { id: 'exercise', distance: 50, repeats: 3, style: 'freestyle', technique: 'В ластах', description: '',
        resultMode: 'each', results: [{ id: 'result', timeCs: 3712, round: 2, repeat: 3 }] },
    ] },
  ] });
  const ui = await openSettings(t, backupJSON(entries, { compact: true }));
  await ui.click('export');
  const file = ui.downloads[0].blob;
  const text = await file.text();
  assert.ok(file.size > 5 * 1024 * 1024 && text.length < 5 * 1024 * 1024);
  assert.equal(text, JSON.stringify(JSON.parse(text), null, 2));
  await ui.changeStorage(valid);
  await ui.preview(file);
  assert.deepEqual(ui.writes, []);
  await ui.confirm();
  assert.equal(ui.writes.length, 1);
  assert.deepEqual(readWorkouts(ui.storage), entries);
});

test('unsafe import never reaches confirmation or writes a partial diary, then a valid retry works', async t => {
  const ui = await openSettings(t, valid);
  const mixed = fields => backupJSON([workout, { ...workout, id: 'other', ...fields }]);
  const oversized = { rounds: 10001, id: 'b', title: 'Блок', exercises: [{
    id: 'e', distance: 50, style: 'freestyle', description: '', technique: '', resultMode: 'best', results: [],
  }] };
  for (const [file, message] of [
    [new Blob([damaged]), /прочитать JSON/],
    [new Blob(['{"version":4,"workouts":[],"extra":"', new Uint8Array([0xff]), '"}']), /UTF-8/],
    [new Blob([mixed({ metadata: [{ constructor: 1 }] })]), /запрещённое/],
    [new Blob([mixed({ blocks: [oversized] })]), /Запись 2.*10 000 выполнений/],
    [new Blob([mixed({ id: workout.id })]), /повторяется/],
  ]) {
    await ui.preview(file);
    assert.match(ui.select('#import-error').textContent, message);
    assert.doesNotMatch(ui.html(), /id="confirm-import"/);
    assert.equal(ui.storage.raw, valid);
    assert.deepEqual(ui.writes, []);
  }
  await ui.preview(new Blob([mixed({ title: 'Вторая' })]));
  assert.match(ui.html(), /id="confirm-import"/);
  assert.equal(ui.storage.raw, valid);
});

test('the shared file limit is inclusive and oversized files are rejected before reading', async t => {
  const ui = await openSettings(t, valid);
  const limit = MAX_BACKUP_MIB * 1024 * 1024;
  assert.doesNotThrow(() => checkBackupSize(limit));
  let read = false;
  await ui.preview({ size: limit + 1, async arrayBuffer() { read = true; return new TextEncoder().encode(valid); } });
  assert.equal(read, false);
  assert.match(ui.select('#import-error').textContent, /превышает .* МиБ/);
  assert.doesNotMatch(ui.html(), /id="confirm-import"/);
  assert.equal(ui.storage.raw, valid);
  assert.deepEqual(ui.writes, []);
});

test('an oversized readable diary offers an exact emergency download without enabling replacement', async t => {
  const originalSize = Object.getOwnPropertyDescriptor(Blob.prototype, 'size').get;
  t.mock.getter(Blob.prototype, 'size', function () {
    return originalSize.call(this) >= Buffer.byteLength(valid) ? MAX_BACKUP_MIB * 1024 * 1024 + 1 : originalSize.call(this);
  });
  const ui = await openSettings(t, valid);
  assert.match(ui.html(), /Аварийный экспорт/);
  assert.match(ui.html(), /незашифрованные данные тренировок/);
  await ui.click('export-raw');
  assert.equal(await ui.downloads[0].blob.text(), valid);
  await ui.preview(emptyCopy());
  ui.consent(true);
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /после форматирования превышает/);
  assert.equal(ui.storage.raw, valid);
  assert.deepEqual(ui.writes, []);
});

test('an oversized formatted backup is neither downloaded nor committed on import', async t => {
  const ui = await openSettings(t, valid);
  const entries = Array.from({ length: 2000 }, (_, i) => ({ ...workout, id: 'swim-' + i, comment: 'x'.repeat(2000) }));
  await ui.preview(new Blob([backupJSON(entries, { compact: true })]));
  // Simulate the formatted file exceeding the limit without allocating a 64 MiB fixture.
  t.mock.getter(Blob.prototype, 'size', () => MAX_BACKUP_MIB * 1024 * 1024 + 1);
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /после форматирования превышает/);
  assert.equal(ui.storage.raw, valid);
  assert.deepEqual(ui.writes, []);
  await ui.click('export');
  assert.match(ui.select('#import-error, #import-confirm-error').textContent, /после форматирования превышает/);
  assert.deepEqual(ui.downloads, []);
});

test('quota failure during import keeps the previous diary in memory and in storage', async t => {
  const ui = await openSettings(t, valid);
  await ui.preview(new Blob([backupJSON([{ ...workout, title: 'Новый дневник' }])]));
  ui.storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /недостаточно места/);
  assert.match(ui.html(), /id="confirm-import"/);
  assert.equal(ui.storage.raw, valid);
  await ui.click('export');
  assert.deepEqual(JSON.parse(await ui.downloads[0].blob.text()).workouts, [workout]);
});

test('quota failure keeps the workout editor and its draft intact', async t => {
  const ui = await openSettings(t, valid);
  ui.click('edit', workout.id);
  ui.select('[name="date"]').value = workout.date;
  ui.select('[name="title"]').value = 'Новый заголовок';
  ui.storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  await ui.select('#workout-form').listeners.submit({ preventDefault() {} });
  assert.match(ui.select('#form-error').textContent, /недостаточно места/);
  assert.match(ui.html(), /workout-form/);
  assert.equal(ui.select('[name="title"]').value, 'Новый заголовок');
  assert.equal(ui.storage.raw, valid);
});

test('missing migrated database only offers the unchanged pre-migration source with a warning', async t => {
  const marker = 'active:' + crypto.randomUUID();
  const raw = '  ' + damaged + '\r\n';
  const ui = await openSettings(t, raw, { marker });
  assert.match(ui.html(), /Перенесённая база IndexedDB не найдена/);
  assert.match(ui.html(), /может быть устаревшей и не содержать изменений/);
  assert.match(ui.html(), /незашифрованные данные/);
  assert.match(ui.html(), /data-action="export-before-migration"/);
  assert.doesNotMatch(ui.html(), /data-action="export(-raw)?"/);
  await ui.click('export');
  assert.equal(ui.downloads.length, 0);
  await ui.click('export-before-migration');
  assert.equal(ui.downloads.length, 1);
  assert.match(ui.downloads[0].name, /^nyrok-before-migration-/);
  assert.deepEqual(Buffer.from(await ui.downloads[0].blob.arrayBuffer()), Buffer.from(raw));
  assert.equal(ui.storage.getItem(MIGRATION_KEY), marker);
  assert.equal(ui.storage.raw, raw);
  ui.storage.raw = null;
  await ui.click('export-before-migration');
  assert.equal(ui.downloads.length, 1);
  assert.doesNotMatch(ui.select('[data-backup-controls]').innerHTML, /export-before-migration/);
  assert.deepEqual(ui.writes, []);
});

test('denied IndexedDB access hides technical details and still permits only the old local copy', async t => {
  const factory = { async databases() { throw new Error('PRIVATE STACK'); } };
  const ui = await openSettings(t, valid, { marker: 'active:' + crypto.randomUUID(), factory });
  assert.match(ui.html(), /Нет доступа к IndexedDB/);
  assert.doesNotMatch(ui.html(), /PRIVATE STACK|data-action="export"/);
  await ui.click('export-before-migration');
  assert.equal(await ui.downloads[0].blob.text(), valid);
  assert.deepEqual(ui.writes, []);
});

test('damaged diary only offers the exact original and is replaced only after confirmation', async t => {
  const ui = await openSettings(t, damaged);
  const settings = ui.html();
  await ui.preview();
  for (const html of [settings, ui.html()]) {
    assert.match(html, /Не удалось прочитать существующий дневник/);
    assert.match(html, /незашифрованные данные тренировок/);
    assert.doesNotMatch(html, /data-action="export"|Скачать текущий дневник/);
    assert.match(html, /data-action="export-raw"/);
  }
  await ui.click('export');
  assert.equal(ui.downloads.length, 0);
  await ui.click('export-raw');
  assert.match(ui.downloads[0].name, /^nyrok-recovery-/);
  assert.match(ui.select('#toast').textContent, /незашифрованные данные тренировок/);
  assert.equal(await ui.downloads[0].blob.text(), damaged);
  assert.deepEqual(ui.writes, []);
  assert.equal(ui.storage.raw, damaged);
  await ui.confirm();
  assert.equal(ui.writes.length, 1);
  assert.deepEqual(JSON.parse(ui.storage.raw).workouts, JSON.parse(valid).workouts);
  ui.click('settings');
  assert.match(ui.html(), /data-action="export"/);
  await ui.click('snapshots');
  const list = ui.select('#snapshot-list').innerHTML;
  assert.match(list, /незашифрованные данные тренировок/);
  const id = list.match(/data-action="snapshot-source" data-id="(\d+)"/)[1];
  await ui.click('snapshot-source', id);
  assert.equal(await ui.downloads[1].blob.text(), damaged);
  assert.equal(ui.writes.length, 1);
});

test('unreadable or missing source never produces a substitute download', async t => {
  const ui = await openSettings(t, new Error('Storage access denied'));
  assert.match(ui.html(), /недоступны для скачивания/);
  assert.doesNotMatch(ui.html(), /data-action="export/);
  await ui.click('export');
  await ui.click('export-raw');
  ui.storage.raw = null;
  await ui.click('export-raw');
  assert.deepEqual(ui.downloads, []);
  assert.deepEqual(ui.writes, []);
});

function historicalWorkout(rounds) {
  return { ...workout, id: 'old', title: 'Серия', extra: { tags: ['вода'] }, blocks: [
    { id: 'block', title: 'Блок', rounds, favorite: true, restAfterCs: 2000, exercises: [
      { id: 'exercise', distance: 50, style: 'freestyle', technique: 'В ластах', description: '',
        repeats: 1, resultMode: 'each', results: [
          { id: 'time', round: rounds, repeat: 1, timeCs: 3871, extra: { lane: 3 } },
        ] },
    ] },
  ] };
}

test('historical file needs explicit confirmation, survives reopening and a second emergency restore', async t => {
  const ui = await openSettings(t, valid);
  const old = historicalWorkout(10001);
  old.blocks[0].exercises[0].extra = { watch: 'test' };
  const source = backupJSON([old, workout]);
  const expected = readWorkouts({ getItem: () => source });
  const file = new File([source], '<img src=x>.json');
  await ui.preview(file);
  assert.match(ui.select('#import-error').textContent, /10 000/);
  await ui.history(file);
  assert.doesNotMatch(ui.html(), /<img|id="confirm-import"/);
  assert.match(ui.html(), /10\s001.*лимит 10\s000/);
  await ui.select('#history-proceed').onclick();
  assert.match(ui.html(), /полностью заменит текущий дневник/);
  await ui.click('settings');
  assert.equal(ui.storage.raw, valid);
  assert.deepEqual(ui.writes, []);
  await ui.history(file);
  await ui.select('#history-proceed').onclick();
  assert.deepEqual(ui.writes, []);
  await ui.confirm();
  assert.deepEqual(readWorkouts(ui.storage), expected);
  assert.equal(ui.writes.length, 1);
  await ui.click('settings');
  await ui.click('export');
  assert.deepEqual(ui.downloads, []);
  await ui.click('export-raw');
  const copy = ui.downloads[0].blob;
  assert.throws(() => parseBackup(ui.storage.raw), /10 000/);
  await ui.preview(new Blob([valid]));
  await ui.confirm();
  assert.deepEqual(readWorkouts(ui.storage), [workout]);
  await ui.click('settings');
  await ui.history(copy);
  await ui.select('#history-proceed').onclick();
  await ui.confirm();
  assert.deepEqual(readWorkouts(ui.storage), expected);
});

test('historical review is paged and download-only beyond its safe budget', async t => {
  const ui = await openSettings(t, valid);
  const file = new Blob([backupJSON(Array.from({ length: 9 }, (_, n) =>
    ({ ...historicalWorkout(1_000_000_000), id: 'id' + n, title: '<b>old</b>' })))]);
  await ui.history(file);
  assert.match(ui.html(), /Только просмотр/);
  assert.match(ui.html(), /50 м · Кроль · 0:38\.71/);
  assert.doesNotMatch(ui.html(), /<b>old|history-proceed|confirm-import|№ 9/);
  ui.select('#history-next').onclick();
  assert.match(ui.html(), /№ 9/);
  ui.select('#history-source').onclick();
  assert.equal(await ui.downloads[0].blob.text(), await file.text());
  assert.equal(ui.storage.raw, valid);
  assert.deepEqual(ui.writes, []);
});

test('historical recovery rejects unsafe JSON, stale previews and quota failure without replacing local data', async t => {
  const ui = await openSettings(t, valid);
  const file = new Blob([backupJSON([historicalWorkout(10001)])]);
  await ui.history(new Blob(['{"constructor":0}']));
  assert.match(ui.select('#import-error').textContent, /запрещённое/);
  assert.doesNotMatch(ui.html(), /history-proceed|confirm-import/);
  await ui.history(file);
  await ui.select('#history-proceed').onclick();
  const newer = backupJSON([{ ...workout, comment: 'newer' }]);
  ui.storage.raw = newer;
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /изменился/);
  assert.equal(ui.storage.raw, newer);
  await ui.click('settings');
  await ui.history(file);
  await ui.select('#history-proceed').onclick();
  ui.storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /недостаточно места/);
  assert.equal(ui.storage.raw, newer);
  assert.deepEqual(ui.writes, []);
});

test('export stops at 10 001 executions and emergency download preserves the exact source without Web Locks', async t => {
  const raw = '  ' + backupJSON([workout, historicalWorkout(10001)], { compact: true }) + '\n';
  const ui = await openSettings(t, raw, { webLocks: false });
  await ui.click('export');
  assert.deepEqual(ui.downloads, []);
  const warning = ui.select('[data-backup-controls]').innerHTML;
  assert.match(warning, /Несовместимых тренировок — 1 из 2/);
  assert.match(warning, /10 000 выполнений/);
  assert.match(warning, /Не очищайте данные браузера/);
  assert.match(warning, /незашифрованные данные/);
  assert.match(warning, /data-action="export-raw"/);
  await ui.click('export-raw');
  assert.equal(ui.downloads.length, 1);
  assert.match(ui.downloads[0].name, /^nyrok-recovery-/);
  const source = await ui.downloads[0].blob.text();
  assert.equal(source, raw);
  assert.throws(() => parseBackup(source), /10 000 выполнений/);
  assert.equal(ui.storage.raw, raw);
  assert.deepEqual(ui.writes, []);
});

test('export from import preview diagnoses all incompatible records in the latest diary without replacing it', async t => {
  const ui = await openSettings(t, valid);
  await ui.preview();
  const raw = backupJSON([workout, historicalWorkout(10001), { ...historicalWorkout(12000), id: 'also-old' },
    { ...workout, id: 'extra', metadata: [{ prototype: 'источник' }] }]);
  ui.storage.raw = raw;
  await ui.click('export');
  assert.deepEqual(ui.downloads, []);
  const warning = ui.select('[data-backup-controls]').innerHTML;
  assert.match(warning, /Несовместимых тренировок — 3 из 4/);
  assert.equal(warning.match(/10 000 выполнений/g).length, 1);
  assert.match(warning, /запрещённое имя поля/);
  await ui.click('export-raw');
  assert.equal(await ui.downloads[0].blob.text(), raw);
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /изменился/);
  assert.equal(ui.storage.raw, raw);
  assert.deepEqual(ui.writes, []);
});

test('ordinary export at 10 000 executions downloads once and fully restores order, results and additional fields', async t => {
  const ui = await openSettings(t, backupJSON([historicalWorkout(10000), workout]));
  const expected = readWorkouts(ui.storage);
  await ui.click('export');
  assert.equal(ui.downloads.length, 1);
  assert.match(ui.downloads[0].name, /^nyrok-\d/);
  const file = ui.downloads[0].blob;
  assert.deepEqual(JSON.parse(await file.text()).workouts, expected);
  assert.deepEqual(parseBackup(await file.text()), expected);
  assert.deepEqual(ui.writes, []);
  await ui.changeStorage(valid);
  await ui.preview(file);
  await ui.confirm();
  assert.equal(ui.writes.length, 1);
  assert.deepEqual(readWorkouts(ui.storage), expected);
});

test('export before the storage event includes the latest edits and additions without Web Locks', async t => {
  const ui = await openSettings(t, valid, { webLocks: false });
  const latest = [{ ...workout, title: 'Исправлено', distance: 750 }, { ...workout, id: 'added', distance: 900 }];
  const raw = backupJSON(latest, { compact: true });
  ui.storage.raw = raw;
  await ui.click('export');
  assert.equal(ui.downloads.length, 1);
  assert.deepEqual(JSON.parse(await ui.downloads[0].blob.text()).workouts, latest);
  assert.equal(ui.storage.raw, raw);
  assert.deepEqual(ui.writes, []);
});

test('export before the storage event refreshes the backup without authorizing an outdated import', async t => {
  const ui = await openSettings(t, valid);
  await ui.preview();
  const latest = [{ ...workout, comment: 'Изменено после предпросмотра' }];
  const raw = backupJSON(latest);
  ui.storage.raw = raw;
  await ui.click('export');
  assert.deepEqual(JSON.parse(await ui.downloads[0].blob.text()).workouts, latest);
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /Импорт отменён/);
  assert.equal(ui.storage.raw, raw);
  assert.deepEqual(ui.writes, []);
});

test('export before the storage event never substitutes cached workouts for damaged data', async t => {
  const ui = await openSettings(t, valid);
  ui.storage.raw = damaged;
  await ui.click('export');
  assert.deepEqual(ui.downloads, []);
  assert.match(ui.select('[data-backup-controls]').innerHTML, /data-action="export-raw"/);
  await ui.click('export-raw');
  assert.equal(await ui.downloads[0].blob.text(), damaged);
  assert.deepEqual(ui.writes, []);
});

test('export before the storage event refuses a stale backup if reading is denied', async t => {
  const ui = await openSettings(t, valid);
  ui.storage.raw = new DOMException('Denied', 'SecurityError');
  await ui.click('export');
  assert.deepEqual(ui.downloads, []);
  assert.match(ui.select('[data-backup-controls]').innerHTML, /Не удалось прочитать существующий дневник/);
  assert.doesNotMatch(ui.select('[data-backup-controls]').innerHTML, /data-action="export/);
  assert.deepEqual(ui.writes, []);
});

test('normal export works and an open import preview loses its export action on a read error', async t => {
  const ui = await openSettings(t, valid);
  const notice = /В копии JSON данные тренировок не зашифрованы. Храните файл в безопасном месте/;
  assert.match(ui.html(), /Дневник хранится в этом браузере/);
  assert.match(ui.html(), /При очистке данных браузера можно потерять дневник/);
  assert.match(ui.html(), notice);
  await ui.click('export');
  assert.match(ui.select('#toast').textContent, notice);
  assert.deepEqual(JSON.parse(await ui.downloads[0].blob.text()).workouts, JSON.parse(valid).workouts);
  await ui.preview();
  assert.match(ui.html(), /Скачать текущий дневник/);
  assert.match(ui.html(), notice);
  const updated = await ui.changeStorage(damaged);
  assert.match(updated, /При подтверждении импорта/);
  assert.doesNotMatch(updated, /data-action="export"/);
  await ui.click('export');
  assert.equal(ui.downloads.length, 1);
  assert.deepEqual(ui.writes, []);
});

test('an open import preview stays bound to its original diary across storage events', async t => {
  const ui = await openSettings(t, valid);
  await ui.preview();
  const changed = backupJSON([{ ...workout, distance: 700 }]);
  await ui.changeStorage(changed);
  assert.match(ui.select('#import-current').innerHTML, /700 м/);
  await ui.confirm();
  assert.match(ui.select('#import-confirm-error').textContent, /Импорт отменён/);
  assert.equal(ui.storage.raw, changed);
  assert.deepEqual(ui.writes, []);
});

test('delete checks the content shown in the detail window even if its ID still exists', async t => {
  const ui = await openSettings(t, valid);
  ui.click('detail', 'swim');
  const changed = backupJSON([{ ...workout, comment: 'Изменено в другой вкладке' }]);
  await ui.changeStorage(changed);
  ui.select('[data-action="delete"]').listeners.click();
  await ui.select('#confirm-delete').listeners.click();
  assert.match(ui.select('#delete-error').textContent, /Удаление отменено/);
  assert.equal(ui.storage.raw, changed);
  assert.deepEqual(ui.writes, []);
});

test('workout editor keeps local changes when storage changes without an event', async t => {
  const ui = await openSettings(t, valid);
  ui.click('edit', 'swim');
  ui.select('[name="date"]').value = workout.date;
  ui.select('[name="title"]').value = 'Мой черновик';
  ui.storage.raw = backupJSON([{ ...workout, title: 'Изменённая запись' }]);
  await ui.select('#workout-form').listeners.submit({ preventDefault() {} });
  assert.match(ui.select('#form-error').textContent, /другой вкладке/);
  assert.match(ui.html(), /workout-form/);
  assert.equal(ui.select('[name="title"]').value, 'Мой черновик');
  assert.match(ui.select('#app').innerHTML, /Изменённая запись/);
  assert.deepEqual(ui.writes, []);
});

test('quick result draft stays open and dirty when another tab edits the same workout', async t => {
  const timed = validateWorkout({ ...workout, blocks: [{ id: 'block', title: 'Блок', rounds: 1,
    exercises: [{ id: 'exercise', style: 'freestyle', distance: 50, description: '', technique: '',
      resultMode: 'best', results: [{ id: 'result', timeCs: 4000, round: null, repeat: null }] }] }] });
  const ui = await openSettings(t, backupJSON([timed]));
  ui.click('quick-results', 'swim', 'exercise');
  ui.select('.inline-results').listeners.input({ target: { name: 'result-time', value: '39.15' } });
  await ui.changeStorage(backupJSON([{ ...timed, title: 'Другая версия' }]));
  await ui.select('#quick-results-form').listeners.submit({ preventDefault() {} });
  assert.match(ui.select('#quick-error').textContent, /другой вкладке/);
  assert.match(ui.html(), /quick-results-form/);
  assert.match(ui.select('.result-count').textContent, /39\.15/);
  let dirty = false;
  window.listeners.beforeunload({ preventDefault() { dirty = true; } });
  assert.equal(dirty, true);
  assert.deepEqual(ui.writes, []);
});
