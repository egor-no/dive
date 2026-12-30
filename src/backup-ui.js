import { formatCentiseconds, inspectHistoricalBackup, parseBackup, STYLES, totalDistance } from './domain.js';
import { BackupCompatibilityError, measureDiary } from './storage.js';
import { ARCHIVE_BYTES, MIB, MAX_BACKUP_MIB, SNAPSHOT_LIMIT, SNAPSHOT_BYTES, archiveWarning, checkBackupSize, checkDiaryLimits, diaryWarning } from './storage-limits.js';
import { TRASH_DAYS } from './workout-trash.js';
import { showDeviceSettings } from './pwa-settings.js';
import { help, privacy } from './guide.js';
import { dateLabel, distanceLabel, esc, icon, number, plural, showError } from './ui.js';

function importSummary(entries) {
  if (!entries) return '<p>Сведения недоступны</p>';
  // Import replaces every saved entry, including dates beyond today's statistics.
  let first = entries[0]?.date, last = first, meters = 0, unknown = 0;
  for (const entry of entries) {
    if (entry.date < first) first = entry.date;
    if (entry.date > last) last = entry.date;
    const distance = totalDistance(entry);
    if (distance === null) unknown++;
    else meters += distance;
  }
  const date = key => dateLabel(key, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const range = !first ? 'Нет дат' : first === last ? date(first) : `${date(first)} — ${date(last)}`;
  return `<p><strong>${number(entries.length)}</strong> ${plural(entries.length, 'тренировка', 'тренировки', 'тренировок')}</p>
    <p>${range}</p><p class="import-distance">${unknown && unknown < entries.length ? 'Известная' : 'Общая'} дистанция</p>
    <strong>${unknown && unknown === entries.length ? 'Не указана' : distanceLabel(meters)}</strong>`;
}

const backupNotice = 'В копии JSON данные тренировок не зашифрованы. Храните файл в безопасном месте.';
const sourceNotice = 'Исходный файл может содержать незашифрованные данные тренировок. Храните его в безопасном месте.';
const oldCopyNotice = 'Копия до переноса может быть устаревшей и не содержать изменений после переноса в IndexedDB.';

export function createBackupUI({ store, diary, persist, modalRoot, openModal, closeModal, render, toast, getToday, resetFilters }) {
  function download(blob, name, notice = sourceNotice) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(notice);
  }

  function backupControls(importing) {
    if (diary.storageError) {
      const hasOriginal = store.getPreMigrationSource() !== null;
      return `<p class="import-warning" role="alert">${esc(diary.storageError)} Обычный экспорт недоступен.
        ${importing ? 'При подтверждении импорта исходные данные будут заменены.' : ''}
        ${diary.canRecover ? 'Перед заменой скачайте исходные данные для восстановления. ' + sourceNotice : 'Исходные данные текущего дневника недоступны для скачивания.'}</p>
        ${diary.canRecover ? `<button class="text-link" data-action="export-raw">${icon('download')}Скачать исходник</button>` : ''}
        ${hasOriginal ? `<p class="import-warning">${oldCopyNotice} ${sourceNotice}</p>
          <button class="text-link" data-action="export-before-migration">${icon('download')}Скачать копию до переноса</button>` : ''}`;
    }
    if (diary.oversized) return `<p class="import-warning" role="alert">Дневник превышает лимит. Скачайте исходные данные перед сокращением записей. Эта копия может потребовать ручного восстановления. Полная замена временно недоступна. ${sourceNotice}</p>
      <button class="text-link" data-action="export-raw">${icon('download')}Аварийный экспорт</button>`;
    if (importing) return `<button class="text-link" data-action="export">${icon('download')}Скачать текущий дневник перед заменой</button><p class="modal-subtitle">${backupNotice}</p>`;
    const count = `${diary.workouts.length} ${plural(diary.workouts.length, 'запись', 'записи', 'записей')}`;
    return `${diary.warning ? `<p class="import-warning">${esc(diary.warning)}</p>` : ''}
      <div class="settings-item"><div><h3>Экспорт дневника</h3><p>${count} · JSON${diary.demo ? ' · пример' : ''}</p><p>${backupNotice}</p></div><button class="button secondary small" data-action="export">${icon('download')}Скачать</button></div>`;
  }
  function refreshBackupControls() {
    const controls = modalRoot.querySelector('[data-backup-controls]');
    if (!controls) return;
    const importing = controls.dataset.backupControls === 'import';
    controls.innerHTML = backupControls(importing);
    if (!importing) return;
    modalRoot.querySelector('#import-current').innerHTML = importSummary(diary.storageError ? null : diary.workouts);
    const warning = modalRoot.querySelector('#empty-import-warning');
    if (warning && (diary.storageError || diary.workouts.length)) {
      warning.hidden = false;
      modalRoot.querySelector('#confirm-empty-import').checked = false;
      modalRoot.querySelector('#confirm-import').disabled = true;
    }
  }

  function showGuide(title, content) {
    openModal(title, `<button type="button" class="text-link guide-back" data-action="settings">← К настройкам</button>
      ${content}
      <div class="modal-actions"><button type="button" class="button secondary small" data-action="settings">Вернуться к настройкам</button></div>`, true);
  }

  function showSettings() {
    const recovery = diary.storageError && store.migrated && !diary.demo;
    openModal('Ваши данные', `<p class="modal-subtitle">Личный дневник остаётся личным.</p>
      <div class="privacy-note">${icon('shield')}<div><strong>Дневник хранится в этом браузере</strong><p>Без аккаунта и облака. При очистке данных браузера можно потерять дневник. Регулярно сохраняйте резервную копию.</p></div></div>
      <nav class="guide-links" aria-label="Справочные материалы">
        <button type="button" class="text-link" id="open-help">Помощь</button>
        <button type="button" class="text-link" id="open-privacy">Политика конфиденциальности</button>
      </nav>
      <div data-backup-controls="settings">${backupControls(false)}</div>
      ${recovery && store.getPreMigrationSource() !== null ? `<div class="settings-item"><div><h3>Копия до переноса</h3><p>Проверим копию и убедимся, что база пуста.</p></div><button class="button secondary small" id="recover-local">Проверить копию</button></div>` : ''}
      <div class="settings-item"><div><h3>Восстановление из файла</h3><p>JSON до ${MAX_BACKUP_MIB} МиБ. ${recovery ? 'Восстановление возможно только в пустую или отсутствующую базу.' : 'Перед заменой покажем состав копии.'}</p></div><button class="button secondary small" data-action="choose-import" ${diary.demo ? 'disabled' : ''}>${icon('upload')}${recovery ? 'Выбрать файл' : 'Импорт'}</button><input id="import-file" type="file" accept=".json,application/json" hidden></div>
      ${diary.demo ? '' : `<div class="settings-item"><div><h3>Исторический дневник</h3><p>Если обычный импорт отклоняет старую копию из-за числа блоков, упражнений, замеров или повторов, проверьте её отдельно.</p></div>
        <button type="button" class="button secondary small" id="choose-history">Проверить JSON</button><input id="history-file" type="file" accept=".json,application/json" hidden></div>`}
      <div id="import-error" class="form-error" role="alert" hidden></div>
      <div class="settings-item" id="device-storage"><div><h3>Хранилище браузера</h3>
        <p role="status">Проверяем режим хранения…</p><p class="site-usage"></p></div>
        <button type="button" class="button secondary small" hidden>Запросить защиту</button></div>
      <div id="install-options"></div>
      ${diary.demo ? '' : `<div class="settings-item"><div><h3>Снимки дневника</h3><p>Сохраняются на этом устройстве перед импортом и восстановлением.</p></div><button class="button secondary small" data-action="snapshots">Открыть</button></div>`}
      ${diary.demo ? '' : `<div class="settings-item"><div><h3>Черновики</h3><p>Незавершённые тренировки и результаты на этом устройстве.</p></div><button class="button secondary small" data-action="drafts">${icon('edit')}Открыть</button></div>
      <div class="settings-item"><div><h3>Корзина</h3><p>Удалённые тренировки хранятся ${TRASH_DAYS} дней.</p></div><button class="button secondary small" data-action="trash">${icon('trash')}Открыть</button></div>`}
      <div class="settings-item"><div><h3>Посмотреть пример</h3><p>Знакомство с заполненным дневником.<br>Ваши записи останутся на месте.</p></div><button class="button secondary small" data-action="${diary.demo ? 'demo-off' : 'demo-on'}">${diary.demo ? 'Выйти' : 'Открыть'}</button></div>
      <div class="settings-footnote"><strong>Как считаем регулярность</strong><p>Если вы плавали хотя бы в два разных дня, мы считаем средний интервал между днями тренировок за всю историю и округляем его вверх до целого дня. Напоминание появляется, когда с последней тренировки прошло столько дней или больше.</p><p>Нырок · версия 1.0 · всё в вашем ритме</p></div>`);
    showDeviceSettings();
    document.querySelector('#open-help').onclick = () => showGuide('Помощь', help);
    document.querySelector('#open-privacy').onclick = () => showGuide('Политика конфиденциальности', privacy);
    const errorBox = document.querySelector('#import-error');
    async function previewRecovery(text, size, name) {
      const preview = await store.previewRecovery(text);
      if (errorBox.isConnected) showImportPreview(preview.workouts, undefined, null, size, preview, name);
    }
    if (recovery) document.querySelector('#recover-local')?.addEventListener('click', async () => {
      try { await previewRecovery(); }
      catch (error) { showError(errorBox, recoveryError(error)); }
    });
    document.querySelector('#import-file').addEventListener('change', event => readFile(event, false));
    if (!diary.demo) {
      document.querySelector('#choose-history').onclick = () => document.querySelector('#history-file').click();
      document.querySelector('#history-file').addEventListener('change', event => readFile(event, true));
    }
    async function readFile(event, historical) {
      const file = event.target.files[0];
      if (!file) return;
      try {
        checkBackupSize(file.size);
        const expectedRevision = diary.revision;
        if (!historical && !recovery && expectedRevision === undefined) throw new Error('Нет доступа к дневнику. Проверьте разрешения браузера и откройте приложение заново.');
        const bytes = await file.arrayBuffer();
        let text;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
        catch { throw new Error('Не удалось прочитать файл. Нужен JSON в кодировке UTF-8.'); }
        if (!errorBox.isConnected) return;
        if (historical) return showHistory(text, file, expectedRevision, recovery);
        if (recovery) return await previewRecovery(text, file.size, file.name);
        const pendingImport = parseBackup(text, getToday());
        if (errorBox.isConnected) showImportPreview(pendingImport, expectedRevision, null, file.size);
      } catch (error) { showError(errorBox, recovery ? recoveryError(error) : error); event.target.value = ''; }
    }
  }

  function showHistory(text, file, expectedRevision, recovery) {
    const { workouts, issues, version, reason } = inspectHistoricalBackup(text, getToday());
    let blocked = reason;
    if (!blocked) {
      try { checkDiaryLimits(measureDiary(workouts)); }
      catch (error) { blocked = error.message; }
    }
    if (!blocked && diary.readOnlyMessage) blocked = diary.readOnlyMessage;
    if (!blocked && !recovery && (diary.storageError || diary.oversized || expectedRevision === undefined)) {
      blocked = 'Сначала проверьте состояние текущего дневника. Замена недоступна.';
    }
    const pageSize = 8;
    function showPage(start) {
      const visible = issues.slice(start, start + pageSize);
      const rows = visible.map(({ index, details }) => {
        const w = workouts[index];
        const counts = details.map(d => `${esc(d.label)} — ${number(d.count)} (лимит ${number(d.limit)})`).join('<br>');
        // Inspect only explicit records. Never expand rounds or invoke reports.
        const times = [];
        if (blocked) {
          outer: for (const block of w.blocks) for (const exercise of block.exercises) {
            for (const result of exercise.results) {
              if (times.length === 8) break outer;
              times.push(`${exercise.distance} м · ${esc(STYLES[exercise.style])} · ${formatCentiseconds(result.timeCs)}`);
            }
          }
        }
        return `<p><strong>№ ${index + 1} · ${esc(w.date)} · ${esc(w.title || w.id)}</strong><br>${counts}</p>
          ${times.length ? `<details><summary>Первые замеры (до 8)</summary>${times.join('<br>')}</details>` : ''}`;
      }).join('');
      openModal('Исторический дневник', `<p class="modal-subtitle">${esc(file.name || 'JSON')} · v${version} · тренировок: ${number(workouts.length)} · с превышениями: ${number(issues.length)}</p>
        <div class="settings-footnote">${rows}</div>
        ${start ? '<button class="text-link" id="history-prev">Назад</button>' : ''}
        ${start + pageSize < issues.length ? '<button class="text-link" id="history-next">Следующие превышения →</button>' : ''}
        <p class="import-warning">${blocked ? '<strong>Только просмотр.</strong> ' + esc(blocked) + ' Дневник не изменён. Сохраните файл для последующего восстановления.'
          : 'Можно восстановить весь дневник без сокращения программы. Пока есть превышения, для повторного переноса понадобится аварийная копия и этот режим.'}</p>
        <button class="text-link" id="history-source">Скачать исходный файл без изменений</button>
        <div id="history-error" class="form-error" role="alert" hidden></div>
        <div class="modal-actions"><button class="button secondary" data-action="settings">Отмена</button>
          ${blocked ? '' : '<button class="button primary" id="history-proceed">К подтверждению</button>'}</div>`);
      if (start) document.querySelector('#history-prev').onclick = () => showPage(start - pageSize);
      if (start + pageSize < issues.length) document.querySelector('#history-next').onclick = () => showPage(start + pageSize);
      document.querySelector('#history-source').onclick = () => download(file, 'nyrok-history.json');
      if (blocked) return;
      const proceed = document.querySelector('#history-proceed');
      proceed.onclick = async () => {
        proceed.disabled = true;
        try {
          const target = recovery ? await store.previewRecovery(text, { historical: true }) : null;
          if (!proceed.isConnected) return;
          showImportPreview(target ? target.workouts : workouts, expectedRevision, null, file.size, target, file.name, true);
        } catch (error) {
          if (proceed.isConnected) showError(document.querySelector('#history-error'), recoveryError(error));
        }
      };
    }
    showPage(0);
  }

  async function showSnapshots() {
    if (diary.demo) return;
    openModal('Снимки дневника', `<p class="modal-subtitle">До ${SNAPSHOT_LIMIT} последних снимков по ${SNAPSHOT_BYTES / MIB} МиБ, всего до ${ARCHIVE_BYTES / MIB} МиБ. Очистка данных браузера удалит их вместе с дневником.</p>
      <div id="snapshot-list" aria-live="polite">Загрузка…</div>
      <p class="form-error" id="snapshot-error" role="alert" hidden></p>
      <div class="modal-actions"><button class="button secondary" data-action="settings">Назад</button></div>`);
    const list = modalRoot.querySelector('#snapshot-list');
    try {
      const rows = await store.listSnapshots();
      const warning = archiveWarning(rows);
      const notice = rows.some(row => row.count === null) ? `<p class="modal-subtitle">${sourceNotice}</p>` : '';
      list.innerHTML = (warning ? `<p class="import-warning" role="status">${esc(warning)}</p>` : '') + notice + rows.map(row => {
        const date = new Date(row.createdAt).toLocaleString('ru-RU');
        const count = row.count === null ? 'Повреждённый исходник' : `${number(row.count)} ${plural(row.count, 'тренировка', 'тренировки', 'тренировок')}`;
        return `<div class="settings-item"><div><h3>${esc(date)}</h3><p>${row.reason === 'restore' ? 'Перед восстановлением' : 'Перед импортом'} · ${esc(count)}</p></div>
          <button class="button secondary small" data-action="${row.count === null ? 'snapshot-source' : 'snapshot-preview'}" data-id="${esc(row.id)}">${row.count === null ? 'Скачать' : 'Выбрать'}</button></div>`;
      }).join('') || '<p class="modal-subtitle">Снимков пока нет.</p>';
    } catch { list.textContent = 'Не удалось открыть снимки. Проверьте доступ к хранилищу браузера.'; }
  }

  async function selectSnapshot(id, downloadOnly) {
    const error = modalRoot.querySelector('#snapshot-error');
    if (diary.demo || !error) return;
    const expectedRevision = diary.revision;
    try {
      if (downloadOnly) return download(await store.getSnapshotSource(id), `nyrok-recovery-${id}.json`);
      const { workouts: entries, checksum } = await store.previewSnapshot(id);
      if (error.isConnected) showImportPreview(entries, expectedRevision, { id, checksum });
    } catch (reason) { showError(error, reason); }
  }

  function recoveryError(error) {
    if (error.name === 'QuotaExceededError') return new Error('Недостаточно места для восстановления. Исходная копия сохранена.');
    if (error instanceof DOMException || error instanceof TypeError) return new Error('Не удалось проверить базу или завершить запись. Сохраните исходную копию и проверьте дневник после повторного открытия.');
    return error;
  }

  function showImportPreview(pendingImport, expectedRevision, snapshot = null, fileBytes = 0, recovery = null, filename = '', historical = false) {
    const usage = measureDiary(pendingImport);
    if (!snapshot) checkDiaryLimits(usage);
    const warning = diaryWarning({ ...usage, backup: Math.max(usage.backup, fileBytes) });
    const empty = pendingImport.length === 0;
    const confirmEmpty = empty && (diary.storageError || diary.workouts.length > 0 || diary.revision !== expectedRevision);
    const summary = recovery ? `
      <p class="import-warning">${recovery.target === 'missing' ? 'База не найдена. Она будет создана.' : 'В базе нет записей.'} Исходная копия останется без изменений.</p>
      <div class="import-summary import-comparison">
        <section><h3>Источник восстановления</h3><p>${recovery.localCopy ? 'Копия до переноса из localStorage' : 'Файл JSON · ' + esc(filename)}</p></section>
        <section><h3>Содержимое копии</h3>${importSummary(pendingImport)}</section>
      </div>
      ${recovery.localCopy ? `<p class="import-warning">${oldCopyNotice}</p>` : ''}` :
      `<p class="import-warning"><strong>${snapshot ? 'Восстановление' : 'Импорт'} полностью заменит текущий дневник.</strong> В нём останутся только тренировки из ${snapshot ? 'снимка' : 'файла'}. Перед заменой сохраним снимок текущего дневника.</p>
      <div class="import-summary import-comparison">
        <section><h3>Текущий дневник</h3><div id="import-current">${importSummary(diary.storageError ? null : diary.workouts)}</div></section>
        <section><h3>${snapshot ? 'Выбранный снимок' : 'Копия из файла'}</h3>${importSummary(pendingImport)}</section>
      </div>`;
    openModal(historical ? 'Восстановить исторический дневник?' : 'Восстановить дневник?', `${summary}
      ${historical ? '<p class="import-warning">Превышения сохранятся. Не удаляйте исходный файл. Для переноса используйте аварийный экспорт.</p>' : ''}
      ${warning ? `<p class="import-warning" role="status">${esc(warning)}</p>` : ''}
      ${recovery ? '' : `<div data-backup-controls="import">${backupControls(true)}</div>`}
      ${empty ? `<div class="form-error import-empty" id="empty-import-warning" ${confirmEmpty ? '' : 'hidden'}><p><strong>Резервная копия пуста.</strong> При замене будут удалены все данные текущего дневника.</p>
        <label><input type="checkbox" id="confirm-empty-import" autocomplete="off">Я подтверждаю замену дневника пустой копией</label></div>` : ''}
      <div id="import-confirm-error" class="form-error" role="alert" hidden></div><div class="modal-actions"><button class="button secondary" data-action="${snapshot ? 'snapshots' : 'settings'}">Отмена</button><button class="button primary" id="confirm-import" ${confirmEmpty ? 'disabled' : ''}>${recovery ? 'Восстановить дневник' : 'Заменить дневник'}</button></div>`);
    const confirm = document.querySelector('#confirm-import');
    const consent = empty ? document.querySelector('#confirm-empty-import') : null;
    if (consent) consent.addEventListener('change', () => { confirm.disabled = !consent.checked; });
    confirm.addEventListener('click', async () => {
      if (historical) {
        if (confirm.disabled || !confirm.isConnected) return;
        confirm.disabled = true;
      }
      if (empty && (confirmEmpty || diary.storageError || diary.workouts.length) && !consent?.checked) return;
      try {
        if (recovery) {
          confirm.disabled = true;
          await persist({ type: 'recovery', preview: recovery });
        } else await persist({ type: 'import', workouts: pendingImport, expectedRevision, snapshot });
        resetFilters();
        closeModal(); render(); toast(snapshot ? 'Дневник восстановлен из снимка' : 'Дневник восстановлен из резервной копии');
      } catch (error) { showError(document.querySelector('#import-confirm-error'), recovery ? recoveryError(error) : error); }
    });
  }

  async function exportBackup() {
    try {
      const example = diary.demo;
      const blob = await diary.getBackup();
      if (!blob) return toast('Не удалось прочитать дневник. Обычный экспорт недоступен.');
      download(blob, `nyrok-${example ? 'example-' : ''}${getToday()}.json`, backupNotice);
    } catch (error) {
      if (error instanceof BackupCompatibilityError && !diary.demo) {
        const controls = modalRoot.querySelector('[data-backup-controls]');
        if (!controls) return;
        controls.innerHTML = `<p class="import-warning" role="alert"><strong>Обычный экспорт остановлен.</strong>
          ${esc(error.message)} Скачайте исходные данные. Для проверки превышений используйте «Исторический дневник».
          Не очищайте данные браузера и не заменяйте дневник. ${sourceNotice}</p>
          <button class="text-link" data-action="export-raw">${icon('download')}Скачать аварийную копию</button>`;
        return;
      }
      showError(modalRoot.querySelector('#import-error, #import-confirm-error'), error);
    }
  }

  async function exportSource() {
    const blob = await diary.getRecoveryBackup();
    if (!blob) return refreshBackupControls();
    download(blob, `nyrok-recovery-${getToday()}.json`);
  }

  function exportBeforeMigration() {
    if (!diary.storageError) return;
    const raw = store.getPreMigrationSource();
    if (raw === null) {
      refreshBackupControls();
      return toast('Копия до переноса недоступна.');
    }
    download(new Blob([raw], { type: 'application/json;charset=utf-8' }),
      `nyrok-before-migration-${getToday()}.json`, oldCopyNotice);
  }

  return { showSettings, refreshBackupControls, showSnapshots, selectSnapshot, exportBackup, exportSource, exportBeforeMigration };
}
