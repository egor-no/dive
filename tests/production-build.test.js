import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { appendFile, copyFile, mkdir, readFile, readdir, rename, symlink, writeFile } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { temporaryProfile, testOrigin } from './browser-sandbox.js';

async function project(t) {
  const dir = await temporaryProfile();
  t.after(() => dir.dispose());
  const path = name => join(dir.path, name);
  await mkdir(path('scripts'));
  await mkdir(path('src'));
  const assets = await readdir(new URL('../src/', import.meta.url));
  for (const name of ['index.html', 'favicon.svg', 'manifest.webmanifest', 'scripts/build.mjs', 'scripts/sw.js', 'scripts/server.mjs',
    ...assets.filter(file => /\.(js|css|png|webp|svg)$/.test(file)).map(file => 'src/' + file)]) {
    await copyFile(new URL('../' + name, import.meta.url), path(name));
  }
  function build(error, flags = []) {
    // An unrelated cwd must never determine where output is replaced.
    const result = spawnSync(process.execPath, [...flags, path('scripts/build.mjs')], {
      cwd: path('scripts'), encoding: 'utf8', windowsHide: true,
    });
    assert.ifError(result.error);
    if (error) {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, error);
    } else assert.equal(result.status, 0, result.stderr);
  }
  async function release() {
    const files = {};
    for (const entry of await readdir(path('dist'), { recursive: true, withFileTypes: true })) {
      if (entry.isDirectory()) continue;
      const file = join(entry.parentPath ?? entry.path, entry.name);
      const key = relative(path('dist'), file).split(sep).join('/');
      const data = await readFile(file);
      files[key] = 'sha256-' + createHash('sha256').update(data).digest('base64');
    }
    const sw = await readFile(path('dist/sw.js'), 'utf8');
    const manifest = sw.split('\n')[1].slice('const INTEGRITY = '.length, -1);
    const version = createHash('sha256').update(manifest).update(await readFile(path('scripts/sw.js'))).digest('hex');
    assert.equal(sw.split('\n')[0], "const VERSION = '" + version + "';");
    const expected = {};
    for (const [key, hash] of Object.entries(files)) {
      if (key !== 'sw.js') expected[key === 'index.html' ? '/' : '/' + key] = hash;
    }
    assert.deepEqual(JSON.parse(manifest), expected);
    return { files, version };
  }
  return { path, build, release };
}

test('clean release is reproducible, matches worker integrity and excludes unrelated files', async t => {
  const { path, build, release } = await project(t);
  build();
  const first = await release();
  for (const file of ['index.html', 'src/register-sw.js', 'src/domain.js', 'src/app.js', 'src/styles.css',
    'manifest.webmanifest', 'src/icon-maskable-512.png', 'src/rhythm-due.webp', 'src/rhythm-today.webp']) {
    assert.ok(first.files[file], file);
  }
  await mkdir(path('dist/obsolete'));
  await mkdir(path('scripts/dist'));
  for (const name of ['dist/src/rhythm-due.png', 'dist/obsolete/data.json', 'dist/.old', 'src/example.test.js',
    'src/unrelated.js', 'src/diary.json', 'src/user.png', 'src/.secret.css', 'scripts/dist/keep']) {
    await writeFile(path(name), 'synthetic data');
  }
  build();
  assert.deepEqual(await release(), first);
  assert.deepEqual((await readdir(path('dist'))).sort(), ['favicon.svg', 'index.html', 'manifest.webmanifest', 'src', 'sw.js']);
  assert.equal(await readFile(path('scripts/dist/keep'), 'utf8'), 'synthetic data');
  assert.equal(await readFile(path('src/user.png'), 'utf8'), 'synthetic data');
  assert.ok(!(await readdir(path('.'))).some(name => name.startsWith('.nyrok-build-')));
});

test('production serves the verified bytes, MIME types and security headers for every resource', async t => {
  const { path, build, release } = await project(t);
  build();
  const { files } = await release();
  const { securityHeaders, serve } = await import(pathToFileURL(path('scripts/server.mjs')));
  const server = createServer((req, res) => serve(req, res, true)).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = testOrigin(server.address());
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
    '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
  for (const [name, hash] of Object.entries(files)) {
    const res = await fetch(origin + (name === 'index.html' ? '/' : '/' + name), { redirect: 'error' });
    assert.equal(res.status, 200, name);
    assert.equal(res.headers.get('content-type').split(';')[0], mime[extname(name)], name);
    assert.equal(res.headers.get('cache-control'), 'no-store', name);
    for (const [header, value] of Object.entries(securityHeaders)) {
      const expected = name === 'sw.js' ? value.replace("connect-src 'none'", "connect-src 'self'") : value;
      assert.equal(res.headers.get(header), expected, name);
    }
    assert.equal('sha256-' + createHash('sha256').update(new Uint8Array(await res.arrayBuffer())).digest('base64'), hash, name);
  }
});

test('an imported module, CSS and the worker each change the cache version', async t => {
  const { path, build, release } = await project(t);
  build();
  let previous = await release();
  for (const [source, target] of [['src/domain.js', 'src/domain.js'], ['src/styles.css', 'src/styles.css'], ['scripts/sw.js', 'sw.js']]) {
    await appendFile(path(source), '\n/* release B */\n');
    build();
    const next = await release();
    assert.notEqual(next.version, previous.version);
    assert.notEqual(next.files[target], previous.files[target]);
    previous = next;
  }
});

test('failed builds publish nothing partial and roll back a failed directory switch', async t => {
  const { path, build, release } = await project(t);
  await rename(path('src/rhythm-today.webp'), path('src/absent.webp'));
  build(/rhythm-today.webp/);
  assert.ok(!(await readdir(path('.'))).includes('dist'));
  await rename(path('src/absent.webp'), path('src/rhythm-today.webp'));
  build();
  const original = await release();
  await appendFile(path('src/app.js'), '\n/* updated */\n');
  const sw = await readFile(path('scripts/sw.js'));
  await appendFile(path('scripts/sw.js'), '\nconst invalid = ;');
  build(/SyntaxError/);
  await writeFile(path('scripts/sw.js'), sw);
  assert.deepEqual(await release(), original);

  // Inject an OS error only when publishing the newly prepared directory.
  await writeFile(path('interrupt.mjs'), `
    import fs from 'node:fs/promises';
    import { syncBuiltinESMExports } from 'node:module';
    import { basename } from 'node:path';
    const rename = fs.rename;
    fs.rename = async (from, to) => {
      if (basename(from) === 'next' && basename(to) === 'dist') throw Error('injected rename failure');
      return rename(from, to);
    };
    syncBuiltinESMExports();
  `);
  build(/injected rename failure/, ['--experimental-vm-modules', '--import', '../interrupt.mjs']);
  assert.deepEqual(await release(), original);
  assert.ok(!(await readdir(path('.'))).some(name => name.startsWith('.nyrok-build-')));
});

test('a linked dist or nested directory cannot redirect cleanup into the sources', async t => {
  const { path, build } = await project(t);
  const source = await readFile(path('src/app.js'));
  const link = name => symlink(path('src'), path(name), process.platform === 'win32' ? 'junction' : 'dir');
  await link('dist');
  build(/Небезопасный каталог/);
  assert.ok(source.equals(await readFile(path('src/app.js'))));
  await rename(path('dist'), path('link'));
  await mkdir(path('dist'));
  await link('dist/assets');
  build(/ссылка или специальный файл/);
  assert.ok(source.equals(await readFile(path('dist/assets/app.js'))));
  assert.deepEqual(await readdir(path('dist')), ['assets']);
});
