import { ownerScope } from "./investment-auth";
import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { prisma } from "./prisma";
import type { Prisma } from "@/generated/prisma/client";
import { writeAppSetting } from "./app-setting-write";
import { readBook } from "./investment-store";
import { replay, type Stock } from "./investment";
import { minuteSchema } from "./investment-minutes";
import { classify } from "./announcement/classify";
import { rollForecast } from "./investment-forecast-service";
import { archives } from "./investment-archive";
import { peerPrice } from "./investment-committee";
import { peerGroup } from "./business-peers";
import { readPeerSnapshot, getPeerData } from "./industry-library";
import { loadAttributionEvidence } from "./valuation-attribution-service";
import { loadMarketQuotes } from "./market-quote-service";
import { chinaMarketDate } from "./financial-data-quality";
import { mainlandCloseWindow } from "./peer-selection";
import { mergeMarketNews } from "./market-news";
import { currentFeeds } from "./market-news-service";
import {
  daysApart,
  earnings,
  evaluate,
  industryPulse,
  matchHeadlines,
  mergeScan,
  monitorSchema,
  visibleRow,
  type Digest,
  type Monitor,
  type Signal,
  type RequestAction,
  type Screen,
  type Summary,
} from "./investment-monitor";

const interval = 3600000;
const key = (owner: string) => "monitor:v1:" + owner;
const active = (s: Monitor) => !!s.lease && Date.now() - Date.parse(s.lease.start) < 15 * 60000;
const dueAt = (s: Monitor) => (s.days.length ? Date.parse(s.days[0].at) + interval : 0);
const supported = (t: string) => /^\d{6}\.S[HZ]$/.test(t);
export class MonitorError extends Error {}
type Store = Pick<Prisma.TransactionClient, "appSetting">;
async function read(owner: string, db: Store = prisma) {
  const found = await db.appSetting.findUnique({ where: { key: key(owner) }, select: { value: true } });
  return monitorSchema.parse(found ? JSON.parse(found.value) : {});
}
async function update(owner: string, change: (s: Monitor) => Monitor | null) {
  return prisma.$transaction(async (tx) => {
    const state = await read(owner, tx);
    const next = change(state);
    if (!next) return null;
    const saved = monitorSchema.parse(next);
    await writeAppSetting(tx, key(owner), JSON.stringify(saved));
    return saved;
  });
}
export async function screen(owner: string): Promise<Screen> {
  const state = await read(owner);
  const scheduled = process.env.INVESTMENT_MONITOR_ENABLED === "true";
  const { enabled, rules, estimates, days, tasks, failure } = state;
  return {
    scheduled,
    running: active(state),
    today: chinaMarketDate(new Date()),
    next: scheduled && enabled ? new Date(Math.max(Date.now(), dueAt(state))).toISOString() : null,
    state: { enabled, rules, estimates, days, tasks, failure },
  };
}
const noticeSchema = z.object({
  success: z.literal(1),
  data: z.object({
    list: z
      .array(
        z.object({
          art_code: z.string().regex(/^AN\d{12,26}$/),
          title: z.string().trim().min(1).max(500),
          notice_date: z
            .string()
            .transform((x) => x.slice(0, 10))
            .pipe(z.iso.date()),
          codes: z.array(z.object({ stock_code: z.string() })),
        }),
      )
      .max(50),
  }),
});
async function notices(c: Stock, today: string) {
  const code = c.ticker.slice(0, 6);
  const query = new URLSearchParams({
    sr: "-1",
    page_size: "40",
    page_index: "1",
    ann_type: "A",
    stock_list: code,
    f_node: "0",
    s_node: "0",
  });
  const res = await fetch("https://np-anotice-stock.eastmoney.com/api/security/ann?" + query, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(6500),
  });
  if (!res.ok) throw Error();
  const payload = noticeSchema.parse(await res.json());
  const list: Signal[] = [];
  for (const a of payload.data.list) {
    const date = a.notice_date;
    if (!a.codes.some((x) => x.stock_code === code) || date > today || daysApart(today, date) > 6) continue;
    const label = classify(a.title);
    const major = /关联交易|诉讼|担保|并购|重组|收购|增资|减值|停牌|债务逾期/.test(a.title);
    const urgent = /立案|处罚|退市|债务逾期|风险提示|诉讼/.test(a.title);
    const category = urgent
      ? "风险"
      : label.worthAnalyzing
        ? label.category
        : major
          ? "重大事项"
          : "一般公告";
    list.push({
      ticker: c.ticker,
      key: "notice:" + a.art_code,
      date,
      kind: "公告",
      priority: urgent ? "优先" : major || label.worthAnalyzing ? "关注" : "参考",
      title: a.title,
      detail: category + " · 按标题分类，请查阅原文核对影响。",
      url: "https://data.eastmoney.com/notices/detail/" + code + "/" + a.art_code + ".html",
    });
  }
  return list;
}
async function baseline(owner: string, ticker: string) {
  const last = await prisma.appSetting.findFirst({
    where: { key: { startsWith: "committee:v1:" + owner + ":" + ticker + ":" } },
    orderBy: { key: "desc" },
    select: { value: true },
  });
  if (last) {
    const x = minuteSchema.parse(JSON.parse(last.value));
    if (x.ticker === ticker) return x;
  }
}
async function coverage(c: Stock, companies: Stock[], refresh: boolean) {
  const group = await peerGroup(c, companies);
  const prev = await readPeerSnapshot(c.ticker, c.id);
  const quoteDay = mainlandCloseWindow(new Date()).end;
  const [peers, snapshot] = await Promise.all([
    archives(group.candidates.filter((x) => x.ticker !== c.ticker).map((x) => x.ticker)).catch(() => []),
    !prev || prev.date < quoteDay || refresh
      ? getPeerData(c)
          .then((g) => g.snapshot)
          .catch(() => prev)
      : Promise.resolve(prev),
  ]);
  return { peers: peers.filter((x) => !x.stale).map((x) => x.rows), group, snapshot };
}
async function collect(owner: string, state: Monitor, manual: boolean): Promise<Digest> {
  const { companies, events, today } = await readBook(owner);
  const book = replay(events);
  const tickers = companies.filter((c) => supported(c.ticker));
  const feeds = await currentFeeds().catch(() => []);
  const news = mergeMarketNews(feeds.map((f) => f.items));
  const errors: string[] = [];
  if (!feeds.length || feeds.every((f) => f.stale)) errors.push("快讯暂不可用或延迟");
  if (companies.length > tickers.length) errors.push("仅扫描沪深 A 股，其余档案未纳入");
  const rows: Summary[] = [],
    signals: Signal[] = [];
  const queue = tickers.slice();
  const worker = async () => {
    while (queue.length) {
      const c = queue.shift()!,
        t = c.ticker;
      const row: Summary = {
        ticker: t,
        name: c.name,
        industry: c.industry,
        price: null,
        quoteDate: null,
        gap: null,
        anchor: "",
        period: null,
        available: null,
        growth: null,
        profit: null,
        peerCount: 0,
        median: null,
        positive: null,
        prior: null,
        unavailable: [],
        newsCount: 0,
        noticeCount: 0,
      };
      try {
        const [filings, quotes, items, basket, base, evidence] = await Promise.all([
          archives([t], true)
            .then((x) => x[0])
            .catch(() => null),
          loadMarketQuotes([t])
            .then((x) => x[t])
            .catch(() => null),
          notices(c, today).catch(() => null),
          coverage(c, companies, manual).catch(() => null),
          baseline(owner, t).catch(() => undefined),
          c.valuation ? loadAttributionEvidence(c.id).catch(() => null) : null,
        ]);
        const own = visibleRow(filings?.rows ?? [], today);
        if (basket?.group.industry) row.industry = basket.group.industry;
        if (!own || filings?.stale) row.unavailable.push("财报");
        if (own) {
          row.period = own.period;
          row.available = own.available;
          row.growth = own.growth;
          row.profit = own.profit === null ? null : own.profit / 1e8;
          if (basket) Object.assign(row, industryPulse(own, basket.peers, today));
        }
        if (row.peerCount < 3) row.unavailable.push("同季同行不足");
        if (own && daysApart(today, own.period) > 180) row.unavailable.push("财报超过半年");
        if (quotes && quotes.date <= today && daysApart(today, quotes.date) <= 10 && quotes.price > 0) {
          row.price = quotes.price;
          row.quoteDate = quotes.date;
          const m = evidence?.comparison;
          const peer = basket ? peerPrice(c, basket.group, basket.snapshot, today) : null;
          if (
            evidence?.reconciliation === "passed" &&
            m?.mode === "aligned" &&
            m.quote?.date === quotes.date &&
            m.quote.price === quotes.price &&
            m.differencePct !== null
          ) {
            row.anchor = "主估值";
            row.gap = m.differencePct;
          } else if (peer && peer.date === quotes.date && peer.close === quotes.price) {
            row.anchor = "同行折算值";
            row.gap = (peer.price / peer.close - 1) * 100;
          } else row.unavailable.push("估值未对齐");
        } else row.unavailable.push("报价");
        if (!items) row.unavailable.push("公告");
        else {
          signals.push(...items);
          row.noticeCount = items.length;
        }
        const headlines = matchHeadlines({ ...c, industry: row.industry }, news, today);
        row.newsCount = headlines.length;
        for (const n of headlines)
          signals.push({
            ticker: t,
            key: "news:" + n.id,
            date: today,
            kind: "产业链",
            priority: "参考",
            title: n.title,
            detail: "关键词「" + n.term + "」匹配，关联性待核实。",
            url: n.url,
          });
        const previous = state.days
          .flatMap((d) => d.rows)
          .find((x) => x.ticker === t && x.period && !x.unavailable.includes("财报"));
        signals.push(...evaluate(c, book.positions[t], row, previous, base, today, state.rules));
        if (filings && !filings.stale) {
          try {
            const rolled = await rollForecast(owner, c, filings.rows, today, quotes);
            if (rolled) signals.push(rolled);
          } catch {
            row.unavailable.push("盈利预测待复核");
          }
        }
        if (filings && !filings.stale)
          for (const e of state.estimates.filter((x) => x.ticker === t)) {
            const result = earnings(e, filings.rows, today, state.rules);
            if (
              result &&
              (!state.tasks.some((x) => x.ticker === t && x.key === result.key) || result.date === today) &&
              daysApart(today, result.date) <= 90
            )
              signals.push(result);
          }
      } catch {
        row.unavailable.push("扫描");
      }
      rows.push(row);
    }
  };
  if (manual) await Promise.all([worker(), worker()]);
  else await worker();
  if (chinaMarketDate(new Date()) !== today) throw Error("日期变化");
  return {
    date: today,
    at: new Date().toISOString(),
    rules: state.rules,
    origin: manual ? "手动" : "后台",
    errors,
    rows: rows.sort((a, b) => a.ticker.localeCompare(b.ticker)),
    events: signals,
  };
}
export async function scan(owner: string, manual: boolean) {
  const id = randomUUID();
  if (!manual) {
    const state = await read(owner);
    if (!state.enabled || active(state) || dueAt(state) > Date.now()) return;
  }
  const locked = await update(owner, (s) => {
    if (active(s) || (!manual && (!s.enabled || dueAt(s) > Date.now()))) return null;
    return { ...s, lease: { id, start: new Date().toISOString() }, failure: null };
  });
  if (!locked) return;
  const job = async () => {
    try {
      const digest = await collect(owner, locked, manual);
      await update(owner, (s) => (s.lease?.id === id ? mergeScan(s, digest, randomUUID) : null));
    } catch {
      await update(owner, (s) =>
        s.lease?.id === id ? { ...s, lease: null, failure: "本次扫描失败，已保留上次简报，请重试。" } : null,
      );
    }
  };
  if (!manual || process.env.INVESTMENT_MONITOR_ENABLED !== "true") await job();
  else void job().catch(() => console.warn("监控任务未能写回"));
}
export async function changeMonitor(owner: string, input: RequestAction) {
  if (input.action === "scan") return scan(owner, true);
  const today = chinaMarketDate(new Date());
  if (input.action === "estimate") {
    const c = await prisma.company.findFirst({
      where: { ...ownerScope(owner), ticker: input.ticker },
      select: { id: true },
    });
    if (!c || !supported(input.ticker) || input.period < today || daysApart(input.period, today) > 730)
      throw new MonitorError("请选已建档沪深股票及未来两年内尚未结束的报告期");
  }
  await update(owner, (s) => {
    if (input.action === "task") {
      const event = s.tasks.find((x) => x.id === input.id && !x.resolved);
      if (!event) throw new MonitorError("任务已解除或不存在，请刷新");
      event.done = input.done;
    } else {
      if (active(s)) throw new MonitorError("扫描进行中，请完成后保存");
      if (input.action === "estimate") {
        const { ticker, period, profit } = input;
        if (s.estimates.some((x) => x.ticker === ticker && x.period === period))
          throw new MonitorError("该期预期已经锁定，不可覆盖");
        s.estimates.push({ ticker, period, profit, entered: today });
      } else {
        const { gap, growth, surprise, enabled } = input;
        s.rules = { gap, growth, surprise };
        s.enabled = enabled;
      }
    }
    return s;
  });
}
export function startMonitor() {
  const scope = globalThis as typeof globalThis & { investmentMonitorStarted?: boolean };
  if (scope.investmentMonitorStarted) return;
  scope.investmentMonitorStarted = true;
  let scanning = false;
  async function tick() {
    if (scanning) return;
    scanning = true;
    try {
      const users = await prisma.user.findMany({ select: { id: true } });
      for (const owner of ["local-admin", ...users.map((u) => u.id)]) {
        await scan(owner, false).catch(() => console.warn("监控扫描未启动，稍后重试"));
      }
    } catch {
      console.warn("监控读取失败，稍后重试");
    } finally {
      scanning = false;
    }
  }
  setTimeout(tick, 45000).unref();
  setInterval(tick, 60000).unref();
}
