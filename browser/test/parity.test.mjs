import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { review, reviewPages, settle } from '../dist/ledger.js';
import { normalizeLine, parseLines, wordsToLines } from '../dist/ocr-text.js';

const backend = new URL('../../backend/', import.meta.url);
const cases = [
  { account: '부식비', year: 2026, half: '상반기', opening: 0, decisions: {} },
  { account: '운영비', year: 2026, half: '상반기', opening: 0, decisions: {} },
  { account: '냉난방비', year: 2026, half: '하반기', opening: 123, decisions: {} },
  { account: '부식비', year: 2026, half: '상반기', opening: 0, decisions: { 12: '차감' } },
  { account: '부식비', year: 2026, half: '상반기', opening: 0, decisions: { 12: '수입' } },
];

const oracle = JSON.parse(execFileSync('python3', ['-c', `
import json
import sys
from data.noisy_ocr_lines import NOISY_OCR_LINES
from ocr.denoise import normalize_lines
from passbook.lines import parse_lines
from passbook.pages import infer_opening, merge_pages
from passbook.review import review_transactions
from passbook.settlement import settle

cases = json.load(sys.stdin)
clean = normalize_lines(NOISY_OCR_LINES)
rows = parse_lines(clean)
pages = [rows[8:], [], rows[:10]]
opening = infer_opening(pages)
merged, report = merge_pages(pages, opening)
results = [settle(rows, c['account'], c['year'], c['half'],
                  opening_balance=c['opening'], decisions=c['decisions'])
           for c in cases]
print(json.dumps({
    'lines': NOISY_OCR_LINES, 'clean': clean, 'rows': rows,
    'review': review_transactions(rows), 'confirmed': review_transactions(rows, confirmed=[11, 12]),
    'pages': {**review_transactions(merged, opening), '병합': report, '시작잔액': opening},
    'results': results,
}))
`], { cwd: backend, input: JSON.stringify(cases), encoding: 'utf8' }));

test('합성 통장 OCR 줄과 거래 파싱이 Python과 일치한다', () => {
  const lines = oracle.lines;
  assert.deepEqual(lines.map(normalizeLine), oracle.clean);
  assert.deepEqual(parseLines(lines), oracle.rows);
});

test('검토, 확인한 행, 겹친 페이지의 병합이 Python과 일치한다', () => {
  const rows = parseLines(oracle.lines);
  assert.deepEqual(review(rows), oracle.review);
  assert.deepEqual(review(rows, 0, [11, 12]), oracle.confirmed);
  assert.deepEqual(reviewPages([rows.slice(8), [], rows.slice(0, 10)]), oracle.pages);
});

test('통장과 기간, 미정 입금 결정을 바꾸어도 정산 결과가 Python과 일치한다', () => {
  const rows = parseLines(oracle.lines);
  const results = cases.map(({ account, year, half, opening, decisions }) =>
    settle(rows, account, year, half, opening, decisions));
  assert.deepEqual(results, oracle.results);
  assert.throws(() => settle(rows, '부식비', 2026, '상반기', 0, { 0: '수입' }));
});

test('두 거래의 OCR 단어를 읽는 위치가 달라도 행 순서를 복원한다', () => {
  const word = (text, x0, y0) => ({ text, bbox: { x0, y0, x1: x0 + 35, y1: y0 + 18 } });
  assert.deepEqual(wordsToLines([
    word('현금', 130, 51), word('20260101', 10, 20), word('20260102', 10, 48),
    word('₩1,000', 235, 23), word('현금', 130, 22), word('₩2,000', 235, 54),
  ]), ['20260101 현금 ₩1,000', '20260102 현금 ₩2,000']);
});
