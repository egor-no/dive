import { byteLength, checkBackupSize } from './storage-limits.js';

const MAX_DEPTH = 32;
const MAX_STRUCTURE = 4_000_000;
const RESERVED_KEYS = new Set(['__proto__', 'proto', 'constructor', 'prototype']);

// Compare decimal digits before and after conversion, including exponent notation.
// Otherwise JSON.parse can turn a fractional repeat count into an integer.
function decimalParts(token) {
  const [mantissa, exponent = '0'] = token.replace(/^-/, '').toLowerCase().split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const digits = (whole + fraction).replace(/^0+/, '');
  if (!digits) return '0';
  const significant = digits.replace(/0+$/, '');
  return significant + 'e' + (Number(exponent) - fraction.length + digits.length - significant.length);
}

function checkNumber(token) {
  const value = Number(token);
  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)) ||
      (/[.eE]/.test(token) && decimalParts(token) !== decimalParts(String(value)))) {
    throw new Error('Число в JSON слишком велико или теряет точность.');
  }
}

// Bound allocations before JSON.parse. Leave grammar and data types to the
// native parser and version validators. Only keys need decoding here.
export function checkBackupText(text) {
  if (typeof text !== 'string') throw new Error('Нужен текст резервной копии JSON.');
  checkBackupSize(text.length);
  checkBackupSize(byteLength(text));
  const stack = [];
  let structure = 0, indentBytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      const start = i;
      while (++i < text.length && text[i] !== '"') {
        if (text[i] === '\\') i++;
      }
      const keys = stack.at(-1)?.keys;
      if (!keys) continue;
      let next = i + 1;
      while (next < text.length && /\s/.test(text[next])) next++;
      if (text[next] !== ':') continue;
      const raw = text.slice(start + 1, i);
      let key = raw;
      if (raw.includes('\\')) {
        try { key = JSON.parse(text.slice(start, i + 1)); }
        catch { throw new Error('Некорректное имя поля в JSON.'); }
      }
      if (RESERVED_KEYS.has(key)) throw new Error('В JSON обнаружено запрещённое имя поля.');
      if (keys.has(key)) throw new Error('В объекте JSON повторяется имя поля.');
      keys.add(key);
    } else if (c === '{' || c === '[') {
      if (stack.length >= MAX_DEPTH) throw new Error('Вложенность JSON превышает 32 уровня.');
      stack.push({ keys: c === '{' ? new Set() : null, length: 1 });
      structure++;
    } else if (c === '}' || c === ']') {
      stack.pop();
    } else if (c === ',') {
      const parent = stack.at(-1);
      if (parent && ++parent.length > (parent.keys ? 4096 : 100_000)) {
        throw new Error('В одном объекте или массиве JSON слишком много элементов.');
      }
      if (parent) indentBytes += 2 * stack.length;
      structure++;
    } else if (c === '-' || (c >= '0' && c <= '9')) {
      const start = i;
      while (i + 1 < text.length && /[0-9.eE+-]/.test(text[i + 1])) i++;
      if (i - start >= 128) throw new Error('Слишком длинная запись числа в JSON.');
      checkNumber(text.slice(start, i + 1));
    }
    if (structure > MAX_STRUCTURE) throw new Error('Слишком сложная структура JSON. Уменьшите количество элементов.');
  }
  // Even indentation alone can exceed the export budget for compact, deep arrays.
  checkBackupSize(indentBytes, 'Объём отступов после форматирования JSON');
}

const MAX_BLOCKS = 256;
const MAX_EXERCISES = 512;
const MAX_RESULTS = 1024;
const MAX_EXECUTIONS = 10_000;

// Additional work is bounded across the entire file, not multiplied by
// MAX_WORKOUTS. Counts come only from the program, never from file metadata.
export function historicalBudget() {
  const extra = { blocks: 32, exercises: 64, results: 128, executions: 2000 };
  const remaining = { ...extra };
  const issues = [];
  return {
    issues,
    reason: '',
    inspect(blocks, index) {
      const excess = new Map();
      programCounts(blocks, {}, excess);
      if (!excess.size) return;
      const details = [];
      for (const [key, { count, limit, label }] of excess) {
        if (count - limit > remaining[key]) {
          this.reason ||= `Превышен общий запас восстановления для всего файла. Сверх обычного лимита допускается до ${extra[key]} ${label}.`;
        } else remaining[key] -= count - limit;
        details.push({ count, limit, label });
      }
      issues.push({ index, details });
    },
  };
}

// Bound the whole workout, including combinations of small individual arrays.
// Even 10 000 such workouts stay within exact integer distance and time sums.
export function checkProgramComplexity(workout, version = 4, original = null, history = null, index = 0) {
  if (version === 1) return;
  const blocks = version === 2 ? workout?.exercises : workout?.blocks;
  if (!Array.isArray(blocks)) return;
  if (version === 2) {
    if (history && blocks.length > MAX_BLOCKS * 4) throw new Error('Слишком много заданий старого формата для безопасного просмотра.');
    if (!history && blocks.length > MAX_BLOCKS) throw new Error('В тренировке допустимо до 256 блоков.');
    // Each legacy exercise becomes one single-swim block. Do not allow
    // array-to-string coercion in the old style lookup on external files.
    if (blocks.some(exercise => typeof exercise?.style !== 'string')) throw new Error('Выберите стиль плавания задания.');
    return;
  }
  if (Array.isArray(workout.legacy)) throw new Error('Некорректные сведения старой тренировки.');
  if (history) return history.inspect(blocks, index);
  // Only an edit can use an already verified, persisted record as its baseline.
  const previous = original ? programCounts(original.blocks) : {};
  programCounts(blocks, previous);
}

function programCounts(blocks, previous, excess) {
  function check(key, count, limit, label) {
    if (!previous || count <= limit || count <= previous[key]) return;
    if (excess) {
      // Explicit rows allocate objects during validation. Repetitions do not.
      if (key !== 'executions' && count > limit * 4) {
        throw new Error(`Слишком много ${label} даже для безопасного просмотра (до ${limit * 4}).`);
      }
      excess.set(key, { count, limit, label });
      return;
    }
    if (previous[key] > limit) {
      throw new Error(`В этой тренировке уже превышен лимит ${label}. Можно оставить прежнее количество (${previous[key]}) или уменьшить его.`);
    }
    const maximum = limit.toLocaleString('ru-RU').replace(/\s/g, ' ');
    throw new Error(`В тренировке допустимо до ${maximum} ${label}.`);
  }
  check('blocks', blocks.length, MAX_BLOCKS, 'блоков');
  let exercises = 0, results = 0, executions = 0;
  for (const block of blocks) {
    if (!Array.isArray(block?.exercises)) continue;
    exercises += block.exercises.length;
    check('exercises', exercises, MAX_EXERCISES, 'упражнений');
    for (const exercise of block.exercises) {
      if (Array.isArray(exercise?.results)) results += exercise.results.length;
      check('results', results, MAX_RESULTS, 'результатов');
      const repeats = exercise?.repeats ?? 1;
      if (!Number.isSafeInteger(block.rounds) || block.rounds < 1 || !Number.isSafeInteger(repeats) || repeats < 1) {
        throw new Error('Число проходов и повторов должно быть положительным целым числом.');
      }
      if (block.rounds > (Number.MAX_SAFE_INTEGER - executions) / repeats) {
        throw new Error('Слишком много выполнений для точного расчёта.');
      }
      executions += block.rounds * repeats;
      check('executions', executions, MAX_EXECUTIONS, 'выполнений с учётом проходов и повторов');
    }
  }
  return { blocks: blocks.length, exercises, results, executions };
}
