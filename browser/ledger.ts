export type Amount = string | number | null;
export type Row = { date: string; 적요?: string; 사용내역?: string; 거래점?: string;
  맡기신금액: Amount; 찾으신금액: Amount; 잔액: Amount };
export type Choice = '수입' | '차감';
export type Item = { date: string; 적요?: string; 사용내역?: string; 거래점?: string;
  입금: number; 지출: number; 잔액: number };
export const accounts = {
  운영비: { 이름: '운영비 (난방비 포함)', 항목: ['운영비'] },
  부식비: { 이름: '부식비', 항목: ['부식비'] },
  냉난방비: { 이름: '냉난방비 · 양곡비 (국비)', 항목: ['냉난방비', '양곡비'] },
};

export function amount(raw: Amount): number {
  return typeof raw === 'number' ? raw : Number(raw?.replace(/\D/g, '') || 0);
}

const income = (row: Row) => amount(row.맡기신금액);
const spent = (row: Row) => amount(row.찾으신금액);
const balance = (row: Row) => amount(row.잔액);
const expected = (previous: number, row: Row) => previous + income(row) - spent(row);
const pageOpening = ([first]: Row[]) => balance(first) - income(first) + spent(first);
const pageClosing = (page: Row[]) => balance(page[page.length - 1]);
const number = (value: number) => value.toLocaleString('en-US');

export function itemRows(items: Item[]): Row[] {
  return items.map(({ 입금, 지출, ...row }) => ({ ...row, 맡기신금액: 입금, 찾으신금액: 지출 }));
}

export function review(rows: Row[], opening = 0, confirmed: number[] = []) {
  const summary = { 전체: rows.length, 정상: 0, 잔액오독: 0, 거래누락: 0, 확인필요: 0, 확인함: 0 };
  const confirmedRows = new Set(confirmed);
  let previous = opening;
  const items = rows.map((row, index) => {
    const estimate = expected(previous, row);
    const actual = balance(row);
    const next = rows[index + 1];
    let status: Exclude<keyof typeof summary, '전체'> = '정상';
    if (actual !== estimate) {
      if (confirmedRows.has(index)) status = '확인함';
      else if (next && expected(estimate, next) === balance(next)) status = '잔액오독';
      else if (next && expected(actual, next) === balance(next)) status = '거래누락';
      else status = '확인필요';
    }
    const difference = estimate - actual;
    const suggestion = {
      잔액오독: { 필드: '잔액', 제안값: estimate,
        설명: `잔액을 ${number(actual)}이 아니라 ${number(estimate)}으로 읽어야 앞뒤가 맞습니다.` },
      거래누락: { 필드: '앞에 거래 추가', 제안값: Math.abs(difference),
        설명: `이 행 앞에 ${difference > 0 ? '지출' : '입금'} ${number(Math.abs(difference))}원짜리 거래가 빠진 것 같습니다.` },
      확인필요: { 필드: null, 제안값: null, 설명: '앞뒤 잔액이 모두 맞지 않습니다. 통장 사진을 직접 확인해 주세요.' },
    };
    const item = { index, date: row.date, 적요: row.적요 ?? '', 사용내역: row.사용내역 ?? '',
      입금: income(row), 지출: spent(row), 잔액: actual, 거래점: row.거래점 ?? '', 상태: status,
      이전잔액: previous, 기대잔액: estimate,
      ...(status in suggestion ? { 제안: suggestion[status as keyof typeof suggestion] } : {}) };
    previous = status === '잔액오독' ? estimate : actual;
    summary[status]++;
    return item;
  });
  return { items, summary };
}

export function chainErrors(rows: Row[], opening?: number) {
  let previous = opening;
  let errors = 0;
  for (const row of rows) {
    if (previous !== undefined && expected(previous, row) !== balance(row)) errors++;
    previous = balance(row);
  }
  return errors;
}

const rowKey = (row: Row) => JSON.stringify([row.date, row.사용내역 ?? '', spent(row), income(row), balance(row)]);

function overlap(merged: Row[], page: Row[]) {
  const maxSeamOverlap = 12;
  for (let count = Math.min(merged.length, page.length, maxSeamOverlap); count > 0; count--) {
    if (page.slice(0, count).every((row, index) => rowKey(row) === rowKey(merged[merged.length - count + index]))) return count;
  }
  return 0;
}

export function reviewPages(pages: Row[][]) {
  const remaining = pages.map((page, index) => ({ page, index })).filter(({ page }) => page.length);
  const byDate = [...remaining].sort((a, b) => a.page[0].date.localeCompare(b.page[0].date));
  const closing = new Set(remaining.map(({ page }) => pageClosing(page)));
  const first = byDate.find(({ page }) => !closing.has(pageOpening(page))) ?? byDate[0];
  const opening = first ? pageOpening(first.page) : 0;
  const merged: Row[] = [];
  const order: number[] = [];
  const gaps = [];
  let dropped = 0;
  let current = opening;
  while (remaining.length) {
    let used = remaining.findIndex(({ page }) => pageOpening(page) === current);
    let count = 0;
    if (used < 0) used = remaining.findIndex(({ page }) => (count = overlap(merged, page)) > 0);
    if (used < 0) {
      used = remaining.indexOf(byDate.find(item => remaining.includes(item))!);
      gaps.push({ 앞페이지: order[order.length - 1] ?? null, 뒤페이지: remaining[used].index,
        기대시작잔액: current, 실제시작잔액: pageOpening(remaining[used].page) });
    }
    const [{ page, index }] = remaining.splice(used, 1);
    order.push(index);
    dropped += count;
    merged.push(...page.slice(count));
    current = pageClosing(merged);
  }
  return { ...review(merged, opening), 병합: { order, dropped, gaps }, 시작잔액: opening };
}

export function settle(rows: Row[], account: string, year: number, half: string,
                       openingBalance?: number | null, decisions: Record<number, Choice> = {}) {
  if (!Object.prototype.hasOwnProperty.call(accounts, account)) throw new Error('알 수 없는 통장: ' + account);
  if (half !== '상반기' && half !== '하반기') throw new Error('알 수 없는 반기: ' + half);
  for (const choice of Object.values(decisions)) {
    if (choice !== '수입' && choice !== '차감') throw new Error('알 수 없는 입금 결정');
  }
  const firstMonth = half === '상반기' ? 1 : 7;
  const lastMonth = firstMonth + 5;
  const date = (month: number, day: string) => String(year) + String(month).padStart(2, '0') + day;
  const start = date(firstMonth, '01'), end = date(lastMonth, '31');
  const before = rows.filter(row => row.date < start);
  const inside = rows.map((row, index) => ({ row, index })).filter(({ row }) => row.date >= start && row.date <= end);
  const opening = before.length ? balance(before[before.length - 1])
    : openingBalance ?? (inside.length ? pageOpening([inside[0].row]) : 0);
  const monthly = Array.from({ length: 6 }, (_, index) => ({
    월: firstMonth + index, 수입액: 0, 집행액: 0, 잔액: null as number | null,
  }));
  const pending = [];
  let subsidy = 0, interest = 0, other = 0, expense = 0;
  for (const { row, index } of inside) {
    const month = monthly[Number(row.date.slice(4, 6)) - firstMonth];
    const deposit = income(row);
    const withdrawal = spent(row);
    month.집행액 += withdrawal;
    expense += withdrawal;
    month.잔액 = balance(row);
    if (!deposit) continue;

    const memo = ((row.적요 ?? '') + (row.사용내역 ?? '')).replace(/\s/g, '');
    if (memo.includes('결산이자')) {
      interest += deposit;
      month.수입액 += deposit;
    } else if (memo.includes('분기') && accounts[account as keyof typeof accounts].항목.some(name => memo.includes(name))) {
      subsidy += deposit;
      month.수입액 += deposit;
    } else {
      const choice = decisions[index] ?? null;
      pending.push({ index, date: row.date, 사용내역: row.사용내역 ?? '', 금액: deposit, 결정: choice });
      if (choice === '수입') {
        month.수입액 += deposit;
        other += deposit;
      } else if (choice === '차감') {
        month.집행액 -= deposit;
        expense -= deposit;
      }
    }
  }

  const pendingIndexes = new Set(pending.map(item => item.index));
  if (Object.keys(decisions).some(key => !pendingIndexes.has(Number(key)))) {
    throw new Error('미정 입금이 아닌 행에 대한 결정입니다.');
  }
  let closing = opening, totalIncome = 0;
  for (const month of monthly) {
    month.잔액 ??= closing;
    closing = month.잔액;
    totalIncome += month.수입액;
  }
  const computed = opening + totalIncome - expense;
  const chain = chainErrors(inside.map(({ row }) => row), opening) === 0;
  return {
    통장: account, 기간: { 연도: year, 반기: half, 시작월: firstMonth, 끝월: lastMonth },
    월별: monthly, 합계: { 수입액: totalIncome, 집행액: expense },
    총괄: { 예산액: opening + subsidy, 이월금: opening, 보조금: subsidy, 집행액: expense,
      집행잔액: opening + subsidy - expense, 이자: interest, 기타수입: other },
    미정: pending, 검산: { 시작잔액: opening, 계산잔액: computed, 통장잔액: closing,
      일치: computed === closing, 잔액연쇄: chain },
    완료: !pending.some(item => item.결정 === null) && computed === closing && chain,
  };
}
