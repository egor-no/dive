import test from 'node:test';
import assert from 'node:assert/strict';
import { favoriteDistances } from '../src/statistics.js';
import { monthlySummary, monthlyReport } from '../src/monthly-summary.js';
import { CARD_DESIGNS, renderMonthCard, monthCardPNG } from '../src/monthly-card.js';

let serial = 0;
const exercise = (changes = {}) => ({ id: `e-${++serial}`, distance: 100, style: 'freestyle', technique: '',
  description: '', plannedTimeCs: null, restAfterCs: null, resultMode: 'rounds', results: [], ...changes });
const block = (rounds, exercises) => ({ id: `b-${++serial}`, title: '', rounds, exercises, restBetweenCs: null, restAfterCs: null });
const workout = (date, blocks = [], changes = {}) => ({ id: `w-${++serial}`, date, blocks, status: 'COMPLETED', title: '',
  distance: null, durationCs: null, style: '', comment: '', createdAt: `${date}T08:00:00Z`, ...changes });
const october = entries => monthlySummary(entries, '2020-10', '2020-11-15');

test('monthly favorite reuses statistics ranking for the selected calendar month, including untimed and best-only rounds', () => {
  const selected = [workout('2020-10-01', [block(4, [exercise()])], { status: 'PLANNED' }),
    workout('2020-10-31', [block(3, [exercise({ resultMode: 'best', results: [{ id: 'best', round: null, timeCs: 8000 }] })])]),
    workout('2020-10-25', [block(6, [exercise({ distance: 400 })])])];
  const entries = [workout('2020-09-30', [block(99, [exercise({ distance: 50 })])]), ...selected,
    workout('2020-11-01', [block(99, [exercise({ distance: 800 })])])];
  const before = structuredClone(entries);
  const data = october(entries);
  assert.deepEqual(data.favorite, favoriteDistances(selected)[0]);
  assert.equal(data.favorite.key, '100:freestyle');
  assert.equal(data.favorite.count, 7);
  assert.equal(data.favorite.totalDistance, 700);
  assert.equal(data.distance, 3100);
  assert.equal(data.trainingCount, 3);
  assert.equal(data.newRecords, 1);
  assert.deepEqual(entries, before);
});

test('monthly favorite uses normalized techniques and existing distance/name tie breakers', () => {
  const entries = [workout('2020-10-01', [
    block(1, [exercise({ distance: 400, style: 'breaststroke', technique: ' С ЛЁГКИМИ  ЛАСТАМИ ' })]),
    block(1, [exercise({ distance: 400, style: 'breaststroke', technique: 'с легкими ластами' })]),
    block(2, [exercise({ distance: 400 }), exercise()]),
  ])];
  const favorite = october(entries).favorite;
  assert.equal(favorite.key, '400:breaststroke:с легкими ластами');
  assert.equal(favorite.technique, 'с легкими ластами');
  assert.equal(favorite.count, 2);
  assert.equal(favorite.totalDistance, 800);
});

test('monthly favorite is absent without exercises in the month and recalculates after edits', () => {
  assert.equal(october([]).favorite, null);
  assert.equal(october([workout('2020-10-01', [], { distance: 1200 })]).favorite, null);
  const entry = workout('2020-09-30', [block(4, [exercise()])]);
  assert.equal(october([entry]).favorite, null);
  entry.date = '2020-10-01';
  assert.equal(october([entry]).favorite.count, 4);
  entry.blocks[0].rounds = 6;
  assert.equal(october([entry]).favorite.totalDistance, 600);
});

// Records renderer commands, without a browser or an imitation PNG encoder.
// This checks content and shared rendering; it does not verify actual font appearance.
function recordingCanvas() {
  const written = [];
  const ctx = {
    font: '20px sans-serif',
    save() {}, restore() {}, beginPath() {}, stroke() {}, fill() {},
    fillRect() {}, moveTo() {}, lineTo() {}, bezierCurveTo() {}, arc() {}, translate() {}, rotate() {},
    measureText(value) { return { width: [...String(value)].length * Number(this.font.match(/([\d.]+)px/)[1]) * 0.6 }; },
    fillText(value, x, y) { written.push({ value: String(value), x, y, font: this.font, width: this.measureText(value).width, align: this.textAlign }); },
  };
  return { canvas: { getContext: () => ctx }, written };
}

const cardData = () => monthlyReport([workout('2020-10-01', [block(7, [exercise({ technique: 'ногами с доской' })])])], '2020-10', '2020-11-15');

test('card favorites appear with identical data in all three shared renderers at the original image size', () => {
  const data = cardData();
  for (const design of CARD_DESIGNS) {
    const first = recordingCanvas();
    renderMonthCard(first.canvas, data, design);
    assert.equal(first.canvas.width, 1080);
    assert.equal(first.canvas.height, 1350);
    const labels = first.written.map(item => item.value);
    for (const expected of ['ЛЮБИМАЯ ДИСТАНЦИЯ', '100 м · Кроль', 'ногами с доской', '7 раз', 'САМАЯ ДЛИННАЯ', 'ТРЕНИРОВКА', '700 м']) {
      assert.ok(labels.includes(expected), `${design}: ${expected}`);
    }
    assert.ok(!labels.includes('7 раз · 700 м'));
    const second = recordingCanvas();
    renderMonthCard(second.canvas, structuredClone(data), design);
    assert.deepEqual(second.written, first.written);
  }
});

test('card favorites disappear when absent and retain the entire long technique within the reserved lines', () => {
  const data = cardData();
  const technique = 'ногами с доской и ластами '.repeat(9).slice(0, 200).trim();
  for (const design of CARD_DESIGNS) {
    const empty = recordingCanvas();
    renderMonthCard(empty.canvas, { ...data, favorite: null }, design);
    assert.ok(!empty.written.some(item => item.value === 'ЛЮБИМАЯ ДИСТАНЦИЯ'));
    for (const value of [technique, 'ш'.repeat(200), '']) {
      const recorder = recordingCanvas();
      renderMonthCard(recorder.canvas, { ...data, favorite: { ...data.favorite, technique: value } }, design);
      const labels = recorder.written.map(item => item.value);
      const start = labels.indexOf('100 м · Кроль') + 1;
      const end = labels.indexOf('7 раз');
      const lines = labels.slice(start, end);
      assert.ok(lines.length <= (design === 'paper' ? 3 : 4));
      assert.equal(lines.join('').replace(/\s/g, ''), value.replace(/\s/g, ''));
      if (design === 'night') {
        const title = recorder.written[start - 1];
        const caption = recorder.written[labels.indexOf('ЛЮБИМАЯ ДИСТАНЦИЯ')];
        const bottom = recorder.written[end - 1];
        assert.equal(recorder.written[end].y - bottom.y, title.y - caption.y);
      }
    }
  }
});

test('long distances fit the reserved metric columns without crossing neighboring labels', () => {
  const data = { ...cardData(), averageDistance: 12345678.9, longestWorkout: { distance: 987654321 }, newRecords: 12345 };
  const size = item => Number(item.font.match(/([\d.]+)px/)[1]);
  const left = item => item.x - (item.align === 'right' ? item.width : item.align === 'center' ? item.width / 2 : 0);
  const average = data.averageDistance.toLocaleString('ru-RU') + ' м';
  const longest = data.longestWorkout.distance.toLocaleString('ru-RU') + ' м';
  const records = data.newRecords.toLocaleString('ru-RU');
  const count = data.trainingCount.toLocaleString('ru-RU');
  // Text, baseline coordinates, and the available horizontal interval in the PNG.
  const boxes = {
    paper: [[count, 64, 771, 64, 344], [average, 436, 886, 436, 1001],
      [longest, 746, 739, 746, 1016], [records, 685, 1085, 685, 1015]],
    night: [[count, 898, 364, 792.5, 1003.5], [average, 64, 1112, 64, 384],
      [longest, 440, 1132, 440, 738], [records, 888, 904, 779, 997]],
    'avant-garde': [[count, 752, 395, 658, 846], [average, 640, 924, 640, 1016],
      [longest, 520, 1104, 520, 866], [records, 930, 675, 840, 1020]],
  };
  for (const design of CARD_DESIGNS) {
    const output = recordingCanvas(); renderMonthCard(output.canvas, data, design);
    for (const [label, x, y, min, max] of boxes[design]) {
      const value = output.written.find(item => item.x === x && item.y === y);
      assert.equal(value?.value, label, `${design}: ${label}`);
      assert.ok(value.width > 0);
      assert.ok(left(value) >= min - .001 && left(value) + value.width <= max + .001, `${design}: ${label}`);
    }
    const longestCaption = output.written.find(item => item.value === 'САМАЯ ДЛИННАЯ');
    const longestValue = output.written.find(item => item.value === longest);
    assert.ok(longestValue.y < longestCaption.y - size(longestCaption));
    if (design === 'paper') {
      const count = output.written.find(item => item.x === 64 && item.y === 771);
      const average = output.written.find(item => item.x === 436 && item.y === 886);
      const lastCaption = output.written.find(item => item.value === 'ТРЕНИРОВКА');
      assert.ok(longestValue.y < count.y);
      assert.ok(size(longestValue) < size(average));
      assert.ok(lastCaption.y < average.y - size(average));
    }
    for (const item of output.written.filter(item => item.y >= 1100)) {
      assert.ok(left(item) >= 0 && left(item) + item.width <= 1080.001 && item.y < 1350);
    }
  }
});

test('PNG export uses the report longest workout and count-only favorite caption in each design', async () => {
  const originalDocument = globalThis.document;
  globalThis.document = { fonts: { ready: Promise.resolve() } };
  try {
    const entries = [workout('2020-10-01', [block(7, [exercise()])]), workout('2020-10-02', [], { distance: 1500 })];
    const report = monthlyReport(entries, '2020-10', '2020-11-15');
    for (const design of CARD_DESIGNS) {
      const output = recordingCanvas(), expected = recordingCanvas();
      output.canvas.toBlob = callback => callback(new Blob(['png'], { type: 'image/png' }));
      const result = await monthCardPNG(output.canvas, entries, '2020-10', design);
      assert.deepEqual(result.data.longestWorkout, report.longestWorkout);
      renderMonthCard(expected.canvas, report, design);
      assert.deepEqual(output.written, expected.written);
      assert.equal(output.canvas.width, 1080); assert.equal(output.canvas.height, 1350);
      assert.ok(output.written.some(item => item.value === '7 раз'));
    }
  } finally {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
  }
});
