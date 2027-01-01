"use client";
import { useState, useEffect } from "react";
import type { Stock } from "@/lib/investment";
import type { Factor, StudyResult } from "@/lib/investment-factors";
import type { HistoryResult, Filing } from "@/lib/investment-filings";
import { Results, run } from "./research-analytics";
import s from "./desk.module.css";

const labels = { combined: "综合排名", roe: "加权 ROE", growth: "营收同比", margin: "毛利率" };
const factors: Factor[] = ["roe", "growth", "margin"];
const pct = (n: number | null) => (n === null ? "—" : n.toFixed(2) + "%");
const ratio = (n: number | null) => (n === null ? "—" : pct(n * 100));
const ic = (n: number | null) => (n === null ? "—" : n.toFixed(3));
const amount = (n: number | null) => (n === null ? "—" : (n / 1e8).toFixed(2));
const color = (n: number | null) => (!n ? "" : n > 0 ? s.up : s.down);
function visible(rows: Filing[], date: string) {
  const table = new Map<string, Filing>();
  for (const row of rows) if (row.available <= date) table.set(row.period, row);
  return Array.from(table.values()).sort((a, b) => b.period.localeCompare(a.period));
}
function Filings({ data, today, names }: { data: HistoryResult; today: string; names: Map<string, string> }) {
  const [asOf, setDate] = useState(today);
  const [ticker, focus] = useState(data.stocks[0].ticker);
  const current = data.stocks.find((x) => x.ticker === ticker) ?? data.stocks[0];
  const rows = visible(current.rows, asOf);
  return (
    <section className={s.panel}>
      <header>
        <h2>多公司财报对照</h2>
        <label>
          截至日（含当日）
          <input type="date" value={asOf} max={today} onChange={(e) => setDate(e.target.value)} />
        </label>
      </header>
      <div className={s.wrap}>
        <table>
          <thead>
            <tr>
              {[
                "公司",
                "可见期数",
                "最近报告期",
                "首次披露",
                "版本可用",
                "营收 / 亿",
                "归母净利 / 亿",
                "加权 ROE",
                "营收同比",
                "毛利率",
              ].map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.stocks.map((stock) => {
              const list = visible(stock.rows, asOf),
                r = list[0];
              return (
                <tr key={stock.ticker}>
                  <td>
                    <button onClick={() => focus(stock.ticker)}>{names.get(stock.ticker)}</button>
                  </td>
                  <td>{list.length}</td>
                  {r ? (
                    <>
                      <td>{r.period}</td>
                      <td>{r.notice}</td>
                      <td>{r.available}</td>
                      <td>{amount(r.revenue)}</td>
                      <td>{amount(r.profit)}</td>
                      <td>{pct(r.roe)}</td>
                      <td>{pct(r.growth)}</td>
                      <td>{pct(r.margin)}</td>
                    </>
                  ) : (
                    <td colSpan={8}>该日无可用版本</td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <small>
        点公司名切换下方明细。营收、归母净利及比率采用报告期累计口径。首次同步按披露日和更新日取较晚者，后续修订最早从本地采集日可用。缺失的原始版本无法还原。
      </small>
      <header>
        <h3>{names.get(current.ticker)} · 报告期明细</h3>
        <small>
          {current.synced
            ? "最近同步 " + new Date(current.synced).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })
            : "待同步"}
          　{current.excluded > 0 ? "未通过校验 " + current.excluded + " 条" : ""}
        </small>
      </header>
      <div className={s.wrap} style={{ maxHeight: 320 }}>
        <table>
          <thead>
            <tr>
              {[
                "报告期",
                "首次披露",
                "更新日",
                "版本可用",
                "营收 / 亿",
                "归母净利 / 亿",
                "加权 ROE",
                "营收同比",
                "毛利率",
              ].map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.period}>
                <td>{r.period}</td>
                <td>{r.notice}</td>
                <td>{r.updated}</td>
                <td className={r.available > r.notice ? s.down : ""}>{r.available}</td>
                <td>{amount(r.revenue)}</td>
                <td>{amount(r.profit)}</td>
                <td>{pct(r.roe)}</td>
                <td>{pct(r.growth)}</td>
                <td>{pct(r.margin)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <small>当前日期无可用财报。</small>}
      </div>
    </section>
  );
}
function exportSignals(result: StudyResult) {
  const header = [
    "调仓日",
    "下次调仓日",
    "报告期",
    "信号状态",
    "代码",
    "披露日",
    "版本可用",
    "加权ROE(%)",
    "营收同比(%)",
    "毛利率(%)",
    "排名分",
    "入选",
    "后续收益(%)",
    ...result.stats.map((x) => labels[x.key] + " Rank IC"),
  ];
  const lines = [header.join(",")];
  for (const p of result.periods) {
    const start = [p.date, p.next, p.period, p.reason || "有信号"];
    const end = result.stats.map((x) => p.ic[x.key]);
    if (!p.rows.length) lines.push([...start, ...Array(9).fill(""), ...end].join(","));
    for (const x of p.rows)
      lines.push(
        [
          ...start,
          x.ticker,
          x.notice,
          x.available,
          x.roe,
          x.growth,
          x.margin,
          x.score,
          x.picked ? "是" : "否",
          x.future === null ? null : x.future * 100,
          ...end,
        ].join(","),
      );
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF", lines.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  a.download = "因子调仓复核.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}
function Findings({ result: r, names }: { result: StudyResult; names: Map<string, string> }) {
  const [day, inspect] = useState(r.periods.at(-1)!.date);
  const p = r.periods.find((x) => x.date === day)!;
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>因子有效性</h2>
          <small>
            调仓 {r.periods.length} 期 · 同季数据可用 {r.available} 期 · 涉及 {r.distinct} 个报告期 · 有信号{" "}
            {r.active} 期
          </small>
        </header>
        {r.aged > 0 && (
          <p className={s.warn}>有 {r.aged} 次调仓使用了一年以上的财报，可缩短财报期限对照检验。</p>
        )}
        {r.stale.length > 0 && <p className={s.warn}>沿用缓存 · {r.stale.join("、")}</p>}
        {!r.active && <p className={s.warn}>没有可执行信号，请核对报告期覆盖和并列排名。未生成净值。</p>}
        <div className={s.wrap}>
          <table>
            <thead>
              <tr>
                <th>因子</th>
                <th>有效期数</th>
                <th>平均 Rank IC</th>
                <th>正 IC 占比</th>
              </tr>
            </thead>
            <tbody>
              {r.stats.map((x) => (
                <tr key={x.key}>
                  <td>{labels[x.key]}</td>
                  <td>{x.count}</td>
                  <td className={color(x.avg)}>{ic(x.avg)}</td>
                  <td>{ratio(x.positive)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <small>
          Rank IC
          衡量因子排名与下次调仓前收益排名的相关性。收益按两次开盘间的含分红再投资收益计算，不扣交易成本。排名相同取平均名次，全体相同或尚未到期时留空。多期可能沿用同一份财报。
        </small>
        <header>
          <h3>调仓复核</h3>
          <button onClick={() => exportSignals(r)}>导出调仓 CSV</button>
          <label>
            调仓日
            <select
              style={{ maxWidth: "min(65vw,320px)" }}
              value={day}
              onChange={(e) => inspect(e.target.value)}
            >
              {r.periods
                .slice()
                .reverse()
                .map((x) => (
                  <option key={x.date} value={x.date}>
                    {x.date} ·{" "}
                    {x.reason ||
                      x.rows
                        .filter((t) => t.picked)
                        .map((t) => names.get(t.ticker))
                        .join("、")}
                  </option>
                ))}
            </select>
          </label>
        </header>
        <p>
          共同报告期 {p.period ?? "—"}　下次开盘调仓 {p.next ?? "区间外"}　综合 Rank IC {ic(p.ic.combined)}　
          {p.reason && p.reason + "，目标为空仓"}
        </p>
        {p.rows.length > 0 && (
          <div className={s.wrap}>
            <table>
              <thead>
                <tr>
                  {[
                    "公司",
                    "首次披露",
                    "版本可用",
                    "加权 ROE",
                    "营收同比",
                    "毛利率",
                    "排名分",
                    "入选",
                    "后续收益",
                  ].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {p.rows.map((x) => (
                  <tr key={x.ticker}>
                    <td>{names.get(x.ticker)}</td>
                    <td>{x.notice}</td>
                    <td>{x.available}</td>
                    <td>{pct(x.roe)}</td>
                    <td>{pct(x.growth)}</td>
                    <td>{pct(x.margin)}</td>
                    <td>{x.score.toFixed(1)}</td>
                    <td className={x.picked ? s.up : ""}>{x.picked ? "是" : "—"}</td>
                    <td className={color(x.future)}>{ratio(x.future)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {r.performance && <Results report={r.performance} names={names} />}
    </>
  );
}

export function FactorLab({ companies, today }: { companies: Stock[]; today: string }) {
  const choices = companies.filter(
    (c) =>
      /^(?:(?:60[0135]|688)\d{3}\.SH|(?:00[0123]|30[01])\d{3}\.SZ)$/.test(c.ticker) && !/ST|退/i.test(c.name),
  );
  const names = new Map(choices.map((c) => [c.ticker, c.name]));
  const [selected, setSelected] = useState(choices.slice(0, 8).map((c) => c.ticker));
  const [keys, setKeys] = useState<Factor[]>(factors);
  const [data, setData] = useState<HistoryResult>();
  const [tab, switchTab] = useState(false);
  const [result, setResult] = useState<StudyResult>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  useEffect(() => {
    if (!selected.length) return;
    const ctrl = new AbortController();
    run<HistoryResult>({ mode: "archive", tickers: selected, refresh: reload > 0 }, ctrl.signal)
      .then((d) => {
        if (!ctrl.signal.aborted) setData(d);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message);
      });
    return () => ctrl.abort();
  }, [selected, reload]);
  if (!choices.length) return <section className={s.panel}>请先在估值看板保存沪深普通 A 股。</section>;
  const failed = data?.stocks.filter((x) => x.stale) ?? [];
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>因子研究</h2>
          <div className={s.selection}>
            {["财报对照", "因子回测"].map((label, i) => (
              <button
                key={label}
                className={s.member}
                aria-pressed={tab === !!i}
                disabled={busy}
                onClick={() => switchTab(!!i)}
              >
                {label}
              </button>
            ))}
          </div>
        </header>
        <div className={s.selection}>
          {choices.map((c) => {
            const on = selected.includes(c.ticker);
            return (
              <button
                key={c.ticker}
                className={s.member}
                aria-pressed={on}
                disabled={busy || (!on && selected.length === 8) || (on && selected.length === 1)}
                onClick={() => {
                  setError("");
                  setResult(undefined);
                  setData(undefined);
                  setReload(0);
                  setSelected(on ? selected.filter((t) => t !== c.ticker) : [...selected, c.ticker]);
                }}
              >
                {c.name}
              </button>
            );
          })}
        </div>
        <header>
          <small>已选 {selected.length} / 8 只 · 财报每 12 小时按需同步，至少 3 只可回测</small>
          <button
            disabled={busy || (!data && !error)}
            onClick={() => {
              setData(undefined);
              setError("");
              setResult(undefined);
              setReload((v) => v + 1);
            }}
          >
            {!data && !error ? "同步中…" : "同步财报"}
          </button>
        </header>
        {failed.length > 0 && (
          <p className={s.warn}>
            {failed.map((x) => names.get(x.ticker) + (x.rows.length ? " 沿用缓存" : " 暂无数据")).join(" · ")}
          </p>
        )}
        {data && tab && selected.length < 3 && <p>请再选择标的，至少需要三家公司。</p>}
        {data && selected.length >= 3 && (
          <div hidden={!tab}>
            <form
              onChange={() => {
                setResult(undefined);
                setError("");
              }}
              onSubmit={async (e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                setResult(undefined);
                setBusy(true);
                setError("");
                try {
                  setResult(
                    await run<StudyResult>({
                      mode: "factors",
                      tickers: selected,
                      start: String(fd.get("start")),
                      end: String(fd.get("end")),
                      maxAge: fd.get("age") === "640" ? 640 : fd.get("age") === "180" ? 180 : 365,
                      cadence: fd.get("cadence") === "month" ? "month" : "quarter",
                      factors: keys,
                      top: Number(fd.get("top")),
                      capital: Number(fd.get("capital")),
                      feeBps: Number(fd.get("feeBps")),
                      slippageBps: Number(fd.get("slippageBps")),
                    }),
                  );
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <div className={s.inputs}>
                <label>
                  开始日
                  <input
                    type="date"
                    required
                    disabled={busy}
                    name="start"
                    min="2021-01-01"
                    max={data.last}
                    defaultValue={String(Math.max(2021, Number(data.last.slice(0, 4)) - 2)) + "-01-01"}
                  />
                </label>
                <label>
                  结束日
                  <input
                    type="date"
                    required
                    disabled={busy}
                    name="end"
                    min="2021-01-01"
                    max={data.last}
                    defaultValue={data.last}
                  />
                </label>
                <label>
                  调仓周期
                  <select disabled={busy} name="cadence">
                    <option value="month">每月</option>
                    <option value="quarter">每季</option>
                  </select>
                </label>
                <label>
                  财报期限
                  <select name="age" disabled={busy} defaultValue="365">
                    <option value="180">180 天</option>
                    <option value="365">365 天</option>
                    <option value="640">640 天</option>
                  </select>
                </label>
                <label>
                  选取前 N 只
                  <select disabled={busy} name="top">
                    {selected.slice(1).map((t, i) => (
                      <option key={t} value={i + 1}>
                        {i + 1}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  模拟本金 / 元
                  <input
                    type="number"
                    required
                    name="capital"
                    min="1000"
                    max="100000000"
                    disabled={busy}
                    defaultValue="100000"
                  />
                </label>
                <label>
                  单边费率 / bp
                  <input
                    type="number"
                    required
                    name="feeBps"
                    step="0.1"
                    min="0"
                    max="100"
                    disabled={busy}
                    defaultValue="5"
                  />
                </label>
                <label>
                  滑点 / bp
                  <input
                    type="number"
                    required
                    name="slippageBps"
                    step="0.1"
                    min="0"
                    max="100"
                    disabled={busy}
                    defaultValue="5"
                  />
                </label>
              </div>
              <div className={s.selection}>
                {factors.map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={s.member}
                    aria-pressed={keys.includes(k)}
                    disabled={busy || (keys.length === 1 && keys.includes(k))}
                    onClick={() => {
                      setResult(undefined);
                      setError("");
                      setKeys(keys.includes(k) ? keys.filter((x) => x !== k) : [...keys, k]);
                    }}
                  >
                    {labels[k]}
                  </button>
                ))}
              </div>
              <small>
                首个交易日及之后每期首个交易日开盘调仓。只用前一日已可见的最新共同完整报告，期限从报告期末算起。各因子由低到高排名后等权计分，入选边界并列或缺报时目标为空仓。
              </small>
              <small>
                每只初始分配 1/{selected.length} 本金，落选份额留现金，独立计盈亏。成交上限取前日成交额的
                1%。仅模拟，不写入账户。
              </small>
              <p className={s.warn}>
                当前自选池存在幸存者偏差，历史原始版本可能缺失。小样本结果仅供研究，无法证明因子在全市场有效。
              </p>
              <button className={s.primary} disabled={busy || data.stocks.some((x) => !x.rows.length)}>
                {busy ? "正在复核财报与成交…" : "运行因子回测"}
              </button>
            </form>
          </div>
        )}
        {error && (
          <p className={s.warn} role="alert">
            {error}
          </p>
        )}
      </section>
      {!tab && data && <Filings data={data} names={names} today={today} />}
      {tab && result && <Findings result={result} names={names} />}
    </>
  );
}
