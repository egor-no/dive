import './verified-environment.js';
import { createIndexedDBWorkoutStore } from '../src/indexeddb-store.js';
import { backupJSON, parseBackup, validateWorkout } from '../src/domain.js';
import { DiaryReadError, MIGRATION_KEY, STORAGE_KEY } from '../src/storage.js';
import { createDiaryStore, migrateToIndexedDB } from '../src/diary-migration.js';
import { makeSnapshot, snapshotArchive, SNAPSHOT_BYTES, SNAPSHOT_LIMIT } from '../src/diary-snapshots.js';
import { ACTIVE_BYTES, ARCHIVE_BYTES, diaryBytes, diaryState } from '../src/storage-limits.js';
import { favoriteLibrary } from '../src/favorites.js';
import { statisticsData } from '../src/statistics.js';
import { monthlyReport } from '../src/monthly-summary.js';
import { yearlyReport } from '../src/yearly-summary.js';
import { autosaveDraft, createDraftStore } from '../src/workout-drafts.js';
import { resultDraft, withExerciseResults } from '../src/results-editor.js';

const workout = id => validateWorkout({
  id, date: '2020-02-03', createdAt: '2020-02-03T10:00:00Z', title: 'Серия', comment: '',
  blocks: [{ id: 'block', title: 'Заплывы', rounds: 2, exercises: [{
    id: 'exercise', distance: 50, style: 'freestyle', technique: 'В ластах', description: '', repeats: 2,
    resultMode: 'each', results: [{ id: 'result', round: 2, repeat: 1, timeCs: 3871 }],
  }] }],
});
const a = workout('z'), b = workout('a');
function extendedWorkout() {
  const row = structuredClone(a);
  const block = row.blocks[0], exercise = block.exercises[0];
  row.extra = { tags: ['вода', '2020'] };
  block.favorite = true;
  block.favoriteName = 'Основная серия';
  block.extra = { pool: 25 };
  exercise.favorite = true;
  exercise.extra = { lane: 3 };
  exercise.results[0].extra = { note: 'Второй проход' };
  return row;
}

function checkReports(rows, expected, monthCount, bestCs) {
  const today = '2020-12-31';
  const views = data => [
    statisticsData(data, 'all', today), monthlyReport(data, '2020-02', today),
    yearlyReport(data, 2020, today), favoriteLibrary(data), favoriteLibrary(data, 'exercise'),
  ];
  const actual = views(rows);
  const [stats, month, year] = actual;
  equal([stats.stats.distance, stats.records[0].timeCs], [expected.length * 200, bestCs]);
  equal([month.trainingCount, month.distance, year.distance, year.months[1].distance],
    [monthCount, monthCount * 200, monthCount * 200, monthCount * 200]);
  equal(rows, expected);
  equal(actual, views(expected));
}
function fixture() {
  const name = 'nyrok-test-' + crypto.randomUUID();
  const open = () => createIndexedDBWorkoutStore({ name });
  return { name, open, first: open(), second: open() };
}
// Each scenario uses a distinct namespace inside the temporary browser profile.
function migrationFixture(source = backupJSON([a, b])) {
  const { name, first } = fixture();
  const storage = {
    getItem: key => localStorage.getItem(name + ':' + key),
    setItem: (key, value) => localStorage.setItem(name + ':' + key, value),
    removeItem: key => localStorage.removeItem(name + ':' + key),
  };
  if (source !== null) storage.setItem(STORAGE_KEY, source);
  const options = { name, getStorage: () => storage };
  return { name, storage, target: first, options, migrate: () => migrateToIndexedDB(options),
    open: () => createDiaryStore(options), source: () => storage.getItem(STORAGE_KEY),
    marker: () => storage.getItem(MIGRATION_KEY) };
}
function recoveryFixture(source) {
  const f = migrationFixture(source);
  f.storage.setItem(MIGRATION_KEY, 'active:' + crypto.randomUUID());
  return f;
}
function equal(actual, expected) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error('Expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
  }
}
async function rejects(task, pattern) {
  try { await task; }
  catch (error) {
    if (!pattern.test(error.message)) throw error;
    return error;
  }
  throw new Error('Expected rejection: ' + pattern);
}
function raw(name, action, table = 'workouts') {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction([...new Set(['workouts', 'meta', table])], 'readwrite');
      tx.onabort = () => reject(tx.error);
      try {
        const result = action(tx.objectStore(table), db);
        tx.oncomplete = () => resolve(result.result);
      } catch (error) { reject(error); }
      finally { db.close(); }
    };
  });
}

// Inject faults into native requests only inside the isolated test page.
async function intercept(method, handler, run, proto = IDBObjectStore.prototype) {
  const original = proto[method];
  proto[method] = function (...args) { return handler(this, original.bind(this), ...args); };
  try { await run(); } finally { proto[method] = original; }
}

async function until(check, label) {
  for (let i = 0; i < 120; i++) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Timeout: ' + label);
}

// Continue the disposable profile's reload scenario in two independent app documents.
async function checkMigratedEditors(original) {
  const before = structuredClone(original);
  const exercise = before.blocks[0].exercises[0];
  exercise.results[0].extra = { source: 'watch' };
  // An extension with the same name as a draft field must not replace saved times.
  exercise.resultState = { draft: { mode: 'best', entries: [] } };
  await createDiaryStore().saveWorkout(before, original);
  const source = localStorage.getItem(STORAGE_KEY);
  equal(await migrateToIndexedDB(), { status: 'migrated', count: 1 });
  const diary = createDiaryStore();
  const drafts = createDraftStore();
  const frames = [document.createElement('iframe'), document.createElement('iframe')];
  const [left, right] = frames.map(frame => selector => frame.contentDocument.querySelector(selector));
  const edit = (find, name, value) => {
    const input = find('[name="' + name + '"]');
    input.value = value;
    for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
  };
  try {
    for (const frame of frames) {
      frame.src = '/draft-test#diary';
      document.body.append(frame);
    }
    for (const find of [left, right]) {
      await until(() => find('[data-action="detail"]'), 'migrated diary');
      find('[data-action="detail"]').click();
      find('[data-action="edit"]').click();
      edit(find, 'result-block-round', '2');
      equal(find('[name="result-time"]').value, '0:37.12');
    }
    edit(right, 'title', 'Незавершённая версия');
    edit(right, 'result-time', '0:3');
    frames[1].contentWindow.dispatchEvent(new Event('pagehide'));
    await until(async () => (await drafts.list()).length === 1, 'migrated draft');
    edit(left, 'title', 'Изменено в первой вкладке');
    left('#workout-form [type="submit"]').click();
    await until(() => !left('#workout-form'), 'first tab commit');
    await until(() => right('#diary-results').textContent.includes('Изменено в первой вкладке'), 'other tab refresh');
    equal(right('[name="result-time"]').value, '0:3');
    frames[1].contentWindow.location.reload();
    await until(() => right('[data-resume]'), 'migrated reload');
    right('[data-resume]').click();
    equal(right('[name="result-time"]').value, '0:3');
    edit(right, 'result-time', '36.99');
    right('#workout-form [type="submit"]').click();
    await until(() => right('#form-error')?.textContent.includes('вкладке'), 'competing submit rejected');
    equal((await diary.getAll()).workouts, [{ ...before, title: 'Изменено в первой вкладке' }]);
    equal(localStorage.getItem(STORAGE_KEY), source);
    await until(async () => (await drafts.list())[0]?.state.blocks[0].exercises[0].resultState.draft.entries[0].value === '36.99', 'conflict draft retained');
  } finally { frames.forEach(frame => frame.remove()); }
}

export const editors = {
  async 'migrated diary survives writes, competing tabs, trash, JSON import and snapshot restore with identical reports'() {
    const first = extendedWorkout();
    const past = { ...b, date: '2019-12-31' };
    past.blocks = structuredClone(b.blocks);
    past.blocks[0].exercises[0].results[0].timeCs = 4000;
    const source = backupJSON([past, first]);
    const f = migrationFixture(source);
    await f.migrate();
    const left = f.open(), right = f.open();
    const verify = async (expected, bestCs) => {
      checkReports((await f.open().getAll()).workouts, expected, expected.length - 1, bestCs);
      equal(f.source(), source);
    };
    await verify([past, first], 3871);
    const added = { ...workout('third'), date: '2020-02-04' };
    await left.saveWorkout(added);
    const edited = structuredClone(added);
    edited.blocks[0].exercises[0].results[0].timeCs = 3870;
    await right.saveWorkout(edited, added);
    await rejects(left.deleteWorkout(added), /изменена|вкладке/);
    await verify([past, first, edited], 3870);
    await left.deleteWorkout(first);
    await verify([past, edited], 3870);
    const [deleted] = await right.listTrash();
    await right.restoreWorkout(deleted.trashId);
    await verify([past, first, edited], 3870);
    const file = await (await left.getBackup()).blob.text();
    equal(JSON.parse(file).workouts, [past, first, edited]);
    await left.deleteWorkout(edited);
    await verify([past, first], 3871);
    await right.replaceAll(parseBackup(file), (await right.getAll()).revision);
    await verify([past, first, edited], 3870);
    const [snapshot] = await right.listSnapshots();
    const preview = await left.previewSnapshot(snapshot.id);
    equal(preview.workouts, [past, first]);
    await left.restoreSnapshot(snapshot.id, (await left.getAll()).revision, preview.checksum);
    await verify([past, first], 3871);
  },
  async 'editing a migrated result keeps extensions on the same IDs when a preceding result is added'() {
    const first = extendedWorkout();
    const f = migrationFixture(backupJSON([first]));
    await f.migrate();
    const store = f.open();
    const [before] = (await store.getAll()).workouts;
    const exercise = before.blocks[0].exercises[0];
    const draft = resultDraft(exercise);
    draft.entries.unshift({ id: null, round: 1, repeat: 1, value: '39.82' });
    draft.entries[1].value = '38.70';
    const after = validateWorkout(withExerciseResults(before, exercise.id, draft, () => 'earlier'));
    await store.saveWorkout(after, before);
    const expected = structuredClone(first);
    const times = expected.blocks[0].exercises[0].results;
    times[0].timeCs = 3870;
    times.unshift({ id: 'earlier', round: 1, repeat: 1, timeCs: 3982 });
    checkReports((await f.open().getAll()).workouts, [expected], 1, 3870);
    // A removed favorite and a removed time are not opaque metadata.
    const revised = structuredClone(expected);
    delete revised.blocks[0].favorite;
    delete revised.blocks[0].favoriteName;
    revised.blocks[0].exercises[0].results.shift();
    await store.saveWorkout(validateWorkout(revised), expected);
    checkReports((await f.open().getAll()).workouts, [revised], 1, 3870);
  },
  async 'ordinary local save and JSON replacement retain extended records before migration'() {
    const original = extendedWorkout();
    const f = migrationFixture(backupJSON([original]));
    const store = f.open();
    await store.saveWorkout(b);
    const file = await (await store.getBackup()).blob.text();
    equal(JSON.parse(file).workouts, [original, b]);
    await store.replaceAll(parseBackup(file), (await store.getAll()).revision);
    equal(JSON.parse(f.source()).workouts, [original, b]);
    equal(f.marker(), null);
  },
  async 'draft revisions prevent competing writes, stale deletion and resurrection'() {
    const { name } = fixture();
    const first = createDraftStore({ name }), second = createDraftStore({ name });
    const entry = await first.save({ id: 'draft', state: '1:' });
    const results = await Promise.allSettled([first.save({ ...entry, state: '1:2' }), second.save({ ...entry, state: '1:3' })]);
    equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const saved = results.find(r => r.status === 'fulfilled').value;
    await rejects(first.remove(entry), /другой вкладке/);
    equal(await second.list(), [saved]);
    await second.remove(saved);
    await rejects(first.save(saved), /другой вкладке/);
    equal(await first.list(), []);
  },
  async 'an interrupted draft transaction retains the last complete version'() {
    const store = createDraftStore(fixture());
    const entry = await store.save({ id: 'draft', state: '1:' });
    await intercept('put', (table, original, value) => {
      const request = original(value);
      if (table.name === 'drafts') table.transaction.abort();
      return request;
    }, () => rejects(store.save({ ...entry, state: '1:2' }), /./));
    equal(await store.list(), [entry]);
  },
  async 'two tabs continuing one draft preserve both versions and cleanup waits for in-flight writes'() {
    const { name } = fixture();
    const store = createDraftStore({ name });
    const original = await store.save({ id: 'draft', state: '1:' });
    const messages = [];
    const tabs = ['1:11', '1:12'].map(value => autosaveDraft(createDraftStore({ name }), original,
      () => value, message => { if (message) messages.push(message); }));
    try {
      tabs.forEach(tab => tab.schedule());
      equal(await Promise.all(tabs.map(tab => tab.flush())), [true, true]);
      equal((await store.list()).map(item => item.state).sort(), ['1:11', '1:12']);
      equal(messages.length, 1);
      tabs[0].schedule();
      const write = tabs[0].flush();
      await tabs[0].finish();
      equal(await write, true);
      equal((await store.list()).map(item => item.state), ['1:12']);
      await tabs[1].finish();
      equal(await store.list(), []);
    } finally { tabs.forEach(tab => tab.dispose()); }
  },
  async 'drafts stay out of both diary adapters and cannot overwrite edited or deleted sources'() {
    for (const migrated of [false, true]) {
      const f = migrationFixture(backupJSON([a]));
      if (migrated) await f.migrate();
      const store = createDraftStore(f.options);
      const saved = await store.save({ id: 'draft', source: a, state: { fields: { title: 'Черновик' } } });
      const diary = f.open();
      equal((await diary.getAll()).workouts, [a]);
      equal(JSON.parse(await (await diary.getBackup()).blob.text()).workouts, [a]);
      const changed = { ...a, title: 'Новая версия' };
      await f.open().saveWorkout(changed, a);
      await rejects(diary.saveWorkout({ ...a, title: 'Черновик' }, saved.source), /изменена|вкладке/);
      equal((await diary.getAll()).workouts, [changed]);
      await f.open().deleteWorkout(changed);
      await rejects(diary.saveWorkout(a, saved.source), /удалена|вкладке/);
      equal((await diary.getAll()).workouts, []);
      equal(await store.list(), [saved]);
    }
  },
  async 'historical edits in both stores keep IDs, results, favorites and the latest complexity baseline'() {
    for (const migrated of [false, true]) {
      const old = extendedWorkout();
      old.blocks[0].rounds = 10003;
      old.blocks[0].exercises[0].repeats = 1;
      old.blocks[0].exercises[0].favoriteName = 'Ранее';
      const f = migrationFixture(backupJSON([old, b]));
      if (migrated) await f.migrate();
      const store = f.open(), other = f.open();
      const [before] = (await store.getAll()).workouts;
      const edit = structuredClone(before);
      edit.title = 'Правка';
      edit.comment = 'После перерыва';
      edit.blocks[0].rounds = 10001;
      edit.blocks[0].favorite = false;
      delete edit.blocks[0].favoriteName;
      const exercise = edit.blocks[0].exercises[0];
      exercise.favoriteName = 'Серия';
      exercise.results[0].timeCs = 3722;
      exercise.results.push({ id: 'another', round: 10000, repeat: 1, timeCs: 3711 });
      await store.saveWorkout(edit, before);
      const saved = await other.getAll();
      equal(saved.workouts, [edit, b]);
      await rejects(other.saveWorkout(before, edit), /превышен лимит выполнений/);
      await rejects(other.saveWorkout({ ...edit, id: 'copy' }), /10 000 выполнений/);
      equal(await store.getAll(), saved);
      const reduced = structuredClone(edit);
      reduced.blocks[0].rounds = 10000;
      await other.saveWorkout(reduced, edit);
      await rejects(store.saveWorkout({ ...edit, title: 'Старая версия' }, edit), /вкладке/);
      await rejects(store.saveWorkout(edit, reduced), /10 000 выполнений/);
      equal(parseBackup(await (await store.getBackup()).blob.text()), [reduced, b]);
    }
  },
  async 'reload restores unfinished fields and quick results, failed saves retain drafts and successful retries clean up'() {
    // Only the disposable profile served by indexeddb-store.test.js starts with an empty app namespace.
    equal(localStorage.getItem(STORAGE_KEY), null);
    equal(localStorage.getItem(MIGRATION_KEY), null);
    equal((await indexedDB.databases()).some(db => db.name === 'nyrok.workouts'), false);
    const frame = document.createElement('iframe');
    const store = createDraftStore();
    const find = selector => frame.contentDocument.querySelector(selector);
    const click = selector => {
      const button = find(selector);
      if (!button) throw new Error('Missing ' + selector + ': ' + frame.contentDocument.body.innerText.slice(-250));
      button.click();
    };
    const type = (name, value) => {
      const input = find('[name="' + name + '"]');
      input.value = value;
      for (const event of ['input', 'change']) input.dispatchEvent(new Event(event, { bubbles: true }));
    };
    const resume = async () => {
      const previous = frame.contentDocument;
      frame.contentWindow.location.reload();
      await until(() => previous !== frame.contentDocument && find('[data-resume]'), 'reload prompt');
      click('[data-resume]');
    };
    try {
      frame.src = '/draft-test#diary';
      document.body.append(frame);
      await until(() => find('[data-action="add"]'), 'diary');
      click('[data-action="add"]'); click('#create-empty'); click('#add-block');
      type('title', 'Серия'); type('block-rounds', '2'); type('exercise-distance', '50');
      type('exercise-repeats', '2'); type('exercise-technique', 'В ластах');
      type('exercise-planned', '1:'); type('result-mode', 'each');
      click('[data-results-round="next"]'); type('result-time', '38.');
      const id = find('.exercise-editor').dataset.id;
      equal(await store.list(), []);
      await intercept('put', (table, original, ...args) => {
        if (table.name === 'drafts') throw new DOMException('Full', 'QuotaExceededError');
        return original(...args);
      }, async () => {
        Object.defineProperty(frame.contentDocument, 'hidden', { value: true, configurable: true });
        frame.contentDocument.dispatchEvent(new Event('visibilitychange'));
        await until(() => find('#draft-error').textContent.includes('Не удалось сохранить'), 'autosave warning');
        delete frame.contentDocument.hidden;
      }, frame.contentWindow.IDBObjectStore.prototype);
      equal(await store.list(), []);
      equal(find('[name="result-time"]').value, '38.');
      frame.contentWindow.dispatchEvent(new Event('pagehide'));
      await until(async () => (await store.list()).length, 'pagehide flush');
      await until(() => find('#draft-error').hidden, 'retry clears the warning');
      equal(localStorage.getItem(STORAGE_KEY), null);
      await resume();
      equal(find('.exercise-editor').dataset.id, id);
      equal(find('[name="exercise-technique"]').value, 'В ластах');
      equal(find('[name="exercise-planned"]').value, '1:');
      equal(find('[name="result-block-round"]').value, '2');
      equal(find('[name="result-time"]').value, '38.');
      type('exercise-planned', ''); type('result-time', '38.71');
      await intercept('setItem', () => { throw new DOMException('Full', 'QuotaExceededError'); }, async () => {
        click('#workout-form [type="submit"]');
        await until(() => find('#form-error') && !find('#form-error').hidden, 'quota error');
      }, frame.contentWindow.Storage.prototype);
      equal(localStorage.getItem(STORAGE_KEY), null);
      await until(async () => (await store.list())[0]?.state.blocks[0].exercises[0].resultState.draft.entries[0].value === '38.71', 'retry state');
      click('#workout-form [type="submit"]');
      await until(() => !find('#workout-form'), 'successful retry');
      equal(await store.list(), []);
      const original = JSON.parse(localStorage.getItem(STORAGE_KEY)).workouts[0];
      const result = original.blocks[0].exercises[0].results[0];
      equal([result.round, result.repeat, result.timeCs], [2, 1, 3871]);
      // Continue this disposable profile with a pre-limit record. The following
      // quick edit and the two migrated editors use this same historical source.
      const historical = structuredClone(original);
      historical.blocks[0].rounds = 10001;
      historical.blocks[0].exercises[0].repeats = 1;
      const source = backupJSON([historical]);
      localStorage.setItem(STORAGE_KEY, source);
      const previous = frame.contentDocument;
      frame.contentWindow.location.reload();
      await until(() => previous !== frame.contentDocument && find('.exercise-disclosure'), 'historical diary');
      click('[data-action="detail"]'); click('[data-action="edit"]');
      type('comment', 'Из старого черновика');
      type('block-rounds', '10002');
      click('#workout-form [type="submit"]');
      await until(() => find('#form-error')?.textContent.includes('превышен лимит выполнений'), 'growth blocked');
      equal(localStorage.getItem(STORAGE_KEY), source);
      await until(async () => (await store.list())[0]?.state.blocks[0].rounds === 10002, 'rejected draft retained');
      await resume();
      equal(find('[name="comment"]').value, 'Из старого черновика');
      equal(find('[name="block-rounds"]').value, '10002');
      type('block-rounds', '10001');
      click('#workout-form [type="submit"]');
      await until(() => !find('#workout-form'), 'historical draft saved');
      equal(await store.list(), []);
      equal(JSON.parse(localStorage.getItem(STORAGE_KEY)).workouts, [{ ...historical, comment: 'Из старого черновика' }]);
      find('.exercise-disclosure').open = true;
      await until(() => find('[data-action="quick-results"]'), 'quick results');
      click('[data-action="quick-results"]'); click('[data-results-round="next"]');
      type('result-time', '0:3');
      await until(async () => (await store.list()).length, 'debounce');
      await resume();
      equal(find('#quick-results-form [name="result-time"]').value, '0:3');
      type('result-time', '37.12');
      click('#quick-results-form [type="submit"]');
      await until(() => !find('#quick-results-form'), 'quick save');
      equal(await store.list(), []);
      const updated = JSON.parse(localStorage.getItem(STORAGE_KEY)).workouts[0];
      equal(updated.blocks[0].exercises[0].results, [{ ...result, timeCs: 3712 }]);
      click('[data-action="detail"]'); click('[data-action="edit"]');
      type('title', 'Правка'); click('#workout-form [data-action="close-modal"]'); click('#keep-draft');
      await until(() => !find('#workout-form'), 'keep draft');
      await createDiaryStore().saveWorkout({ ...updated, title: 'Другая вкладка' }, updated);
      await resume();
      equal(find('[name="title"]').value, 'Правка');
      click('#workout-form [type="submit"]');
      await until(() => find('#form-error')?.textContent.includes('вкладке'), 'stale edit');
      equal(JSON.parse(localStorage.getItem(STORAGE_KEY)).workouts[0].title, 'Другая вкладка');
      equal((await store.list()).length, 1);
      type('title', 'Отказ'); click('#workout-form [data-action="close-modal"]'); click('#discard-editing');
      await until(async () => !(await store.list()).length, 'explicit discard');
      click('[data-action="detail"]'); click('[data-action="edit"]');
      type('title', 'Сохранено');
      frame.contentWindow.dispatchEvent(new Event('pagehide'));
      await until(async () => (await store.list()).length, 'draft before cleanup error');
      await intercept('delete', (table, original, ...args) => {
        if (table.name === 'drafts') table.transaction.abort();
        else return original(...args);
      }, async () => {
        click('#workout-form [type="submit"]');
        await until(() => !find('#workout-form'), 'save despite cleanup error');
      }, frame.contentWindow.IDBObjectStore.prototype);
      equal(JSON.parse(localStorage.getItem(STORAGE_KEY)).workouts[0].title, 'Сохранено');
      equal(find('#toast').textContent.includes('Не удалось удалить черновик'), true);
      equal((await store.list()).length, 1);
      click('[data-action="settings"]'); click('[data-action="drafts"]');
      await until(() => find('[data-discard]'), 'manual draft list');
      frame.contentWindow.confirm = () => true;
      click('[data-discard]');
      await until(async () => !(await store.list()).length, 'manual removal');
    } finally { frame.remove(); }
    await checkMigratedEditors(JSON.parse(localStorage.getItem(STORAGE_KEY)).workouts[0]);
  },
};

export const trash = {
  async 'trash preserves the entire workout and excludes it from all active views and JSON'() {
    const original = structuredClone(a);
    original.comment = 'Техника с доской';
    const block = original.blocks[0];
    block.favorite = true;
    block.favoriteName = 'Любимый блок';
    block.exercises[0].favorite = true;
    block.exercises[0].results.push({ id: 'other', round: 1, repeat: 2, timeCs: 3923 });
    block.exercises[0].results[0].extra = { note: 'Не потерять' };
    for (const migrate of [false, true]) {
      const f = migrationFixture(backupJSON([original]));
      if (migrate) await f.migrate();
      const store = f.open();
      const before = await store.getAll();
      await store.deleteWorkout(before.workouts[0]);
      const [entry] = await f.open().listTrash();
      equal(Number.isFinite(Date.parse(entry.deletedAt)), true);
      equal(entry.workout, parseBackup(backupJSON([original]))[0]);
      const [stored] = await raw(f.name, table => table.getAll(), 'trash');
      equal(stored.workout, original);
      equal(stored.workoutId, original.id);
      const current = (await f.open().getAll()).workouts;
      equal(current, []);
      equal(parseBackup(await (await store.getBackup()).blob.text()), []);
      const stats = statisticsData(current, 'all', '2021-01-01');
      equal([stats.stats.distance, stats.records, stats.favorites], [0, [], []]);
      equal(favoriteLibrary(current), []);
      equal(favoriteLibrary(current, 'exercise'), []);
      equal(monthlyReport(current, '2020-02', '2021-01-01').trainingCount, 0);
      equal(yearlyReport(current, 2020, '2021-01-01').newRecords, 0);
      const restored = await store.restoreWorkout(entry.trashId);
      equal(restored.workouts, before.workouts);
      equal((await f.open().getAll()).workouts, before.workouts);
      equal(await store.listTrash(), []);
      equal(migrate ? await raw(f.name, table => table.get(original.id)) : JSON.parse(f.source()).workouts[0], original);
      const [live] = restored.workouts;
      await store.saveWorkout({ ...live, comment: 'Снова в дневнике' }, live);
      equal((await f.open().getAll()).workouts[0].comment, 'Снова в дневнике');
    }
  },
  async 'failed or aborted trash insertion never removes the active workout'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const before = await f.open().getAll();
      for (const abort of [false, true]) {
        await intercept('add', (store, add, ...args) => {
          if (store.name !== 'trash') return add(...args);
          if (!abort) throw new DOMException('Full', 'QuotaExceededError');
          const request = add(...args);
          request.onsuccess = () => store.transaction.abort();
          return request;
        }, () => rejects(f.open().deleteWorkout(a), /Full|места|прервана/));
        equal(await f.open().getAll(), before);
        equal(await f.open().listTrash(), []);
      }
    }
  },
  async 'concurrent deletions and restorations have one winner and preserve unrelated updates'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const first = f.open(), second = f.open();
      const edited = { ...a, comment: 'Другая вкладка' };
      await second.saveWorkout(edited, a);
      await rejects(first.deleteWorkout(a), /Удаление отменено/);
      equal(await first.listTrash(), []);
      const race = async tasks => equal((await Promise.allSettled(tasks)).map(row => row.status).sort(), ['fulfilled', 'rejected']);
      await race([first.deleteWorkout(edited), second.deleteWorkout(edited)]);
      const entries = await first.listTrash();
      equal(entries.length, 1);
      const { trashId } = entries[0];
      await second.saveWorkout(workout('other'));
      await race([first.restoreWorkout(trashId), second.restoreWorkout(trashId)]);
      equal((await first.getAll()).workouts, [edited, b, workout('other')]);
      equal(await first.listTrash(), []);
    }
  },
  async 'restoration refuses an occupied ID, including the same workout brought back by import'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const store = f.open();
      const removed = await store.deleteWorkout(a);
      const [entry] = await store.listTrash();
      await f.open().replaceAll([a, b], removed.revision);
      await rejects(store.restoreWorkout(entry.trashId), /уже есть/);
      await f.open().saveWorkout({ ...a, title: 'Другая запись' }, a);
      const before = await store.getAll();
      await rejects(store.restoreWorkout(entry.trashId), /уже есть/);
      equal(await store.getAll(), before);
      equal(await store.listTrash(), [entry]);
    }
  },
  async 'failed localStorage writes leave the workout on the original side of the move'() {
    const f = migrationFixture();
    const set = f.storage.setItem;
    const deny = () => { throw new DOMException('Full', 'QuotaExceededError'); };
    f.storage.setItem = deny;
    await rejects(f.open().deleteWorkout(a), /недостаточно места/);
    equal((await f.open().getAll()).workouts, [a, b]);
    equal(await f.open().listTrash(), []);
    f.storage.setItem = set;
    await f.open().deleteWorkout(a);
    const [entry] = await f.open().listTrash();
    f.storage.setItem = deny;
    await rejects(f.open().restoreWorkout(entry.trashId), /недостаточно места/);
    equal((await f.open().getAll()).workouts, [b]);
    equal(await f.open().listTrash(), [entry]);
  },
  async 'a new tab settles interrupted localStorage moves on both sides of the final write'() {
    const f = migrationFixture();
    const stopCleanup = (method, task) => intercept(method, (store, run, ...args) => {
      if (store.name === 'trash') throw new Error('Interrupted');
      return run(...args);
    }, task);
    await stopCleanup('put', () => f.open().deleteWorkout(a));
    equal((await raw(f.name, store => store.getAll(), 'trash'))[0].pending, 1);
    const [entry] = await f.open().listTrash();
    equal(entry.workout, a);
    await stopCleanup('delete', () => f.open().restoreWorkout(entry.trashId));
    equal((await raw(f.name, store => store.getAll(), 'trash'))[0].pending, 1);
    equal(await f.open().listTrash(), []);
    equal((await f.open().getAll()).workouts, [a, b]);
  },
  async 'aborting IndexedDB restoration after workout insertion rolls back both stores'() {
    const { first, second } = fixture();
    await first.saveWorkout(a);
    await first.deleteWorkout(a);
    const [entry] = await first.listTrash();
    const before = await first.getAll();
    await intercept('add', (store, add, ...args) => {
      const request = add(...args);
      if (store.name === 'workouts') request.onsuccess = () => store.transaction.abort();
      return request;
    }, () => rejects(first.restoreWorkout(entry.trashId), /прервана/));
    equal(await second.getAll(), before);
    equal(await second.listTrash(), [entry]);
  },
  async 'a one-centisecond mismatch in trash or restored data rolls back the entire move'() {
    const { first } = fixture();
    await first.saveWorkout(a);
    const corrupt = (target, action) => intercept('add', (store, add, value) => {
      if (store.name !== target) return add(value);
      const copy = structuredClone(value);
      const changed = target === 'trash' ? copy.workout : copy;
      changed.blocks[0].exercises[0].results[0].timeCs++;
      return add(copy);
    }, action);
    await corrupt('trash', () => rejects(first.deleteWorkout(a), /прервана/));
    equal((await first.getAll()).workouts, [a]);
    equal(await first.listTrash(), []);
    await first.deleteWorkout(a);
    const [entry] = await first.listTrash();
    await corrupt('workouts', () => rejects(first.restoreWorkout(entry.trashId), /прервана/));
    equal((await first.getAll()).workouts, []);
    equal(await first.listTrash(), [entry]);
  },
  async 'legacy timed rows restore with their original result identifiers and times'() {
    const old = { id: 'old', date: a.date, createdAt: a.createdAt, type: 'timed',
      distance: 100, duration: 108, style: 'freestyle', comment: 'Тест' };
    const original = JSON.stringify({ version: 1, workouts: [old] });
    for (const migrate of [false, true]) {
      const f = migrationFixture(original);
      if (migrate) await f.migrate();
      await f.open().deleteWorkout(parseBackup(original)[0]);
      const [entry] = await f.open().listTrash();
      equal(entry.workout, parseBackup(original)[0]);
      await f.open().restoreWorkout(entry.trashId);
      equal((await f.open().getAll()).workouts, parseBackup(original));
      if (migrate) equal(await raw(f.name, table => table.get(old.id)), old);
    }
  },
  async 'purge and clear do not affect newer deletions or the active diary'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const store = f.open();
      await store.deleteWorkout(a);
      const [old] = await store.listTrash();
      await f.open().deleteWorkout(b);
      await rejects(store.clearTrash([old.trashId]), /изменилась/);
      equal((await store.listTrash()).length, 2);
      await store.purgeWorkout(old.trashId);
      await store.saveWorkout(a);
      await store.deleteWorkout(a);
      await rejects(store.purgeWorkout(old.trashId), /изменилась/);
      const entries = await store.listTrash();
      equal(entries.length, 2);
      await store.clearTrash(entries.map(row => row.trashId));
      equal(await store.listTrash(), []);
      equal((await store.getAll()).workouts, []);
    }
  },
  async 'the 30-day cutoff blocks restoration and removes expired rows only'() {
    const f = migrationFixture();
    await f.open().deleteWorkout(a);
    await f.open().deleteWorkout(b);
    const rows = await raw(f.name, store => store.getAll(), 'trash');
    const old = rows.find(row => row.workoutId === a.id);
    old.deletedAt = new Date(Date.now() - 30 * 86400000).toISOString();
    await raw(f.name, store => store.put(old), 'trash');
    await rejects(f.open().restoreWorkout(old.trashId), /изменилась/);
    await f.open().pruneTrash();
    equal((await raw(f.name, store => store.getAll(), 'trash')).map(row => row.workoutId), [b.id]);
    await f.migrate();
    const [entry] = await f.open().listTrash();
    await f.open().restoreWorkout(entry.trashId);
    equal((await f.open().getAll()).workouts, [b]);
  },
};

export const snapshots = {
  async 'local import saves the exact previous source, restore is reversible and export stays v4'() {
    const original = backupJSON([a, b]);
    const f = migrationFixture(original);
    const local = f.open();
    const saved = await local.replaceAll([b], original);
    const [entry] = await f.open().listSnapshots();
    equal([entry.reason, entry.count, Number.isFinite(Date.parse(entry.createdAt))], ['import', 2, true]);
    equal(await (await local.getSnapshotSource(entry.id)).text(), original);
    equal((await local.previewSnapshot(entry.id)).workouts, [a, b]);
    const restored = await f.open().restoreSnapshot(entry.id, saved.revision);
    equal(f.source(), original);
    equal(restored.workouts, [a, b]);
    const [undo] = await local.listSnapshots();
    equal([undo.reason, undo.count], ['restore', 1]);
    await local.restoreSnapshot(undo.id, restored.revision);
    const exported = JSON.parse(await (await local.getBackup()).blob.text());
    equal([exported.version, exported.workouts], [4, [b]]);
    equal(f.marker(), null);
  },
  async 'local snapshots survive explicit migration and can be restored without updating the old diary'() {
    const f = migrationFixture();
    await f.open().replaceAll([a], f.source());
    const [entry] = await f.open().listSnapshots();
    const local = f.source();
    await f.migrate();
    const db = f.open();
    await db.restoreSnapshot(entry.id, (await db.getAll()).revision);
    equal((await f.open().getAll()).workouts, [a, b]);
    equal(f.source(), local);
    const [undo] = await db.listSnapshots();
    equal((await db.previewSnapshot(undo.id)).workouts, [a]);
  },
  async 'snapshot write failures block import and restore in both backends'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const store = f.open();
      const saved = await store.replaceAll([b], (await store.getAll()).revision);
      const before = await store.listSnapshots();
      await intercept('add', (table, add, ...args) => {
        if (table.name === 'snapshots') throw new DOMException('Full', 'QuotaExceededError');
        return add(...args);
      }, async () => {
        await rejects(store.replaceAll([], saved.revision), /обязательный снимок|недостаточно места/);
        await rejects(store.restoreSnapshot(before[0].id, saved.revision), /обязательный снимок|недостаточно места/);
      });
      equal(await f.open().getAll(), { workouts: [b], revision: saved.revision });
      equal(await store.listSnapshots(), before);
    }
  },
  async 'a failed localStorage write in a full archive preserves the oldest selected snapshot for retry'() {
    const f = migrationFixture();
    const store = f.open();
    for (let i = 0; i < SNAPSHOT_LIMIT; i++) await store.replaceAll([workout('day-' + i)], f.source());
    const archive = await store.listSnapshots();
    const oldest = archive.at(-1);
    const current = f.source();
    const set = f.storage.setItem;
    f.storage.setItem = () => { throw new DOMException('Full', 'QuotaExceededError'); };
    await rejects(store.restoreSnapshot(oldest.id, current), /недостаточно места/);
    equal(f.source(), current);
    equal(archive.length, SNAPSHOT_LIMIT);
    equal(await store.listSnapshots(), archive);
    await rejects(store.replaceAll([], current), /недостаточно места/);
    equal(await store.listSnapshots(), archive);
    equal(f.source(), current);
    equal((await store.previewSnapshot(oldest.id)).workouts, [a, b]);
    f.storage.setItem = set;
    await store.restoreSnapshot(oldest.id, current);
    equal((await store.getAll()).workouts, [a, b]);
  },
  async 'aborting the snapshot transaction prevents a localStorage replacement'() {
    const f = migrationFixture();
    const current = f.source();
    await intercept('add', (store, add, ...args) => {
      const request = add(...args);
      if (store.name === 'snapshots') request.onsuccess = () => store.transaction.abort();
      return request;
    }, () => rejects(f.open().replaceAll([], current), /обязательный снимок/));
    equal(f.source(), current);
    equal(await f.open().listSnapshots(), []);
  },
  async 'read-back mismatch inside restore aborts the diary and snapshot transaction'() {
    const { first } = fixture();
    const saved = await first.saveWorkout(a);
    const empty = await first.replaceAll([], saved.revision);
    const before = await first.listSnapshots();
    await intercept('add', (store, add, row) =>
      add(store.name === 'workouts' ? { ...row, comment: 'Изменено' } : row),
    () => rejects(first.restoreSnapshot(before[0].id, empty.revision), /не совпадают/));
    equal(await first.getAll(), { workouts: [], revision: empty.revision });
    equal(await first.listSnapshots(), before);
  },
  async 'interrupted IndexedDB restore rolls back the new snapshot, all rows and revision'() {
    const { first, second } = fixture();
    const initial = await first.replaceAll([a, b], null);
    const saved = await first.replaceAll([b], initial.revision);
    const before = await first.listSnapshots();
    let interrupted = false;
    await intercept('add', (table, add, ...args) => {
      const request = add(...args);
      if (table.name === 'workouts') request.onsuccess = () => { interrupted = true; table.transaction.abort(); };
      return request;
    }, () => rejects(first.restoreSnapshot(before[0].id, saved.revision), /прервана/));
    equal(interrupted, true);
    equal(await second.getAll(), { workouts: [b], revision: saved.revision });
    equal(await second.listSnapshots(), before);
    await second.restoreSnapshot(before[0].id, saved.revision);
    equal((await first.getAll()).workouts, [a, b]);
    const [undo] = await first.listSnapshots();
    equal((await first.previewSnapshot(undo.id)).workouts, [b]);
  },
  async 'a valid-looking time changed in a snapshot fails checksum verification'() {
    const { name, first } = fixture();
    const initial = await first.saveWorkout(a);
    const saved = await first.replaceAll([], initial.revision);
    const [entry] = await first.listSnapshots();
    const row = await raw(name, store => store.get(entry.id), 'snapshots');
    row.data = row.data.replace('3871', '3872');
    await raw(name, store => store.put(row), 'snapshots');
    await rejects(first.previewSnapshot(entry.id), /повреждён/);
    await rejects(first.restoreSnapshot(entry.id, saved.revision), /повреждён/);
    equal((await first.getAll()).workouts, []);
    equal((await first.listSnapshots()).length, 1);
  },
  async 'restore rejects stale previews and preserves another tab’s changes'() {
    for (const migrate of [false, true]) {
      const f = migrationFixture();
      if (migrate) await f.migrate();
      const first = f.open();
      const saved = await first.replaceAll([b], (await first.getAll()).revision);
      const [entry] = await first.listSnapshots();
      await f.open().saveWorkout(a);
      await rejects(first.restoreSnapshot(entry.id, saved.revision), /отменён/);
      equal((await first.getAll()).workouts, [b, a]);
      equal((await first.listSnapshots()).length, 1);
    }
  },
  async 'retention evicts oldest snapshots by ID and actual UTF-8 bytes'() {
    const { name, first } = fixture();
    let revision = null;
    for (let i = 0; i < SNAPSHOT_LIMIT + 2; i++) {
      ({ revision } = await first.replaceAll([workout('exercise-' + i)], revision));
    }
    const list = await first.listSnapshots();
    equal(list.length, SNAPSHOT_LIMIT);
    equal(list.at(-1).id, 3);
    const archive = snapshotArchive({ name });
    const data = 'я'.repeat(SNAPSHOT_BYTES / 2);
    const large = await makeSnapshot('local', data, null, 'import');
    await archive.save(large);
    await archive.save(large);
    await archive.save(large);
    equal((await first.listSnapshots()).map(row => row.bytes), Array(3).fill(ARCHIVE_BYTES / 3));
    await archive.save(await makeSnapshot('local', 'x', null, 'import'));
    equal((await first.listSnapshots()).map(row => row.bytes), [1, SNAPSHOT_BYTES, SNAPSHOT_BYTES]);
    await rejects(makeSnapshot('local', data + 'x', null, 'import'), /превышает/);
  },
};

export const limits = {
  async 'oversized existing diary allows recovery and gradual reduction but no replacement or growth'() {
    const { first, name } = fixture();
    const large = { ...extendedWorkout(), padding: '' };
    const state = diaryState([large], null);
    large.padding = 'x'.repeat(ACTIVE_BYTES - diaryBytes([large], state));
    const extra = { ...b, id: 'extra' };
    await first.replaceAll([b, extra, a], null);
    await raw(name, store => store.put(large));
    const before = await first.getAll();
    equal(before.oversized, true);
    equal(Boolean(before.warning), true);
    const archive = await first.listSnapshots();
    await rejects(first.replaceAll([], before.revision), /32 МиБ/);
    await rejects(first.saveWorkout(workout('more')), /32 МиБ/);
    equal((await first.getAll()).revision, before.revision);
    equal(await first.listSnapshots(), archive);
    equal(JSON.stringify(parseBackup(await (await first.getRecoveryBackup()).text())) === JSON.stringify(before.workouts), true);
    equal((await first.deleteWorkout(extra)).oversized, true);
    const reduced = await first.deleteWorkout(b);
    equal(Boolean(reduced.oversized), false);
    equal(JSON.stringify(reduced.workouts) === JSON.stringify([large]), true);
    await rejects(first.saveWorkout({ ...large, padding: large.padding + 'x' }, large), /32 МиБ/);
    const cleared = await first.replaceAll([], reduced.revision);
    const [snapshot] = await first.listSnapshots();
    equal(snapshot.bytes, ACTIVE_BYTES);
    const restored = await first.restoreSnapshot(snapshot.id, cleared.revision);
    equal(JSON.stringify(restored.workouts) === JSON.stringify([large]), true);
    equal((await first.listTrash()).length, 2);
  },
};

export const migration = {
  async 'missing migration flag selects the newer indexed diary even after deletion of all rows'() {
    const f = migrationFixture();
    const old = f.source();
    await f.migrate();
    const active = f.open();
    await active.deleteWorkout(a);
    f.storage.removeItem(MIGRATION_KEY);
    equal((await f.open().getAll()).workouts, [b]);
    equal(parseBackup(await (await f.open().getBackup()).blob.text()), [b]);
    await f.open().deleteWorkout(b);
    equal((await f.open().getAll()).workouts, []);
    equal((await f.migrate()).status, 'already-migrated');
    equal(f.source(), old);
    const blocked = createDiaryStore({ ...f.options, getFactory() { throw new Error('Denied'); } });
    await rejects(blocked.getAll(), /прочитать/);
    await rejects(blocked.replaceAll([], old), /прочитать/);
    equal(f.source(), old);
  },
  async 'v1 schema upgrade adds the snapshot store without touching the existing diary'() {
    const { name, first } = fixture();
    await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('workouts', { keyPath: 'id' }).add(a);
        request.result.createObjectStore('meta').put({ revision: 'old', order: [a.id] }, 'diary');
      };
      request.onsuccess = () => { request.result.close(); resolve(); };
      request.onerror = () => reject(request.error);
    });
    equal(await first.getAll(), { workouts: [a], revision: 'old' });
    await first.replaceAll([b], 'old');
    const [entry] = await first.listSnapshots();
    equal((await first.previewSnapshot(entry.id)).workouts, [a]);
  },
  async 'startup does not migrate, explicit copy matches all fields, nested extras and order'() {
    const entry = structuredClone(a);
    entry.createdAt = '2020-02-03T13:00:00+03:00';
    entry.comment = 'Длинная серия';
    entry.legacy = { manualDurationCs: 120035 };
    entry.extra = { note: 'Данные расширения', flags: [true, false, null] };
    const block = entry.blocks[0], exercise = block.exercises[0];
    block.favorite = true;
    block.favoriteName = 'Серия';
    block.restBetweenCs = 1050;
    exercise.favoriteName = 'В ластах';
    exercise.results.push({ id: 'first', round: 1, repeat: 1, timeCs: 3899 });
    exercise.results[0].extra = { original: '0:38.71' };
    const original = backupJSON([entry, b]);
    const f = migrationFixture(original);
    const local = f.open();
    equal((await local.getAll()).workouts, parseBackup(original));
    equal((await indexedDB.databases()).some(info => info.name === f.name), false);
    equal(f.marker(), null);
    equal(await f.migrate(), { status: 'migrated', count: 2 });
    equal(f.source(), original);
    equal(await raw(f.name, records => records.getAll()), [b, entry]);
    const migrated = await f.open().getAll();
    equal(migrated.workouts, [entry, b]);
    equal(JSON.parse(await (await f.open().getBackup()).blob.text()).workouts, [entry, b]);
    equal(await f.migrate(), { status: 'already-migrated', count: 2 });
    equal(await f.open().getAll(), migrated);
    await rejects(local.saveWorkout(workout('old-tab')), /заблокирована/);
    await rejects(local.getBackup(), /прочитать/);
    equal(f.source(), original);
  },
  async 'v1 and v3 retain raw historical fields and use the established normalization on read'() {
    const timed = { id: 'v1', date: a.date, createdAt: a.createdAt, type: 'timed', distance: 100,
      duration: 108, style: 'freestyle', comment: 'Первая тренировка' };
    const rounds = structuredClone(a);
    const exercise = rounds.blocks[0].exercises[0];
    delete exercise.repeats;
    exercise.resultMode = 'rounds';
    delete exercise.results[0].repeat;
    for (const [version, entry] of [[1, timed], [3, rounds]]) {
      const source = JSON.stringify({ version, workouts: [entry] });
      const f = migrationFixture(source);
      await f.migrate();
      equal(f.source(), source);
      equal(await raw(f.name, records => records.getAll()), [entry]);
      equal((await f.open().getAll()).workouts, parseBackup(source));
    }
  },
  async 'v2 data stays exact on disk and reads with the original legacy result IDs and times'() {
    const old = { id: 'old', date: a.date, createdAt: a.createdAt, title: 'До обновления', comment: '',
      distance: null, duration: 360, style: '', exercises: [{ id: 'swim', distance: 100, style: 'freestyle',
        description: 'Разминка', timed: true, duration: 95, result: 91 }] };
    const original = JSON.stringify({ version: 2, workouts: [old] });
    const f = migrationFixture(original);
    await f.migrate();
    equal(await raw(f.name, records => records.getAll()), [old]);
    const [expected] = parseBackup(original);
    equal((await f.open().getAll()).workouts, [expected]);
    await f.open().saveWorkout(a);
    equal(parseBackup(await (await f.open().getRecoveryBackup()).text()), [expected, a]);
    await f.open().saveWorkout({ ...expected, title: 'После обновления' }, expected);
    equal((await f.open().getAll()).workouts, [{ ...expected, title: 'После обновления' }, a]);
    equal(f.source(), original);
  },
  async 'invalid JSON, duplicate IDs and invalid times never start a transfer'() {
    const invalid = structuredClone(a);
    invalid.blocks[0].exercises[0].results[0].timeCs = -1;
    for (const source of ['{', backupJSON([a, a]), backupJSON([invalid])]) {
      const f = migrationFixture(source);
      await rejects(f.migrate(), /JSON|идентификатор|Результат/);
      equal(f.source(), source);
      equal(f.marker(), null);
      equal((await f.target.getAll()).revision, null);
    }
    equal((await migrationFixture(null).migrate()).status, 'no-source');
  },
  async 'existing databases are never replaced, even if intentionally emptied'() {
    const f = migrationFixture();
    await f.target.saveWorkout(b);
    const before = await f.target.getAll();
    await rejects(f.migrate(), /Перезапись запрещена/);
    equal(await f.target.getAll(), before);
    await f.target.deleteWorkout(b);
    const emptied = await f.target.getAll();
    await rejects(f.migrate(), /Перезапись запрещена/);
    equal(await f.target.getAll(), emptied);
    equal(f.marker(), null);
  },
  async 'interruption after an insert rolls back all rows and retry is safe'() {
    const f = migrationFixture();
    const original = f.source();
    await intercept('add', (store, add, ...args) => {
      const req = add(...args);
      if (store.name === 'workouts') req.onsuccess = () => store.transaction.abort();
      return req;
    }, () => rejects(f.migrate(), /прервана/));
    equal(await f.target.getAll(), { workouts: [], revision: null });
    equal(f.marker(), null);
    equal(f.source(), original);
    await f.migrate();
    equal((await f.open().getAll()).workouts, [a, b]);
  },
  async 'abort after setting pending but before commit can be retried without any partial diary'() {
    const f = migrationFixture();
    const set = f.storage.setItem;
    let writer;
    await intercept('add', (store, add, ...args) => {
      writer = store.transaction;
      return add(...args);
    }, async () => {
      f.storage.setItem = (key, value) => {
        set(key, value);
        if (value.startsWith('pending:')) writer.abort();
      };
      await rejects(f.migrate(), /прервана/);
    });
    equal(f.marker().startsWith('pending:'), true);
    equal(await f.target.getAll(), { workouts: [], revision: null });
    await rejects(f.open().getAll(), /прочитать/);
    f.storage.setItem = set;
    await f.migrate();
    equal((await f.open().getAll()).workouts, [a, b]);
  },
  async 'interruption after commit resumes by verification without reinserting rows'() {
    const f = migrationFixture();
    const set = f.storage.setItem;
    f.storage.setItem = (key, value) => {
      if (value.startsWith('active:')) throw new DOMException('Interrupted', 'QuotaExceededError');
      set(key, value);
    };
    await rejects(f.migrate(), /Interrupted/);
    equal(f.marker().startsWith('pending:'), true);
    const committed = await f.target.getAll();
    equal(committed.workouts, [a, b]);
    await rejects(f.open().getAll(), /прочитать/);
    f.storage.setItem = set;
    await intercept('add', () => { throw new Error('Unexpected reinsert'); }, f.migrate);
    equal(await f.open().getAll(), committed);
  },
  async 'a one-centisecond difference in an inserted row aborts the migration'() {
    const f = migrationFixture();
    await intercept('add', (store, add, row, ...args) => {
      const copy = structuredClone(row);
      if (store.name === 'workouts') copy.blocks[0].exercises[0].results[0].timeCs++;
      return add(copy, ...args);
    }, () => rejects(f.migrate(), /не совпадает/));
    equal(await f.target.getAll(), { workouts: [], revision: null });
    equal(f.marker(), null);
  },
  async 'concurrent migration and a queued local writer cannot duplicate or overwrite a transfer'() {
    const f = migrationFixture();
    const local = f.open();
    const original = f.source();
    const [one, two, write] = await Promise.allSettled([f.migrate(), f.migrate(), local.saveWorkout(workout('next'))]);
    equal([one.value.status, two.value.status], ['migrated', 'already-migrated']);
    equal(write.status, 'rejected');
    equal(write.reason.message.includes('заблокирована'), true);
    equal(f.source(), original);
    equal((await f.open().getAll()).workouts, [a, b]);
  },
  async 'a source modified outside the lock before verification cancels the copy'() {
    const f = migrationFixture();
    const changed = backupJSON([b]);
    await intercept('add', (store, add, ...args) => {
      const req = add(...args);
      if (store.name === 'workouts') req.onsuccess = () => f.storage.setItem(STORAGE_KEY, changed);
      return req;
    }, () => rejects(f.migrate(), /другой вкладке/));
    equal(f.source(), changed);
    equal(f.marker(), null);
    equal((await f.target.getAll()).revision, null);
    await f.migrate();
    equal((await f.open().getAll()).workouts, [b]);
  },
  async 'no locks, denied access and open errors cannot activate a new backend'() {
    const f = migrationFixture();
    const original = f.source();
    await rejects(migrateToIndexedDB({ ...f.options, getLocks: () => null }), /Web Locks/);
    await rejects(migrateToIndexedDB({ ...f.options, getFactory() { throw new Error('Denied'); } }), /Denied/);
    await rejects(migrateToIndexedDB({ ...f.options, getStorage() { throw new Error('No access'); } }), /No access/);
    equal(f.marker(), null);
    equal(f.source(), original);
    equal((await f.open().getAll()).workouts, [a, b]);
  },
};

export const recovery = {
  async 'R2 local preview is read-only and a confirmed missing database round-trips all fields'() {
    const rows = [extendedWorkout(), b];
    const source = '  ' + backupJSON(rows) + '\n';
    const f = recoveryFixture(source), marker = f.marker(), store = f.open();
    await rejects(store.getAll(), /не найдена/);
    const preview = await store.previewRecovery();
    equal([preview.localCopy, preview.target, preview.workouts], [true, 'missing', rows]);
    equal((await indexedDB.databases()).some(info => info.name === f.name), false);
    preview.workouts.reverse(); // Never write mutable display data.
    equal((await preview.confirm()).workouts, rows);
    await rejects(preview.confirm(), /заново/);
    await rejects(f.open().previewRecovery(), /уже есть/);
    equal((await f.open().getAll()).workouts, rows);
    equal(JSON.parse(await (await f.open().getBackup()).blob.text()).workouts, rows);
    equal([f.marker(), f.source()], [marker, source]);
  },
  async 'R2 external file restores empty schema without metadata even with a broken old source'() {
    const f = recoveryFixture('{broken'), marker = f.marker(), store = f.open();
    await f.target.getAll();
    await rejects(store.getAll(), /прочитать/);
    await rejects(store.previewRecovery(), /JSON/);
    const rows = [extendedWorkout(), b];
    const preview = await store.previewRecovery(backupJSON(rows));
    equal([preview.localCopy, preview.target], [false, 'empty']);
    equal((await preview.confirm()).workouts, rows);
    equal(JSON.parse(await (await f.open().getBackup()).blob.text()).workouts, rows);
    equal([f.marker(), f.source()], [marker, '{broken']);
  },
  async 'R2 historical v1–v3 sources keep raw records and reopen with the standard importer view'() {
    const common = { id: 'old', date: a.date, createdAt: a.createdAt, comment: 'До переноса' };
    const old = { ...common, type: 'timed', distance: 100, duration: 108, style: 'freestyle' };
    const second = { ...common, title: 'Архив', distance: null, duration: 360, style: '',
      exercises: [{ id: 'swim', distance: 100, style: 'freestyle', description: '', timed: true, duration: 95, result: 91 }] };
    const third = extendedWorkout();
    const exercise = third.blocks[0].exercises[0];
    delete exercise.repeats;
    exercise.resultMode = 'rounds';
    delete exercise.results[0].repeat;
    for (const [version, row] of [[1, old], [2, second], [3, third]]) {
      const text = JSON.stringify({ version, workouts: [row] });
      const f = recoveryFixture(null);
      const preview = await f.open().previewRecovery(text);
      await preview.confirm();
      equal(await raw(f.name, s => s.getAll()), [row]);
      equal((await f.open().getAll()).workouts, parseBackup(text));
      equal(parseBackup(await (await f.open().getBackup()).blob.text()), parseBackup(text));
    }
  },
  async 'R2 both sources enforce strict validation and refuse uncertain storage or missing locks'() {
    const invalid = structuredClone(a);
    invalid.blocks[0].rounds = 10001;
    const f = recoveryFixture(backupJSON([invalid]));
    const store = f.open();
    await rejects(store.previewRecovery(), /огранич|много|превыш|допуст|круг|проход|выполн/i);
    await rejects(store.previewRecovery('{'), /JSON/);
    await rejects(store.previewRecovery(backupJSON([])), /нет тренировок/);
    const file = backupJSON([a]);
    await rejects(createDiaryStore({ ...f.options, getLocks: () => null }).previewRecovery(file), /Web Locks/);
    for (const databases of [async () => { throw new Error('Denied'); }, async () => [{ name: f.name }]]) {
      const factory = { databases, open: indexedDB.open.bind(indexedDB) };
      await rejects(createDiaryStore({ ...f.options, getFactory: () => factory }).previewRecovery(file), /Denied|изменилось/);
    }
    equal((await indexedDB.databases()).some(info => info.name === f.name), false);
  },
  async 'R2 existing workouts, ambiguous metadata and auxiliary stores independently prevent recovery'() {
    for (const table of ['workouts', 'meta', 'snapshots', 'trash', 'drafts']) {
      const f = recoveryFixture(), marker = f.marker();
      await f.target.getAll();
      const preview = await f.open().previewRecovery();
      const row = table === 'workouts' ? extendedWorkout() : { id: 1, trashId: 'kept', data: 'original' };
      await raw(f.name, s => table === 'meta' ? s.add(row, 'unknown') : s.add(row), table);
      await rejects(preview.confirm(), /уже есть/);
      await rejects(f.open().previewRecovery(), /уже есть/);
      equal(await raw(f.name, s => s.getAll(), table), [row]);
      equal(f.marker(), marker);
    }
  },
  async 'R2 another tab changes the marker, original or database after preview'() {
    for (const key of [MIGRATION_KEY, STORAGE_KEY, null]) {
      const f = recoveryFixture();
      const preview = await f.open().previewRecovery(backupJSON([b]));
      if (key) f.storage.setItem(key, key === STORAGE_KEY ? backupJSON([b]) : 'active:' + crypto.randomUUID());
      else await f.target.getAll();
      await rejects(preview.confirm(), /изменил/);
      equal((await indexedDB.databases()).some(info => info.name === f.name), !key);
    }
  },
  async 'R2 an auxiliary write immediately before the final transaction is protected'() {
    const f = recoveryFixture();
    await f.target.getAll();
    const preview = await f.open().previewRecovery();
    const draft = { id: 'late', value: 'new' };
    await intercept('transaction', (db, begin, stores, mode, ...rest) => {
      if (db.name === f.name && mode === 'readwrite') {
        begin('drafts', 'readwrite').objectStore('drafts').add(draft);
      }
      return begin(stores, mode, ...rest);
    }, () => rejects(preview.confirm(), /уже есть/), IDBDatabase.prototype);
    equal(await raw(f.name, s => s.getAll(), 'drafts'), [draft]);
    equal(await raw(f.name, s => s.count()), 0);
    equal(await raw(f.name, s => s.count(), 'meta'), 0);
  },
  async 'R2 simultaneous confirmations have exactly one winner'() {
    const f = recoveryFixture(null);
    const plans = await Promise.all([a, b].map(row => f.open().previewRecovery(backupJSON([row]))));
    const attempts = await Promise.allSettled(plans.map(plan => plan.confirm()));
    const winners = attempts.filter(result => result.status === 'fulfilled');
    equal(winners.length, 1);
    equal((await f.open().getAll()).workouts, winners[0].value.workouts);
    equal(f.source(), null);
  },
  async 'R2 quota failure, transaction abort and incorrect write all roll back and permit a fresh attempt'() {
    for (const fault of ['quota', 'abort', 'corrupt', 'metadata']) {
      const f = recoveryFixture(), marker = f.marker(), original = f.source();
      const preview = await f.open().previewRecovery();
      await intercept('add', (store, add, value, ...rest) => {
        if (store.name === 'meta' && fault === 'quota') throw new DOMException('Full', 'QuotaExceededError');
        if (store.name === 'meta' && fault === 'metadata') value.revision = 'changed';
        if (store.name === 'workouts' && fault === 'corrupt') value.blocks[0].exercises[0].results[0].timeCs++;
        const request = add(value, ...rest);
        if (store.name === 'meta' && fault === 'abort') request.onsuccess = () => store.transaction.abort();
        return request;
      }, async () => {
        const error = await rejects(preview.confirm(), /Full|прервана|не совпадает/);
        if (fault === 'quota') equal(error.name, 'QuotaExceededError');
      });
      for (const table of ['workouts', 'meta']) equal(await raw(f.name, s => s.count(), table), 0);
      equal([f.marker(), f.source()], [marker, original]);
      equal((await (await f.open().previewRecovery()).confirm()).workouts, [a, b]);
    }
  },
  async 'R2 interruption immediately after commit needs no marker write and no replay'() {
    const f = recoveryFixture(), marker = f.marker(), source = f.source();
    const preview = await f.open().previewRecovery();
    let writing = false;
    await intercept('transaction', (db, begin, stores, mode, ...rest) => {
      if (db.name === f.name && mode === 'readwrite') writing = true;
      if (writing && mode === 'readonly') throw new Error('Interrupted');
      return begin(stores, mode, ...rest);
    }, () => rejects(preview.confirm(), /Interrupted/), IDBDatabase.prototype);
    equal([f.marker(), f.source()], [marker, source]);
    equal((await f.open().getAll()).workouts, [a, b]);
    await rejects(f.open().previewRecovery(), /уже есть/);
  },
  async 'active empty, unavailable or missing IndexedDB never falls back to the old diary'() {
    const f = migrationFixture();
    const original = f.source();
    await f.migrate();
    const db = f.open();
    await db.replaceAll([], (await db.getAll()).revision);
    equal(await f.migrate(), { status: 'already-migrated', count: 0 });
    equal((await f.open().getAll()).workouts, []);
    const denied = createDiaryStore({ ...f.options, getFactory() { throw new Error('Denied'); } });
    equal((await rejects(denied.getAll(), /прочитать/)).code, 'unavailable');
    await rejects(denied.getBackup(), /прочитать/);
    equal(denied.getPreMigrationSource(), original);
    const marker = f.marker();
    await new Promise((resolve, reject) => {
      const drop = indexedDB.deleteDatabase(f.name);
      drop.onsuccess = resolve;
      drop.onerror = () => reject(drop.error);
    });
    equal((await rejects(f.migrate(), /прочитать/)).code, 'missing');
    const missing = f.open();
    equal((await rejects(missing.getAll(), /прочитать/)).code, 'missing');
    await rejects(missing.getBackup(), /не найдена/);
    equal(await missing.getRecoveryBackup(), null);
    equal(missing.getPreMigrationSource(), original);
    await rejects(missing.listTrash(), /не найдена/);
    await rejects(missing.listSnapshots(), /не найдена/);
    await rejects(f.open().saveWorkout(a), /прочитать/);
    // Enumeration can be unavailable or become stale before the open request.
    for (const databases of [undefined, async () => [{ name: f.name }]]) {
      const factory = { databases, open: indexedDB.open.bind(indexedDB) };
      const race = createDiaryStore({ ...f.options, getFactory: () => factory });
      equal((await rejects(race.getAll(), /не найдена/)).code, 'missing');
      equal((await indexedDB.databases()).some(info => info.name === f.name), false);
    }
    equal(f.marker(), marker);
    equal(f.source(), original);
  },
  async 'migrated reads never upgrade an older database with missing metadata'() {
    const f = migrationFixture();
    const marker = 'active:' + crypto.randomUUID();
    f.storage.setItem(MIGRATION_KEY, marker);
    const original = f.source();
    await new Promise((resolve, reject) => {
      const request = indexedDB.open(f.name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('workouts', { keyPath: 'id' }).add(a);
        request.result.createObjectStore('meta');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(); };
    });
    const store = f.open();
    await rejects(store.getAll(), /Служебные данные/);
    await rejects(store.getBackup(), /Служебные данные/);
    equal(store.getPreMigrationSource(), original);
    equal((await indexedDB.databases()).find(db => db.name === f.name).version, 1);
    equal(await raw(f.name, table => table.getAll()), [a]);
    equal(f.marker(), marker);
  },
  async 'migrated reads distinguish broken metadata, foreign migration and invalid records without writes'() {
    const f = migrationFixture('  ' + backupJSON([extendedWorkout(), b]) + '\n');
    const original = f.source();
    equal(await f.migrate(), { status: 'migrated', count: 2 });
    const marker = f.marker();
    const state = await raw(f.name, store => store.get('diary'), 'meta');
    const before = async () => Promise.all(['meta', 'workouts', 'snapshots', 'trash', 'drafts'].map(
      table => raw(f.name, store => store.getAll(), table)));
    async function check(code, message) {
      const rows = await before();
      const store = f.open();
      equal((await rejects(store.getAll(), message)).code, code);
      equal((await rejects(store.getBackup(), message)).code, code);
      equal(store.getPreMigrationSource(), original);
      equal(await before(), rows);
      equal(f.marker(), marker);
      equal(f.source(), original);
    }
    await raw(f.name, store => store.delete('diary'), 'meta');
    await check('metadata', /Служебные данные/);
    await raw(f.name, store => store.put({ ...state, order: [] }, 'diary'), 'meta');
    await check('metadata', /Служебные данные/);
    await raw(f.name, store => store.put({ ...state, migrationId: crypto.randomUUID() }, 'diary'), 'meta');
    await check('mismatch', /не совпадает/);
    await raw(f.name, store => store.put(state, 'diary'), 'meta');
    await raw(f.name, store => store.put({ ...a, date: 'invalid' }));
    await check('read', /Ошибка чтения записей/);
  },
};

export const operations = {
  async 'v4 stores individual workouts by ID, preserves order and returns previous data'() {
    const { name, first, open } = fixture();
    const empty = await first.getAll();
    equal(empty.workouts, []);
    const saved = await first.replaceAll([a, b], empty.revision);
    equal(await open().getAll(), { workouts: [a, b], revision: saved.revision });
    equal(await raw(name, (store, db) => {
      equal(db.version, 4);
      equal(store.keyPath, 'id');
      return store.getAll();
    }), [b, a]);
    const edited = { ...a, title: 'Изменено' };
    const result = await first.saveWorkout(edited, a);
    equal(result.previous, [a, b]);
    equal(result.workouts, [edited, b]);
    equal((await first.deleteWorkout(edited)).previous, [edited, b]);
    equal((await open().getAll()).workouts, [b]);
  },
  async 'warm single writes use keyed reads and exact UTF-8 totals without a full diary read'() {
    const { name, first } = fixture();
    const entry = extendedWorkout();
    await first.replaceAll([entry, b], null);
    const verify = async expected => {
      const totals = await raw(name, store => store.get('usage'), 'meta');
      const state = await raw(name, store => store.get('diary'), 'meta');
      const bytes = text => new TextEncoder().encode(text).length;
      equal(totals.revision, state.revision);
      equal(state.order, expected.map(item => item.id));
      equal(totals.count, expected.length);
      equal(totals.stored, bytes(JSON.stringify(expected)));
      equal(totals.normalized, totals.stored);
      equal(totals.backup, bytes(backupJSON(expected)));
    };
    const other = workout('extra');
    const edited = { ...entry, title: 'Бассейн 🏊', comment: 'Линия\n"2"' };
    let keyed = 0, full = 0;
    await intercept('getAll', (table, read, ...args) => {
      if (table.name === 'workouts') full++;
      return read(...args);
    }, () => intercept('get', (table, read, key) => {
      if (table.name === 'workouts') keyed++;
      return read(key);
    }, async () => {
      await first.saveWorkout(other);
      await verify([entry, b, other]);
      await first.saveWorkout(edited, entry);
      await verify([edited, b, other]);
      await first.deleteWorkout(b);
      await verify([edited, other]);
      const [deleted] = await first.listTrash();
      await first.restoreWorkout(deleted.trashId);
      await verify([edited, b, other]);
    }));
    equal(full, 0);
    equal(keyed >= 4, true);
    equal(parseBackup(await (await first.getBackup()).blob.text()), [edited, b, other]);
  },
  async 'usage mismatch rebuilds counters transactionally and a failed repair preserves the old revision'() {
    const { first, name } = fixture();
    const original = await first.saveWorkout(a);
    const counters = await raw(name, store => store.get('usage'), 'meta');
    const corrupt = { ...counters, stored: -100, backup: 1 };
    await raw(name, store => store.put(corrupt, 'usage'), 'meta');
    await intercept('put', (store, put, value, key) => {
      if (store.name === 'meta' && key === 'usage') throw new DOMException('Full', 'QuotaExceededError');
      return key === undefined ? put(value) : put(value, key);
    }, () => rejects(first.saveWorkout(b), /недостаточно места/));
    equal(await raw(name, store => store.get('usage'), 'meta'), corrupt);
    equal(await first.getAll(), { workouts: [a], revision: original.revision });
    let reads = 0;
    await intercept('getAll', (store, read, ...args) => {
      if (store.name === 'workouts') reads++;
      return read(...args);
    }, () => first.saveWorkout(b));
    equal(reads, 1);
    const actual = await raw(name, store => store.get('usage'), 'meta');
    equal(actual.backup, new Blob([backupJSON([a, b])]).size);
    equal(actual.stored, new Blob([JSON.stringify([a, b])]).size);
    await raw(name, store => store.delete('usage'), 'meta');
    await first.deleteWorkout(b);
    const repaired = await raw(name, store => store.get('usage'), 'meta');
    equal({ ...repaired, revision: original.revision }, counters);
  },
  async 'a stale verified view reloads before merging and never overwrites a concurrent edit'() {
    const { first, second } = fixture();
    await first.saveWorkout(a);
    const loaded = await second.getAll();
    loaded.workouts.length = 0;
    const changed = { ...a, title: 'Из другой вкладки' };
    await first.saveWorkout(changed, a);
    const saved = await second.saveWorkout(b);
    equal(saved.previous, [changed]);
    equal(saved.workouts, [changed, b]);
    await rejects(second.deleteWorkout(a), /изменена/);
    equal((await first.getAll()).workouts, [changed, b]);
  },
  async 'aborted warm write never publishes its row or size delta, even on immediate retry'() {
    const { first, name } = fixture();
    await first.saveWorkout(a);
    const prior = await raw(name, store => store.get('usage'), 'meta');
    await intercept('put', (store, put, ...args) => {
      const request = put(...args);
      if (store.name === 'meta' && args[1] === 'usage') request.onsuccess = () => store.transaction.abort();
      return request;
    }, () => rejects(first.saveWorkout({ ...a, title: 'Отменено' }, a), /прервана/));
    equal(await raw(name, store => store.get('usage'), 'meta'), prior);
    const result = await first.saveWorkout(b);
    equal(result.previous, [a]);
    equal(result.workouts, [a, b]);
    const counters = await raw(name, store => store.get('usage'), 'meta');
    equal(counters.backup, (await first.getBackup()).blob.size);
  },
  async 'raw legacy rows and normalized export sizes remain exact through empty and mixed diaries'() {
    const old = { id: 'old', date: a.date, createdAt: a.createdAt, type: 'timed',
      distance: 100, duration: 108, style: 'freestyle', comment: 'Тест' };
    const source = JSON.stringify({ version: 1, workouts: [old] });
    const f = migrationFixture(source);
    await f.migrate();
    const store = f.open();
    const [migrated] = (await store.getAll()).workouts;
    async function verify(rawRows, normalized) {
      const counters = await raw(f.name, table => table.get('usage'), 'meta');
      equal(counters.stored, new Blob([JSON.stringify(rawRows)]).size);
      equal(counters.normalized, new Blob([JSON.stringify(normalized)]).size);
      equal(counters.backup, new Blob([backupJSON(normalized)]).size);
    }
    await store.deleteWorkout(migrated);
    await verify([], []);
    await store.restoreWorkout((await store.listTrash())[0].trashId);
    await verify([old], [migrated]);
    await store.saveWorkout(a);
    await verify([old, a], [migrated, a]);
    const edited = { ...migrated, comment: 'Проверка' };
    await store.saveWorkout(edited, migrated);
    await verify([edited, a], [edited, a]);
    equal(parseBackup(await (await store.getBackup()).blob.text()), [edited, a]);
  },
  async 'simultaneous inserts on different connections preserve both workouts'() {
    const { first, second } = fixture();
    const writes = await Promise.all([first.saveWorkout(a), second.saveWorkout(b)]);
    equal(writes.map(item => item.previous.length).sort(), [0, 1]);
    equal((await first.getAll()).workouts.map(item => item.id).sort(), ['a', 'z']);
    await rejects(first.saveWorkout(a), /идентификатором/);
  },
  async 'competing edits have one winner and stale deletion is rejected'() {
    const { first, second } = fixture();
    await first.saveWorkout(a);
    const edits = await Promise.allSettled([first.saveWorkout({ ...a, title: 'Утро' }, a),
      second.saveWorkout({ ...a, title: 'Вечер' }, a)]);
    equal(edits.map(edit => edit.status).sort(), ['fulfilled', 'rejected']);
    equal(edits.find(edit => edit.status === 'rejected').reason.message.includes('Сохранение отменено'), true);
    await rejects(first.deleteWorkout(a), /Удаление отменено/);
    const { workouts, revision } = edits.find(edit => edit.status === 'fulfilled').value;
    equal(await first.getAll(), { workouts, revision });
  },
  async 'historical backup keeps all original rows when 10 001 executions prevent import'() {
    const old = extendedWorkout();
    old.blocks[0].rounds = 10001;
    old.blocks[0].exercises[0].repeats = 1;
    const entries = [old, b];
    const f = migrationFixture(backupJSON(entries));
    await f.migrate();
    const store = f.open();
    const before = await store.getAll();
    await rejects(store.getBackup(), /Несовместимых тренировок — 1 из 2.*10 000 выполнений/);
    const emergency = JSON.parse(await (await store.getRecoveryBackup()).text());
    equal(emergency.workouts, entries);
    equal(await store.getAll(), before);
    await store.replaceAll([b], before.revision);
    const file = await (await store.getBackup()).blob.text();
    equal(parseBackup(file), [b]);
  },
  async 'historical backup preserves mixed v2 and v4 source records without conversion'() {
    const old = { id: 'old', date: a.date, createdAt: a.createdAt, title: 'История', comment: '', extra: 'исходник',
      exercises: Array.from({ length: 257 }, (_, i) => ({ id: 'swim-' + i, distance: 100,
        style: 'freestyle', description: '', timed: true, result: 91, extra: i })) };
    const f = migrationFixture(JSON.stringify({ version: 2, workouts: [old] }));
    await f.migrate();
    const store = f.open();
    await store.saveWorkout(b);
    await rejects(store.getBackup(), /256 блоков/);
    const { state, rows } = JSON.parse(await (await store.getRecoveryBackup()).text());
    equal(state.legacyIds, [old.id]);
    equal(state.legacyVersion, 2);
    equal(state.order.map(id => rows.find(row => row.id === id)), [old, b]);
  },
  async 'backup reads current data and does not authorize replacement after another write'() {
    const { first, second } = fixture();
    const saved = await first.saveWorkout(a);
    await second.saveWorkout(b);
    const backup = await first.getBackup();
    equal(parseBackup(await backup.blob.text()), [a, b]);
    await rejects(first.replaceAll([], saved.revision), /Импорт отменён/);
    await rejects(first.replaceAll([]), /Нет доступа/);
    equal((await first.getAll()).workouts, [a, b]);
    await first.replaceAll([], backup.revision);
    equal((await second.getAll()).workouts, []);
  },
  async 'two simultaneous imports cannot both replace the same revision'() {
    const { first, second } = fixture();
    const { revision } = await first.getAll();
    const writes = await Promise.allSettled([first.replaceAll([a], revision), second.replaceAll([b], revision)]);
    equal(writes.map(item => item.status).sort(), ['fulfilled', 'rejected']);
    equal((await second.getAll()).workouts, writes.find(item => item.status === 'fulfilled').value.workouts);
  },
  async 'invalid data, duplicate IDs and too many entries leave the original intact'() {
    const { first } = fixture();
    await first.saveWorkout(a);
    const before = await first.getAll();
    await rejects(first.replaceAll([b, b], before.revision), /уникальны/);
    await rejects(first.replaceAll(Array(10001).fill(null), before.revision), /10 000/);
    await rejects(first.saveWorkout({ ...b, date: '2001-02-30' }), /дату/);
    await rejects(first.saveWorkout(b, a), /идентификатор/);
    equal(await first.getAll(), before);
  },
  async 'writes are acknowledged only after complete, and listeners see committed data'() {
    const { first, second } = fixture();
    let completed = false, count = 0;
    let unsubscribe;
    const notice = new Promise(resolve => {
      unsubscribe = second.subscribe(() => { count++; resolve(second.getAll()); });
    });
    // Register before the adapter's handler. Promise continuations can run
    // between two listeners of the same native event.
    await intercept('transaction', (db, create, ...args) => {
      const tx = create(...args);
      if (tx.mode === 'readwrite') tx.addEventListener('complete', () => { completed = true; });
      return tx;
    }, async () => {
      await first.saveWorkout(a);
      equal(completed, true);
    }, IDBDatabase.prototype);
    equal((await notice).workouts, [a]);
    unsubscribe();
    await first.saveWorkout(b);
    equal(count, 1);
  },
  async 'abort after clear and successful insertion rolls back the entire replacement'() {
    const { first, open } = fixture();
    await first.saveWorkout(a);
    const before = await first.getAll();
    let inserted = false;
    await intercept('add', (store, add, ...args) => {
      const request = add(...args);
      if (store.name === 'workouts') request.onsuccess = () => { inserted = true; store.transaction.abort(); };
      return request;
    }, () => rejects(first.replaceAll([b, workout('third')], before.revision), /прервана/));
    equal(inserted, true);
    equal(await open().getAll(), before);
  },
  async 'native request error after clear rolls back all changes'() {
    const { first, open } = fixture();
    await first.saveWorkout(a);
    const before = await first.getAll();
    await intercept('add', (store, add, item) => add(store.name === 'workouts' ? b : item), async () => {
      const error = await rejects(first.replaceAll([a, b], before.revision), /./);
      equal(error.name, 'ConstraintError');
    });
    equal(await open().getAll(), before);
  },
  async 'synchronous quota error when queueing metadata aborts pending writes'() {
    const { first } = fixture();
    await first.saveWorkout(a);
    const before = await first.getAll();
    await intercept('put', (store, put, ...args) => {
      if (store.name === 'meta') throw new DOMException('Full', 'QuotaExceededError');
      return put(...args);
    }, () => rejects(first.saveWorkout(b), /недостаточно места/));
    equal(await first.getAll(), before);
  },
  async 'damaged data cannot be silently overwritten and recovery checks the exact source'() {
    const { name, first } = fixture();
    const valid = await first.saveWorkout(a);
    const damaged = { ...a, date: 'invalid' };
    await raw(name, records => records.put(damaged));
    const failure = await rejects(first.getAll(), /прочитать/);
    equal(failure instanceof DiaryReadError && failure.canRecover, true);
    await rejects(first.getBackup(), /прочитать/);
    await rejects(first.saveWorkout(b), /прочитать/);
    await rejects(first.replaceAll([], valid.revision), /Импорт отменён/);
    equal(JSON.parse(await (await first.getRecoveryBackup()).text()).workouts, [damaged]);
    await raw(name, records => records.put({ ...damaged, title: 'Изменено' }));
    await rejects(first.replaceAll([], failure.revision), /Импорт отменён/);
    const current = await rejects(first.getAll(), /прочитать/);
    await first.replaceAll([b], current.revision);
    equal((await first.getAll()).workouts, [b]);
  },
  async 'a broken order index cannot hide existing rows or authorize a stale import'() {
    const { name, first } = fixture();
    const saved = await first.saveWorkout(a);
    await raw(name, records => records.transaction.objectStore('meta').delete('diary'));
    await rejects(first.getAll(), /прочитать/);
    await rejects(first.replaceAll([], saved.revision), /Импорт отменён/);
    await rejects(first.deleteWorkout(a), /прочитать/);
    equal(JSON.parse(await (await first.getRecoveryBackup()).text()).workouts, [a]);
  },
  async 'a newer schema is neither downgraded nor overwritten'() {
    const { name, first } = fixture();
    const saved = await first.saveWorkout(a);
    await new Promise((resolve, reject) => {
      const upgrade = indexedDB.open(name, 5);
      upgrade.onerror = () => reject(upgrade.error);
      upgrade.onsuccess = () => { upgrade.result.close(); resolve(); };
    });
    const error = await rejects(first.getAll(), /прочитать/);
    equal(error.cause.name, 'VersionError');
    const write = await rejects(first.replaceAll([b], saved.revision), /./);
    equal(write.name, 'VersionError');
    equal(await raw(name, (store, db) => {
      equal(db.version, 5);
      return store.getAll();
    }), [a]);
  },
  async 'unavailable IndexedDB is not an empty diary'() {
    const store = createIndexedDBWorkoutStore({ getFactory() { throw new DOMException('Denied', 'SecurityError'); } });
    const error = await rejects(store.getAll(), /прочитать/);
    equal(error.canRecover, false);
    equal(error.revision, undefined);
    equal(await store.getRecoveryBackup(), null);
    await rejects(store.saveWorkout(a), /запретил/);
  },
};
