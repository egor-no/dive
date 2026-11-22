import test from 'node:test';
import assert from 'node:assert/strict';
import { copyExercise, validateExercise, validateWorkout, personalBests, totalDistance } from '../src/domain.js';
import { editorHTML, newBlock } from '../src/editor.js';
import { resultDraft, resultPage, withExerciseResults } from '../src/results-editor.js';

const TODAY = '2026-11-19';
const sourceExercise = (resultMode = 'rounds') => ({
  id: 'original', distance: 100, repeats: 3, style: 'freestyle', technique: 'Руками с колобашкой',
  description: 'Спокойно, длинный гребок', plannedTimeCs: 9000, restAfterCs: 2000, resultMode,
  results: [{ id: 'old-result', round: resultMode === 'best' ? null : 2, timeCs: 8150 }],
  legacy: { id: 'legacy-exercise', timed: true, durationCs: 8500 },
});
const workout = exercises => ({
  id: 'workout', date: TODAY, title: 'Техника', status: 'COMPLETED',
  distance: null, durationCs: null, style: '', comment: '', createdAt: `${TODAY}T08:00:00Z`,
  blocks: [{ id: 'block', title: 'Основная часть', rounds: 4, restBetweenCs: 3000,
    restAfterCs: null, exercises }],
});

for (const mode of ['rounds', 'best']) {
  test(`copy keeps the plan and ${mode} mode, but no actual results or legacy duration`, () => {
    const source = sourceExercise(mode);
    const before = structuredClone(source);
    const copy = copyExercise(source, { createId: () => 'copy' });
    assert.deepEqual(copy, {
      id: 'copy', distance: 100, repeats: 3, style: 'freestyle', technique: 'Руками с колобашкой',
      description: 'Спокойно, длинный гребок', plannedTimeCs: 9000, restAfterCs: 2000,
      resultMode: mode, results: [],
    });
    assert.deepEqual(validateExercise(copy, 4), copy);
    const page = resultPage(resultDraft(copy), 4);
    assert.equal(page.slots.length, mode === 'best' ? 1 : 4);
    assert.ok(page.slots.every(slot => slot.value === ''));
    assert.deepEqual(source, before);
  });
}

test('repeated copies have independent identities and editable plans/results', () => {
  const source = sourceExercise();
  const before = structuredClone(source);
  const first = copyExercise(source);
  const second = copyExercise(source);
  const third = copyExercise(first);
  assert.equal(new Set([source.id, first.id, second.id, third.id]).size, 4);
  first.distance = 50;
  first.technique = 'В ластах';
  first.results.push({ id: 'new-result', round: 1, timeCs: 4200 });
  assert.deepEqual(source, before);
  assert.equal(second.distance, 100);
  assert.equal(third.technique, source.technique);
  assert.deepEqual(second.results, []);
  assert.deepEqual(third.results, []);
});

test('copy saves in the same block with its rounds, without repeating old records', () => {
  const source = sourceExercise();
  const copy = copyExercise(source, { createId: () => 'copy' });
  const saved = validateWorkout(workout([source, copy]), TODAY);
  assert.deepEqual(saved.blocks[0].exercises.map(e => e.id), ['original', 'copy']);
  assert.equal(saved.blocks[0].rounds, 4);
  assert.equal(totalDistance(saved), 2400);
  assert.deepEqual(personalBests([saved]), personalBests([validateWorkout(workout([source]), TODAY)]));

  const updated = validateWorkout(withExerciseResults(saved, copy.id,
    { mode: 'rounds', entries: [{ round: 3, value: '1:20.25' }] }, () => 'new-result'), TODAY);
  assert.deepEqual(updated.blocks[0].exercises[1].results, [{ id: 'new-result', round: 3, repeat: null, timeCs: 8025 }]);
  assert.deepEqual(updated.blocks[0].exercises[0], saved.blocks[0].exercises[0]);
  assert.deepEqual(saved.blocks[0].exercises[1].results, []);
  assert.equal(personalBests([updated])[0].exerciseId, copy.id);
});

test('empty exercises remain empty and duplicate action exists in both editor modes', () => {
  const blank = newBlock().exercises[0];
  const copy = copyExercise(blank);
  assert.equal(copy.distance, null);
  assert.equal(copy.plannedTimeCs, null);
  assert.equal(copy.restAfterCs, null);
  assert.deepEqual(copy.results, []);
  for (const editing of [false, true]) {
    const html = editorHTML(workout([blank, copy]), { editing });
    assert.equal((html.match(/data-edit="exercise-duplicate"/g) || []).length, 2);
    assert.equal((html.match(/aria-label="Дублировать упражнение">Дублировать<\/button>/g) || []).length, 2);
    assert.equal((html.match(/data-edit="block-duplicate"/g) || []).length, 1);
  }
});
