import { accounts, itemRows, review, reviewPages, settle, type Choice, type Item, type Row } from './ledger.js';
import { parseLines, scorePage, wordsToLines } from './ocr-text.js';
import type { Worker as OcrWorker } from 'tesseract.js';

declare global {
  interface Window {
    Tesseract?: typeof import('tesseract.js');
    ledgerLocal: typeof ledgerLocal;
  }
}

const asset = (path: string) => new URL(path, import.meta.url).href;
async function loadWorker() {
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
    createWorker('kor', OEM.LSTM_ONLY, {
      workerPath: asset('./ocr/worker.min.js'),
      corePath: asset('./ocr/core/'),
      langPath: asset('./ocr/'),
      workerBlobURL: false,
      // 언어 파일을 불러오다 실패해도 화면에 다시 시도할 수 있는 오류를 돌려준다.
      errorHandler: error => reject(new Error(String(error))),
    }).then(resolve, reject);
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

async function readPage(worker: OcrWorker, file: File) {
  async function recognize(image: Blob) {
    const { data } = await worker.recognize(image, {}, { blocks: true });
    const words = (data.blocks ?? []).flatMap(block =>
      block.paragraphs.flatMap(paragraph => paragraph.lines.flatMap(line => line.words)));
    const rows = parseLines(wordsToLines(words));
    return { rows, ...scorePage(rows) };
  }
  const small = await smallerPhoto(file);
  const first = await recognize(small);
  if (first.good || small === file) return first.rows;
  const second = await recognize(file);
  const better = second.verified > first.verified ||
    (second.verified === first.verified && (second.errors < first.errors ||
      (second.errors === first.errors && second.rows.length > first.rows.length)));
  return better ? second.rows : first.rows;
}

type ReviewRequest = { items: Item[]; 시작잔액: number; 확인함: number[] };
type SettlementRequest = { items: Item[]; 통장: string; 연도: number; 반기: string;
  시작잔액?: number; 결정?: Record<number, Choice> };

const ledgerLocal = {
  accounts: () => Object.entries(accounts).map(([id, entry]) => ({ id, 이름: entry.이름 })),
  review: (request: ReviewRequest) => review(itemRows(request.items), request.시작잔액, request.확인함),
  settle: (request: SettlementRequest) => settle(itemRows(request.items), request.통장, request.연도,
    request.반기, request.시작잔액, request.결정),
  async readPhotos(files: File[], onProgress: (done: number, total: number) => void) {
    const worker = await loadWorker();
    try {
      const pages: Row[][] = [];
      for (const file of files) {
        pages.push(await readPage(worker, file));
        onProgress(pages.length, files.length);
      }
      return reviewPages(pages);
    } finally {
      await worker.terminate();
    }
  },
};

window.ledgerLocal = ledgerLocal;
