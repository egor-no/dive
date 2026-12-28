import './verified-environment.js';
import { MIGRATION_KEY, STORAGE_KEY } from '../src/storage.js';

const restarting = new URLSearchParams(location.search).has('restart');
function check(condition, message) {
  if (!condition) throw new Error(message);
}
async function until(condition, message) {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(message);
}

export const cases = {
  async [restarting ? 'R2 reopened' : 'R2 confirmed']() {
    const source = await (await fetch('/stable-v4.json')).text();
    const marker = 'active:11111111-1111-4111-8111-111111111111';
    if (!restarting) {
      localStorage.setItem(STORAGE_KEY, source);
      localStorage.setItem(MIGRATION_KEY, marker);
    }
    const frame = document.createElement('iframe');
    frame.src = '/draft-test#diary';
    document.body.append(frame);
    const find = selector => frame.contentDocument.querySelector(selector);
    await until(() => find('[data-action="settings"]'), 'startup');
    if (!restarting) {
      find('.error-banner [data-action="settings"]').click();
      check(!find('[data-action="export"]') && find('[data-action="export-before-migration"]'), 'emergency only');
      find('#recover-local').click();
      await until(() => find('#confirm-import'), 'local preview');
      const summary = find('.import-summary').textContent.replace(/\s/g, '');
      check(summary.includes('localStorage') && summary.includes('2тренировки') &&
        summary.includes('03.01.2025') && summary.includes('1650м'), summary);
      check(find('dialog').textContent.includes('устаревшей'), 'stale source warning');
      find('dialog [data-action="settings"]').click();
      check(!(await indexedDB.databases()).some(item => item.name === 'nyrok.workouts'), 'cancel created database');
      find('#recover-local').click();
      await until(() => find('#confirm-import'), 'second preview');
      const proto = frame.contentWindow.IDBObjectStore.prototype;
      const add = proto.add;
      try {
        proto.add = function (...args) {
          if (this.name === 'meta') throw new DOMException('Full', 'QuotaExceededError');
          return add.apply(this, args);
        };
        find('#confirm-import').click();
        await until(() => find('#import-confirm-error')?.textContent.includes('Недостаточно места'), 'quota error');
        check(find('#confirm-import').disabled && find('.error-banner'), 'unsafe retry');
      } finally { proto.add = add; }
      find('dialog [data-action="settings"]').click();
      check(!find('[data-action="export"]') && find('[data-action="export-before-migration"]'), 'failed confirmation');
      const file = find('#import-file');
      const files = new DataTransfer();
      files.items.add(new File([source], '<b>backup</b>.json'));
      file.files = files.files;
      file.dispatchEvent(new Event('change'));
      await until(() => find('#confirm-import'), 'file preview');
      check(find('.import-summary').textContent.includes('<b>backup</b>.json') && !find('.import-summary b'), 'filename');
      const other = document.createElement('iframe');
      other.src = '/draft-test#diary';
      document.body.append(other);
      const right = selector => other.contentDocument.querySelector(selector);
      await until(() => right('.error-banner'), 'second document');
      right('[data-action="settings"]').click();
      right('#recover-local').click();
      await until(() => right('#confirm-import'), 'concurrent preview');
      find('#confirm-import').click();
      await until(() => right('[data-action="detail"]'), 'concurrent refresh');
      right('#confirm-import').click();
      await until(() => right('#import-confirm-error')?.textContent.includes('изменилось'), 'stale preview');
      other.remove();
    }
    await until(() => find('[data-action="detail"]') && !find('.error-banner'), 'restored diary');
    check(localStorage.getItem(STORAGE_KEY) === source && localStorage.getItem(MIGRATION_KEY) === marker, 'source changed');
    find('[data-action="settings"]').click();
    let downloaded;
    const win = frame.contentWindow;
    win.URL.createObjectURL = blob => { downloaded = blob; return 'blob:synthetic'; };
    win.HTMLAnchorElement.prototype.click = () => {};
    find('[data-action="export"]').click();
    await until(() => downloaded, 'export');
    const exported = JSON.parse(await downloaded.text());
    check(exported.version === 4 && JSON.stringify(exported.workouts) === JSON.stringify(JSON.parse(source).workouts), 'round trip');
    frame.remove();
  },
};
