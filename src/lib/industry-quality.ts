// Percentages here are in percentage points, matching the annual statements.
export type Annual = {
  ticker: string;
  name: string;
  year: number;
  type: string;
  roe: number | null;
  roa: number | null;
  margin: number | null;
  roic: number | null;
  cashSpread: number | null;
  debt: number | null;
  growth: number | null;
  badLoans: number | null;
  reserves: number | null;
  capital: number | null;
};
type Metric = Exclude<keyof Annual, "ticker" | "name" | "year" | "type"> | "volatility";
type Definition = [Metric, string, number, boolean?];
// Research defaults, not regression estimates or index weights.
const corporate: Definition[] = [
  ["roe", "加权净资产收益率", 20],
  ["roic", "投入资本回报率", 15],
  ["margin", "销售净利率", 10],
  ["cashSpread", "现金盈利质量", 20],
  ["volatility", "近三年 ROE 波动", 15, true],
  ["debt", "有息负债率", 10, true],
  ["growth", "营业总收入同比", 10],
];
const bank: Definition[] = [
  ["roe", "加权净资产收益率", 25],
  ["roa", "总资产净利率", 15],
  ["badLoans", "不良贷款率", 20, true],
  ["reserves", "拨备覆盖率", 15],
  ["capital", "核心一级资本充足率", 15],
  ["volatility", "近三年 ROE 波动", 10, true],
];
const financial: Definition[] = [
  ["roe", "加权净资产收益率", 40],
  ["roa", "总资产净利率", 20],
  ["volatility", "近三年 ROE 波动", 30, true],
  ["growth", "营业总收入同比", 10],
];
const valid = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
export function metricValue(history: Annual[], year: number, key: Metric) {
  if (key !== "volatility") return history.find((r) => r.year === year)?.[key] ?? null;
  const values = [year, year - 1, year - 2].map((y) => history.find((r) => r.year === y)?.roe);
  if (!values.every(valid)) return null;
  const mean = values.reduce((a, b) => a + b, 0) / 3;
  return Math.sqrt(values.reduce((sum, x) => sum + (x - mean) ** 2, 0) / 3);
}
// Two neutral observations shrink very small groups toward the centre.
export function relativeRank(value: number, others: number[], lower = false) {
  const points = others.reduce(
    (sum, n) => sum + (value === n ? 0.5 : (lower ? value < n : value > n) ? 1 : 0),
    0,
  );
  return ((points + 1) / (others.length + 2)) * 100;
}
export function industryQuality(
  ticker: string,
  industry: string,
  rows: Annual[],
  universe: number,
  latestYear: number,
) {
  const history = new Map<string, Annual[]>();
  for (const row of rows) {
    const list = history.get(row.ticker) ?? [];
    if (!list.some((x) => x.year === row.year)) list.push(row);
    history.set(row.ticker, list);
  }
  const own = history.get(ticker) ?? [];
  const year = [latestYear, latestYear - 1].find(
    (y) =>
      [...history.values()].filter((list) => list.some((r) => r.year === y)).length >=
      Math.max(3, Math.ceil(universe * 0.6)),
  );
  const target = own.find((r) => r.year === year);
  if (!year || !target)
    return {
      ticker,
      industry,
      score: null,
      reason: universe < 3 ? "同行样本不足" : "缺少同年年报",
      year,
      universe,
    };
  const peers = Array.from(history.entries()).filter(
    ([t, list]) => t !== ticker && list.some((x) => x.year === year && x.type === target.type),
  );
  const isBank = target.type === "银行";
  const nonBank =
    /保险|证券|信托|多元金融|非银金融/.test(target.type) ||
    /^(?:非银金融|多元金融|证券|保险|信托)(?:-|$)/.test(industry);
  const definitions = isBank ? bank : nonBank ? financial : corporate;
  const metrics = definitions.map(([key, label, weight, lower = false]) => {
    const value = metricValue(own, year, key);
    const others = peers
      .map(([, list]) => metricValue(list, year, key))
      .filter(valid)
      .sort((a, b) => a - b);
    const n = others.length;
    const median = n ? (others[(n - 1) >> 1] + others[n >> 1]) / 2 : null;
    const rank =
      valid(value) && n >= Math.max(2, Math.ceil(peers.length * 0.6))
        ? relativeRank(value, others, lower)
        : null;
    return { key, label, weight, value, lower, median, n, rank };
  });
  const coverage = metrics.reduce((a, m) => a + (m.rank === null ? 0 : m.weight), 0);
  const score =
    coverage >= 80 && metrics[0].rank !== null
      ? Math.round((metrics.reduce((a, m) => a + (m.rank ?? 0) * m.weight, 0) / coverage) * 10) / 10
      : null;
  return {
    ticker,
    industry,
    year,
    score,
    universe,
    reason: score !== null ? "" : peers.length < 2 ? "同行样本不足" : "有效指标不足",
    metrics,
    annualRoe: target.roe,
    annualMargin: target.margin,
    coverage,
    model: isBank ? "银行" : nonBank ? "非银金融" : "一般企业",
    peers: peers.map(([t, v]) => ({ ticker: t, name: v.find((x) => x.year === year)!.name })),
  };
}
export type QualityResult = ReturnType<typeof industryQuality>;
