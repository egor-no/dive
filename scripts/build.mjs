import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const script = fileURLToPath(import.meta.url);
const root = await realpath(path.resolve(path.dirname(script), '..'));
const dist = path.join(root, 'dist');
const hash = data => 'sha256-' + createHash('sha256').update(data).digest('base64');

async function directory(dir) {
  const stat = await lstat(dir, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink() || await realpath(dir) !== dir) {
    throw new Error('Небезопасный каталог сборки: ' + dir);
  }
  return stat;
}

async function checkTree(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) await checkTree(path.join(dir, entry.name));
    else if (!entry.isFile()) throw new Error('Недопустимая ссылка или специальный файл в dist: ' + entry.name);
  }
}

async function source(file) {
  const target = path.join(root, file);
  if (!(await lstat(target)).isFile() || await realpath(target) !== target) {
    throw new Error('Недопустимый источник: ' + file);
  }
  const data = await readFile(target);
  if (!data.length) throw new Error('Пустой ресурс: ' + file);
  return data;
}

async function resources() {
  await directory(path.join(root, 'scripts'));
  await directory(path.join(root, 'src'));
  const files = new Map();
  const html = (await source('index.html')).toString();
  if (!html.includes('</body>') || !html.includes('src="/src/app.js"') || html.includes('/src/register-sw.js')) {
    throw new Error('Проверьте точки входа в index.html.');
  }
  files.set('index.html', Buffer.from(html.replace('</body>', '  <script src="/src/register-sw.js"></script>\n  </body>')));

  // Explicit assets include the two illustrations selected dynamically at runtime.
  for (const file of ['favicon.svg', 'manifest.webmanifest', 'src/styles.css', 'src/nyrok-logo.svg',
    'src/hero-swim.png', 'src/month-water.png', 'src/rhythm-due.webp', 'src/rhythm-today.webp',
    'src/apple-touch-icon.png', 'src/icon-192.png', 'src/icon-512.png', 'src/icon-maskable-512.png',
    'src/register-sw.js']) {
    files.set(file, await source(file));
  }
  new vm.Script(files.get('src/register-sw.js').toString(), { filename: 'src/register-sw.js' });

  // Parse and link the static module graph without executing application code.
  // Cache promises so shared and cyclic imports use a single source image.
  const modules = new Map();
  function load(specifier) {
    if (!/^\.\/[a-z0-9-]+\.js$/.test(specifier)) throw new Error('Недопустимый импорт: ' + specifier);
    const file = 'src/' + specifier.slice(2);
    if (!modules.has(file)) modules.set(file, source(file).then(data => {
      files.set(file, data);
      return new vm.SourceTextModule(data.toString(), { identifier: file });
    }));
    return modules.get(file);
  }
  await (await load('./app.js')).link(load);
  const manifest = JSON.parse(files.get('manifest.webmanifest'));
  const references = [...html.matchAll(/\b(?:href|src)=["']([^"']+)["']/g)].map(match => match[1]);
  for (const url of [...references, ...manifest.icons.map(icon => icon.src)]) {
    if (!url.startsWith('/') || !files.has(url.slice(1))) throw new Error('Нет ресурса в сборке: ' + url);
  }
  return files;
}

async function assemble(next) {
  const files = await resources();
  const integrity = {};
  let bytes = 0;
  await mkdir(next);
  await mkdir(path.join(next, 'src'));
  const assets = [...files.keys()].filter(file => file.startsWith('src/')).sort();
  for (const file of ['index.html', 'favicon.svg', 'manifest.webmanifest', ...assets]) {
    const data = files.get(file);
    await writeFile(path.join(next, file), data, { flag: 'wx' });
    bytes += data.length;
    integrity[file === 'index.html' ? '/' : '/' + file] = hash(data);
  }
  const worker = (await source('scripts/sw.js')).toString();
  const manifest = JSON.stringify(integrity);
  const version = createHash('sha256').update(manifest).update(worker).digest('hex');
  const sw = `const VERSION = '${version}';\nconst INTEGRITY = ${manifest};\n${worker}`;
  new vm.Script(sw, { filename: 'sw.js' });
  await writeFile(path.join(next, 'sw.js'), sw, { flag: 'wx' });

  const contents = await readdir(next, { recursive: true });
  const expected = new Set(['src', 'sw.js', ...files.keys()]);
  if (contents.length !== expected.size || contents.some(name => !expected.has(name.split(path.sep).join('/')))) {
    throw new Error('Неверный состав каталога сборки.');
  }
  for (const [url, digest] of Object.entries(integrity)) {
    const file = url === '/' ? 'index.html' : url.slice(1);
    if (hash(await readFile(path.join(next, file))) !== digest) throw new Error('Не совпадает SHA-256: ' + file);
  }
  if (await readFile(path.join(next, 'sw.js'), 'utf8') !== sw) throw new Error('Повреждён sw.js.');
  return `Сборка готова: dist/ (${files.size + 1} файлов, ${bytes + Buffer.byteLength(sw)} байт). Кеш: ${files.size} ресурсов, ${bytes} байт. Версия ${version}.`;
}

async function build() {
  // Only rename complete directories on the same volume. Never recursively
  // delete dist, a configured path or a staging directory from an earlier run.
  const work = await mkdtemp(path.join(root, '.nyrok-build-'));
  const identity = await directory(work);
  const next = path.join(work, 'next');
  const previous = path.join(work, 'previous');
  let preserve = false;
  try {
    const report = await assemble(next);
    const old = await directory(dist).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (old) {
      await checkTree(dist);
      await rename(dist, previous);
      preserve = true;
    }
    try {
      if (old) {
        const moved = await directory(previous);
        if (old.dev !== moved.dev || old.ino !== moved.ino) throw new Error('Каталог dist изменился во время сборки.');
      }
      await rename(next, dist);
      preserve = false;
    } catch (error) {
      if (old) {
        try { await rename(previous, dist); }
        catch (rollback) {
          throw new AggregateError([error, rollback], 'Прежняя сборка сохранена в ' + previous);
        }
        preserve = false;
      }
      throw error;
    }
    return report;
  } finally {
    if (!preserve) {
      const current = await directory(work);
      if (path.dirname(work) !== root || !/^\.nyrok-build-[a-z0-9]{6}$/i.test(path.basename(work)) ||
          current.dev !== identity.dev || current.ino !== identity.ino) {
        throw new Error('Очистка неподтверждённого каталога запрещена.');
      }
      await rm(work, { recursive: true, maxRetries: 3, retryDelay: 100 });
    }
  }
}

// Node 20/22 expose the built-in module parser only with this flag.
if (!vm.SourceTextModule && !process.execArgv.includes('--experimental-vm-modules')) {
  execFileSync(process.execPath, ['--experimental-vm-modules', '--no-warnings', script], { stdio: 'inherit', windowsHide: true });
} else {
  console.log(await build());
}
