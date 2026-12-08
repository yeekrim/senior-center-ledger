import { accounts, itemRows, review, reviewPages, settle, type Choice, type Item, type Row } from './ledger.js';
import { parseLines, scorePage, wordsToLines, type Word } from './ocr-text.js';
import type { Worker as OcrWorker } from 'tesseract.js';

declare global {
  interface Window {
    Tesseract?: typeof import('tesseract.js');
    ledgerLocal: typeof ledgerLocal;
  }
}

const asset = (path: string) => new URL(path, import.meta.url).href;
async function loadWorker(onStatus: (message: string) => void) {
  if (!window.Tesseract) {
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.src = asset('./ocr/tesseract.min.js');
      script.onload = () => { script.remove(); resolve(); };
      script.onerror = () => { script.remove(); reject(new Error('OCR 프로그램을 불러오지 못했습니다.')); };
      document.head.append(script);
    });
  }
  if (!window.Tesseract) throw new Error('OCR 프로그램을 불러오지 못했습니다.');
  const { createWorker, OEM } = window.Tesseract;
  return new Promise<OcrWorker>((resolve, reject) => {
    const startupTimeout = 30000;
    let expired = false;
    const timer = window.setTimeout(() => {
      expired = true;
      reject(new DOMException('OCR 준비 시간이 초과되었습니다.', 'TimeoutError'));
    }, startupTimeout);
    let lastStatus = '';
    const statusText: Record<string, string> = {
      'loading tesseract core': '사진 읽기 프로그램을 불러오고 있어요.',
      'initializing tesseract': '이 기기에서 사진 읽기를 준비하고 있어요.',
      'loading language traineddata': '한국어 인식 파일을 불러오고 있어요.',
      'initializing api': '한국어 인식 기능을 시작하고 있어요.',
    };
    function fail(error: unknown) {
      window.clearTimeout(timer);
      reject(new Error(String(error)));
    }
    createWorker('kor', OEM.LSTM_ONLY, {
      workerPath: asset('./ocr/worker.min.js'),
      corePath: asset('./ocr/runtime/'),
      langPath: asset('./ocr/'),
      workerBlobURL: false,
      // 내부망 HTTP에서는 Worker의 IndexedDB 대신 브라우저의 HTTP 캐시를 사용한다.
      cacheMethod: window.isSecureContext ? 'write' : 'none',
      logger: ({ status }) => {
        if (!expired && status !== lastStatus && statusText[status]) {
          lastStatus = status;
          onStatus(statusText[status]);
        }
      },
      errorHandler: fail,
    }).then(worker => {
      window.clearTimeout(timer);
      if (expired) void worker.terminate();
      else resolve(worker);
    }, fail);
  });
}

const readLongSide = 1400;

async function smallerPhoto(file: File): Promise<Blob> {
  if (typeof createImageBitmap !== 'function') return file;
  const image = await createImageBitmap(file).catch(() => null);
  if (!image) return file;
  try {
    const scale = readLongSide / Math.max(image.width, image.height);
    if (scale >= 1) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    try {
      const context = canvas.getContext('2d');
      if (!context) return file;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob ?? file), 'image/png'));
    } finally {
      canvas.width = canvas.height = 0;
    }
  } finally {
    image.close();
  }
}

type Recognize = (image: Blob, original: boolean) => Promise<Word[]>;

async function readPage(recognize: Recognize, file: File, preview: Blob, onRetry: () => void) {
  async function attempt(image: Blob, original: boolean) {
    const rows = parseLines(wordsToLines(await recognize(image, original)));
    return { rows, ...scorePage(rows) };
  }
  const first = await attempt(preview, false);
  if (first.good || (!serverOcr && preview === file)) return first.rows;
  onRetry();
  const second = await attempt(file, true);
  const better = second.verified > first.verified ||
    (second.verified === first.verified && (second.errors < first.errors ||
      (second.errors === first.errors && second.rows.length > first.rows.length)));
  return better ? second.rows : first.rows;
}

const serverOcr = document.body.dataset.ocrMode === 'server';
type OcrField = { inferText: string; boundingPoly: { vertices: { x: number; y: number }[] } };
const recognizeOnServer: Recognize = async (image, original) => {
  const url = new URL('../api/ocr-words', import.meta.url);
  url.searchParams.set('original', String(original));
  const response = await fetch(url, { method: 'POST', body: image,
    headers: { 'Content-Type': image.type || 'image/octet-stream' } });
  if (!response.ok) {
    const { detail } = await response.json().catch(() => ({}));
    throw new Error(typeof detail === 'string' ? detail : '서버에서 사진을 읽지 못했습니다.');
  }
  const body: { images: { fields: OcrField[] }[] } = await response.json();
  return body.images[0].fields.flatMap(({ inferText, boundingPoly: { vertices } }) => {
    if (!vertices.length) return [];
    return [{ text: inferText, bbox: {
      x0: Math.min(...vertices.map(vertex => vertex.x)), y0: Math.min(...vertices.map(vertex => vertex.y)),
      x1: Math.max(...vertices.map(vertex => vertex.x)), y1: Math.max(...vertices.map(vertex => vertex.y)),
    } }];
  });
};

type ReviewRequest = { items: Item[]; 시작잔액: number; 확인함: number[] };
type SettlementRequest = { items: Item[]; 통장: string; 연도: number; 반기: string;
  시작잔액?: number; 결정?: Record<number, Choice> };

const ledgerLocal = {
  serverOcr,
  accounts: () => Object.entries(accounts).map(([id, entry]) => ({ id, 이름: entry.이름 })),
  review: (request: ReviewRequest) => review(itemRows(request.items), request.시작잔액, request.확인함),
  settle: (request: SettlementRequest) => settle(itemRows(request.items), request.통장, request.연도,
    request.반기, request.시작잔액, request.결정),
  async readPhotos(files: File[], onProgress: (done: number, total: number, message?: string) => void) {
    onProgress(0, files.length, serverOcr ? '서버에 사진을 보내고 있어요.' : '사진을 읽는 프로그램을 준비하고 있어요.');
    const worker = serverOcr ? null : await loadWorker(message => onProgress(0, files.length, message));
    const recognize: Recognize = worker ? async image => {
      const { data } = await worker.recognize(image, {}, { blocks: true });
      return (data.blocks ?? []).flatMap(block =>
        block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words)));
    } : recognizeOnServer;
    try {
      const pages: Row[][] = [];
      for (const file of files) {
        const page = pages.length + 1;
        onProgress(pages.length, files.length, `사진 ${page}/${files.length}장을 읽는 중이에요.`);
        pages.push(await readPage(recognize, file, serverOcr ? file : await smallerPhoto(file), () => {
          onProgress(pages.length, files.length,
            `사진 ${page}/${files.length}장의 숫자를 원본 크기로 한 번 더 읽고 있어요.`);
        }));
        onProgress(pages.length, files.length);
      }
      return reviewPages(pages);
    } finally {
      await worker?.terminate();
    }
  },
};

window.ledgerLocal = ledgerLocal;
