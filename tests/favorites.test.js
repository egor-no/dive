import test from 'node:test';
import assert from 'node:assert/strict';
import { favoriteFields, validateWorkout, validateExercise, backupJSON, parseBackup, copyExercise, copyBlock,
  copyWorkout, personalBests, totalDistance } from '../src/domain.js';
import { favoriteDefaultName, favoriteLibrary, withFavorite, updateLibraryFavorite } from '../src/favorites.js';
import { favoriteRows } from '../src/favorites-ui.js';
import { editorHTML, exerciseNeedsDeleteConfirmation, blockNeedsDeleteConfirmation } from '../src/editor.js';
import { readWorkouts, writeWorkouts, STORAGE_KEY } from '../src/storage.js';

const TODAY = '2026-11-27';
const exercise = (extra = {}) => ({ id: 'e1', distance: 50, repeats: 4, style: 'freestyle', technique: 'В ластах',
  description: 'В режиме 1:30', plannedTimeCs: 9000, restAfterCs: 2000, resultMode: 'each',
  results: [{ id: 'time1', round: 2, repeat: 3, timeCs: 4812 }], ...extra });
const block = (extra = {}) => ({ id: 'b1', title: 'Основная часть', rounds: 3, restBetweenCs: 4000,
  restAfterCs: 6000, exercises: [exercise(), exercise({ id: 'e2', distance: 100, results: [] })], ...extra });
const workout = (extra = {}) => ({ id: 'w1', date: '2026-11-20', title: 'Техника', status: 'COMPLETED',
  blocks: [block()], distance: null, durationCs: 180000, comment: 'Хорошо', style: '', createdAt: '2026-11-20T08:00:00Z', ...extra });
function memoryStorage(raw = null) {
  let writes = 0;
  return { get writes() { return writes; }, getItem: key => { assert.equal(key, STORAGE_KEY); return raw; },
    setItem: (key, value) => { assert.equal(key, STORAGE_KEY); writes++; raw = value; } };
}

test('old records gain no favorite fields and reading storage creates no library or writes', () => {
  const original = workout(); const before = structuredClone(original);
  const raw = JSON.stringify({ version: 4, workouts: [original] });
  const storage = memoryStorage(raw);
  const loaded = readWorkouts(storage);
  assert.deepEqual(loaded, [original]); assert.deepEqual(validateWorkout(original, TODAY), original);
  assert.equal(storage.writes, 0); assert.equal(storage.getItem(STORAGE_KEY), raw);
  assert.deepEqual(favoriteLibrary(loaded, 'block'), []);
  assert.deepEqual(favoriteLibrary(loaded, 'exercise'), []);
  for (const item of [loaded[0].blocks[0], ...loaded[0].blocks[0].exercises]) {
    assert.equal(Object.hasOwn(item, 'favorite'), false);
    assert.equal(Object.hasOwn(item, 'favoriteName'), false);
  }
  assert.deepEqual(original, before);
  assert.equal(STORAGE_KEY, 'nyrok.workouts.v1');
});

test('optional flags and names validate without changing their absent/false meaning', () => {
  assert.deepEqual(favoriteFields({}), {});
  assert.deepEqual(favoriteFields({ favorite: false }), { favorite: false });
  assert.deepEqual(favoriteFields({ favorite: true, favoriteName: ' Скорость ' }), { favorite: true, favoriteName: 'Скорость' });
  for (const fields of [{ favorite: 'true' }, { favorite: null }, { favoriteName: null }, { favoriteName: 'x'.repeat(201) }]) {
    assert.throws(() => validateExercise({ ...exercise(), ...fields }, 3));
    assert.throws(() => validateWorkout(workout({ blocks: [block(fields)] }), TODAY));
  }
  assert.throws(() => withFavorite(exercise(), '   '));
  assert.deepEqual(favoriteLibrary([workout({ blocks: [block({ favorite: false, favoriteName: 'Не избранное' })] })]), []);
});

test('favorites save with the workout and survive import/export with identical times and calculations', () => {
  const original = workout();
  const markedBlock = withFavorite(original.blocks[0], 'Блок на скорость');
  markedBlock.exercises = [withFavorite(markedBlock.exercises[0], 'Любимые полтинники'), markedBlock.exercises[1]];
  const marked = validateWorkout({ ...original, blocks: [markedBlock] }, TODAY);
  const storage = memoryStorage(); writeWorkouts(storage, [marked]);
  assert.deepEqual(readWorkouts(storage), [marked]);
  assert.equal(storage.writes, 1);
  const exported = backupJSON([marked]);
  assert.equal(JSON.parse(exported).version, 4);
  assert.deepEqual(parseBackup(exported, TODAY), [marked]);
  // New optional metadata also survives the existing v3 import path.
  assert.deepEqual(parseBackup(JSON.stringify({ version: 3, workouts: [marked] }), TODAY), [marked]);
  assert.deepEqual(personalBests([marked]), personalBests([original]));
  assert.equal(totalDistance(marked), totalDistance(original));
  assert.equal(Object.hasOwn(marked.blocks[0].exercises[1], 'favorite'), false);
  assert.equal(Object.hasOwn(original.blocks[0], 'favorite'), false);
});

test('library uses marked source elements, keeps tabs independent and searches names across dates', () => {
  const first = workout({ blocks: [block({ favorite: true, favoriteName: 'Скоростной блок', exercises: [
    exercise({ favorite: true, favoriteName: 'Полтинники' }), exercise({ id: 'e2', results: [] }),
  ] })] });
  const second = workout({ id: 'w2', date: '2025-01-01', blocks: [block({ favorite: true, favoriteName: 'Другая скорость' })] });
  const entries = [first, second];
  const blocks = favoriteLibrary(entries, 'block');
  assert.equal(blocks.length, 2);
  assert.notEqual(blocks[0].key, blocks[1].key); // IDs inside different workouts may coincide.
  assert.equal(blocks[0].item, first.blocks[0]);
  assert.equal(favoriteLibrary(entries, 'exercise').length, 1);
  assert.equal(favoriteLibrary(entries, 'block', ' СКОРОСТ ').length, 2);
  assert.equal(favoriteLibrary(entries, 'exercise', 'полт')[0].id, 'e1');
  assert.equal(favoriteLibrary(entries, 'exercise', 'В ластах').length, 0);
  first.blocks[0].exercises[0].distance = 75;
  assert.equal(favoriteLibrary(entries, 'block')[0].item.exercises[0].distance, 75);
  assert.equal(favoriteLibrary(entries, 'exercise')[0].item.distance, 75);
});

test('rename and unmark change only source metadata; deleting sources removes library entries', () => {
  const original = workout({ blocks: [block({ favorite: true, favoriteName: 'Блок', exercises: [withFavorite(exercise(), 'Упражнение')] })] });
  const before = structuredClone(original);
  const entry = favoriteLibrary([original], 'exercise')[0];
  const renamed = updateLibraryFavorite([original], entry, 'Новое название');
  assert.equal(renamed[0].blocks[0].exercises[0].favoriteName, 'Новое название');
  assert.deepEqual(renamed[0].blocks[0].exercises[0].results, original.blocks[0].exercises[0].results);
  assert.deepEqual(original, before);
  const unmarked = updateLibraryFavorite(renamed, favoriteLibrary(renamed, 'block')[0], null);
  assert.equal(unmarked[0].blocks.length, 1);
  assert.equal(unmarked[0].blocks[0].exercises.length, 1);
  assert.equal(Object.hasOwn(unmarked[0].blocks[0], 'favorite'), false);
  assert.equal(Object.hasOwn(unmarked[0].blocks[0], 'favoriteName'), false);
  assert.equal(favoriteLibrary(unmarked, 'block').length, 0);
  assert.equal(favoriteLibrary(unmarked, 'exercise').length, 1);
  assert.deepEqual(favoriteLibrary([{ ...original, blocks: [] }], 'block'), []);
  assert.deepEqual(favoriteLibrary([{ ...original, blocks: [{ ...original.blocks[0], exercises: [] }] }], 'exercise'), []);
  assert.throws(() => updateLibraryFavorite([], entry, 'Удалённый источник'));
});

test('exercise, block and workout copies retain plans but never copy results or favorite metadata', () => {
  const source = workout({ blocks: [withFavorite(block({ exercises: [withFavorite(exercise(), 'План упражнения')] }), 'План блока')] });
  const before = structuredClone(source);
  const e = source.blocks[0].exercises[0];
  for (const copied of [copyExercise(e), copyBlock(source.blocks[0]).exercises[0], copyWorkout(source, { today: TODAY }).blocks[0].exercises[0]]) {
    assert.notEqual(copied.id, e.id);
    assert.deepEqual(copied.results, []);
    assert.equal(Object.hasOwn(copied, 'favorite'), false);
    assert.equal(Object.hasOwn(copied, 'favoriteName'), false);
    for (const key of ['distance','repeats','style','technique','description','plannedTimeCs','restAfterCs','resultMode']) assert.equal(copied[key], e[key]);
  }
  for (const copied of [copyBlock(source.blocks[0]), copyWorkout(source, { today: TODAY }).blocks[0]]) {
    assert.notEqual(copied.id, source.blocks[0].id);
    assert.equal(Object.hasOwn(copied, 'favorite'), false);
    assert.equal(Object.hasOwn(copied, 'favoriteName'), false);
    for (const key of ['title','rounds','restBetweenCs','restAfterCs']) assert.equal(copied[key], source.blocks[0][key]);
    copied.exercises[0].distance = 25;
  }
  assert.deepEqual(source, before);
});

test('favorite drafts are independent and new names are protected by existing deletion confirmation', () => {
  const source = exercise({ distance: null, results: [] });
  const before = structuredClone(source);
  const draft = withFavorite(source, 'Мой план');
  assert.deepEqual(source, before); // Cancelling discards this draft without touching the workout.
  assert.equal(exerciseNeedsDeleteConfirmation(favoriteFields(draft), { mode: 'best', entries: [] }), true);
  assert.equal(blockNeedsDeleteConfirmation({ title: 'Блок 1', rounds: 1, ...favoriteFields(draft) }, 'Блок 1', false), true);
  assert.deepEqual(withFavorite(draft, null), source);
});

test('editor stars, library content, name suggestions and empty state reuse existing plan data', () => {
  const source = workout({ blocks: [withFavorite(block({ exercises: [withFavorite(exercise(), '<План>')] }), 'Мой блок')] });
  const html = editorHTML(source, { editing: true });
  assert.equal((html.match(/class="favorite-toggle"/g) || []).length, 2);
  assert.equal((html.match(/aria-pressed="true"/g) || []).length, 2);
  assert.match(html, /data-edit="block-favorite"/); assert.match(html, /data-edit="exercise-favorite"/);
  assert.match(html, /data-edit="library-block"/); assert.match(html, /data-edit="library-exercise"/);
  assert.equal(favoriteDefaultName('block', source.blocks[0]), 'Основная часть');
  assert.equal(favoriteDefaultName('exercise', exercise()), '50 м × 4 · Кроль · В ластах');
  const rows = favoriteRows(favoriteLibrary([source], 'block'));
  assert.match(rows, /3 × блок · 600 м/); assert.match(rows, /50 м × 4/); assert.match(rows, /В режиме 1:30/);
  assert.match(rows, /Переименовать/); assert.match(rows, /Убрать из библиотеки/);
  const picker = favoriteRows(favoriteLibrary([source], 'exercise'), true);
  assert.match(picker, /&lt;План&gt;/); assert.doesNotMatch(picker, /<План>/);
  assert.match(picker, /data-library-action="choose"/); assert.doesNotMatch(picker, /data-library-action="remove"/);
  assert.match(favoriteRows([]), /звёздочкой.*сохраните тренировку/);
});
