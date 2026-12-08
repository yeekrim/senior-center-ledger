type Row = {
  date: string;
  적요: string;
  사용내역: string;
  맡기신금액: number;
  찾으신금액: number;
  잔액: number;
};

type Scenario = { rows: Row[]; opening: number };

// 비교용 범위: 숫자로 정리된 부식비 거래의 2026년 상반기 정산, 미정 입금은 결정 전 상태.
function settle({ rows, opening }: Scenario) {
  const monthly = Array.from({ length: 6 }, (_, index) => ({
    월: index + 1, 수입액: 0, 집행액: 0, 잔액: null as number | null,
  }));
  const pending = [];
  let subsidy = 0;
  let interest = 0;
  let expense = 0;
  let previous = opening;
  let chain = true;

  for (const [index, row] of rows.entries()) {
    if (row.date < "20260101" || row.date > "20260631") continue;
    const month = monthly[Number(row.date.slice(4, 6)) - 1];
    const income = row.맡기신금액;
    const spent = row.찾으신금액;
    const memo = (row.적요 + row.사용내역).replace(/\s/g, "");
    if (income) {
      if (memo.includes("결산이자")) {
        interest += income;
        month.수입액 += income;
      } else if (memo.includes("분기") && memo.includes("부식비")) {
        subsidy += income;
        month.수입액 += income;
      } else {
        pending.push({ index, date: row.date, 사용내역: row.사용내역, 금액: income, 결정: null });
      }
    }
    expense += spent;
    month.집행액 += spent;
    month.잔액 = row.잔액;
    chain = chain && previous + income - spent === row.잔액;
    previous = row.잔액;
  }

  let closing = opening;
  let income = 0;
  for (const month of monthly) {
    month.잔액 ??= closing;
    closing = month.잔액;
    income += month.수입액;
  }

  const computed = opening + income - expense;
  return {
    통장: "부식비",
    기간: { 연도: 2026, 반기: "상반기", 시작월: 1, 끝월: 6 },
    월별: monthly,
    합계: { 수입액: income, 집행액: expense },
    총괄: { 예산액: opening + subsidy, 이월금: opening, 보조금: subsidy,
      집행액: expense, 집행잔액: opening + subsidy - expense, 이자: interest, 기타수입: 0 },
    미정: pending,
    검산: { 시작잔액: opening, 계산잔액: computed, 통장잔액: closing,
      일치: computed === closing, 잔액연쇄: chain },
    완료: pending.length === 0 && computed === closing && chain,
  };
}

self.postMessage({ ready: true });
self.onmessage = ({ data }: MessageEvent<Scenario[]>) => {
  const start = performance.now();
  const results = data.map(settle);
  self.postMessage({ results, elapsed: performance.now() - start });
};
