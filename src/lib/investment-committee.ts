import { z } from "zod";
import { project, reviewFlags, symbolSchema, type Stock, type Book } from "./investment";
import { checkBuy } from "./investment-risk";
import { compareChecks } from "./investment-checks";
import type { MarketQuotes } from "./market-quote";
import type { Filing, HistoryResult } from "./investment-filings";
import type { PeerCandidate } from "./peer-selection";
import type { ValuationAttributionEvidence } from "./valuation-attribution";
import { compareMultiples, median } from "./relative-multiples";
import { comparableFromSample, type IndustrySnapshot } from "./industry-snapshot";
export const meetingInput = z.strictObject({
  ticker: symbolSchema,
  version: z.number().int().nonnegative(),
  action: z.enum(["brief", "refresh", "record", "debate"]),
});
type Feed = HistoryResult["stocks"];
type Universe = { industry: string | null; business: string | null; candidates: PeerCandidate[] };
type Metric = "growth" | "roe" | "margin";
const metrics: Metric[] = ["growth", "roe", "margin"];
export const factorNames = { growth: "营收同比", roe: "加权 ROE", margin: "毛利率" };
const fmt = (n: number | null, suffix = "") => (n === null ? "缺失" : n.toFixed(2) + suffix);
const amount = (n: number | null) => fmt(n === null ? null : n / 1e8, " 亿元");
const age = (day: string, date: string) => (Date.parse(day) - Date.parse(date)) / 86400000;
function financials(ticker: string, feed: Feed, group: Universe, today: string) {
  const stock = feed.find((x) => x.ticker === ticker);
  function latest(rows: Filing[], period?: string) {
    return (
      rows
        .filter((x) => x.available <= today && (!period || x.period === period))
        .sort(
          (a, b) =>
            b.period.localeCompare(a.period) ||
            b.available.localeCompare(a.available) ||
            b.captured.localeCompare(a.captured),
        )[0] ?? null
    );
  }
  const own = latest(stock?.rows ?? []);
  const peerRows = group.candidates
    .filter((x) => x.ticker !== ticker)
    .map((x) => {
      const peer = feed.find((s) => s.ticker === x.ticker);
      const row = peer && own && !peer.stale ? latest(peer.rows, own.period) : null;
      return {
        ...x,
        roe: row?.roe ?? null,
        growth: row?.growth ?? null,
        margin: row?.margin ?? null,
        available: row?.available ?? null,
      };
    });
  const factors = metrics.map((key) => {
    const values = peerRows.flatMap((p) => (p[key] === null ? [] : [p[key]]));
    const center = values.length >= 3 ? median(values) : null;
    const value = own?.[key] ?? null;
    return {
      key,
      value,
      count: values.length,
      center,
      delta: center !== null && value !== null ? value - center : null,
    };
  });
  const prior = own ? latest(stock!.rows, Number(own.period.slice(0, 4)) - 1 + own.period.slice(4)) : null;
  const marginChange = prior?.margin != null && own?.margin != null ? own.margin - prior.margin : null;
  const usable = !!own && !stock?.stale && age(today, own.period) <= 180;
  const comparable = factors.filter((x) => x.delta !== null);
  return {
    own,
    usable,
    stale: !!stock?.stale,
    prior,
    marginChange,
    peerRows,
    factors,
    matched: comparable.length,
    above: comparable.filter((x) => x.delta! > 0).length,
  };
}
export function peerPrice(c: Stock, group: Universe, snapshot: IndustrySnapshot | null, today: string) {
  if (!snapshot || snapshot.date > today || snapshot.industry !== group.industry) return null;
  const own = snapshot.samples.find((s) => s.ticker === c.ticker);
  if (!own) return null;
  const peers = snapshot.samples.filter(
    (s) => s.ticker !== c.ticker && group.candidates.some((p) => p.ticker === s.ticker),
  );
  const result = compareMultiples(
    comparableFromSample(own, snapshot.industry),
    peers.map((x) => comparableFromSample(x, snapshot.industry)),
  );
  const methods = result.methods
    .filter((x) => x.status === "available" && x.median !== null && x.current !== null)
    .map(({ name, count, median, current }) => ({ name, count, median, current }));
  if (!methods.length || !result.relativeValue || result.relativeValue <= 0) return null;
  return {
    date: snapshot.date,
    period: snapshot.period,
    methods,
    price: result.relativeValue / own.shares,
    close: own.close,
  };
}
export const roleKeys = ["industry", "company", "bull", "bear"] as const;

const line = z.strictObject({
  ref: z.enum(["sector", "factors", "filing", "change", "valuation", "relative", "notice"]),
  question: z
    .string()
    .trim()
    .min(8)
    .max(115)
    .regex(/^[^<>。！？?!\n\r\d０-９%％]+[？?]$/)
    .refine(
      (x) =>
        !/买入|卖出|目标价|加仓|清仓|保证|稳赚|必然|推荐|翻倍|百分之|[零一二三四五六七八九十百千万亿]+[元倍成点]|https?:/i.test(
          x,
        ),
    ),
});
export const debateSchema = z.strictObject({ industry: line, company: line, bull: line, bear: line });
export type Debate = z.infer<typeof debateSchema>;
export type Facts = Partial<Record<Debate["bull"]["ref"], string>>;
export function parseDebate(raw: string, facts: Facts) {
  try {
    const out = debateSchema.parse(
      JSON.parse(
        raw
          .trim()
          .replace(/^```(?:json)?\s*/i, "")
          .replace(/\s*```$/, ""),
      ),
    );
    if (
      !["sector", "factors", "relative"].includes(out.industry.ref) ||
      !["filing", "change", "notice", "valuation"].includes(out.company.ref) ||
      out.bull.ref === out.bear.ref ||
      new Set(Object.values(out).map((x) => x.question)).size !== 4 ||
      !Object.values(out).every((x) => !!facts[x.ref])
    )
      return null;
    return out;
  } catch {
    return null;
  }
}
// The model never chooses the reference or gets to edit the cited fact.
export function roleBrief(facts: Facts) {
  const refs = {
    industry: "sector",
    company: "filing",
    bull: facts.factors ? "factors" : "filing",
    bear: facts.relative ? "relative" : facts.change ? "change" : "sector",
  } as const;
  const inputs = Object.fromEntries(roleKeys.map((role) => [role, facts[refs[role]]]));
  return { inputs, refs };
}
export function parseQuestions(raw: string, facts: Facts) {
  try {
    const question = z.string().trim().max(360);
    const responses = z
      .strictObject({ industry: question, company: question, bull: question, bear: question })
      .parse(
        JSON.parse(
          raw
            .trim()
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/, ""),
        ),
      );
    const { refs } = roleBrief(facts);
    const bound = Object.fromEntries(
      roleKeys.map((key) => {
        const text = responses[key].split(/[?？]/, 1)[0].trim();
        if (!/[?？]/.test(responses[key]) && !/是否|能否|如何|为何|哪些|吗|有无/.test(text)) throw Error();
        return [key, { ref: refs[key], question: text.replace(/。$/, "") + "？" }];
      }),
    );
    return parseDebate(JSON.stringify(bound), facts);
  } catch {
    return null;
  }
}
export function meeting(
  c: Stock,
  companies: Stock[],
  book: Book,
  quotes: MarketQuotes,
  feed: Feed,
  group: Universe,
  snapshot: IndustrySnapshot | null,
  evidence: ValuationAttributionEvidence | null,
  today: string,
) {
  const ticker = c.ticker,
    p = book.positions[ticker],
    quote = quotes[ticker];
  const q =
    quote &&
    Number.isFinite(quote.price) &&
    quote.price > 0 &&
    age(today, quote.date) >= 0 &&
    age(today, quote.date) <= 10
      ? { price: quote.price, date: quote.date }
      : null;
  const data = financials(ticker, feed, group, today),
    own = data.own;
  const relative = peerPrice(c, group, snapshot, today);
  const model =
    evidence?.ticker === ticker &&
    evidence.model?.currency === "CNY" &&
    evidence.primary.kind !== "unavailable" &&
    evidence.comparison.mode !== "unavailable"
      ? evidence
      : null;
  const aligned =
    !!model &&
    model.comparison.mode === "aligned" &&
    model.reconciliation === "passed" &&
    model.comparison.quote?.date === q?.date &&
    model.comparison.quote?.price === q?.price;
  const valuation = model
    ? {
        value: model.primary.price,
        asOf: model.comparison.valuationDate,
        aligned,
        gap: aligned ? model.comparison.differencePct : null,
        rate: model.model!.rate,
        terminal: model.model!.terminalShare,
        kind: model.model!.kind,
      }
    : null;
  const valuationNote = valuation
    ? aligned
      ? "估值与行情已对齐"
      : "估值与现价仅供对照，未计算上行空间"
    : evidence?.primary.kind === "unavailable"
      ? evidence.primary.reason
      : "缺少可核验的同币种估值底稿";
  const industry = group.industry || c.industry || "行业待核实";
  const business = group.business?.slice(0, 240) ?? null;
  const factors = data.factors.filter((x) => x.delta !== null);
  const facts: Facts = { sector: [industry, business].filter(Boolean).join(" · ") };
  if (own)
    facts.filing =
      own.period +
      " 累计营收 " +
      amount(own.revenue) +
      "，归母净利 " +
      amount(own.profit) +
      "，营收同比 " +
      fmt(own.growth, "%") +
      "，毛利率 " +
      fmt(own.margin, "%");
  if (data.marginChange !== null)
    facts.change = "毛利率较去年同期变化 " + fmt(data.marginChange, " 个百分点");
  if (factors.length)
    facts.factors =
      own!.period +
      " 较同业中位数差值（百分点）" +
      factors.map((x) => factorNames[x.key] + " " + fmt(x.delta) + "（" + x.count + " 家）").join("、");
  if (valuation)
    facts.valuation =
      (valuation.asOf ?? "日期待核") + " 模型值 " + fmt(valuation.value, " 元") + "，" + valuationNote;
  if (relative)
    facts.relative =
      relative.date +
      " 同行倍数折算 " +
      fmt(relative.price, " 元") +
      "，当日收盘 " +
      fmt(relative.close, " 元");
  if (c.announcement) {
    facts.notice = c.announcement.date + " " + c.announcement.title.slice(0, 120);
    if (facts.filing) facts.filing += "。近期公告标题（内容待核实）" + facts.notice;
  }
  const flags = p ? reviewFlags(p, c, today) : [];
  const checks = p ? compareChecks(p.plan.checks, p.snapshot, c) : [];
  const forecast = p && q ? project({ ...p.plan.forecast, price: q.price }) : null;
  const quantity = /^68[89]/.test(ticker) ? 200 : 100;
  const gate = q
    ? checkBuy(
        book,
        companies,
        quotes,
        { type: "buy", price: q.price, quantity, ticker, fee: 0, note: "模拟预检" },
        today,
      )
    : null;
  const blockers = [...flags];
  if (!p) blockers.push("尚未建立研究计划");
  if (!q) blockers.push("缺少近期有效报价");
  if (!data.usable) blockers.push(data.stale ? "财报同步失败，缓存仅供查阅" : "缺少半年内的财报");
  if (data.matched < 2) blockers.push("可比较的同业因子不足两项");
  if (own?.profit == null || own.profit <= 0) blockers.push("归母净利缺失或非正，需复核市盈率假设");
  if (p && forecast && forecast.annualized * 100 + 1e-8 < p.plan.forecast.hurdle)
    blockers.push("情景年化回报低于目标年化收益率");
  if (valuation?.gap != null && valuation.gap <= 0) blockers.push("同日估值未高于市价");
  if (!aligned && (!relative || !q || relative.date !== q.date || relative.close !== q.price))
    blockers.push("缺少与报价对齐的估值依据");
  if (
    !aligned &&
    relative &&
    relative.date === q?.date &&
    relative.close === q.price &&
    relative.price <= q.price
  )
    blockers.push("同行折算值未高于同日收盘价");
  if (data.matched >= 2 && data.above === 0) blockers.push("可比因子均未超过同行中位数");
  if (
    aligned &&
    relative &&
    relative.date === q?.date &&
    relative.close === q.price &&
    relative.price <= q.price &&
    valuation?.gap != null &&
    valuation.gap > 0
  )
    blockers.push("主估值与同行折算方向不一致，请复核增长和期末市盈率");
  const risks = !book.capital
    ? ["请先开立模拟账户"]
    : (gate?.blocked.filter((x) => x !== "请先建立投资计划") ?? []);
  const state = !p
    ? "待建计划"
    : flags.length || p.status !== "维持"
      ? "待复核"
      : blockers.length
        ? "继续观察"
        : risks.length
          ? "待核仓位"
          : "可模拟预演";
  const realized = (p?.realized ?? 0) / 100,
    dividends = (p?.dividends ?? 0) / 100;
  const floating = !p?.shares ? 0 : q ? (Math.round(q.price * 100) * p.shares - p.cost) / 100 : null;
  const pnl = {
    realized,
    dividends,
    floating,
    total: floating === null ? null : realized + dividends + floating,
  };
  const focus: string[] = [];
  const spread = (key: Metric) => factors.find((f) => f.key === key)?.delta;
  if ((spread("margin") ?? 0) > 0 && (spread("growth") ?? 0) < 0)
    focus.push("毛利率领先同行，营收增速落后。下一期核对收入差距是否缩小，同时观察毛利率优势能否保留。");
  if ((spread("growth") ?? 0) > 0 && (spread("margin") ?? 0) < 0)
    focus.push("收入增长领先，但毛利率落后。拆分销量和单价，验证增长是否依赖降价。");
  if ((spread("roe") ?? 0) > 0 && (data.marginChange ?? 0) < 0)
    focus.push("加权 ROE 高于同行，但毛利率同比下降。结合资产周转和负债变化，核对回报率的支撑因素。");
  if (relative && relative.price !== relative.close)
    focus.push(
      relative.price < relative.close
        ? "市价高于同行折算值。核对订单兑现和盈利增长能否支撑溢价。"
        : "市价低于同行折算值。先排查盈利质量、负债和产品结构差异，再判断折价原因。",
    );
  if (c.announcement) focus.push("核对公告正文中的执行期限和财务影响，不凭标题调整预测。");
  const support: string[] = [];
  const challenge: string[] = [];
  for (const f of factors) {
    if (f.delta === 0) continue;
    (f.delta! > 0 ? support : challenge).push(
      factorNames[f.key] +
        (f.delta! > 0 ? "高" : "低") +
        "于同行中位数 " +
        fmt(Math.abs(f.delta!), " 个百分点"),
    );
  }
  if (data.marginChange !== null && data.marginChange !== 0)
    (data.marginChange > 0 ? support : challenge).push(
      "毛利率同比" +
        (data.marginChange > 0 ? "提升" : "下降") +
        fmt(Math.abs(data.marginChange), " 个百分点"),
    );
  if (forecast)
    (forecast.annualized * 100 >= p.plan.forecast.hurdle ? support : challenge).push(
      "按最近报价重算的情景年化回报 " +
        fmt(forecast.annualized * 100, "%") +
        "，目标年化收益率 " +
        fmt(p.plan.forecast.hurdle, "%"),
    );
  if (valuation?.gap != null)
    (valuation.gap > 0 ? support : challenge).push("同日估值相对报价差额 " + fmt(valuation.gap, "%"));
  if (relative && relative.price !== relative.close)
    (relative.price > relative.close ? support : challenge).push(
      relative.date +
        " 同行折算值较当日收盘价" +
        (relative.price > relative.close ? "高" : "低") +
        fmt(Math.abs(relative.price / relative.close - 1) * 100, "%"),
    );
  if (!aligned) challenge.push(valuationNote);
  if (!data.usable) challenge.push("近期财报尚待核实，历史比较仅作参考");
  return {
    ticker,
    today,
    industry,
    business,
    data,
    relative,
    valuation,
    valuationNote,
    q,
    facts,
    support,
    focus,
    challenge,
    plan: p
      ? {
          version: p.version,
          due: p.due,
          status: p.status,
          thesis: p.plan.thesis,
          catalyst: p.plan.catalyst,
          invalidation: p.plan.invalidation,
          hurdle: p.plan.forecast.hurdle,
          annualized: forecast?.annualized ?? null,
          limit: forecast?.limit ?? null,
          checks,
          flags,
        }
      : null,
    state,
    blockers,
    risks,
    audit: gate?.audit ?? null,
    quantity,
    shares: p?.shares ?? 0,
    pnl,
  };
}
export type Meeting = ReturnType<typeof meeting>;
