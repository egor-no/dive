import { createDraftStore, autosaveDraft } from './workout-drafts.js';
import { dateLabel, esc } from './ui.js';

export function createDraftUI({ diary, modalRoot, openModal, closeModal, toast, getEditor, isSaving, whileSaving, trackWrite, resume }) {
  const drafts = createDraftStore();

  function trackDraft(form, editor, initial, capture) {
    if (diary.demo) return editor;
    const error = form.querySelector('#draft-error');
    const session = autosaveDraft(drafts, initial, capture, message => {
      error.textContent = message;
      error.hidden = !message;
      if (message && !form.isConnected) toast(message);
    });
    const keep = form.querySelector('#keep-draft');
    keep.textContent = 'Оставить черновик';
    keep.hidden = false;
    form.querySelector('#discard-confirm p').textContent = 'Оставить черновик, чтобы продолжить позже?';
    form.querySelector('#discard-editing').textContent = 'Удалить черновик';
    keep.onclick = async () => {
      if (isSaving()) return;
      if (await whileSaving([form], session.flush)) closeModal(true);
    };
    return {
      ...editor, schedule: session.schedule, flush: session.flush,
      async finish() {
        try { await session.finish(); }
        catch { this.warning = 'Не удалось удалить черновик. Проверьте его в разделе «Ваши данные».'; }
      },
      dispose() { trackWrite(session.dispose()); editor.dispose(); },
    };
  }

  async function discardEditing() {
    if (isSaving()) return;
    const editor = getEditor();
    const cleanup = trackWrite(editor?.finish?.());
    closeModal(true);
    await cleanup;
    if (editor?.warning) toast(editor.warning);
  }

  async function showDrafts(startup = false) {
    const previous = modalRoot.querySelector('dialog');
    let entries;
    try { entries = await drafts.list(); }
    catch {
      if (!startup) toast('Не удалось открыть черновики. Проверьте доступ к хранилищу.');
      return;
    }
    if (diary.demo || getEditor() || previous !== modalRoot.querySelector('dialog') || (startup && (!entries.length || previous))) return;
    openModal('Черновики', `<p class="modal-subtitle">Продолжите заполнение или удалите ненужные черновики. В дневник они попадут только после сохранения тренировки.</p>
      <div id="draft-list">${entries.map(({ source, state, exerciseId, updatedAt }, i) => {
        const title = state.fields?.title || (exerciseId && source.title) || 'Тренировка';
        const date = state.fields?.date ?? source?.date;
        const changed = source && JSON.stringify(diary.workouts.find(w => w.id === source.id)) !== JSON.stringify(source);
        return `<div class="settings-item trash-item"><div><h3>${esc(title)}</h3>
          <p>${exerciseId ? 'Ввод результатов' : source ? 'Редактирование' : 'Новая тренировка'}${date ? ' · ' + esc(dateLabel(date, { dateStyle: 'medium' })) : ''}<br>
          Черновик от ${esc(new Date(updatedAt).toLocaleString('ru-RU'))}</p>
          ${changed ? '<p>Исходная тренировка изменена или удалена. Записать изменения поверх неё нельзя.</p>' : ''}</div>
          <div class="trash-actions"><button class="button secondary small" data-resume="${i}">Продолжить</button>
          <button class="button danger-quiet small" data-discard="${i}">Удалить</button></div></div>`;
      }).join('') || '<p class="records-empty">Нет незавершённых тренировок.</p>'}</div>
      <p id="draft-list-error" class="form-error" role="alert" hidden></p>
      <div class="modal-actions"><button class="button secondary" data-action="${startup ? 'close-modal' : 'settings'}">${startup ? 'Позже' : 'Назад'}</button></div>`);
    const list = modalRoot.querySelector('#draft-list');
    const error = modalRoot.querySelector('#draft-list-error');
    list.addEventListener('click', async event => {
      const button = event.target.closest('[data-resume], [data-discard]');
      if (!button || list.inert) return;
      const draft = entries[button.dataset.resume ?? button.dataset.discard];
      try {
        if (button.dataset.discard !== undefined) {
          if (!window.confirm('Удалить черновик без возможности восстановления?')) return;
          list.inert = true;
          await trackWrite(drafts.remove(draft));
          if (!list.isConnected) return;
          button.closest('.settings-item').remove();
          if (!list.childElementCount) closeModal(true);
        } else resume(draft);
      } catch (reason) {
        error.textContent = reason.message || 'Не удалось открыть или удалить черновик.';
        error.hidden = false;
      } finally { list.inert = false; }
    });
  }

  return { trackDraft, discardEditing, showDrafts };
}
