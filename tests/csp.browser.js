import './verified-environment.js';
// Only served in a fresh, disposable Edge/Chromium profile.
const violations = [];
document.addEventListener('securitypolicyviolation', event => {
  violations.push(event.effectiveDirective + ' ' + event.blockedURI);
});
const find = selector => document.querySelector(selector);
async function waitFor(predicate, label) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Timeout: ' + label + ' ' + (find('.month-share-error')?.textContent || find('dialog')?.textContent.slice(0, 140)));
}

async function exerciseApp() {
  const { latestSummaryMonth } = await import('/src/monthly-summary.js');
  const { backupJSON } = await import('/src/domain.js');
  const month = latestSummaryMonth();
  const workout = { id: 'sample', date: month + '-01', createdAt: month + '-01T12:00:00Z',
    title: 'CSP', comment: '', blocks: [{ id: 'b', title: 'Блок', rounds: 2,
      exercises: [{ id: 'e', distance: 100, style: 'freestyle', technique: '', description: '',
        resultMode: 'best', results: [] }] }] };
  const click = selector => (find('dialog[open] ' + selector) || find(selector)).click();
  const route = async (hash, selector) => {
    location.hash = hash;
    await waitFor(() => find(selector), hash);
  };

  // Exercise Blob URL creation and the actual export handlers without writing to Downloads.
  const blobs = new Map(), files = [];
  const create = URL.createObjectURL.bind(URL);
  URL.createObjectURL = blob => {
    const url = create(blob);
    blobs.set(url, blob);
    return url;
  };
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && this.href.startsWith('blob:')) files.push(blobs.get(this.href));
  };
  async function download(selector) {
    const index = files.length;
    await waitFor(() => find(selector + ':enabled'), selector);
    click(selector);
    await waitFor(() => files[index], 'Blob ' + selector);
    return files[index];
  }
  async function card(button) {
    click(button);
    const png = await download(button === '[data-action="share-workout"]' ? '#download-workout' : '#download-month');
    const bitmap = await createImageBitmap(png);
    if (png.type !== 'image/png' || bitmap.width !== 1080 || bitmap.height !== 1350) throw Error('Invalid PNG');
    bitmap.close();
    click('[data-action="close-modal"]');
  }

  await waitFor(() => find('[data-action="settings"]'), 'dashboard');
  await route('diary', '#diary-search');
  click('[data-action="settings"]');
  const transfer = new DataTransfer();
  transfer.items.add(new File([backupJSON([workout])], 'test.json', { type: 'application/json' }));
  const input = find('#import-file');
  input.files = transfer.files;
  input.dispatchEvent(new Event('change'));
  await waitFor(() => find('#confirm-import'), 'preview');
  click('#confirm-import');
  await waitFor(() => find('.workout-title-button'), 'import');
  click('[data-action="settings"]');
  const json = await download('[data-action="export"]');
  if (JSON.parse(await json.text()).workouts[0].id !== workout.id) throw Error('Invalid backup');
  click('[data-action="snapshots"]');
  await waitFor(() => find('[data-action="snapshot-preview"]'), 'IndexedDB snapshot');
  click('[data-action="close-modal"]');
  click('.workout-title-button');
  await card('[data-action="share-workout"]');
  click('[data-action="close-modal"]');
  await route('stats', '.bar-chart');
  await route('month', '#share-month');
  if (!find('.month-style-bar span').style.width) throw Error('Missing chart style');
  await card('#share-month');
  await route('year/' + month.slice(0, 4), '#share-year');
  await card('#share-year');
}

document.addEventListener('DOMContentLoaded', async () => {
  const results = [{ name: 'Import, snapshot, JSON export, statistics and three PNG exports' }];
  try { await exerciseApp(); } catch (error) { results[0].error = String(error.stack || error); }
  await new Promise(resolve => setTimeout(resolve, 100));
  results.push({ name: 'No CSP violations', error: violations.length ? violations.slice(0, 6).join(', ') : undefined });
  // connect-src is disabled. Report via the permitted same-origin image channel.
  new Image().src = '/results?' + encodeURIComponent(JSON.stringify(results));
});
