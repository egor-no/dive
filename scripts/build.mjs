import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const assets = (await readdir(path.join(root, 'src'))).filter(name => /\.(js|css|svg|png|webp)$/.test(name)).sort();
const files = ['index.html', 'favicon.svg', 'manifest.webmanifest', ...assets.map(name => `src/${name}`)];
const integrity = {};
let bytes = 0;
for (const file of files) {
  if (file.endsWith('.js')) execFileSync(process.execPath, ['--check', path.join(root, file)], { stdio: 'inherit' });
  const target = path.join(root, 'dist', file);
  await mkdir(path.dirname(target), { recursive: true });
  let data = await readFile(path.join(root, file));
  if (file === 'index.html') {
    data = Buffer.from(data.toString().replace('</body>', '  <script src="/src/register-sw.js"></script>\n  </body>'));
  }
  await writeFile(target, data);
  bytes += data.length;
  integrity[file === 'index.html' ? '/' : '/' + file] = 'sha256-' + createHash('sha256').update(data).digest('base64');
}
const worker = await readFile(path.join(root, 'scripts/sw.js'), 'utf8');
const manifest = JSON.stringify(integrity);
const version = createHash('sha256').update(manifest).update(worker).digest('hex');
const script = `const VERSION = '${version}';\nconst INTEGRITY = ${manifest};\n${worker}`;
const target = path.join(root, 'dist/sw.js');
await writeFile(target, script);
execFileSync(process.execPath, ['--check', target], { stdio: 'inherit' });
console.log(`Сборка готова: dist/ (${files.length + 1} файлов). Кеш: ${files.length} ресурсов, ${bytes} байт. Версия ${version}.`);
