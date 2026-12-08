import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const server = args.includes('--server');
const output = resolve(args.find(arg => arg !== '--server') ?? resolve(source, server ? 'server-dist' : 'dist'));
const modules = path => resolve(source, 'node_modules', path);
const frontend = path => resolve(source, '../frontend', path);
const ts = spawnSync(process.execPath, [modules('typescript/bin/tsc'), '--strict', '--skipLibCheck',
  '--target', 'ES2020', '--module', 'ES2022', '--moduleResolution', 'bundler',
  '--outDir', output, 'ledger.ts', 'ocr-text.ts', 'browser-app.ts'], { cwd: source, stdio: 'inherit' });
if (ts.status !== 0) process.exit(ts.status ?? 1);

await Promise.all(['app.js', 'app.css'].map(name => cp(frontend(name), resolve(output, name))));
if (!server) {
  await mkdir(resolve(output, 'ocr/runtime'), { recursive: true });
  await Promise.all([
    cp(modules('tesseract.js/LICENSE.md'), resolve(output, 'ocr/LICENSE.md')),
    ...['tesseract.min.js', 'worker.min.js', 'tesseract.min.js.LICENSE.txt',
      'worker.min.js.LICENSE.txt'].map(name => cp(modules('tesseract.js/dist/' + name), resolve(output, 'ocr', name))),
    cp(modules('tesseract.js-core/LICENSE'), resolve(output, 'ocr/runtime/LICENSE')),
    // Worker가 같은 디렉터리의 WASM 바이너리를 직접 요청하도록 배포한다.
    ...['tesseract-core-lstm', 'tesseract-core-simd-lstm'].flatMap(name => [
      cp(modules('tesseract.js-core/' + name + '.js'), resolve(output, 'ocr/runtime', name + '.wasm.js')),
      cp(modules('tesseract.js-core/' + name + '.wasm'), resolve(output, 'ocr', name + '.wasm')),
    ]),
    cp(modules('@tesseract.js-data/kor/4.0.0_best_int/kor.traineddata.gz'),
      resolve(output, 'ocr/kor.traineddata.gz')),
  ]);
}
const html = await readFile(frontend('index.html'), 'utf8');
const browserHtml = html.replace('<script src="app.js"></script>',
  `<script type="module">
import("./browser-app.js").then(() => import("./app.js")).catch(() => {
  const error = document.getElementById("uploadError");
  error.textContent = "화면을 준비하지 못했습니다. 브라우저를 업데이트하거나 페이지를 새로 고쳐 주세요.";
  error.hidden = false;
});
</script>`);
const serverHtml = browserHtml
  .replace('<body>', '<body data-ocr-mode="server">')
  .replace('<div class="shots" id="shots"></div>',
    '<p class="tip">사진은 글자를 읽을 때만 이 사이트의 서버로 전송됩니다. 검산과 정산은 이 기기에서 합니다.</p>\n      <div class="shots" id="shots"></div>');
await writeFile(resolve(output, 'index.html'), server ? serverHtml : browserHtml);
if (!server) await writeFile(resolve(output, 'hybrid.html'), serverHtml);
