import { alignedBars, ResearchError } from "./investment-execution";
import { buyLot, industryOf, type Policy } from "./investment-risk";
import type { Bar, Prices } from "./investment-analytics";
import type { Book, Stock } from "./investment";

const sum = (v: number[]) => v.reduce((s, x) => s + x, 0);
const dot = (a: number[], b: number[]) => sum(a.map((x, i) => x * b[i]));
const multiply = (matrix: number[][], w: number[]) => matrix.map((row) => dot(row, w));
const vol = (m: number[][], w: number[]) => Math.sqrt(Math.max(0, dot(w, multiply(m, w))));
export function covariance(returns: number[][]) {
  const n = returns[0]?.length;
  if (!n || n < 2 || returns.some((r) => r.length !== n || r.some((x) => !Number.isFinite(x))))
    throw new ResearchError("日收益样本不完整");
  const centered = returns.map((r) => {
    const avg = sum(r) / n;
    return r.map((x) => x - avg);
  });
  // Fixed diagonal shrinkage, not an estimated Ledoit-Wolf parameter.
  return centered.map((a, i) => centered.map((b, j) => ((dot(a, b) * 252) / (n - 1)) * (i === j ? 1 : 0.8)));
}

// Euclidean projection onto long-only weights, individual caps, disjoint
// industry caps and a fixed invested budget. Unused capacity stays in cash.
export function optimize(matrix: number[][], industries: string[], policy: Policy) {
  const cap = policy.single / 100,
    groupCap = policy.sector / 100;
  const groups = [...new Set(industries)].map((key) => industries.flatMap((k, i) => (k === key ? [i] : [])));
  const budget = Math.min(
    1 - policy.reserve / 100,
    sum(groups.map((g) => Math.min(groupCap, cap * g.length))),
  );
  const clip = (v: number) => Math.max(0, Math.min(cap, v));
  function threshold(v: number[], required: number) {
    let lo = Math.min(...v) - cap,
      hi = Math.max(...v);
    for (let iter = 0; iter < 55; iter++) {
      const mid = (lo + hi) / 2;
      if (sum(v.map((x) => clip(x - mid))) > required) lo = mid;
      else hi = mid;
    }
    return hi;
  }
  function project(v: number[]) {
    const floors = v.map(() => -Infinity);
    for (const group of groups)
      if (group.length * cap > groupCap) {
        const t = threshold(
          group.map((i) => v[i]),
          groupCap,
        );
        for (const i of group) floors[i] = t;
      }
    const apply = (t: number) => v.map((x, i) => clip(x - Math.max(t, floors[i])));
    let low = Math.min(...v) - cap,
      high = Math.max(...v);
    for (let i = 0; i < 55; i++) {
      const mid = (low + high) / 2;
      if (sum(apply(mid)) > budget) low = mid;
      else high = mid;
    }
    return apply(low);
  }
  const equal = project(industries.map(() => 0));
  const bound = Math.max(...matrix.map((r) => sum(r.map(Math.abs))));
  if (!Number.isFinite(bound) || matrix.some((r, i) => r[i] <= 1e-12))
    throw new ResearchError("存在无有效波动的标的，无法优化");
  let weights = equal;
  for (let iter = 0; iter < 1500; iter++) {
    const g = multiply(matrix, weights);
    const next = project(weights.map((x, i) => x - g[i] / bound));
    const gap = Math.max(...next.map((x, i) => Math.abs(x - weights[i])));
    weights = next;
    if (gap < 1e-9) break;
  }
  const gradient = multiply(matrix, weights);
  const variance = dot(weights, gradient);
  if (Math.abs(sum(weights) - budget) > 1e-6 || vol(matrix, weights) > vol(matrix, equal) + 1e-8)
    throw new ResearchError("仓位约束未收敛，请调整标的");
  return {
    weights,
    equal,
    budget,
    risk: weights.map((w, i) => (variance > 1e-14 ? (w * gradient[i]) / variance : 0)),
    volatility: vol(matrix, weights),
    equalVol: vol(matrix, equal),
  };
}
export function allocate(
  book: Book,
  stocks: Stock[],
  prices: Prices,
  index: Bar[],
  end: string,
  count: number,
  capital: number,
) {
  const tickers = Object.keys(prices);
  const held = Object.values(book.positions).filter((p) => p.shares > 0);
  if (held.some((p) => !tickers.includes(p.ticker))) throw new ResearchError("组合试算必须包含全部已有持仓");
  const dates = [...new Set(index.filter((b) => b.date <= end && b.close > 0).map((b) => b.date))]
    .sort()
    .slice(-count - 1);
  if (
    dates.length !== count + 1 ||
    Date.parse(end) - Date.parse(dates[count]) > 10 * 86400000 ||
    dates.some((d, i) => i > 0 && Date.parse(d) - Date.parse(dates[i - 1]) > 12 * 86400000)
  )
    throw new ResearchError("共同交易日不足或行情过旧，请缩短窗口或稍后再试");
  const bars = tickers.map((t) => alignedBars(t, prices[t], dates));
  const returns = bars.map((row) => row.slice(1).map((b) => b.close / b.ref - 1));
  const groups = tickers.map((t) => industryOf(stocks.find((c) => c.ticker === t)));
  const matrix = covariance(returns);
  const result = optimize(matrix, groups, book.policy);
  const last = bars.map((b) => b[count].close);
  const current = tickers.map((t) => book.positions[t]?.shares ?? 0);
  const nav = book.capital ? book.cash + dot(current, last) : capital * 100;
  if (nav <= 0) throw new ResearchError("净资产不足");
  const rows = tickers.map((ticker, i) => {
    const position = book.positions[ticker];
    const target = buyLot(ticker, Math.floor((nav * result.weights[i] + 1e-6) / last[i]));
    const diff = target - current[i];
    const status = !position ? "未建计划" : position.status;
    return {
      ticker,
      industry: groups[i],
      status,
      current: current[i],
      target,
      diff,
      price: last[i] / 100,
      weight: result.weights[i],
      equal: result.equal[i],
      risk: result.risk[i],
      rounded: (target * last[i]) / nav,
      amount: (diff * last[i]) / 100,
    };
  });
  return {
    rows,
    start: dates[0],
    end: dates[count],
    count,
    capital: nav / 100,
    budget: result.budget,
    cash:
      (nav -
        dot(
          rows.map((r) => r.target),
          last,
        )) /
      100,
    volatility: result.volatility,
    equalVol: result.equalVol,
    roundedVol: vol(
      matrix,
      rows.map((r) => r.rounded),
    ),
    existing: !!book.capital,
  };
}
export type Allocation = ReturnType<typeof allocate>;
