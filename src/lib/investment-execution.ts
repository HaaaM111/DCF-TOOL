import type { Backtest, Bar, Prices } from "./investment-analytics";

export class ResearchError extends Error {}
type Config = NonNullable<Backtest["execution"]>;
type Fill = {
  date: string;
  ticker: string;
  side: "买入" | "卖出" | "权益分派";
  open: number;
  quantity: number;
  cost: number;
  reason: string;
  balance: number;
  shares: number;
};
export type ExecutionSummary = {
  config: Config;
  feeBps: number;
  idealReturn: number;
  fees: number;
  slippage: number;
  blocked: number;
  partial: number;
  distributions: number;
  cash: number;
  journal: Fill[];
};
const fen = (x: number) => Math.round(x * 100);
const average = (a: number[]) => a.reduce((v, n) => v + n, 0) / a.length;
function checked(bar: Bar | undefined, ticker: string, date: string) {
  if (
    !bar?.open ||
    bar.open <= 0 ||
    !(bar.close > 0) ||
    !(Number(bar.volume) > 0) ||
    !Number.isFinite(bar.turnover) ||
    !(bar.turnover! > 0)
  )
    throw new ResearchError(ticker + " 在 " + date + " 日线、参考价或成交额不完整，已停止模拟");
  return {
    date,
    open: fen(bar.open),
    close: fen(bar.close),
    ref: fen(bar.close),
    dividend: (bar.distribution?.cashPerShare ?? 0) * 100,
    factor: bar.distribution?.multiplier ?? 1,
    turnover: fen(bar.turnover!),
  };
}
function lotSize(n: number, star: boolean) {
  return star ? (n >= 200 ? Math.floor(n) : 0) : Math.floor(n / 100) * 100;
}
export function alignedBars(ticker: string, rows: Bar[], dates: string[]) {
  const map = new Map(rows.map((x) => [x.date, x]));
  const set = new Set(dates);
  if (rows.some((x) => x.date >= dates[0] && x.date <= dates.at(-1)! && !set.has(x.date)))
    throw new ResearchError("基准日线与 " + ticker + " 的交易日不一致，请核对区间");
  const bars = dates.map((d) => checked(map.get(d), ticker, d));
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    b.ref = Math.round((bars[i - 1].close - b.dividend) / b.factor);
    const band = ticker.startsWith("30") || ticker.startsWith("688") ? 0.2 : 0.1;
    if (
      b.ref <= 0 ||
      !Number.isFinite(b.ref) ||
      Math.max(Math.abs(b.open - b.ref), Math.abs(b.close - b.ref)) > b.ref * band + 1
    )
      throw new ResearchError(
        ticker + " 在 " + b.date + " 超出普通涨跌幅范围，请核实权益分派、上市或复牌情况",
      );
  }
  return bars;
}

// Actual orders use unadjusted prices. The signal series is chained forward
// from daily exchange references, with no information from future sessions.
export function simulateExecution(
  q: Backtest,
  config: Config,
  days: Bar[],
  index: Bar[],
  prices: Prices,
  selection?: ReadonlyMap<string, ReadonlySet<string>>,
) {
  const span = q.strategy === "ma60" ? 60 : q.strategy === "ma20" ? 20 : 0;
  const warm = [...new Set(index.filter((b) => b.date <= days[0].date).map((b) => b.date))]
    .sort()
    .slice(-Math.max(1, span));
  if (warm.length < Math.max(1, span)) throw new ResearchError("均线预热期缺少基准行情");
  const dates = warm.concat(days.slice(1).map((b) => b.date));
  const capital = fen(config.capital);
  const each = Math.floor(capital / q.tickers.length);
  const summary: ExecutionSummary = {
    config,
    feeBps: q.feeBps,
    fees: 0,
    slippage: 0,
    blocked: 0,
    partial: 0,
    distributions: 0,
    cash: 0,
    idealReturn: 0,
    journal: [],
  };
  const signals: Prices = {};
  const sleeves = q.tickers.map((ticker, i) => {
    const bars = alignedBars(ticker, prices[ticker] ?? [], dates);
    let level = 1;
    const signal = bars.map((b) => ({ date: b.date, close: (level *= b.close / b.ref) }));
    signals[ticker] = signal;
    const initial = each + Number(i < capital % q.tickers.length);
    const star = ticker.startsWith("688");
    return {
      ticker,
      star,
      limit: star || ticker.startsWith("30") ? 20 : 10,
      bars,
      signal,
      initial,
      cash: initial,
      shares: 0,
      marked: initial,
      trades: 0,
      ideal: initial,
      long: false,
      completed: false,
    };
  });
  const points = [{ date: days[0].date, nav: 1, benchmark: 1, ideal: 1 }];
  for (let i = warm.length; i < dates.length; i++) {
    let total = 0,
      ideal = 0;
    for (const s of sleeves) {
      const d = s.bars[i],
        prev = s.bars[i - 1];
      const long = selection
        ? !!selection.get(d.date)?.has(s.ticker)
        : !span || s.signal[i - 1].close > average(s.signal.slice(i - span, i).map((b) => b.close));
      // Frictionless comparison, same overnight position and next-open signal.
      if (s.long) s.ideal *= (d.open * d.factor + d.dividend) / prev.close;
      if (long) s.ideal *= d.close / d.open;
      s.long = long;
      ideal += s.ideal;
      const log = (side: Fill["side"], quantity: number, cost: number, reason: string) => {
        summary.journal.push({
          date: d.date,
          ticker: s.ticker,
          side,
          quantity,
          open: d.open / 100,
          cost: cost / 100,
          reason,
          balance: s.cash / 100,
          shares: s.shares,
        });
      };
      if (s.shares && (d.factor !== 1 || d.dividend)) {
        const old = s.shares;
        const entitlement = old * d.factor;
        s.shares = Math.floor(entitlement + 1e-8);
        const payment = Math.round(old * d.dividend + (entitlement - s.shares) * d.ref);
        s.cash += payment;
        summary.distributions++;
        log("权益分派", s.shares - old, 0, "分红及零股入账 " + (payment / 100).toFixed(2) + " 元");
      }
      const cost = (n: number) =>
        Math.round((n * d.open * q.feeBps) / 10000) + Math.round((n * d.open * config.slippageBps) / 10000);
      let desired = s.shares;
      if (long) {
        const qty = Math.floor(s.cash / (d.open * (1 + (q.feeBps + config.slippageBps) / 10000)));
        desired = lotSize(qty, s.star);
        if (desired && desired * d.open + cost(desired) > s.cash) desired = lotSize(desired - 1, s.star);
      }
      if (!long) s.completed = false;
      if ((!long || !s.completed) && (desired > 0 || (long && !s.shares))) {
        const side = long ? "买入" : "卖出";
        const atLimit = long
          ? d.open >= Math.round((d.ref * (100 + s.limit)) / 100)
          : d.open <= Math.round((d.ref * (100 - s.limit)) / 100);
        // Only yesterday's turnover is observable before the current session.
        const cap = Math.floor((prev.turnover * config.participation) / 100 / d.open);
        const qty = atLimit ? 0 : !long && cap >= desired ? desired : lotSize(Math.min(desired, cap), s.star);
        const why = !desired
          ? "余额不足起购数量"
          : atLimit
            ? long
              ? "开盘触及涨幅上限"
              : "开盘触及跌幅下限"
            : qty < desired
              ? "前日成交额约束"
              : "按信号成交";
        const fees = Math.round((qty * d.open * q.feeBps) / 10000),
          slip = Math.round((qty * d.open * config.slippageBps) / 10000);
        if (qty) {
          s.cash += (long ? -1 : 1) * qty * d.open - fees - slip;
          s.shares += long ? qty : -qty;
          s.trades++;
          if (long) s.completed = qty === desired;
          summary.fees += fees;
          summary.slippage += slip;
          if (qty < desired) summary.partial++;
        } else summary.blocked++;
        log(side, qty, fees + slip, why);
      }
      if (s.cash < 0 || s.shares < 0 || !Number.isSafeInteger(s.cash + s.shares * d.close))
        throw new ResearchError("模拟金额异常，请核对价格和本金");
      s.marked = s.cash + s.shares * d.close;
      total += s.marked;
    }
    points.push({
      date: dates[i],
      nav: total / capital,
      benchmark: days[i - warm.length + 1].close / days[0].close,
      ideal: ideal / capital,
    });
  }
  summary.fees /= 100;
  summary.slippage /= 100;
  summary.cash = sleeves.reduce((a, s) => a + s.cash, 0) / 100;
  summary.idealReturn = points.at(-1)!.ideal - 1;
  return {
    summary,
    points,
    signals,
    parts: sleeves.map((s) => ({
      ticker: s.ticker,
      contribution: (s.marked - s.initial) / capital,
      trades: s.trades,
    })),
  };
}
