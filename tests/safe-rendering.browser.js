import './verified-environment.js';
// Run only in the disposable browser profile created by indexeddb-store.test.js.
import { backupJSON, validateWorkout } from '../src/domain.js';
import { createDiaryStore } from '../src/diary-migration.js';
import { createDraftStore } from '../src/workout-drafts.js';
import { latestSummaryMonth } from '../src/monthly-summary.js';
import { createRecordNotifier } from '../src/record-notifier.js';

// Inert markers distinguish literal text from parsed elements or attributes.
const text = `Нырок & &lt; " data-dom-probe="x">'</textarea></option><svg data-dom-probe onload=""></svg><script data-dom-probe type="text/plain">текст</script>`;
const month = latestSummaryMonth();
const workout = validateWorkout({
  id: 'safe', date: month + '-01', createdAt: month + '-01T09:00:00Z',
  title: text, comment: text, blocks: [{
    id: 'block', title: text, rounds: 2, favorite: true, favoriteName: text,
    exercises: [{
      id: 'exercise', distance: 100, style: 'freestyle', repeats: 1,
      technique: text, description: text, favorite: true, favoriteName: text,
      resultMode: 'best', results: [{ id: 'result', round: null, repeat: null, timeCs: 8123 }],
    }],
  }],
});

function check(condition, message) {
  if (!condition) throw new Error(message);
}
function safe(root) {
  check(!root.querySelector('[data-dom-probe], [onload], [onerror]'), 'Unexpected markup or event attribute');
}
async function until(ready, label) {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (ready()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error('Timeout: ' + label);
}
async function inApp(run) {
  const frame = document.createElement('iframe');
  frame.src = '/draft-test#diary';
  document.body.append(frame);
  const find = selector => frame.contentDocument.querySelector(selector);
  try {
    await until(() => find('#diary-search'), 'diary');
    const doc = frame.contentDocument;
    const click = selector => {
      check(find(selector), 'Missing ' + selector);
      find(selector).click();
      safe(doc);
    };
    await run(doc, find, click);
    safe(doc);
  } finally { frame.remove(); }
}

export const cases = {
  async 'JSON preview, diary, search, editor, favorites and JSON round trip preserve literal strings'() {
    await inApp(async (doc, find, click) => {
      click('[data-action="settings"]');
      const transfer = new DataTransfer();
      transfer.items.add(new File([backupJSON([workout])], 'diary.json', { type: 'application/json' }));
      const input = find('#import-file');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
      await until(() => find('#confirm-import'), 'import preview');
      safe(doc);
      check(find('.import-comparison').textContent.includes('200'), 'Preview total');
      click('#confirm-import');
      await until(() => find('.workout-title-button'), 'import');
      check(find('.workout-title-button').textContent === text, 'Workout title');
      check(find('.workout-comment').textContent === text, 'Workout comment');
      const search = find('#diary-search');
      search.value = text;
      search.dispatchEvent(new Event('input', { bubbles: true }));
      click('[data-action="library"]');
      check(find('.favorite-library-row h3').textContent === text, 'Block name');
      click('[data-library-kind="exercise"]');
      check(find('.favorite-library-row h3').textContent === text, 'Exercise name');
      click('[data-favorite-close]');
      click('.exercise-disclosure summary');
      await until(() => find('.exercise-quick-button'), 'lazy details');
      check(find('.exercise-quick-button').getAttribute('aria-label').includes(text), 'Accessible exercise label');
      check(find('.exercise-description-caption').textContent === text, 'Description');
      click('.workout-title-button');
      check(find('#modal-title').textContent === text, 'Plain modal title');
      click('[data-action="edit"]');
      for (const name of ['title', 'comment', 'block-title', 'exercise-technique', 'exercise-description']) {
        check(find('[name="' + name + '"]').value === text, 'Editor value: ' + name);
      }
      click('#workout-form [type="submit"]');
      await until(() => !find('#workout-form'), 'save editor');
      check(find('#diary-search').value === text, 'Search after render');
      const { blob } = await createDiaryStore().getBackup();
      const exported = JSON.parse(await blob.text()).workouts;
      check(JSON.stringify(exported) === JSON.stringify([workout]), 'Changed data or double escaping');
    });
  },
  async 'pace, achievements, reports and trash render text only'() {
    const store = createDiaryStore();
    await store.replaceAll([workout], (await store.getAll()).revision);
    await inApp(async (doc, find, click) => {
      const navigate = async (route, selector) => {
        doc.defaultView.location.hash = route;
        await until(() => find(selector), route);
        safe(doc);
      };
      await navigate('stats', '.pace-point');
      find('.pace-point').dispatchEvent(new Event('focus'));
      check(find('.pace-tooltip').textContent.includes(text), 'Tooltip');
      safe(doc);
      await navigate('achievements', '.achievement-history-button');
      click('.achievement-history-button');
      check(find('.history-modal').textContent.includes(text), 'History');
      click('[data-action="close-modal"]');
      await navigate('month', '.monthly-page .month-record-discipline');
      check(find('.month-record-discipline').textContent.includes(text), 'Month');
      await navigate('year/' + month.slice(0, 4), '#year-record-heading');
      check(find('.month-record-discipline').textContent.includes(text), 'Year');
      await navigate('diary', '.workout-title-button');
      click('.workout-title-button');
      click('[data-action="delete"]');
      click('#confirm-delete');
      await until(() => !find('#confirm-delete'), 'trash move');
      click('[data-action="settings"]');
      click('[data-action="trash"]');
      await until(() => find('#trash-list h3'), 'trash');
      check(find('#trash-list h3').textContent === text, 'Trash title');
      click('[data-purge]');
      check(find('.modal-subtitle').textContent.includes(text), 'Trash confirmation');
    });
  },
  async 'notification displays literal technique and no injected nodes'() {
    const notifier = createRecordNotifier();
    try {
      notifier.show([{ kind: 'first', distance: 100, style: 'freestyle', technique: text, timeCs: 8123 }]);
      check(document.querySelector('.record-notice-technique').textContent === text, 'Notice');
      safe(document);
    } finally { notifier.clear(); }
  },
  async 'unvalidated draft counters cannot escape attributes or result navigation'() {
    const drafts = createDraftStore();
    const entry = await drafts.save({
      id: 'draft-safe', source: null, seed: { ...workout, blocks: [] },
      state: { fields: { title: text, comment: text }, expanded: [], blocks: [{
        id: 'draft-block', rounds: text, fields: { 'block-title': text },
        exercises: [{ id: 'draft-exercise', repeats: text, fields: { 'exercise-technique': text },
          resultMode: 'best', resultState: { draft: { mode: 'best', entries: [
            { round: null, repeat: null, value: text },
          ] } } }],
      }] },
    });
    try {
      await inApp(async (doc, find, click) => {
        await until(() => find('[data-resume]'), 'draft');
        check(find('#draft-list h3').textContent === text, 'Draft title');
        click('[data-resume]');
        check(find('.block-editor').dataset.rounds === text, 'Block attribute');
        check(find('.exercise-editor').dataset.repeats === text, 'Exercise attribute');
        check(find('[name="result-block-round"]').max === text, 'Round navigation');
        check(find('[name="result-time"]').value === text, 'Unfinished time');
      });
    } finally { await drafts.remove(entry); }
  },
};
