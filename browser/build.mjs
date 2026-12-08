import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = dirname(fileURLToPath(import.meta.url));
const output = resolve(process.argv[2] ?? resolve(source, 'dist'));
const modules = path => resolve(source, 'node_modules', path);
const frontend = path => resolve(source, '../frontend', path);
const ts = spawnSync(process.execPath, [modules('typescript/bin/tsc'), '--strict', '--skipLibCheck',
  '--target', 'ES2022', '--module', 'ES2022', '--moduleResolution', 'bundler',
  '--outDir', output, 'ledger.ts', 'ocr-text.ts', 'browser-app.ts'], { cwd: source, stdio: 'inherit' });
if (ts.status !== 0) process.exit(ts.status ?? 1);

await mkdir(resolve(output, 'ocr/core'), { recursive: true });
await Promise.all([
  ...['app.js', 'app.css'].map(name => cp(frontend(name), resolve(output, name))),
  cp(modules('tesseract.js/LICENSE.md'), resolve(output, 'ocr/LICENSE.md')),
  ...['tesseract.min.js', 'worker.min.js', 'tesseract.min.js.LICENSE.txt',
    'worker.min.js.LICENSE.txt'].map(name => cp(modules('tesseract.js/dist/' + name), resolve(output, 'ocr', name))),
  ...['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'LICENSE']
    .map(name => cp(modules('tesseract.js-core/' + name), resolve(output, 'ocr/core', name))),
  cp(modules('@tesseract.js-data/kor/4.0.0_best_int/kor.traineddata.gz'),
    resolve(output, 'ocr/kor.traineddata.gz')),
]);
const html = await readFile(frontend('index.html'), 'utf8');
await writeFile(resolve(output, 'index.html'), html.replace('<script src="app.js"></script>',
  '<script type="module">import "./browser-app.js"; import "./app.js";</script>'));
