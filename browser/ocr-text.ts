import { chainErrors, type Row } from './ledger.js';

const confusable: Record<string, string> = { O: '0', o: '0', D: '0', I: '1', l: '1' };
const digits = (text: string) => text.replace(/[OoDIl]/g, char => confusable[char]);
const plausibleDate = (date: string) => /^20\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(date);

export function normalizeLine(line: string): string {
  const date = /20\d{6}/.exec(line);
  const lead = /^\W*(\d{6,12})/u.exec(line);
  const tail = lead?.[1].slice(-7);
  if (date && plausibleDate(date[0])) {
    line = date[0] + ' ' + line.slice(date.index + date[0].length).trimStart().replace(/^\d\s+/, '');
  } else if (tail?.startsWith('0') && plausibleDate('2' + tail)) {
    line = '2' + tail + ' ' + line.slice(lead![0].length).trimStart().replace(/^\d\s+/, '');
  }
  return line
    .replace(/^(\d{8})\s*[|/)\]}(\[{!]*\s*(\d{2})\s*([가-힣])/, '$1 $2$3')
    .replace(/[#*wW"'\x60](?=\s*[\dOoDIl])/g, '₩')
    .replace(/^(\d{8} )₩(?=\d[가-힣](\s|$))/, '$1#')
    .replace(/\s*,\s*(?=[\dOoDIl])/g, (match, offset, text) =>
      offset > 0 && /[\dOoDIl]/.test(text[offset - 1]) ? ',' : match)
    .replace(/₩[\dOoDIl,]+|[\dOoDIl]+,[\dOoDIl,]+/g, digits)
    .replace(/\d(\d{3},\d{3})/g, (match, amount, offset, text) =>
      offset > 0 && /[\d,₩]/.test(text[offset - 1]) ? match : '₩' + amount)
    .replace(/(₩?\d{1,3}(?:,\d{3})+)\d(?![\d,])/g, (match, amount, offset, text) =>
      offset > 0 && /[\d,]/.test(text[offset - 1]) ? match : amount);
}

const isAmount = (token: string) => /^₩?(?:\d{1,3}(?:[,.]\d{3})*|\d+)원?$/.test(token);
export function parseLine(line: string): Row | null {
  const tokens = line
    .replace(/(\d)[|)\]](?=\s|$)/g, '$1')
    .replace(/(₩[\d,.]+원?)(?=[(\[|)\]])/g, '$1 ')
    .replace(/(?:₩[\d,.]+원?|\d{1,3}(?:,\d{3})+)(?=[가-힣])/g, (match, offset, text) => {
      const previous = offset ? text[offset - 1] : '';
      const next = text[offset + match.length] ?? '';
      return /[가-힣]/.test(next) && (match.startsWith('₩') || !/[\d,]/.test(previous))
        ? match + ' ' : match;
    })
    .replace(/([가-힣])(?=₩\d)/g, '$1 ')
    .trim().split(/\s+/u);
  if (tokens.length < 4 || !/^\d{8}$/.test(tokens[0])) return null;
  const last = lastOf(tokens)!;
  if (isAmount(last) && /[₩,]/.test(last)) tokens.push('');
  const [date, 적요, ...rest] = tokens;
  const [잔액, 거래점] = rest.splice(-2);
  if (!rest.length) return null;
  if (isAmount(rest[0])) {
    const [withdrawal, ...memo] = rest;
    return { date, 적요, 잔액, 거래점, 찾으신금액: withdrawal, 맡기신금액: null, 사용내역: memo.join(' ') };
  }
  const deposit = rest.pop()!;
  if (!isAmount(deposit) || deposit === '0' || deposit === '₩0') return null;
  return { date, 적요, 잔액, 거래점, 맡기신금액: deposit, 찾으신금액: null, 사용내역: rest.join(' ') };
}

export function parseLines(lines: string[]): Row[] {
  return lines.map(line => parseLine(normalizeLine(line))).filter(row => row !== null);
}

const lastOf = <T>(items: T[]) => items[items.length - 1];

export type Word = { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } };
type Token = { text: string; left: number; top: number; height: number; x: number; y: number };
const byY = (a: Token, b: Token) => a.y - b.y;
const byX = (a: Token, b: Token) => a.left - b.left;
const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return (sorted[middle] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
};
const join = (tokens: Token[]) => [...tokens].sort(byX).map(token => token.text).join(' ');
const gaps = (tokens: Token[]) => tokens.slice(1).map((token, i) => token.y - tokens[i].y);

function adjacentGroups(tokens: Token[]) {
  if (!tokens.length) return [];
  const heights = tokens.map(token => token.height).sort((a, b) => a - b);
  const tolerance = Math.max(4, 0.6 * heights[Math.floor(heights.length / 2)]);
  const groups: Token[][] = [];
  for (const token of [...tokens].sort((a, b) => a.top - b.top)) {
    const group = lastOf(groups);
    if (group && token.top - lastOf(group)!.top <= tolerance) group.push(token);
    else groups.push([token]);
  }
  return groups;
}

function pageGroups(anchors: Token[]) {
  if (anchors.length < 3) return [anchors];
  const distances = gaps(anchors);
  const usual = median(distances);
  const pages: Token[][] = [[anchors[0]]];
  distances.forEach((height, index) => {
    if (height > usual * 2.5) pages.push([]);
    lastOf(pages)!.push(anchors[index + 1]);
  });
  return pages;
}

function nearest(token: Token, anchors: Token[], slope: number) {
  let distance = Infinity;
  let closest = anchors[0];
  for (const anchor of anchors) {
    const difference = Math.abs(token.y - anchor.y - (token.x - anchor.x) * slope);
    if (difference < distance) {
      distance = difference;
      closest = anchor;
    }
  }
  return { closest, distance };
}

function bestSlope(tokens: Token[], anchors: Token[], reach: number) {
  const skewStep = 0.1;
  const maxSkewSteps = 50;
  let smallest = Infinity;
  let best = 0;
  for (let step = -maxSkewSteps; step <= maxSkewSteps; step++) {
    const slope = Math.tan(step * skewStep * Math.PI / 180);
    const cost = tokens.reduce((sum, token) => sum + Math.min(nearest(token, anchors, slope).distance, reach), 0);
    if (cost < smallest) {
      smallest = cost;
      best = slope;
    }
  }
  return best;
}

export function wordsToLines(words: Word[]) {
  const tokens = words.flatMap(({ text, bbox }) => text.trim() ? [{
    text: text.trim(), left: bbox.x0, top: bbox.y0, height: bbox.y1 - bbox.y0,
    x: (bbox.x0 + bbox.x1) / 2, y: (bbox.y0 + bbox.y1) / 2,
  }] : []);
  const possible = tokens.filter(token =>
    /20\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])/.test(digits(token.text).replace(/\D/g, '')));
  if (!possible.length) return adjacentGroups(tokens).map(join);
  const lefts = tokens.map(token => token.left);
  const width = Math.max(...lefts) - Math.min(...lefts);
  const column = median(possible.map(token => token.left));
  const rowHeight = median(tokens.map(token => token.height));
  const anchors: Token[] = [];
  for (const token of possible.sort(byY)) {
    if (Math.abs(token.left - column) > width * 0.15) continue;
    if (!anchors.length || token.y - lastOf(anchors)!.y >= rowHeight * 0.5) anchors.push(token);
  }
  if (anchors.length < 2) return adjacentGroups(tokens).map(join);

  const lines = new Map(anchors.map(anchor => [anchor, [] as Token[]]));
  const leftovers: Token[] = [];
  const pages = pageGroups(anchors);
  pages.forEach((page, i) => {
    const top = i ? (lastOf(pages[i - 1])!.y + page[0].y) / 2 : -Infinity;
    const bottom = i + 1 < pages.length ? (lastOf(page)!.y + pages[i + 1][0].y) / 2 : Infinity;
    const mine = tokens.filter(token => top <= token.y && token.y < bottom);
    const reach = (page.length > 1 ? median(gaps(page)) : rowHeight * 1.5) * 0.5;
    const slope = bestSlope(mine, page, reach);
    for (const token of mine) {
      const { closest, distance } = nearest(token, page, slope);
      (distance <= reach ? lines.get(closest)! : leftovers).push(token);
    }
  });
  return [
    ...anchors.map(anchor => ({ y: anchor.y, group: lines.get(anchor)! })),
    ...adjacentGroups(leftovers).map(group => ({ y: median(group.map(token => token.y)), group })),
  ].sort((a, b) => a.y - b.y).map(({ group }) => join(group));
}

export function scorePage(rows: Row[]) {
  const errors = chainErrors(rows);
  const joints = Math.max(0, rows.length - 1);
  const verified = joints - errors;
  const retryBelow = 0.5;
  return { errors, verified, good: rows.length > 0 && (joints === 0 || verified / joints >= retryBelow) };
}
