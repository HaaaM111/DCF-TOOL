/**
 * 数据源协调层（分流模式）
 * ------------------------------------------------------------------
 * 分流策略（省 iFinD token 额度）：
 *   - 实时行情 / 历史行情（高频调用）：免费优先 → 可选授权兜底
 *   - 财务数据（低频、需权威口径）：免费优先 → 可选授权兜底
 *
 * 统一输出 { data, source }，source ∈ "ifind" | "eastmoney" | "mock"，
 * 路由层据此返回 source / mock 标记，前端可感知数据来源。
 *
 * 缓存与并发：
 *   - 行情缓存 60s、历史缓存 1h（模块级内存，与 ifind token 缓存同生命周期）
 *   - 同一标的的并发请求合并为单次上游调用（in-flight promise）
 */

import {
  fetchEastQuote,
  fetchEastPriceHistory,
  fetchEastFinancials,
  fetchEastAnnualCashFlow,
  fetchEastReportedCash,
  isEastMoneyEnabled,
} from "./eastmoney-client";
import {
  fetchFinancials,
  fetchIfindAnnualCashFlow,
  fetchPriceHistory,
  hasIfindCredentials,
} from "./ifind-client";
import { batchFallback, closeWindow } from "./public-snapshot";
import { businessProfile } from "./business-peers";
import { industryForIssuer } from "./industry-catalog";
import {
  cashFlowFromReport,
  latestAnnualPeriod,
  threeYearCashFlowMedian,
  type AnnualCashFlow,
} from "./annual-cash-flow";
import type { PriceBar } from "./price-candles";

export type DataSource = "ifind" | "eastmoney" | "mock";

import { chinaMarketDate, requiredAutofillFields, type FinancialField } from "./financial-data-quality";

export interface Resolved<T> {
  data: T;
  source: DataSource;
}

/** 财务数据兜底可能不完整（Capex/D&A 等缺失）时置 true */
export interface FinancialsResult {
  ticker: string;
  name: string;
  cash: number | null;
  cashSource?: "eastmoney";
  debt: number;
  shares: number;
  cfo: number;
  capex: number;
  da: number;
  e0: number;
  revenue: number;
  bookValue: number;
  totalAssets: number;
  reportDate: string;
  reportedCashFlow?: AnnualCashFlow;
  comparable?: { shares: number; parentEarnings?: number; parentBook?: number; netCash?: number };
  incomplete?: boolean;
  missingFields?: FinancialField[];
}

// ============================================================
// 缓存与并发合并
// ============================================================

interface CacheEntry<T> {
  data: T;
  source: DataSource | "tencent";
  expiresAt: number;
}

const QUOTE_TTL_MS = 60 * 1000; // 行情缓存 60s
const HISTORY_TTL_MS = 60 * 60 * 1000; // 历史行情缓存 1h

const quoteCache = new Map<string, CacheEntry<QuoteResult>>();
const historyCache = new Map<string, CacheEntry<Resolved<HistoryBar[]>>>();
// in-flight 合并：key → 进行中的 Promise
const inflight = new Map<string, Promise<unknown>>();

/** 获取缓存（未过期返回，否则删除） */
function getCached<T>(map: Map<string, CacheEntry<T>>, key: string) {
  const entry = map.get(key);
  if (entry && entry.expiresAt > Date.now()) return entry;
  if (entry) map.delete(key);
  return null;
}

/** 并发合并：同一 key 的调用共享同一个 Promise */
async function withInflight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key);
  if (existing) return existing as Promise<T>;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

// ============================================================
// 数据源顺序配置
// ============================================================

/** 东财行情可用：开启 && 标的格式能被东财识别（5-6 位数字 + .SH/.SZ/.HK） */
function eastQuoteAvailable(ticker: string): boolean {
  return isEastMoneyEnabled() && /^\d{5,6}\.(SH|SZ|HK)$/i.test(ticker.trim());
}

// ============================================================
// 实时行情：免费优先，失败时返回不可用
// ============================================================

type QuoteResult = { data: QuoteData; source: DataSource | "tencent" };
interface QuoteData {
  ticker: string;
  close: number;
  volume: number;
  date: string;
  kind?: "snapshot" | "daily-close";
}

export function resolveQuote(ticker:string,options:{dailyCloseOnly:true}):Promise<Resolved<QuoteData>>;
export function resolveQuote(ticker:string,options?:{dailyCloseOnly?:boolean}):Promise<QuoteResult>;
export async function resolveQuote(
  ticker: string,
  options: { dailyCloseOnly?: boolean } = {},
): Promise<QuoteResult> {
  const cacheKey = `quote:${ticker}:${closeWindow(ticker, new Date()).end}:${options.dailyCloseOnly ? "close" : "latest"}`;
  const cached = getCached(quoteCache, cacheKey);
  if (cached) return cached.data;

  const result = await withInflight(cacheKey, async (): Promise<QuoteResult> => {
    const now = new Date();
    const { start, end } = closeWindow(ticker, now);
    const today = chinaMarketDate(now);
    const cache = (q: QuoteResult) => {
      quoteCache.set(cacheKey, { data: q, source: q.source, expiresAt: Date.now() + QUOTE_TTL_MS });
      return q;
    };
    if (!options.dailyCloseOnly && end < today && ![0, 6].includes(new Date(today).getUTCDay())) {
      if (eastQuoteAvailable(ticker)) {
        const q = await fetchEastQuote(ticker).catch(() => null);
        if (q && q.date === today && q.timestampSeconds && q.timestampSeconds * 1000 <= now.getTime())
          return cache({
            source: "eastmoney",
            data: { ticker, close: q.close, volume: q.volume, date: q.date, kind: "snapshot" },
          });
      }
      const second = (await batchFallback([ticker], now)).get(ticker);
      if (second)
        return cache({
          source: second.source,
          data: { ticker, close: second.price, volume: second.volume, date: second.date, kind: second.kind },
        });
    }
    const history = await resolvePriceHistory(ticker, start, end);
    const row = history.data
      .filter((r) => r.date >= start && r.date <= end && Number.isFinite(r.close) && r.close > 0)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!row || history.source === "mock") throw new Error("真实行情暂时不可用，请稍后重试");
    return cache({
      source: history.source,
      data: { ticker, close: row.close, volume: row.volume ?? 0, date: row.date, kind: "daily-close" },
    });
  });
  return result as QuoteResult;
}

// ============================================================
// 财务数据：免费优先，失败时返回不可用
// ============================================================

export async function resolveFinancials(
  ticker: string,
  options: { includeReportedCash?: boolean } = {},
): Promise<Resolved<FinancialsResult>> {
  return withInflight(
    "financials:" + ticker + ":" + String(options.includeReportedCash !== false),
    async () => {
      let partial: Resolved<FinancialsResult> | undefined;
      const gaps = (f: FinancialsResult) =>
        requiredAutofillFields.filter((key) => f.missingFields?.includes(key)).length;
      if (isEastMoneyEnabled() && /^\d{6}\.(SH|SZ)$/i.test(ticker)) {
        try {
          const f = await fetchEastFinancials(ticker);
          partial = { source: "eastmoney", data: { ...f, incomplete: f.missingFields.length > 0 } };
          if (!f.missingFields.length) return partial;
        } catch {}
      }
      if (hasIfindCredentials()) {
        try {
          const f = await fetchFinancials(ticker);
          const cash =
            options.includeReportedCash === false || !isEastMoneyEnabled()
              ? null
              : partial?.data.reportDate === f.reportDate
                ? partial.data.cash
                : await fetchEastReportedCash(ticker, f.reportDate).catch(() => null);
          const missingFields = f.missingFields.filter((k) => k !== "cash" || cash === null);
          const data = {
            ...f,
            cash,
            missingFields,
            incomplete: missingFields.length > 0,
            ...(cash === null ? {} : { cashSource: "eastmoney" as const }),
          };
          if (
            !partial ||
            gaps(data) < gaps(partial.data) ||
            (gaps(data) === gaps(partial.data) &&
              missingFields.length < (partial.data.missingFields?.length ?? 0))
          )
            return { source: "ifind" as const, data };
        } catch {}
      }
      if (partial) return partial;
      throw new Error("真实财务数据暂时不可用，请稍后重试或手动录入");
    },
  );
}

// ============================================================
// 行情 + 财务合并（新增标的一键填充）
// ============================================================

export interface CompanyData extends FinancialsResult {
  currentPrice: number;
  volume: number;
  marketCap: number;
  industry?: string;
  evidence: {
    quote: { source: DataSource | "tencent"; date: string };
    financial: { source: DataSource; periodEnd: string };
  };
}

export async function resolveCompanyData(ticker: string): Promise<Resolved<CompanyData>> {
  const [quote, fin, profile] = await Promise.all([
    resolveQuote(ticker),
    resolveFinancials(ticker),
    businessProfile(ticker),
  ]);

  // marketCap 用财务股本 × 最新价（与 ifind-client.fetchCompanyData 一致）
  const marketCap = Number((quote.data.close * fin.data.shares).toFixed(2));
  const data: CompanyData = {
    ...fin.data,
    ticker,
    currentPrice: quote.data.close,
    volume: quote.data.volume,
    marketCap,
    industry: profile?.board ?? industryForIssuer({ ticker, name: fin.data.name, industry: "" }) ?? "",
    evidence: {
      quote: { source: quote.source, date: quote.data.date },
      financial: { source: fin.source, periodEnd: fin.data.reportDate },
    },
  };

  return { source: quote.source === "mock" || fin.source === "mock" ? "mock" : fin.source, data };
}

export async function resolveAnnualCashFlow(ticker: string) {
  const latest = latestAnnualPeriod();
  const year = Number(latest.slice(0, 4));
  const periods = [latest, `${year - 1}-12-31`, `${year - 2}-12-31`];
  const provider = async (read: typeof fetchIfindAnnualCashFlow) =>
    Promise.all(
      periods.map((periodEnd) =>
        read(ticker, periodEnd).catch(() => ({ periodEnd, cfo: null, capex: null })),
      ),
    );
  return withInflight(`annual-fcf:${ticker}:${latest}`, async () => {
    const options = [];
    if (isEastMoneyEnabled()) {
      const reports = await provider(fetchEastAnnualCashFlow);
      const result = {
        reports,
        median: threeYearCashFlowMedian(reports, latest),
        source: "eastmoney" as const,
      };
      if (result.median !== null) return result;
      options.push(result);
    }
    if (hasIfindCredentials()) {
      const reports = await provider(fetchIfindAnnualCashFlow);
      const median = threeYearCashFlowMedian(reports, latest);
      const result = { reports, median, source: "ifind" as const };
      if (median !== null) return result;
      options.push(result);
    }
    const count = (reports: AnnualCashFlow[]) =>
      reports.filter((row) => cashFlowFromReport(row) !== null).length;
    return (
      options.sort((a, b) => count(b.reports) - count(a.reports))[0] ?? {
        reports: [],
        median: null,
        source: null,
      }
    );
  });
}

// ============================================================
// 历史行情：东财 → iFinD → 空
// ============================================================

export type HistoryBar = PriceBar;

export async function resolvePriceHistory(
  ticker: string,
  start: string,
  end: string,
): Promise<Resolved<HistoryBar[]>> {
  const cacheKey = `history:${ticker}:${start}:${end}`;
  const cached = getCached(historyCache, cacheKey);
  if (cached) return cached.data;

  const result = await withInflight(cacheKey, async () => {
    // 1) 东财（分流主通道，免费）
    if (eastQuoteAvailable(ticker)) {
      try {
        const bars = await fetchEastPriceHistory(ticker, start, end);
        if (!bars.length) throw new Error("东财未返回有效日线");
        const resolved: Resolved<HistoryBar[]> = {
          source: "eastmoney",
          data: bars,
        };
        historyCache.set(cacheKey, {
          data: resolved,
          source: "eastmoney",
          expiresAt: Date.now() + HISTORY_TTL_MS,
        });
        return resolved;
      } catch {
        // 落到 iFinD
      }
    }

    // 2) iFinD（有 token 时兜底）
    if (hasIfindCredentials()) {
      try {
        const bars = await fetchPriceHistory(ticker, start, end);
        if (!bars.length) throw new Error("iFinD 未返回有效日线");
        const resolved: Resolved<HistoryBar[]> = { source: "ifind", data: bars };
        historyCache.set(cacheKey, {
          data: resolved,
          source: "ifind",
          expiresAt: Date.now() + HISTORY_TTL_MS,
        });
        return resolved;
      } catch {
        // 落到空数组（历史行情无 mock 的意义）
      }
    }

    const resolved: Resolved<HistoryBar[]> = { source: "mock", data: [] };
    historyCache.set(cacheKey, {
      data: resolved,
      source: "mock",
      expiresAt: Date.now() + 5 * 60_000,
    });
    return resolved;
  });

  return result as Resolved<HistoryBar[]>;
}
