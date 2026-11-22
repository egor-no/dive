export function mountEditorDrag(list, onMove) {
  const doc = list.ownerDocument;
  const view = doc.defaultView;
  const marker = doc.createElement('div');
  marker.className = 'editor-drop-indicator';
  marker.setAttribute('aria-hidden', 'true');
  let drag = null;
  let frame = 0;
  const children = (parent, selector) => [...parent.children].filter(node => node.matches(selector) && node !== drag.card);
  const clear = () => {
    const previous = drag; drag = null;
    view.cancelAnimationFrame(frame); frame = 0;
    marker.remove(); previous?.card.classList.remove('editor-is-dragging');
    if (previous?.handle.hasPointerCapture(previous.pointerId)) previous.handle.releasePointerCapture(previous.pointerId);
  };
  const locate = () => {
    if (!drag?.active) return;
    drag.destination = null; marker.hidden = true;
    const hit = doc.elementFromPoint(drag.x, drag.y);
    if (!hit || !list.contains(hit)) return;
    let parent = list;
    let targetBlockId;
    if (drag.kind === 'exercise') {
      const block = hit.closest('.block-editor');
      if (!block || !list.contains(block)) return;
      block.open = true;
      parent = block.querySelector('.block-exercises');
      targetBlockId = block.dataset.id;
    }
    const items = children(parent, drag.kind === 'block' ? '.block-editor' : '.exercise-editor');
    const before = items.find(node => {
      const rect = node.getBoundingClientRect();
      return drag.y < rect.top + rect.height / 2;
    });
    const bounds = parent.getBoundingClientRect();
    const y = before ? before.getBoundingClientRect().top : items.length ? items.at(-1).getBoundingClientRect().bottom : bounds.top + 8;
    marker.hidden = false;
    Object.assign(marker.style, { left: `${bounds.left}px`, top: `${y - 2}px`, width: `${bounds.width}px` });
    drag.destination = { kind: drag.kind, id: drag.card.dataset.id, targetBlockId, beforeId: before?.dataset.id ?? null };
  };
  const tick = () => {
    if (!drag?.active) return;
    const scroller = drag.scroller;
    const rect = scroller === doc.scrollingElement ? { top: 0, bottom: view.innerHeight, left: 0, right: view.innerWidth } : scroller.getBoundingClientRect();
    const top = Math.max(0, rect.top), bottom = Math.min(view.innerHeight, rect.bottom);
    if (drag.x >= rect.left && drag.x <= rect.right && drag.y >= top - 30 && drag.y <= bottom + 30) {
      const amount = drag.y < top + 48 ? -Math.min(14, (top + 48 - drag.y) / 3)
        : drag.y > bottom - 48 ? Math.min(14, (drag.y - bottom + 48) / 3) : 0;
      scroller.scrollTop += amount;
    }
    locate(); frame = view.requestAnimationFrame(tick);
  };
  const down = event => {
    const handle = event.target.closest('[data-drag]');
    if (!handle || !list.contains(handle) || event.button !== 0 || event.isPrimary === false || drag) return;
    const kind = handle.dataset.drag;
    const card = handle.closest(kind === 'block' ? '.block-editor' : '.exercise-editor');
    if (!card) return;
    event.preventDefault();
    handle.focus({ preventScroll: true });
    let scroller = list.parentElement;
    while (scroller && !(/auto|scroll/.test(view.getComputedStyle(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) scroller = scroller.parentElement;
    drag = { handle, card, kind, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      x: event.clientX, y: event.clientY, active: false, destination: null, scroller: scroller || doc.scrollingElement };
    handle.setPointerCapture(event.pointerId);
  };
  const move = event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX; drag.y = event.clientY;
    if (!drag.active && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < 6) return;
    event.preventDefault();
    if (!drag.active) {
      drag.active = true; drag.card.classList.add('editor-is-dragging');
      doc.body.append(marker); frame = view.requestAnimationFrame(tick);
    }
    locate();
  };
  const up = event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    drag.x = event.clientX; drag.y = event.clientY; locate();
    const destination = drag.destination;
    clear();
    if (destination) onMove(destination);
  };
  const cancel = event => { if (drag && (event.pointerId === undefined || event.pointerId === drag.pointerId)) clear(); };
  const key = event => {
    if (event.key === 'Escape' && drag) { event.preventDefault(); event.stopPropagation(); clear(); }
  };
  const click = event => { if (event.target.closest('[data-drag]')) { event.preventDefault(); event.stopPropagation(); } };
  const listeners = { pointerdown: down, pointermove: move, pointerup: up, pointercancel: cancel, lostpointercapture: cancel, keydown: key, click };
  for (const [name, handler] of Object.entries(listeners)) list.addEventListener(name, handler);
  return { dispose() { clear(); for (const [name, handler] of Object.entries(listeners)) list.removeEventListener(name, handler); } };
}
