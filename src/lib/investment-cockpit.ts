import { z } from "zod";
import { commandSchema, project, symbolSchema, type Plan, type Stock } from "./investment";
import type { ForecastScreen } from "./investment-forecast-service";

export const cockpitInput = z.strictObject({ ticker: symbolSchema, version: z.number().int().nonnegative() });
export type PeerPE = { date: string; multiple: number; count: number };
export type QuickFacts = {
  price: number;
  date: string;
  year: number;
  eps: number;
  last: number;
  street: number | null;
  streetLast: number | null;
  pe: number;
  hurdle: number;
  basis: string;
  period: string;
  source: string;
};
export type CockpitData = { facts: QuickFacts | null; reason: string | null; warnings: string[] };
export type Mode = "model" | "stress" | "street";
export function factsFrom(data: ForecastScreen, peer: PeerPE | null, today: string): CockpitData {
  const { quote, projection, comparison, inputs } = data;
  const unavailable = (reason: string) => ({ facts: null, reason, warnings: data.warnings });
  if (data.blocked || data.mappingChanged) return unavailable("财报或产品分类待复核，已暂停自动填入。");
  if (
    !quote ||
    !Number.isFinite(Date.parse(quote.date)) ||
    quote.date > today ||
    Date.parse(today) - Date.parse(quote.date) > 864000000
  )
    return unavailable("近期报价不完整，已暂停自动填入。");
  const [first, , last] = projection;
  const matches =
    peer && peer.date === quote.date && peer.count >= 3 && peer.multiple >= 0.01 && peer.multiple <= 500;
  const selected = !data.revision && matches ? peer : null;
  const pe = selected ? +selected.multiple.toFixed(2) : inputs.exitPE;
  const source = selected
    ? "同行 P/E 中位数（" + selected.count + " 家）"
    : data.revision
      ? "已存预测参数 V" + data.revision
      : "示例退出倍数";
  const basis = data.revision ? "沿用 V" + data.revision + " 的业务参数" : "量价与单位成本不变";
  return {
    facts: {
      price: quote.price,
      date: quote.date,
      year: first.year,
      eps: first.eps,
      last: last.eps,
      street: comparison[0].eps,
      streetLast: comparison[2].eps,
      pe,
      hurdle: inputs.hurdle,
      basis,
      period: data.period,
      source,
    },
    warnings: data.warnings,
    reason: null,
  };
}
export function quickPlan(stock: Stock, f: QuickFacts, today: string, mode: Mode): Plan | null {
  const street = mode === "street";
  const eps = street ? f.street : f.eps,
    end = street ? f.streetLast : f.last;
  if (eps == null || end == null || eps < 0.000001 || end <= 0 || f.price <= 0 || !Number.isFinite(f.price))
    return null;
  const growth = 100 * (Math.sqrt(end / eps) - 1);
  if (!Number.isFinite(growth) || growth < -94 || growth > 295) return null;
  const stress = mode === "stress";
  const round = (x: number) => +x.toFixed(5);
  const forecast = {
    price: +f.price.toFixed(2),
    eps: +eps.toFixed(6),
    years: 2,
    hurdle: f.hurdle,
    cases: [-1, 0, 1].map((i, j) => ({
      growth: round(growth + 5 * i),
      pe: round(f.pe * (1 + i * 0.2)),
      dividend: 0,
      weight: (stress ? [50, 40, 10] : [25, 50, 25])[j],
    })),
  };
  const basis = street ? "券商一致预期" : f.basis;
  const source = [
    f.date + " 行情",
    f.period + " 财报",
    basis,
    f.year + "E 至 " + (f.year + 2) + "E",
    f.source,
    "两年近似 · 不含股息",
    stress ? "偏弱权重" : "常规权重",
  ].join(" · ");
  const when = new Date(Date.parse(today) + 90 * 86400000).toISOString().slice(0, 10);
  const value = commandSchema.safeParse({
    type: "plan",
    ticker: stock.ticker,
    forecast,
    source,
    thesis: stock.name + " · 跟踪未来两年每股收益能否兑现，并核对退出倍数是否仍符合行业和公司盈利水平。",
    catalyst: "下一份定期报告披露后，复核收入增速、毛利率和归母利润。",
    invalidation: "若盈利持续低于悲观情景，或关键业务发生重大变化，重新评估原假设。",
    revision: stock.valuation?.revision ?? null,
    reviewDate: when,
  });
  return value.success && value.data.type === "plan" && project(value.data.forecast).ordered
    ? value.data
    : null;
}
