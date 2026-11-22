import test from 'node:test';
import assert from 'node:assert/strict';
import { mountEditorDrag } from '../src/editor-drag.js';

// Small pointer/geometry boundary for the actual drag controller, without a browser.
function harness() {
  const frames = new Map(); let frameId = 0;
  function node(classes = '', top = 0, height = 40, dataset = {}) {
    const tokens = new Set(classes.split(' ').filter(Boolean));
    return { dataset, children: [], style: {}, hidden: false, parentElement: null,
      classList: { add: value => tokens.add(value), remove: value => tokens.delete(value), contains: value => tokens.has(value) },
      matches(selector) { return selector === '[data-drag]' ? Boolean(this.dataset.drag) : tokens.has(selector.slice(1)); },
      closest(selector) { for (let n = this; n; n = n.parentElement) if (n.matches(selector)) return n; return null; },
      contains(other) { for (let n = other; n; n = n.parentElement) if (n === this) return true; return false; },
      append(child) { child.remove(); this.children.push(child); child.parentElement = this; },
      remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(n => n !== this); this.parentElement = null; },
      querySelector(selector) { return this.children.find(n => n.matches(selector)); },
      getBoundingClientRect: () => ({ left: 0, right: 500, width: 500, top, bottom: top + height, height }),
      setAttribute() {}, focus() {}, setPointerCapture(id) { this.captured = id; },
      hasPointerCapture(id) { return this.captured === id; }, releasePointerCapture() { this.captured = null; } };
  }
  const body = node(), scroller = node('', 0, 440), list = node('', 0, 440);
  scroller.scrollTop = 0; scroller.scrollHeight = 1000; scroller.clientHeight = 440;
  body.append(scroller); scroller.append(list);
  const b1 = node('block-editor', 0, 200, { id: 'b1' }), b2 = node('block-editor', 220, 200, { id: 'b2' });
  list.append(b1); list.append(b2);
  const items1 = node('block-exercises', 40, 150), items2 = node('block-exercises', 260, 150);
  b1.append(items1); b2.append(items2);
  const e1 = node('exercise-editor', 50, 50, { id: 'e1' }), e2 = node('exercise-editor', 120, 50, { id: 'e2' });
  const e3 = node('exercise-editor', 280, 40, { id: 'e3' });
  items1.append(e1); items1.append(e2); items2.append(e3);
  const blockHandle = node('', 0, 20, { drag: 'block' }), exerciseHandle = node('', 50, 20, { drag: 'exercise' });
  b1.append(blockHandle); e1.append(exerciseHandle);
  const input = node(); e1.append(input);
  const doc = { body, scrollingElement: body, hit: b2, createElement: () => node(), elementFromPoint: () => doc.hit,
    defaultView: { innerHeight: 600, innerWidth: 800, getComputedStyle: n => ({ overflowY: n === scroller ? 'auto' : 'visible' }),
      requestAnimationFrame: fn => { frames.set(++frameId, fn); return frameId; }, cancelAnimationFrame: id => frames.delete(id) } };
  list.ownerDocument = doc;
  const handlers = new Map();
  list.addEventListener = (name, fn) => handlers.set(name, fn);
  list.removeEventListener = name => handlers.delete(name);
  const moves = [];
  const controller = mountEditorDrag(list, destination => moves.push(destination));
  const fire = (type, target, options = {}) => {
    const event = { target, button: 0, isPrimary: true, pointerId: 1, clientX: 40, clientY: 60,
      preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...options };
    handlers.get(type)?.(event); return event;
  };
  return { doc, list, b1, b2, e1, e2, e3, blockHandle, exerciseHandle, input, moves, frames, handlers, fire, controller, body, scroller };
}

test('mouse drag starts only on its handle, displays insertion marker and submits block order', () => {
  const h = harness();
  h.fire('pointerdown', h.input);
  h.fire('pointermove', h.input, { clientY: 400 });
  assert.equal(h.frames.size, 0);
  h.fire('pointerdown', h.blockHandle, { clientY: 10 });
  h.fire('pointermove', h.blockHandle, { clientY: 12 });
  assert.equal(h.frames.size, 0);
  h.fire('pointermove', h.blockHandle, { clientY: 400 });
  assert.equal(h.b1.classList.contains('editor-is-dragging'), true);
  const marker = h.body.children.find(n => n.className === 'editor-drop-indicator');
  assert.ok(marker); assert.equal(marker.hidden, false);
  assert.equal(marker.style.top, '418px');
  h.fire('pointerup', h.blockHandle, { clientY: 400 });
  assert.deepEqual(h.moves, [{ kind: 'block', id: 'b1', targetBlockId: undefined, beforeId: null }]);
  assert.equal(h.b1.classList.contains('editor-is-dragging'), false);
  assert.equal(marker.parentElement, null);
  assert.equal(h.frames.size, 0);
  assert.equal(h.blockHandle.hasPointerCapture(1), false);
  h.controller.dispose();
});

test('touch handle supports cross-block insertion and ignores another pointer', () => {
  const h = harness(); h.doc.hit = h.e3;
  h.fire('pointerdown', h.exerciseHandle, { pointerType: 'touch', pointerId: 7 });
  h.fire('pointermove', h.exerciseHandle, { pointerType: 'touch', pointerId: 8, clientY: 290 });
  assert.equal(h.frames.size, 0);
  h.fire('pointermove', h.exerciseHandle, { pointerType: 'touch', pointerId: 7, clientY: 290 });
  assert.equal(h.b2.open, true);
  h.fire('pointerup', h.exerciseHandle, { pointerType: 'touch', pointerId: 7, clientY: 290 });
  assert.deepEqual(h.moves, [{ kind: 'exercise', id: 'e1', targetBlockId: 'b2', beforeId: 'e3' }]);
  h.controller.dispose();
});

test('exercise drag can reorder within its block; tap on handle does not toggle its disclosure', () => {
  const h = harness(); h.doc.hit = h.e2;
  h.fire('pointerdown', h.exerciseHandle);
  h.fire('pointermove', h.exerciseHandle, { clientY: 165 });
  h.fire('pointerup', h.exerciseHandle, { clientY: 165 });
  assert.deepEqual(h.moves, [{ kind: 'exercise', id: 'e1', targetBlockId: 'b1', beforeId: null }]);
  const click = h.fire('click', h.exerciseHandle);
  assert.equal(click.prevented, true); assert.equal(click.stopped, true);
  h.controller.dispose();
});

test('cancel, Escape, disposal and drops outside the editor never submit a move', () => {
  for (const ending of ['pointercancel', 'lostpointercapture', 'escape', 'dispose', 'outside']) {
    const h = harness();
    h.fire('pointerdown', h.blockHandle);
    h.fire('pointermove', h.blockHandle, { clientY: 400 });
    if (ending === 'escape') {
      const event = h.fire('keydown', h.blockHandle, { key: 'Escape' });
      assert.equal(event.stopped, true);
    } else if (ending === 'dispose') h.controller.dispose();
    else if (ending === 'outside') { h.doc.hit = h.body; h.fire('pointerup', h.blockHandle, { clientY: 500 }); }
    else h.fire(ending, h.blockHandle);
    assert.deepEqual(h.moves, []);
    assert.equal(h.b1.classList.contains('editor-is-dragging'), false);
    assert.equal(h.frames.size, 0);
    h.controller.dispose(); assert.equal(h.handlers.size, 0);
  }
});

test('drag near scroll-container edge scrolls and cancels its animation when finished', () => {
  const h = harness();
  h.fire('pointerdown', h.blockHandle);
  h.fire('pointermove', h.blockHandle, { clientY: 430 });
  const [id, tick] = h.frames.entries().next().value; h.frames.delete(id); tick();
  assert.ok(h.scroller.scrollTop > 0);
  h.fire('pointercancel', h.blockHandle);
  assert.equal(h.frames.size, 0);
  h.controller.dispose();
});
