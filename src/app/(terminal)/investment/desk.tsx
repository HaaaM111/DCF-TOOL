"use client";
import dynamic from "next/dynamic";
import { StockRibbon, useStockHistory } from "./stock-ribbon";
import { EventReview } from "./event-review";
const Agent = dynamic(() => import("../agent/panel"), { loading: () => <p>正在加载个股问答…</p> });
const Notices = dynamic(() => import("../announcements/panel"), { loading: () => <p>正在加载公告…</p> });
import { pageRead } from "@/lib/page-read";
import { AllocationGraph, industryValues } from "./visual";

import { groups, modules } from "./navigation";
import { Cockpit, Drawer, useAutoData } from "./cockpit";
import { quickPlan } from "@/lib/investment-cockpit";
import type { Plan } from "@/lib/investment";
import { SizingPanel } from "./sizing";
import type { Brief } from "@/lib/investment-sizing";
import { ForecastPanel } from "./forecast";
import { MonitorPanel } from "./monitor";
import { CommitteePanel } from "./committee";
import {FinancialHistory} from "./financial-history";
import { FactorLab } from "./factor-lab";
import { AllocationPanel, OrderFields, type Draft } from "./allocation";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMarketQuotes } from "@/components/use-market-quotes";
import { marketQuoteCaption, type MarketQuote } from "@/lib/market-quote";
import {
  commandSchema,
  forecastSchema,
  project,
  labels,
  markBook,
  replay,
  reviewFlags,
  type Command,
  type Entry,
  type Position,
  type Stock,
} from "@/lib/investment";
import type { validateCompany } from "@/lib/valuation-service";
import type { readBook } from "@/lib/investment-store";
import { ResearchAnalytics, ThesisCheck } from "./research-analytics";
import { EditChecks, readChecks, CheckTable } from "./plan-checks";
import { compareChecks, historyChecks } from "@/lib/investment-checks";
import s from "./desk.module.css";

type Data = Awaited<ReturnType<typeof readBook>>;
type Save = (command: Command) => Promise<boolean>;
const displayBasis = (text: string) => text.replace(/(\d{4}-\d\d-\d\d) (?:ifind|eastmoney)(?= · )/gi, "$1");
const amount = (v: number | null | undefined) =>
  v == null ? "—" : v.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v: number | null) => (v === null ? "—" : (v > 0 ? "+" : "") + (v * 100).toFixed(2) + "%");
const tone = (v: number) => (v > 0 ? s.up : v < 0 ? s.down : "");
const shift = (today: string, days = 30) =>
  new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
function Stat({ name, children, change = 0 }: { name: string; children: ReactNode; change?: number }) {
  return (
    <div>
      <small>{name}</small>
      <strong className={tone(change)}>{children}</strong>
    </div>
  );
}
function field(form: FormData, name: string) {
  return String(form.get(name) ?? "").trim();
}
function decimal(value: string) {
  return value.trim() === "" ? NaN : Number(value);
}

function PlanEditor({
  version,
  seed,
  ...props
}: React.ComponentProps<typeof Research> & { version: number }) {
  const automatic = !seed && !props.p;
  const { answer } = useAutoData(props.stock, version, automatic);
  const [manual, setManual] = useState(false);
  const [epoch, reset] = useState(0);
  const f = answer?.facts;
  const generated = f ? quickPlan(props.stock, f, props.today, "model") : null;
  const template = seed ?? generated ?? undefined;
  if (automatic && !manual && !answer)
    return (
      <section className={s.panel}>
        <p>正在预填盈利与回报假设…</p>
        <button onClick={() => setManual(true)}>跳过，直接填写</button>
      </section>
    );
  return (
    <>
      <div className={s.context}>
        {!manual && !template && !props.p && <span>{answer?.reason ?? "请填写盈利假设"}</span>}
        {(!manual || template) && (
          <button
            className={s.restore}
            onClick={() => {
              setManual(false);
              reset(epoch + 1);
            }}
          >
            {template ? "↺ 还原预填值" : props.p ? "还原已存计划" : "重置表单"}
          </button>
        )}
        {!props.p && !manual && template && (
          <button
            className={s.restore}
            onClick={() => {
              setManual(true);
              reset(epoch + 1);
            }}
          >
            ✎ 手动填写
          </button>
        )}
      </div>
      <Research {...props} key={epoch} seed={manual ? undefined : template} />
    </>
  );
}

function Research({
  seed,
  brief,
  stock,
  draftNote,
  p,
  quote,
  today,
  save,
  waiting,
}: {
  stock: Stock;
  seed?: Plan;
  brief?: Brief;
  draftNote?: string;
  p?: Position;
  quote?: MarketQuote | null;
  today: string;
  save: Save;
  waiting: boolean;
}) {
  const old = seed ?? p?.plan,
    saved = old?.forecast;
  const [price, setPrice] = useState(String(saved?.price ?? stock.price?.toFixed(2) ?? ""));
  const [checking, setChecking] = useState(false);
  const [peerMessage, setPeerMessage] = useState("");
  const [basis, setBasis] = useState<{ multiple: number; citation: string } | null>(null);
  const [eps, setEps] = useState(
    String(saved?.eps ?? (stock.eps && stock.eps > 0 ? +stock.eps.toFixed(4) : "")),
  );
  const [years, setYears] = useState(String(saved?.years ?? 3));
  const [rate, setRate] = useState(String(saved?.hurdle ?? 12));
  const [cases, setCases] = useState(
    labels.map((_, i) => {
      const c = saved?.cases[i];
      return {
        growth: String(c?.growth ?? ""),
        pe: String(c?.pe ?? ""),
        dividend: String(c?.dividend ?? 0),
        weight: String(c?.weight ?? [25, 50, 25][i]),
      };
    }),
  );
  const [source, setSource] = useState(displayBasis(old?.source ?? ""));
  const parsed = forecastSchema.safeParse({
    price: decimal(price),
    eps: decimal(eps),
    years: decimal(years),
    hurdle: decimal(rate),
    cases: cases.map((c) => ({
      growth: decimal(c.growth),
      pe: decimal(c.pe),
      dividend: decimal(c.dividend),
      weight: decimal(c.weight),
    })),
  });
  const result = parsed.success ? project(parsed.data) : null;
  const model = stock.valuation;
  function importBrief(b: Brief) {
    if (b.growth == null) return;
    setEps(String(+b.eps.toFixed(6)));
    setYears("2");
    setCases(
      cases.map((row, i) =>
        i === 1 ? { ...row, growth: String(+b.growth!.toFixed(4)), pe: String(b.exitPE) } : row,
      ),
    );
    if (quote) setPrice(quote.price.toFixed(2));
    const ref = "盈利预测 V" + b.revision + " · " + b.year + "E → " + b.end + "E · 固定股本";
    if (!source.includes(ref)) setSource((ref + " / " + source).slice(0, 1000));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!parsed.success || !result?.ordered) return;
    const fd = new FormData(event.currentTarget);
    await save({
      type: "plan",
      ticker: stock.ticker,
      forecast: parsed.data,
      revision: model?.revision ?? null,
      thesis: field(fd, "thesis"),
      checks: readChecks(fd),
      invalidation: field(fd, "invalidation"),
      catalyst: field(fd, "catalyst"),
      source,
      reviewDate: field(fd, "reviewDate"),
    });
  }
  async function checkPeers() {
    setChecking(true);
    setPeerMessage("");
    setBasis(null);
    try {
      const response = await fetch("/api/validation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId: stock.id }),
        signal: AbortSignal.timeout(30000),
      });
      if (!response.ok) throw new Error();
      const { validation }: Awaited<ReturnType<typeof validateCompany>> = await response.json();
      const { peerSelection: pe, multiples } = validation;
      const method = multiples.methods.find((m) => m.name === "P/E");
      if (!method?.median || method.count < 3 || !pe.quoteDate || !pe.period) {
        setPeerMessage(pe.unavailableReason ?? "正盈利同行不足三家，无法引用 P/E。");
        return;
      }
      const peers = validation.peers
        .filter((item) => item.pe > 0)
        .map((item) => item.name)
        .join("、");
      const citation =
        pe.industry +
        " · " +
        pe.period +
        " 年报 / " +
        pe.quoteDate +
        " 收盘 · " +
        peers +
        " · P/E 中位数 " +
        method.median.toFixed(2) +
        "×";
      setPeerMessage((pe.libraryMode === "fallback" ? "缓存快照 · " : "") + citation);
      setBasis({ multiple: +method.median.toFixed(2), citation });
    } catch {
      setPeerMessage("同行数据暂不可用，可继续手动填写。");
    } finally {
      setChecking(false);
    }
  }
  const fields = ["growth", "pe", "dividend", "weight"] as const;
  const titles = ["每股收益年增速 %", "期末市盈率", "累计股息 / 股", "权重 %"];
  return (
    <form className={s.split} onSubmit={submit}>
      <section className={s.panel}>
        <header>
          <h2>持有期回报</h2>
          <div className={s.context}>
            <button type="button" disabled={checking} onClick={checkPeers}>
              {checking ? "正在核验…" : "获取同行 P/E"}
            </button>
            <Link target="_blank" href={"/company/" + stock.ticker + "/comparables"}>
              同行详情 ↗
            </Link>
          </div>
        </header>
        <div className={s.context}>
          <span>
            每股收益 <b>{stock.eps?.toFixed(4) ?? "—"}</b>
          </span>
          <span>
            估值时股价 <b>{amount(stock.price)}</b>
          </span>
          <span>
            经营估值 <b>{model ? amount(model.value) : "未发布"}</b>{" "}
            {model && model.asOf + (model.retrospective ? " · 事后复算" : "")}
          </span>
          {quote && (
            <button
              type="button"
              onClick={() => {
                setPrice(quote.price.toFixed(2));
                setSource(
                  quote.date +
                    " · " +
                    (quote.kind === "snapshot" ? "快照" : "收盘") +
                    " / " +
                    source.slice(0, 850),
                );
              }}
            >
              采用行情 {amount(quote.price)}
            </button>
          )}
        </div>
        {brief && (
          <div className={s.line}>
            <h3>
              盈利预测 V{brief.revision} · {brief.year}E 至 {brief.end}E
            </h3>
            <p>
              将首年每股收益 {brief.eps.toFixed(3)} 元作为起点，按相邻两个财年间隔近似两年持有期，基准增速{" "}
              {brief.growth?.toFixed(2)}%，期末市盈率 {brief.exitPE} 倍。请重新核对持有期限、分红和其他情景。
            </p>
            <button type="button" onClick={() => importBrief(brief)}>
              填入基准情景
            </button>
          </div>
        )}
        {peerMessage && (
          <div className={s.context}>
            <p>{peerMessage}</p>
            {basis && (
              <button
                type="button"
                onClick={() => {
                  setCases(cases.map((row, i) => (i === 1 ? { ...row, pe: String(basis.multiple) } : row)));
                  if (!source.includes(basis.citation))
                    setSource((basis.citation + " / " + source).slice(0, 1000));
                }}
              >
                引用为基准期末市盈率
              </button>
            )}
            <p>历史年报倍数仅作参考，未来期末市盈率需独立判断。</p>
          </div>
        )}
        <div className={s.inputs}>
          <label>
            参考价 / 元
            <input
              required
              type="number"
              step=".01"
              min=".01"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
          <label>
            基期每股收益 / 元
            <input
              required
              type="number"
              step="any"
              min=".000001"
              value={eps}
              onChange={(e) => setEps(e.target.value)}
            />
          </label>
          <label>
            持有期 / 年
            <input
              required
              type="number"
              min="1"
              max="10"
              value={years}
              onChange={(e) => setYears(e.target.value)}
            />
          </label>
          <label>
            目标年化收益率 %
            <input
              required
              type="number"
              step="any"
              min="0"
              max="200"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
          </label>
        </div>
        {(!stock.eps || stock.eps <= 0) && <p>当前每股收益缺失或为负，请核实可持续盈利后再估算。</p>}
        <div className={s.wrap}>
          <table className={s.matrix}>
            <thead>
              <tr>
                <th>情景假设</th>
                {labels.map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {fields.map((key, j) => (
                <tr key={key}>
                  <td>{titles[j]}</td>
                  {cases.map((row, i) => (
                    <td key={i}>
                      <input
                        required
                        aria-label={labels[i] + titles[j]}
                        type="number"
                        step="any"
                        value={row[key]}
                        onChange={(e) =>
                          setCases(cases.map((v, k) => (k === i ? { ...v, [key]: e.target.value } : v)))
                        }
                      />
                    </td>
                  ))}
                </tr>
              ))}
              <tr>
                <td>期末价格</td>
                {cases.map((_, i) => (
                  <td key={i}>{amount(result?.cases[i].exit)}</td>
                ))}
              </tr>
              <tr>
                <td>目标收益对应买入价</td>
                {cases.map((_, i) => (
                  <td key={i}>{amount(result?.cases[i].limit)}</td>
                ))}
              </tr>
              <tr>
                <td>年化回报</td>
                {cases.map((_, i) => (
                  <td key={i} className={tone(result?.cases[i].cagr ?? 0)}>
                    {pct(result?.cases[i].cagr ?? null)}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        {(!result || !result.ordered) && (
          <p className={s.warn}>
            {result
              ? "悲观、基准、乐观情景含息终值应依次递增。"
              : "请填写三组增长率和期末市盈率，确保基期每股收益和市盈率为正、权重合计 100%。"}
          </p>
        )}
        <div className={s.stats}>
          <Stat name="加权含息终值">{amount(result?.weighted)}</Stat>
          <Stat name="预期年化回报" change={result?.annualized}>
            {pct(result?.annualized ?? null)}
          </Stat>
          <Stat name="目标收益对应买入价">{amount(result?.limit)}</Stat>
        </div>
        <details>
          <summary>回报如何计算？</summary>
          <p>
            期末股价 = 基期每股收益 × (1 + 盈利年增速)ⁿ ×
            期末市盈率。按情景概率加权，计入现金股息，不含税费。将期末总价值按目标年化收益率折现，得到对应买入价。
          </p>
        </details>
      </section>
      <section className={s.panel}>
        <header>
          <h2>投资备忘录</h2>
          <small>{p ? "更新版本 · 原记录保留" : "新建研究"}</small>
        </header>
        <details open={!old?.source}>
          <summary>查看或修改预测依据</summary>{" "}
          <label>
            价格与预测依据
            <input
              required
              onInvalid={(e) => {
                const d = e.currentTarget.closest("details");
                if (d) d.open = true;
              }}
              maxLength={1000}
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder="报价日期、每股收益口径及预测依据"
            />
          </label>
        </details>
        <label>
          投资逻辑与预期差
          <textarea
            name="thesis"
            required
            maxLength={1000}
            defaultValue={draftNote ?? old?.thesis}
            placeholder="我的判断与市场预期有何差异？"
          />
        </label>
        <label>
          潜在利好或风险事件
          <textarea
            name="catalyst"
            required
            maxLength={1000}
            defaultValue={old?.catalyst}
            placeholder="什么事件或指标能验证判断？"
          />
        </label>
        <label>
          哪些情况会改变判断
          <textarea
            name="invalidation"
            required
            maxLength={1000}
            defaultValue={old?.invalidation}
            placeholder="哪些证据会推翻判断？"
          />
        </label>
        <EditChecks initial={old?.checks ?? p?.plan.checks} stock={stock} />
        <label>
          下次复核日期
          <input
            type="date"
            name="reviewDate"
            min={today}
            defaultValue={seed?.reviewDate ?? (p && p.due > today ? p.due : shift(today))}
            required
          />
        </label>
        <button disabled={waiting || !result?.ordered} className={s.primary}>
          {p ? "保存新版并重置复核状态" : "保存决策，进入动态仓位"}
        </button>
      </section>
    </form>
  );
}

function RecordLine({
  entry,
  checks,
}: {
  entry: Entry;
  checks?: { version: number; rows: ReturnType<typeof compareChecks> };
}) {
  const { command: c, snapshot } = entry;
  const desc = {
    policy: "风控约束",
    plan: "决策",
    review: "复核",
    open: "开户",
    buy: "模拟买入",
    sell: "模拟卖出",
    dividend: "现金分红",
  };
  return (
    <article className={s.line}>
      <header>
        <h3>
          {desc[c.type]} · {"ticker" in c ? (snapshot?.name ?? c.ticker) + " " + c.ticker : "人民币账户"}
        </h3>
        <small>
          #{entry.seq} · {new Date(entry.date).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}
        </small>
      </header>
      {checks && <CheckTable {...checks} updated={snapshot?.financialUpdatedAt} />}
      {entry.audit && (
        <small>
          买入核验 · {entry.audit.date} 报价 {amount(entry.audit.price)} · 单只 {pct(entry.audit.single)} /
          上限 {entry.audit.policy.single}% · {entry.audit.industry} {pct(entry.audit.sector)} / 上限{" "}
          {entry.audit.policy.sector}% · 现金 {pct(entry.audit.cash)} / 底线 {entry.audit.policy.reserve}%
        </small>
      )}
      {c.type === "policy" ? (
        <p>
          单只上限 {c.policy.single}% · 行业上限 {c.policy.sector}% · 现金底线 {c.policy.reserve}% ·
          成交价偏差上限 {c.policy.deviation}%
        </p>
      ) : c.type === "plan" ? (
        <details>
          <summary>
            {c.thesis} · 加权终值年化 {pct(project(c.forecast).annualized)}
          </summary>
          <p>潜在利好或风险事件 · {c.catalyst}</p>
          <p>失效条件 · {c.invalidation}</p>
          <p>
            依据 · {displayBasis(c.source)} / 参考价 {amount(c.forecast.price)} / EPS {c.forecast.eps} /{" "}
            {c.forecast.years} 年 / 目标年化回报 {c.forecast.hurdle}% / 复核日 {c.reviewDate}
          </p>
          {c.forecast.cases.map((v, i) => (
            <p key={i}>
              {labels[i]} · 增速 {v.growth}% / P/E {v.pe} / 累计股息 {v.dividend} / 权重 {v.weight}%
            </p>
          ))}
          <p>
            经营估值 ·{" "}
            {snapshot?.valuation
              ? amount(snapshot.valuation.value) +
                " / " +
                snapshot.valuation.asOf +
                " / " +
                c.revision?.slice(0, 10)
              : "当时未发布"}{" "}
            · 公告 {snapshot?.announcement?.title ?? "无"}
          </p>
        </details>
      ) : c.type === "review" ? (
        <p>
          {c.result} · {c.note} · 下次复核 {c.reviewDate}
        </p>
      ) : "amount" in c ? (
        <p>
          + {amount(c.amount)} 元 {"note" in c && c.note}
        </p>
      ) : (
        <p>
          {c.quantity} 股 × {amount(c.price)} 元 · 费用 {amount(c.fee)} 元 · {c.note}
        </p>
      )}
    </article>
  );
}

export default function InvestmentDesk({
  initialTicker,
  initialTab,
}: {
  initialTicker: string;
  initialTab: number;
}) {
  const [data, setData] = useState<Data>();
  const top = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState(initialTab);
  const [selected, setSelected] = useState(initialTicker);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [brief, setBrief] = useState<Brief>();
  const [seed, setSeed] = useState<Plan>();
  const [drawer, setDrawer] = useState(false);
  const [draftNote, setDraftNote] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  const [action, setAction] = useState<"buy" | "sell" | "dividend">("buy");
  useEffect(() => {
    const controller = new AbortController();
    pageRead<Data>("/api/investment", controller.signal, 12000)
      .then((next) => {
        if (!controller.signal.aborted) {
          setData(next);
          setError("");
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setError(error instanceof Error ? error.message : "工作台暂不可用，请重试");
      });
    return () => controller.abort();
  }, [refresh]);
  const events = data?.events ?? [];
  const version = events.at(-1)?.seq ?? 0;
  const checksByVersion = historyChecks(events);
  const book = replay(events);
  const companies = data?.companies ?? [];
  const positions = Object.values(book.positions);
  const tickers = [...new Set([...companies.map((c) => c.ticker), ...positions.map((p) => p.ticker)])];
  const ticker = selected || tickers[0] || "";
  const stock = companies.find((c) => c.ticker === ticker);
  const pos = book.positions[ticker];
  const { quotes, failed } = useMarketQuotes(
    [...positions.filter((p) => p.shares).map((p) => p.ticker), ...(ticker ? [ticker] : [])],
    refresh,
  );
  const quote = quotes[ticker];
  const prices = useStockHistory(stock?.id, refresh, quote?.date);
  const marks = Object.fromEntries(Object.entries(quotes).map(([t, q]) => [t, q?.price]));
  const { rows, nav, estimated, change } = markBook(book, marks);
  const go = (n: number, t = ticker, note?: string) => {
    setSeed(undefined);
    setDrawer(false);
    setDraftNote(note);
    setBrief(undefined);
    const view = modules[n][0];
    const url = new URL(window.location.href);
    url.searchParams.delete("panel");
    if (view) url.searchParams.set("view", view);
    else url.searchParams.delete("view");
    if (t) url.searchParams.set("ticker", t);
    else url.searchParams.delete("ticker");
    window.history.replaceState(null, "", url);
    setDraft(undefined);
    setTab(n);
    if ((n !== tab || t !== ticker) && top.current && top.current.getBoundingClientRect().top < 0)
      top.current.scrollIntoView({ block: "start" });
    setSelected(t);
    setError("");
    setNotice("");
    setAction("buy");
  };
  async function save(command: Command) {
    const parsed = commandSchema.safeParse(command);
    if (!data || waiting) return false;
    setError("");
    setNotice("");
    if (!parsed.success) {
      setError("请检查金额、股数、情景权重和必填文字。");
      return false;
    }
    setWaiting(true);
    try {
      const res = await fetch("/api/investment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version, command }),
        signal: AbortSignal.timeout(15000),
      });
      const body = await res.json();
      if (!res.ok) {
        setError(body.error ?? "提交失败");
        return false;
      }
      setData({
        ...data,
        events: [...events, body],
        companies: body.snapshot
          ? data.companies.map((c) => (c.ticker === body.snapshot.ticker ? body.snapshot : c))
          : data.companies,
      });
      setDraft(undefined);
      setDrawer(false);
      setDraft(undefined);
      if (command.type === "plan") go(13);
      if (command.type === "open" && pos) go(13);
      setNotice("已保存 · 流水 #" + body.seq);
      return true;
    } catch {
      setError("未确认保存结果，请刷新查看流水，避免重复登记。");
      return false;
    } finally {
      setWaiting(false);
    }
  }
  if (!data)
    return (
      <div className="terminal-page">
        {error || "正在加载工作台…"} {error && <button onClick={() => setRefresh((n) => n + 1)}>重试</button>}
      </div>
    );
  const today = data.today;
  const flags = (p: Position) =>
    reviewFlags(
      p,
      companies.find((c) => c.ticker === p.ticker),
      today,
    );
  const parts = industryValues(rows, companies);
  const totals = rows.reduce(
    (a, r) => ({
      profit: a.profit + r.realized,
      unrealized: a.unrealized + r.unrealized,
      div: a.div + r.dividends,
    }),
    { profit: 0, unrealized: 0, div: 0 },
  );
  const group = groups.find((g) => g.items.includes(tab))!;
  const stage = (d: Draft) => {
    go(1, d.ticker);
    setDrawer(true);
    setAction(d.side);
    setDraft(d);
  };
  const noPlan = (
    <p>
      请先在「回报与决策」保存该标的的投资逻辑。 <button onClick={() => go(0)}>建立决策 →</button>
    </p>
  );
  return (
    <div ref={top} className={"terminal-page " + s.surface} aria-busy={waiting}>
      <StockRibbon
        key={'quote:'+ticker}
        ticker={ticker}
        stock={stock}
        quote={quote}
        failed={failed}
        prices={prices}
        actions={
          <>
            {stock && <Link href={"/company/" + ticker}>公司详情 ↗</Link>}
            <button
              disabled={waiting}
              onClick={() => {
                setNotice("");
                setRefresh((n) => n + 1);
              }}
            >
              刷新
            </button>
          </>
        }
      >
        {tickers.length > 0 && (
          <select
            aria-label="研究标的"
            value={ticker}
            disabled={waiting}
            onChange={(e) => go(tab, e.target.value)}
          >
            {ticker && !tickers.includes(ticker) && <option value={ticker}>{ticker} · 未添加</option>}
            {tickers.map((t) => (
              <option value={t} key={t}>
                {companies.find((c) => c.ticker === t)?.name ?? book.positions[t].snapshot.name}　{t}
              </option>
            ))}
          </select>
        )}
        {!tickers.length && <Link href="/valuation/new">新增估值</Link>}
      </StockRibbon>
      <div className={s.desk}>
        <div className={s.switcher}>
          <div className={s.sections} role="group" aria-label="工作区">
            {groups.map((g, i) => (
              <button
                key={g.name}
                disabled={waiting}
                aria-pressed={g === group}
                onClick={() => {
                  if (g !== group) go(g.items[0]);
                }}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="17"
                  height="17"
                  aria-hidden="true"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path
                    d={
                      [
                        "M3 20h18M5 16l5-6 4 3 6-9m-5 0h5v5",
                        "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6M7 12V9m3 3V6m3 6v-2",
                        "M10 3a9 9 0 1 0 11 11H10zM14 2v8h8a9 9 0 0 0-8-8Z",
                        "M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l4 2",
                      ][i]
                    }
                  />
                </svg>
                {g.name}
              </button>
            ))}
          </div>
          <nav aria-label={group.name}>
            {group.items.map((i) => (
              <button
                key={i}
                disabled={waiting}
                aria-current={tab === i ? "page" : undefined}
                onClick={() => {
                  if (tab !== i) go(i);
                }}
              >
                {modules[i][1]}
              </button>
            ))}
          </nav>
        </div>
        {(notice || error) && (
          <div className={error ? s.warn : s.up} role="status">
            {error || notice}
          </div>
        )}
      </div>
      {(tab === 15 || tab === 16) &&
        (stock ? (
          tab === 15 ? (
            <Notices key={'notices:'+ticker} stock={stock} onAsk={() => go(16)} />
          ) : (
            <Agent key={'agent:'+ticker} stock={stock} />
          )
        ) : (
          <Link href="/valuation/new">请先添加研究标的 →</Link>
        ))}
      <div className={s.desk}>
        {tab === 10 && stock && (
          <EventReview key={ticker} stock={stock} prices={prices} ask={() => go(16)} notices={() => go(15)} />
        )}
        {tab === 14 && (
          <Cockpit
            book={book}
            companies={companies}
            stock={stock}
            marks={marks}
            today={today}
            version={version}
            go={go}
            save={save}
            busy={waiting}
            error={error}
            failed={failed}
            quoteDate={quote?.date}
            edit={(draft) => {
              go(0);
              setSeed(draft);
            }}
          />
        )}
        {tab === 13 &&
          (stock ? (
            <SizingPanel
              key={ticker + ":" + refresh + ":" + version}
              stock={stock}
              book={book}
              version={version}
              go={go}
              stage={stage}
              onBrief={(b) => {
                go(0);
                setBrief(b);
              }}
            />
          ) : (
            <section className={s.panel}>
              <h2>先选择一家企业</h2>
              <Link href="/valuation/new">新增估值 →</Link>
            </section>
          ))}
        {tab === 12 &&
          (stock && /\.S[HZ]$/.test(stock.ticker) ? (
            <ForecastPanel key={ticker + ":" + refresh} stock={stock} go={go} />
          ) : (
            <p>请选择已建档的沪深非金融企业。</p>
          ))}
        {tab === 11 && (
          <MonitorPanel focusTask={draftNote} key={refresh} ticker={ticker} companies={companies} go={go} />
        )}
        {tab === 10 &&
          (stock && /\.S[HZ]$/.test(stock.ticker) ? (
            <CommitteePanel
              key={stock.ticker + ":" + refresh + ":" + version}
              stock={stock}
              version={version}
              go={go}
            />
          ) : (
            <section className={s.panel}>
              请先选择已建档的沪深 A 股。<Link href="/valuation/new">新增估值 →</Link>
            </section>
          ))}
        {tab===17&&(stock&&/\.S[HZ]$/.test(ticker)?<FinancialHistory key={ticker+":"+refresh} stock={stock} today={today}/>:<p>请先选择沪深上市公司。</p>)}
{tab === 9 && <FactorLab key={refresh} companies={companies} today={today} />}
        {tab === 8 && (
          <AllocationPanel
            key={refresh + ":" + version}
            book={book}
            companies={companies}
            version={version}
            waiting={waiting}
            save={save}
            go={go}
            stage={stage}
          />
        )}
        {tab >= 4 && tab < 8 && (
          <ResearchAnalytics key={refresh} active={tab} data={data} ticker={ticker} go={go} marks={marks} />
        )}
        {tab === 0 &&
          (stock ? (
            <PlanEditor
              seed={seed}
              version={version}
              key={ticker + ":" + pos?.version}
              stock={stock}
              p={pos}
              brief={brief}
              draftNote={draftNote}
              today={today}
              quote={quote}
              save={save}
              waiting={waiting}
            />
          ) : (
            <section className={s.panel}>
              <h2>请先添加一只沪深北 A 股</h2>
              <p>投资工作台仅支持人民币 A 股。选择已有公司或建立估值后即可开始研究。</p>
              <Link href="/valuation/new">新增估值 →</Link>
            </section>
          ))}
        {tab === 1 && (
          <>
            {book.capital > 0 ? (
              <section className={s.panel}>
                <div className={s.stats}>
                  <Stat name="模拟总资产">{amount(nav / 100)}</Stat>
                  <Stat name="可用现金">{amount(book.cash / 100)}</Stat>
                  <Stat name="持仓市值">{amount((nav - book.cash) / 100)}</Stat>
                  <Stat name="累计盈亏" change={nav - book.capital}>
                    {amount((nav - book.capital) / 100)}
                  </Stat>
                  <Stat name="累计收益" change={change ?? 0}>
                    {pct(change)}
                  </Stat>
                </div>
                <p>
                  已实现 {amount(totals.profit / 100)}　浮动 {amount(totals.unrealized / 100)}　现金分红{" "}
                  {amount(totals.div / 100)}　已计费用 {amount(book.fees / 100)}
                </p>
                <AllocationGraph
                  cash={book.cash}
                  policy={book.policy}
                  sectors={parts}
                  holdings={rows
                    .filter((p) => p.shares > 0)
                    .map((p) => [p.snapshot.name + " · " + p.ticker, p.market])}
                />
                {(estimated || failed) && (
                  <p className={s.warn}>行情不完整，缺价持仓按最近一次模拟成交价暂估。请核对行情日期。</p>
                )}
              </section>
            ) : (
              <section className={s.panel}>
                <header>
                  <h2>模拟组合</h2>
                  <button className={s.primary} style={{ width: "auto" }} onClick={() => setDrawer(true)}>
                    创建模拟账户
                  </button>
                </header>
                <p>创建后可记录模拟买卖、跟踪持仓和查看组合盈亏。</p>
                <div className={s.context}>
                  <button onClick={() => go(8)}>先试算资产配置 →</button>
                  <button onClick={() => go(7)}>历史回测 →</button>
                </div>
              </section>
            )}
            <div className={s.stack}>
              {book.capital > 0 && (
                <section className={s.panel}>
                  <header>
                    <h2>持仓与已退出标的</h2>
                    <div className={s.selection}>
                      <button onClick={() => go(3)}>查看流水 →</button>
                      <button onClick={() => setDrawer(true)} className={s.primary} style={{ width: "auto" }}>
                        模拟记账
                      </button>
                    </div>
                  </header>
                  <div className={s.wrap}>
                    <table>
                      <thead>
                        <tr>
                          {["标的", "股数", "成本价", "标记价", "仓位", "累计贡献"].map((t) => (
                            <th key={t}>{t}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {rows
                          .filter((r) => r.trades)
                          .map((r) => (
                            <tr key={r.ticker}>
                              <td>
                                <button
                                  onClick={() => {
                                    go(1, r.ticker);
                                    setDrawer(true);
                                  }}
                                >
                                  {r.snapshot.name}
                                </button>
                                <small>{r.ticker}</small>
                              </td>
                              <td>{r.shares}</td>
                              <td>{r.shares ? amount(r.cost / 100 / r.shares) : "—"}</td>
                              <td>
                                {r.shares ? amount(r.price) : "已退出"}
                                <small>
                                  {r.shares ? (r.estimated ? "成交价暂估" : quotes[r.ticker]?.date) : ""}
                                </small>
                              </td>
                              <td>{nav ? ((r.market / nav) * 100).toFixed(1) + "%" : "—"}</td>
                              <td className={tone(r.contribution)}>{amount(r.contribution / 100)}</td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                  {!rows.some((r) => r.trades) && <p>尚无模拟成交。开户并保存决策后，手动登记第一笔买入。</p>}
                  <p>
                    移动平均成本，买入费用计入成本，卖出费用冲减收入。累计贡献含分红。本账本不连接券商，不模拟撮合、交收和自动除权。
                  </p>
                  {pos && (
                    <article className={s.line}>
                      <h3>
                        {pos.snapshot.name} · 第 {pos.version} 号决策
                      </h3>
                      <p>{pos.plan.thesis}</p>
                      <p>失效条件 · {pos.plan.invalidation}</p>
                      <button onClick={() => go(13)}>试算动态仓位 →</button>
                      <button onClick={() => go(2)}>复核投资逻辑 →</button>
                      <button onClick={() => go(10)}>进入 AI 投委会 →</button>
                    </article>
                  )}
                </section>
              )}
              {drawer && (
                <Drawer
                  title={book.capital ? "模拟记账" : "账户设置"}
                  close={() => setDrawer(false)}
                  locked={waiting}
                >
                  {error && (
                    <p role="alert" className={s.warn}>
                      {error}
                    </p>
                  )}
                  {!book.capital ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void save({
                          type: "open",
                          amount: Number(new FormData(e.currentTarget).get("amount")),
                        });
                      }}
                    >
                      <h2>开立模拟账户</h2>
                      <p>设置一次性初始资金，金额只用于模拟记账。</p>
                      <label>
                        初始资金 / 元
                        <input
                          required
                          type="number"
                          min=".01"
                          step=".01"
                          max="1000000000"
                          name="amount"
                          defaultValue="100000"
                        />
                      </label>
                      <button disabled={waiting} className={s.primary}>
                        确认模拟开户
                      </button>
                    </form>
                  ) : !pos ? (
                    noPlan
                  ) : (
                    <form
                      key={ticker + action + version}
                      onSubmit={(e) => {
                        e.preventDefault();
                        const fd = new FormData(e.currentTarget);
                        const note = field(fd, "note");
                        void save(
                          action === "dividend"
                            ? { type: action, ticker, amount: Number(fd.get("amount")), note }
                            : {
                                type: action,
                                ticker,
                                quantity: Number(fd.get("quantity")),
                                price: Number(fd.get("price")),
                                fee: Number(fd.get("fee")),
                                note,
                              },
                        );
                      }}
                    >
                      <h2>{pos.snapshot.name} · 模拟记账</h2>
                      <p>
                        持有 {pos.shares} 股 ·{" "}
                        {quote
                          ? amount(quote.price) + " / " + marketQuoteCaption(quote, failed)
                          : "暂无已核验报价"}
                      </p>
                      <label>
                        操作
                        <select
                          aria-label="操作"
                          value={action}
                          onChange={(e) => {
                            setDraft(undefined);
                            setAction(e.target.value as typeof action);
                          }}
                        >
                          <option value="buy">模拟买入</option>
                          <option value="sell">模拟卖出</option>
                          <option value="dividend">现金分红</option>
                        </select>
                      </label>
                      {action === "dividend" ? (
                        <label>
                          实际分红总额 / 元<input required type="number" step=".01" min=".01" name="amount" />
                        </label>
                      ) : (
                        <OrderFields
                          action={action}
                          book={book}
                          ticker={ticker}
                          companies={companies}
                          quotes={quotes}
                          today={today}
                          draft={draft}
                        />
                      )}
                      <label>
                        登记原因
                        <input required maxLength={1000} name="note" defaultValue={draft?.note} />
                      </label>
                      {flags(pos).length > 0 && <p className={s.warn}>{flags(pos).join(" · ")}</p>}
                      <button disabled={waiting} className={s.primary}>
                        确认登记{action === "buy" ? "买入" : action === "sell" ? "卖出" : "分红"}
                      </button>
                    </form>
                  )}
                </Drawer>
              )}
            </div>
          </>
        )}
        {tab === 2 && (
          <div className={s.split}>
            <section className={s.panel}>
              <header>
                <h2>研究跟踪</h2>
                <Link href="/announcements">同步公告 ↗</Link>
              </header>
              <p>刷新时对比已入库的最新公告、每股收益 和估值版本，失效条件由研究员复核。</p>
              {!positions.length && noPlan}
              {[...positions]
                .sort((a, b) => a.due.localeCompare(b.due))
                .map((p) => (
                  <article key={p.ticker} className={s.line}>
                    <header>
                      <button onClick={() => go(2, p.ticker)}>
                        {p.snapshot.name} · {p.ticker}
                      </button>
                      <small>{p.due} 复核</small>
                    </header>
                    <p className={flags(p).length ? s.warn : s.up}>
                      {flags(p).join(" · ") || "暂无新增提醒"}　
                      {p.shares ? p.shares + " 股" : p.trades ? "已退出" : "观察池"}
                    </p>
                    <p>{p.plan.thesis}</p>
                    <p>潜在利好或风险事件 · {p.plan.catalyst}</p>
                    <p>失效条件 · {p.plan.invalidation}</p>
                  </article>
                ))}
            </section>
            <section className={s.panel}>
              {pos ? (
                <form
                  key={ticker + version}
                  onSubmit={(e) => {
                    e.preventDefault();
                    const fd = new FormData(e.currentTarget);
                    void save({
                      type: "review",
                      ticker,
                      note: field(fd, "note"),
                      result: field(fd, "result") as "维持" | "观察" | "失效",
                      reviewDate: field(fd, "date"),
                    });
                  }}
                >
                  <h2>{pos.snapshot.name} · 逻辑复核</h2>
                  <p>
                    每股收益 · 保存时 → 当前　{amount(pos.snapshot.eps)} → {amount(stock?.eps)}
                  </p>
                  <p>
                    经营估值　{amount(pos.snapshot.valuation?.value)} → {amount(stock?.valuation?.value)}
                  </p>
                  <p>
                    最新公告 ·{" "}
                    {stock?.announcement
                      ? stock.announcement.date + " " + stock.announcement.title
                      : "尚未同步"}
                  </p>
                  <CheckTable
                    version={pos.version}
                    rows={compareChecks(pos.plan.checks, pos.snapshot, stock)}
                    updated={stock?.financialUpdatedAt}
                  />
                  <ThesisCheck
                    key={ticker + ":" + version + ":" + refresh}
                    stock={stock}
                    position={pos}
                    flags={flags(pos)}
                    version={version}
                  />
                  <label>
                    复核结论
                    <select name="result" defaultValue={pos.status}>
                      <option>维持</option>
                      <option>观察</option>
                      <option>失效</option>
                    </select>
                  </label>
                  <label>
                    证据和判断
                    <textarea required name="note" maxLength={1000} defaultValue={draftNote} />
                  </label>
                  <label>
                    下次复核日期
                    <input required type="date" min={today} defaultValue={shift(today)} name="date" />
                  </label>
                  <button disabled={waiting} className={s.primary}>
                    保存复核
                  </button>
                  <p>观察或失效时暂停模拟买入，仍可卖出。保存后以当前已入库信息为下次对比基准。</p>
                </form>
              ) : (
                noPlan
              )}
            </section>
          </div>
        )}
        {tab === 3 && (
          <section className={s.panel}>
            <header>
              <h2>全部记录 · 按登记时间倒序</h2>
              <small>{events.length} 条</small>
            </header>
            {!events.length && <p>保存决策或开立模拟账户后，此处将保留版本与流水。</p>}
            {[...events].reverse().map((entry) => (
              <RecordLine key={entry.seq} entry={entry} checks={checksByVersion.get(entry.seq)} />
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
