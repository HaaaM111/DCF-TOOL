"use client";
import Link from "next/link";
import { useState, useEffect, useRef } from "react";
import TerminalChart from "@/components/terminal-chart";
import { markBook, replay, type Stock, type Position } from "@/lib/investment";
import type { readBook } from "@/lib/investment-store";
import { QualityBreakdown, useIndustryScores } from "./quality-breakdown";
import { stockRatios, type Report, type ResearchInput } from "@/lib/investment-analytics";
import type { Review } from "@/lib/thesis-review";
import s from "./desk.module.css";
import { ExecutionReport } from "./execution-report";

type Props = {
  active: number;
  data: Awaited<ReturnType<typeof readBook>>;
  ticker: string;
  go: (tab: number, ticker?: string) => void;
  marks: Record<string, number | undefined>;
};
const num = (n: number | null) =>
  n === null ? "—" : n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n: number | null) => (n === null ? "—" : num(n * 100) + "%");
const color = (n: number) => (n > 0 ? s.up : n < 0 ? s.down : "");
const offset = (date: string, days: number) =>
  new Date(Date.parse(date) + 86400000 * days).toISOString().slice(0, 10);
export async function run<T>(input: ResearchInput, signal?: AbortSignal): Promise<T> {
  const timeout = AbortSignal.timeout(input.mode === "thesis" || input.mode === "factors" ? 35000 : 26000);
  const res = await fetch("/api/investment/research", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }).catch(() => null);
  const out = await res?.json().catch(() => null);
  if (!res?.ok || !out) throw new Error(out?.error ?? "分析服务暂时不可用，请稍后重试");
  return out;
}
export function ThesisCheck({
  stock,
  position,
  flags,
  version,
}: {
  stock?: Stock;
  position: Position;
  flags: string[];
  version: number;
}) {
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function check() {
    setBusy(true);
    setError("");
    setReview(undefined);
    try {
      setReview(await run<Review>({ mode: "thesis", ticker: position.ticker, version }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={s.line}>
      <header>
        <h3>正反方复核</h3>
        <button type="button" disabled={busy || !stock} onClick={check}>
          {busy ? "分析中…" : "AI 交叉提问"}
        </button>
      </header>
      <small>{flags.join(" · ") || "未触发复核条件"}</small>
      <p>原始逻辑 · {position.plan.thesis}</p>
      <p>失效条件 · {position.plan.invalidation}</p>
      {error && (
        <p role="status" className={s.warn}>
          {error}
        </p>
      )}
      {review ? (
        (["bull", "bear", "check"] as const).map((k, i) => (
          <div className={s.line} key={k}>
            <b>{["支持逻辑", "反方质疑", "下一步验证"][i]}</b>
            {review[k].question}
            <small>依据 · {review[k].evidence}</small>
          </div>
        ))
      ) : (
        <small>点击后提交研究假设、催化剂、失效条件及相关财务和公告摘要。结论由你确认。</small>
      )}
    </section>
  );
}
function Screen({ data, go }: Props) {
  const [explained, explain] = useState("");
  const [sector, setSector] = useState("");
  const [minimum, setMinimum] = useState("");
  const [limit, setLimit] = useState("");
  const [cash, setCash] = useState(false);
  const [search, setSearch] = useState("");
  const { scores, retry } = useIndustryScores(data.companies.map((c) => c.ticker));
  const all = data.companies.map((c) => {
    const r = scores[c.ticker];
    return {
      ...stockRatios(c),
      annualRoe: r?.annualRoe,
      industry: r?.industry || c.industry,
      score: r?.score ?? null,
      assessment: r,
    };
  });
  const rows = all
    .filter(
      ({ c, pe, score, fcf, industry }) =>
        (!search || (c.name + c.ticker).toLowerCase().includes(search.trim().toLowerCase())) &&
        (!sector || industry === sector) &&
        (!minimum || (score !== null && score >= Number(minimum))) &&
        (!limit || (pe !== null && pe <= Number(limit))) &&
        (!cash || (fcf !== null && fcf > 0)),
    )
    .sort(
      (a, b) => (b.score ?? -1) - (a.score ?? -1) || (b.annualRoe ?? -Infinity) - (a.annualRoe ?? -Infinity),
    );
  const selectedScore = rows.find((row) => row.c.ticker === explained);
  return (
    <section className={s.panel}>
      <header>
        <h2>自选池 · 基本面筛选</h2>
        <small>
          符合 {rows.length} / {data.companies.length} 家　按质量分、ROE 排序
        </small>
      </header>
      <details className={s.scoring}>
        <summary>质量分怎么算？</summary>
        <p>
          同一细分行业、同一财年内比较，50
          分表示接近同行中游。单击分数可看每项贡献。市盈率与市净率单列，不参与打分。
        </p>
        <p>
          一般企业看盈利能力 45%、现金盈利质量 20%、盈利稳定性 15%、有息负债 10% 和收入增长
          10%。先看投入资本能赚多少，再看利润能否转化为现金、能否持续。收入增长只占一成，避免短期扩张主导评分。
        </p>
        <p>银行单独看不良贷款、拨备和资本，非银金融侧重盈利及其稳定性。权重为研究设定，未经历史回测优化。</p>
        <p>
          优先使用最近已披露的完整年报，行业覆盖不足六成时使用上一财年。质量分使用同年公开财报，估值倍数和现金流筛选使用自选库已保存的财务数据。
        </p>
      </details>
      {Object.values(scores).some((r) => r === null) && <button onClick={retry}>重新读取同行数据</button>}
      {selectedScore?.assessment && (
        <QualityBreakdown
          name={selectedScore.c.name}
          result={selectedScore.assessment}
          history={() => go(17, selectedScore.c.ticker)}
        />
      )}
      <div className={s.inputs}>
        <label>
          标的
          <input placeholder="简称或代码" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <label>
          行业
          <select value={sector} onChange={(e) => setSector(e.target.value)}>
            <option value="">全部行业</option>
            {[...new Set(all.map((c) => c.industry).filter(Boolean))].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label>
          最低质量分
          <select value={minimum} onChange={(e) => setMinimum(e.target.value)}>
            <option value="">不限</option>
            {[40, 50, 60, 70, 80, 90].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        <label>
          市盈率上限（正值）
          <input
            type="number"
            min="0"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            placeholder="不限"
          />
        </label>
        <label>
          自由现金流
          <select value={cash ? "yes" : ""} onChange={(e) => setCash(!!e.target.value)}>
            <option value="">不限</option>
            <option value="yes">仅正值</option>
          </select>
        </label>
      </div>
      <div className={s.wrap}>
        <table>
          <thead>
            <tr>
              {[
                "公司",
                "行业",
                "质量分",
                "加权 ROE",
                "销售净利率",
                "经营现金 / 净利",
                "有息债 / 权益",
                "PE",
                "PB",
                "FCF 收益率",
                "研究",
              ].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ c, pe, pb, industry, conversion, leverage, score, fcf, assessment }) => (
              <tr key={c.ticker}>
                <td>
                  <Link href={"/company/" + c.ticker}>{c.name}</Link>
                  <small>{c.ticker}</small>
                </td>
                <td title={industry}>{industry.split("-").at(-1) || "未分类"}</td>
                <td>
                  {score === null ? (
                    !/\.S[HZ]$/.test(c.ticker) ? (
                      "暂不支持"
                    ) : assessment === undefined ? (
                      "计算中…"
                    ) : (
                      assessment?.reason || "暂不可用"
                    )
                  ) : (
                    <button
                      aria-label={c.name + "评分明细"}
                      aria-expanded={explained === c.ticker}
                      onClick={() => {
                        explain(c.ticker === explained ? "" : c.ticker);
                        if (c.ticker !== explained)
                          requestAnimationFrame(() =>
                            document.getElementById("fund-quality")?.scrollIntoView({ block: "nearest" }),
                          );
                      }}
                    >
                      {score.toFixed(1)} 分 ⓘ
                    </button>
                  )}
                </td>
                <td>{assessment?.annualRoe != null ? assessment.annualRoe.toFixed(2) + "%" : "—"}</td>
                <td>{assessment?.annualMargin != null ? assessment.annualMargin.toFixed(2) + "%" : "—"}</td>
                <td>{num(conversion)}</td>
                <td>{pct(leverage)}</td>
                <td>{num(pe)}</td>
                <td>{num(pb)}</td>
                <td className={color(fcf ?? 0)}>{pct(fcf)}</td>
                <td>
                  <button onClick={() => go(0, c.ticker)}>建计划 →</button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && (
        <p>
          未找到公司，请调整条件或<Link href="/valuation/new">新增估值</Link>。
        </p>
      )}
    </section>
  );
}
export function Results({
  report: r,
  risk = false,
  names,
}: {
  report: Report;
  risk?: boolean;
  names: Map<string, string>;
}) {
  const { portfolio: p, index: b, points, correlation: co } = r;
  const rows = risk
    ? [
        ["最大回撤", pct(p.drawdown)],
        ["基准回撤", pct(b.drawdown)],
        ["年化波动率", pct(p.vol)],
        ["夏普比率", num(p.sharpe)],
      ]
    : [
        ["区间收益", pct(p.total)],
        ["沪深300", pct(b.total)],
        ["超额收益", num((p.total - b.total) * 100) + " pp"],
        ["最大回撤", pct(p.drawdown)],
        ["夏普比率", num(p.sharpe)],
      ];
  let peak = 1;
  const series = risk
    ? [
        {
          name: "回撤",
          type: "line",
          showSymbol: false,
          data: points.map((x) => {
            peak = Math.max(peak, x.nav);
            return +(100 * (x.nav / peak - 1)).toFixed(3);
          }),
        },
      ]
    : (["nav", "benchmark"] as const).map((k, i) => ({
        name: i ? "沪深300" : "组合",
        type: "line",
        showSymbol: false,
        lineStyle: { width: 2 },
        data: points.map((x) => +x[k].toFixed(5)),
      }));
  return (
    <section className={s.panel}>
      <header>
        <h2>{risk ? "回撤与波动" : "净值对比"}</h2>
        <small>
          {points[0].date} — {points.at(-1)!.date}　{points.length - 1} 个交易日
        </small>
      </header>
      <div className={s.stats}>
        {rows.map(([title, value]) => (
          <div key={title}>
            <small>{title}</small>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <TerminalChart
        notMerge
        style={{ height: 285, width: "100%", overflow: "hidden" }}
        option={{
          color: [risk ? "#db6d68" : "#4b91dd", "#a3acb8"],
          legend: { top: 0 },
          grid: { top: 46, left: 12, right: 24, bottom: 12, containLabel: true },
          tooltip: { trigger: "axis", confine: true },
          xAxis: { type: "category", boundaryGap: false, data: points.map((x) => x.date) },
          yAxis: { type: "value", scale: true, axisLabel: { formatter: risk ? "{value}%" : "{value}" } },
          series: r.execution
            ? [
                ...series,
                {
                  type: "line",
                  name: "理想成交",
                  showSymbol: false,
                  data: points.map((x) => Number(x.ideal?.toFixed(5))),
                  lineStyle: { width: 1.5, type: "dashed" },
                  color: "#c68e42",
                },
              ]
            : series,
        }}
      />
      <small>
        沪深300 价格指数 · 起点为首个交易日前收盘 · 252 日年化，夏普按零无风险利率计算，少于 20
        个日收益不显示年化指标。
      </small>
      {r.execution && <ExecutionReport summary={r.execution} net={r.portfolio.total} names={names} />}
      {r.pending > 0 && <p className={s.warn}>最近收盘后还有 {r.pending} 条流水，暂未计入曲线。</p>}
      {r.parts.length > 0 && (
        <div className={s.wrap}>
          <table>
            <thead>
              <tr>
                <th>标的归因</th>
                <th>模拟成交次数</th>
                <th>对总收益贡献</th>
              </tr>
            </thead>
            <tbody>
              {r.parts.map((x) => (
                <tr key={x.ticker}>
                  <td>{names.get(x.ticker)}</td>
                  <td>{x.trades}</td>
                  <td className={color(x.contribution)}>{pct(x.contribution)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(risk || r.parts.length > 0) && (
        <>
          <h3>日收益相关性</h3>
          {co.symbols.length < 2 ? (
            <small>至少需要两个标的。</small>
          ) : (
            <div className={s.wrap}>
              <table>
                <thead>
                  <tr>
                    <th>标的</th>
                    {co.symbols.map((t) => (
                      <th key={t}>{names.get(t) ?? t}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {co.matrix.map((row, i) => (
                    <tr key={i}>
                      <td>{names.get(co.symbols[i]) ?? co.symbols[i]}</td>
                      {row.map(({ r, n }, j) => (
                        <td
                          key={j}
                          title={n + " 个共同交易日"}
                          style={{
                            background:
                              r === null
                                ? "transparent"
                                : "rgba(" +
                                  (r >= 0 ? "75,145,221," : "225,140,65,") +
                                  Math.abs(r) * 0.26 +
                                  ")",
                          }}
                        >
                          {num(r)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <small>仅用相邻且共同有报价的交易日，少于 20 对或波动为零时留空。</small>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function LedgerView({ data, marks, active, go }: Props) {
  const book = replay(data.events),
    value = markBook(book, marks);
  const version = data.events.at(-1)?.seq ?? 0;
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState("");
  useEffect(() => {
    if (!book.capital) return;
    const ctrl = new AbortController();
    run<Report>({ mode: "performance", version }, ctrl.signal)
      .then((r) => {
        if (!ctrl.signal.aborted) setReport(r);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message);
      });
    return () => ctrl.abort();
  }, [book.capital, version]);
  if (!book.capital)
    return (
      <section className={s.panel}>
        <h2>{active === 5 ? "组合绩效" : "组合风险"}</h2>
        <p>暂无模拟持仓记录。也可以先用历史行情测试策略。</p>
        <div className={s.context}>
          <button className={s.primary} onClick={() => go(1)}>
            进入模拟组合
          </button>
          <button onClick={() => go(7)}>历史回测</button>
        </div>
      </section>
    );
  const names = new Map(data.companies.map((c) => [c.ticker, c.name]));
  const sectors = new Map<string, number>();
  for (const row of value.rows.filter((r) => r.shares)) {
    const sector =
      data.companies.find((c) => c.ticker === row.ticker)?.industry || row.snapshot.industry || "未分类";
    sectors.set(sector, (sectors.get(sector) ?? 0) + row.market);
  }
  const risk = active === 6;
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>{risk ? "当前行业敞口" : "累计盈亏归因"}</h2>
          <small>
            当前净资产 ¥{num(value.nav / 100)}　{value.estimated ? "部分持仓按最近成交估算" : "含账户现金"}
          </small>
        </header>
        {risk ? (
          <div className={s.stats}>
            {[...sectors.entries(), ["现金", book.cash] as const]
              .sort((a, b) => b[1] - a[1])
              .map(([label, n]) => (
                <div key={label}>
                  <small>{label}</small>
                  <strong>{pct(value.nav ? n / value.nav : null)}</strong>
                  <meter className={s.meter} min={0} max={1} value={value.nav ? n / value.nav : 0} />
                </div>
              ))}
          </div>
        ) : (
          <div className={s.wrap}>
            <table>
              <thead>
                <tr>
                  {["公司", "已实现（元）", "浮动盈亏", "分红", "净贡献", "占初始资金"].map((x) => (
                    <th key={x}>{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {value.rows
                  .filter((r) => r.trades)
                  .map((r) => (
                    <tr key={r.ticker}>
                      <td>
                        {r.snapshot.name}
                        {r.estimated ? " *" : ""}
                      </td>
                      <td>{num(r.realized / 100)}</td>
                      <td>{num(r.unrealized / 100)}</td>
                      <td>{num(r.dividends / 100)}</td>
                      <td className={color(r.contribution)}>{num(r.contribution / 100)}</td>
                      <td>{pct(r.contribution / book.capital)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            {!value.rows.some((r) => r.trades) && <p>暂无成交记录。</p>}
          </div>
        )}
        <small>
          上表按当前账本计算，费用已计入成本或卖出净额。历史曲线按每日 15:00
          前的流水和不复权收盘价重建，分红需登记，拆股送转需核对股数。
        </small>
      </section>
      {report ? (
        <Results report={report} risk={risk} names={names} />
      ) : (
        <p className={error ? s.warn : ""} role="status">
          {error || "正在核对每日持仓和收盘价…"}
        </p>
      )}
    </>
  );
}
function BacktestForm({ data, ticker }: Props) {
  const [constrained, setConstrained] = useState(false);
  const [symbols, setSymbols] = useState<string[]>(
    data.companies.some((c) => c.ticker === ticker) ? [ticker] : [],
  );
  const [r, setReport] = useState<Report>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  const names = new Map(data.companies.map((c) => [c.ticker, c.name]));
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>策略回放</h2>
          <small>独立模拟 · 不写入账本</small>
        </header>
        <form
          onChange={() => {
            setReport(undefined);
            setError("");
          }}
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setBusy(true);
            setError("");
            setReport(undefined);
            ctrl.current = new AbortController();
            try {
              setReport(
                await run<Report>(
                  {
                    mode: "backtest",
                    tickers: symbols,
                    start: String(fd.get("start")),
                    end: String(fd.get("end")),
                    strategy: fd.get("strategy") as "hold" | "ma20" | "ma60",
                    feeBps: Number(fd.get("feeBps")),
                    execution: constrained
                      ? {
                          capital: Number(fd.get("capital")),
                          slippageBps: Number(fd.get("slippageBps")),
                          participation: Number(fd.get("participation")),
                        }
                      : undefined,
                  },
                  ctrl.current.signal,
                ),
              );
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className={s.context}>
            <b>组合成员 {symbols.length} / 8</b>
            {data.companies.map((c) => (
              <button
                type="button"
                key={c.ticker}
                disabled={busy || (symbols.length >= 8 && !symbols.includes(c.ticker))}
                aria-pressed={symbols.includes(c.ticker)}
                className={s.member}
                onClick={() => {
                  setReport(undefined);
                  setError("");
                  setSymbols((a) =>
                    a.includes(c.ticker) ? a.filter((x) => x !== c.ticker) : [...a, c.ticker],
                  );
                }}
              >
                {symbols.includes(c.ticker) ? "✓ " : ""}
                {c.name}
              </button>
            ))}
          </div>
          <div className={s.inputs}>
            <label>
              起始日
              <input
                required
                disabled={busy}
                type="date"
                name="start"
                defaultValue={offset(data.today, -366)}
                max={data.today}
              />
            </label>
            <label>
              结束日
              <input
                required
                disabled={busy}
                type="date"
                name="end"
                defaultValue={offset(data.today, -1)}
                max={data.today}
              />
            </label>
            <label>
              成交模式
              <select
                name="execution"
                disabled={busy}
                value={constrained ? "real" : "simple"}
                onChange={(e) => setConstrained(e.target.value === "real")}
              >
                <option value="simple">基础回测</option>
                <option value="real">A 股约束模拟</option>
              </select>
            </label>
            <label>
              交易规则
              <select disabled={busy} name="strategy">
                <option value="hold">等权买入持有</option>
                <option value="ma20">20 日均线</option>
                <option value="ma60">60 日均线</option>
              </select>
            </label>
            <label>
              单边成本（基点）
              <input
                disabled={busy}
                required
                type="number"
                min="0"
                max="100"
                step=".1"
                defaultValue="5"
                name="feeBps"
              />
            </label>
          </div>
          {constrained ? (
            <>
              <div className={s.inputs}>
                <label>
                  初始资金 / 元
                  <input
                    required
                    name="capital"
                    type="number"
                    min="1000"
                    max="100000000"
                    defaultValue="100000"
                    disabled={busy}
                  />
                </label>
                <label>
                  单边滑点 / 基点
                  <input
                    required
                    name="slippageBps"
                    type="number"
                    min="0"
                    max="100"
                    step=".1"
                    defaultValue="3"
                    disabled={busy}
                  />
                </label>
                <label>
                  前日成交额上限 / %
                  <input
                    required
                    name="participation"
                    type="number"
                    min=".01"
                    max="10"
                    step=".01"
                    defaultValue="1"
                    disabled={busy}
                  />
                </label>
              </div>
              <p>
                按初始本金等权分配。前收盘高于均线时下一交易日开盘买入，否则卖出。买入持有从首日开盘起建仓。资金及成交额受限时逐日按信号重试，按实际开盘价计算成本。当前自选池存在事后选股偏差。
              </p>
              <details>
                <summary>查看撮合假设与局限</summary>
                <p>
                  支持 2021 年起沪深普通 A 股。主板及创业板按 100 股整手买入，科创板最低 200
                  股，余股可一次卖出。开盘达到涨幅上限不买，达到跌幅下限不卖。主板按 10%、创业板和科创板按 20%
                  估算。未还原历史风险警示、首发和临时停牌等特殊情形，不模拟逐笔排队。缺少日线时停止回测。
                </p>
                <p>
                  按未复权价成交，按已实施分红送转调整除权参考价，按日串联均线信号。除权日模拟计入税前分红与送转股。单边成本由你设定，未另扣印花税或最低佣金。期末按收盘估值。
                </p>
              </details>
            </>
          ) : (
            <p>
              按初始资金等权分配，买入持有按首日开盘成交。均线策略在前收盘高于均线时持有，否则持币，次日开盘执行。按前复权价格模拟可分割份额，期末按收盘估值。未模拟涨跌停、整手及流动性约束。当前自选池存在事后选股偏差。
            </p>
          )}
          <div className={s.context}>
            <button className={s.primary} disabled={busy || !symbols.length}>
              {busy ? "计算中…" : "运行回测"}
            </button>
            {!symbols.length && <small>请选择至少一家公司</small>}
          </div>
        </form>
        {error && (
          <p role="alert" className={s.warn}>
            {error}
          </p>
        )}
      </section>
      {r && <Results report={r} names={names} />}
    </>
  );
}
export function ResearchAnalytics(props: Props) {
  if (props.active === 4) return <Screen {...props} />;
  if (props.active === 7) return <BacktestForm key={props.ticker} {...props} />;
  return <LedgerView {...props} />;
}
