import { hasResultsBeyond, resultDraft } from './results-editor.js';

function insertBefore(items, item, beforeId) {
  if (beforeId === item.id && items.includes(item)) return items;
  const next = items.filter(entry => entry.id !== item.id);
  const index = beforeId === null ? next.length : next.findIndex(entry => entry.id === beforeId);
  if (index < 0) throw new Error('Место вставки уже изменилось. Повторите перенос.');
  next.splice(index, 0, item);
  return next;
}

// Plan the whole move before touching the DOM or any result controller.
// The editor supplies raw drafts so even unfinished times remain protected.
export function moveProgramItem(blocks, { kind, id, targetBlockId, beforeId = null }, getDraft = resultDraft) {
  if (kind === 'block') {
    const block = blocks.find(entry => entry.id === id);
    if (!block) throw new Error('Блок уже удалён.');
    return insertBefore(blocks, block, beforeId);
  }
  if (kind !== 'exercise') throw new Error('Неизвестный элемент программы.');
  const source = blocks.find(block => block.exercises.some(exercise => exercise.id === id));
  const target = blocks.find(block => block.id === targetBlockId);
  if (!source || !target) throw new Error('Упражнение или блок уже удалены.');
  const exercise = source.exercises.find(entry => entry.id === id);
  const repeats = exercise.repeats ?? 1;
  if (!Number.isSafeInteger(target.rounds) || target.rounds < 1 || !Number.isSafeInteger(repeats) || repeats < 1 || !Number.isSafeInteger(target.rounds * repeats)) {
    throw new Error('Перед переносом укажите корректное количество проходов и повторов.');
  }
  if (hasResultsBeyond(getDraft(exercise), target.rounds, repeats)) {
    throw new Error('Перенос отменён: в упражнении есть времена для проходов, которых нет в целевом блоке. Упражнение и результаты оставлены на месте.');
  }
  const targetExercises = insertBefore(target.exercises, exercise, beforeId);
  return blocks.map(block => block === target ? { ...block, exercises: targetExercises }
    : block === source ? { ...block, exercises: block.exercises.filter(entry => entry.id !== id) } : block);
}
