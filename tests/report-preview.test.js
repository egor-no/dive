import test from 'node:test';
import assert from 'node:assert/strict';
import { mountMonthSummary, mountYearShare } from '../src/monthly-page.js';
import { CARD_DESIGNS, summaryMonthLabel } from '../src/monthly-card.js';

// Use the real card renderers and dialog handlers. Record the canvas each one draws on.
function reportDialog(t, yearly) {
  const full = [], thumbnails = [], downloads = [];
  function element() {
    return {
      attrs: {}, listeners: {}, classList: { add() {} }, isConnected: true,
      addEventListener(type, fn) { this.listeners[type] = fn; },
      setAttribute(name, value) { this.attrs[name] = value; },
      replaceChildren(child) { this.firstElementChild = child; },
      focus() {}, remove() {},
    };
  }
  function canvas() {
    return {
      ...element(), cloneNode: canvas,
      getContext(type) {
        assert.equal(type, '2d');
        const output = this;
        if (this.width === 1080) full.push(this);
        return {
          save() {}, restore() {}, beginPath() {}, stroke() {}, fill() {}, ellipse() {}, arc() {},
          fillRect() {}, moveTo() {}, lineTo() {}, bezierCurveTo() {}, translate() {}, rotate() {},
          measureText: text => ({ width: String(text).length * 10 }), fillText() {},
          drawImage(source, x, y, w, h) {
            if (output.width === 216) {
              assert.deepEqual([x, y, w, h], [0, 0, 216, 270]);
              thumbnails.push(source);
            }
          },
        };
      },
      toBlob(done, type) {
        assert.equal(type, 'image/png');
        downloads.push(this);
        done(new Blob(['png'], { type }));
      },
    };
  }
  const nodes = new Map();
  function select(key) {
    if (!nodes.has(key)) nodes.set(key, element());
    return nodes.get(key);
  }
  const wrap = select('.month-card-preview');
  wrap.firstElementChild = canvas();
  const buttons = CARD_DESIGNS.map(monthDesign => {
    const thumb = canvas();
    return { ...element(), dataset: { monthDesign }, querySelector: () => thumb };
  });
  const dialog = {
    ...element(), querySelector: key => key === '#month-card-canvas' ? wrap.firstElementChild : select(key),
    querySelectorAll: () => buttons,
  };
  const link = { ...element(), click() { downloads.push(this.download); } };
  const document = {
    fonts: { ready: Promise.resolve() }, body: { append() {} }, querySelector: () => dialog,
    createElement: tag => tag === 'canvas' ? canvas() : link,
  };
  class Image { set src(value) { this.onload(); } }
  for (const [key, value] of Object.entries({ document, Image })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  t.mock.method(globalThis, 'setTimeout', fn => fn());
  const workouts = ['2020-10-01', '2020-11-01', '2021-10-01'].map(date => ({
    id: date, date, createdAt: date + 'T08:00:00Z', distance: 500, blocks: [],
  }));
  const mount = yearly ? mountYearShare : mountMonthSummary;
  const render = () => mount({ querySelector: select }, {
    getWorkouts: () => workouts, getStorageError: () => '', render, openModal() {}, toast: assert.fail,
  });
  function changePeriod(next) {
    if (yearly) {
      select('#report-year').value = next ? '2021' : '2020';
      render();
    } else {
      select('#summary-month').value = next ? '11' : '10';
      select('#summary-year').value = '2020';
      select('#summary-month').listeners.change();
    }
  }
  render();
  changePeriod(false);
  select(yearly ? '#share-year' : '#share-month').listeners.click();
  const close = () => { dialog.isConnected = false; dialog.listeners.close(); };
  return { full, thumbnails, downloads, buttons, wrap, workouts, render, changePeriod, close, select };
}

test('month previews stay released when the dialog closes before fonts and logo are ready', async t => {
  const ui = reportDialog(t, false);
  ui.close();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.full.length, 0);
  assert.equal(ui.thumbnails.length, 0);
  assert.equal(ui.wrap.firstElementChild.width, 0);
});

for (const yearly of [false, true]) {
  test(`${yearly ? 'year' : 'month'} previews reuse all designs, refresh on changes and release canvases on close`, async t => {
    const ui = reportDialog(t, yearly);
    await new Promise(resolve => setImmediate(resolve));
    const { full, thumbnails, buttons, wrap } = ui;
    assert.equal(full.length, 3, ui.select('.month-share-error').textContent);
    assert.equal(new Set(full).size, 3);
    assert.equal(thumbnails.length, 3);
    for (const [i, card] of full.entries()) {
      assert.equal(thumbnails[i], card);
      assert.deepEqual([card.width, card.height], [1080, 1350]);
    }
    for (const index of [1, 2, 0, 1, 1]) {
      buttons[index].listeners.click();
      assert.equal(wrap.firstElementChild, full[index]);
      assert.deepEqual(buttons.map(b => b.attrs['aria-pressed']), buttons.map((_, i) => String(i === index)));
    }
    ui.render();
    assert.equal(full.length, 3);
    assert.equal(thumbnails.length, 3);
    ui.workouts[0].distance = 600;
    ui.render();
    assert.equal(full.length, 6);
    assert.equal(thumbnails.length, 6);
    assert.match(wrap.firstElementChild.attrs['aria-label'], yearly ? /1\s?100 м/ : /600 м/);
    ui.changePeriod(true);
    assert.equal(full.length, 9);
    assert.equal(thumbnails.length, 9);
    assert.equal(new Set(full).size, 3);
    assert.equal(wrap.firstElementChild, full[1]);
    assert.ok(full.every(card => card.attrs['aria-label'].includes(yearly ? '2021 год' : summaryMonthLabel('2020-11'))));
    assert.match(wrap.firstElementChild.attrs['aria-label'], /500 м/);
    const saving = ui.select('#download-month').listeners.click();
    ui.workouts[yearly ? 2 : 1].distance = 700;
    ui.render();
    await saving;
    assert.equal(ui.downloads[0], full[1]);
    assert.equal(ui.downloads[1], `nyrok-${yearly ? '2021' : '2020-11'}-night.png`);
    assert.match(wrap.firstElementChild.attrs['aria-label'], /700 м/);
    ui.close();
    for (const card of [...full, ...buttons.map(b => b.querySelector('canvas'))]) {
      assert.deepEqual([card.width, card.height], [0, 0]);
    }
    const count = full.length;
    ui.render();
    buttons[0].listeners.click();
    assert.equal(full.length, count);
  });
}
