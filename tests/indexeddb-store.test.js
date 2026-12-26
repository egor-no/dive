// Opt in with NYROK_TEST_BROWSER pointing to Edge or Chromium. Node has no
// native IndexedDB. Serve only the test module and its dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { securityHeaders, serve } from '../scripts/server.mjs';

const browser = process.env.NYROK_TEST_BROWSER;
const isolated = { skip: !browser && 'Set NYROK_TEST_BROWSER to run in an isolated browser' };
test('IndexedDB workout store', isolated, t => runBrowserCases(t, 'indexeddb-store'));
test('Safe DOM rendering', isolated, t => runBrowserCases(t, 'safe-rendering'));
test('CSP application flows', isolated, t => runBrowserCases(t, 'csp'));

async function runBrowserCases(t, suite) {
  const modules = new Map();
  for (const file of ['src/storage.js', 'src/domain.js', 'src/indexeddb-store.js', 'src/diary-migration.js', 'src/diary-snapshots.js',
    'src/storage-limits.js', 'src/backup-validation.js', 'src/diary-usage.js', 'src/workout-trash.js', 'src/statistics.js', 'src/favorites.js', 'src/achievements.js',
    'src/monthly-summary.js', 'src/yearly-summary.js', 'src/report-summary.js', `tests/${suite}.browser.js`,
    'src/app.js', 'src/editor.js', 'src/editor-drag.js', 'src/editor-move.js', 'src/favorites-ui.js',
    'src/diary-session.js', 'src/ui.js', 'src/backup-ui.js', 'src/draft-ui.js', 'src/trash-ui.js',
    'src/results-editor.js', 'src/workout-drafts.js', 'src/record-notifier.js', 'src/distance-facts.js',
    'src/monthly-page.js', 'src/monthly-card.js', 'src/yearly-page.js', 'src/yearly-card.js',
    'src/workout-card.js', 'src/workout-share.js']) {
    modules.set('/' + file, await readFile(new URL('../' + file, import.meta.url)));
  }
  const app = await readFile(new URL('../index.html', import.meta.url));
  const caseFilter = JSON.stringify(process.env.NYROK_TEST_CASE || '').replaceAll('<', '\\u003c');
  // Hold the page load until the tests finish so --dump-dom exits by itself,
  // including on Windows where Edge may restart in another process.
  const page = `<!doctype html><meta charset="utf-8"><img src="/wait"><script type="module">
    const results = [];
    try {
      const { cases } = await import('/tests/${suite}.browser.js');
      for (const [name, run] of Object.entries(cases)) {
        if (!name.includes(${caseFilter})) continue;
        try { await run(); results.push({ name }); }
        catch (error) { results.push({ name, error: String(error.stack || error) }); }
      }
    } catch (error) { results.push({ name: 'load', error: String(error) }); }
    await fetch('/results', { method: 'POST', body: JSON.stringify(results) });
  </script>`;
  const temp = resolve(tmpdir());
  const profile = await mkdtemp(join(temp, 'nyrok-idb-test-'));
  let child, server, timeout, pending;
  t.after(async () => {
    clearTimeout(timeout);
    server.close();
    server.closeAllConnections();
    await delay(1200);
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
    if (dirname(profile) === temp && profile.startsWith(join(temp, 'nyrok-idb-test-'))) {
      await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    }
  });
  const results = await new Promise((done, fail) => {
    server = createServer(async (req, res) => {
      if (suite === 'csp') {
        // Run at top level: production headers forbid framing and inline runners.
        if (req.url === '/') {
          const html = app.toString().replace('<head>', '<head><script src="/tests/csp.browser.js"></script>');
          return res.writeHead(200, { ...securityHeaders, 'Content-Type': 'text/html; charset=utf-8' }).end(html);
        }
        if (req.url.startsWith('/results?')) {
          res.writeHead(204).end();
          return done(decodeURIComponent(req.url.slice('/results?'.length)));
        }
        if (req.url !== '/tests/csp.browser.js') return serve(req, res);
      }
      if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(page);
      if (req.url === '/draft-test') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(app);
      if (req.url === '/wait') { pending = res; return; }
      if (modules.has(req.url)) return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(modules.get(req.url));
      if (req.url !== '/results' || req.method !== 'POST') return res.writeHead(404).end();
      let body = '';
      for await (const chunk of req) body += chunk;
      res.end();
      pending?.writeHead(204).end();
      done(body);
    });
    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => {
      // Card rendering waits for document.fonts.ready, so let the CSP page finish loading.
      child = spawn(browser, ['--headless=new', ...(suite === 'csp' ? [] : ['--dump-dom']), '--no-first-run', '--no-default-browser-check',
        '--disable-background-networking', '--disable-sync', '--disable-extensions', '--disable-gpu',
        '--user-data-dir=' + profile, 'http://127.0.0.1:' + server.address().port], { windowsHide: true, stdio: 'ignore' });
      timeout = setTimeout(() => fail(new Error(suite + ' test timeout')), 45000);
      child.on('error', fail);
      child.on('exit', code => { if (code) fail(new Error('Browser exited before reporting: ' + code)); });
    });
  });
  const checks = JSON.parse(results);
  assert.ok(checks.length);
  for (const check of checks) await t.test(check.name, () => assert.ifError(check.error));
}
