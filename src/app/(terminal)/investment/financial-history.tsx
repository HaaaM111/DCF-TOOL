"use client";
import { useEffect, useState } from "react";
import TerminalChart from "@/components/terminal-chart";
import { pageRead } from "@/lib/page-read";
import type { Stock } from "@/lib/investment";
import {
  items,
  periodsOf,
  commonSize,
  compare,
  lag,
  type PeriodMode,
  type Statements,
  type Statement,
  type ReportRow,
} from "@/lib/financial-periods";
import f from "./fundamentals.module.css";
import s from "./desk.module.css";

const reports = { income: "利润表", balance: "资产负债表", cash: "现金流量表" };
const modes = { reported: "按报告期", quarter: "单季度", annual: "按年度" };
const displays = { amount: "金额", yoy: "同比", qoq: "环比", share: "百分比报表" };
type Display = keyof typeof displays;
const q = (period: string) => Number(period.slice(5, 7)) / 3;
function periodName(date: string, mode: PeriodMode) {
  const year = date.slice(0, 4);
  return mode === "quarter"
    ? year + " Q" + q(date)
    : year + " " + ["一季报", "半年报", "三季报", "年报"][q(date) - 1];
}
const format = (v: number | string | null, unit: string) =>
  typeof v === "string"
    ? v
    : v == null
      ? "—"
      : v.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + unit;
function Selector<T extends string>({
  title,
  options,
  value,
  set,
}: {
  title: string;
  options: Record<T, string>;
  value: T;
  set: (v: T) => void;
}) {
  return (
    <div className={f.segment} role="group" aria-label={title}>
      {(Object.keys(options) as T[]).map((k) => (
        <button key={k} aria-pressed={value === k} onClick={() => set(k)}>
          {options[k]}
        </button>
      ))}
    </div>
  );
}
export function FinancialHistory({ stock, today }: { stock: Stock; today: string }) {
  const [statement, choose] = useState<Statement>("income");
  const [mode, period] = useState<PeriodMode>("quarter");
  const [metric, select] = useState("");
  const [display, change] = useState<Display>("amount");
  const [asOf, setDate] = useState(today);
  const [quarter, filter] = useState("");
  const [offset, move] = useState(0);
  const [reportsData, load] = useState<Statements>();
  const [error, warn] = useState(false);
  const [retry, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    warn(false);
    pageRead<Statements>(
      "/api/investment/fundamentals?view=statements&ticker=" + encodeURIComponent(stock.ticker),
      controller.signal,
      22000,
    )
      .then((d) => {
        if (!controller.signal.aborted) load(d);
      })
      .catch(() => {
        if (!controller.signal.aborted) warn(true);
      });
    return () => controller.abort();
  }, [stock.ticker, retry]);
  const balances = statement === "balance";
  const allowSequential = mode === "quarter" || (balances && mode === "reported");
  const view =
    (display === "share" && statement === "cash") || (display === "qoq" && !allowSequential)
      ? "amount"
      : display;
  const all = periodsOf(reportsData?.[statement] ?? [], mode, asOf, balances);
  const shown = all.filter((r) => mode !== "quarter" || !quarter || String(q(r.period)) === quarter);
  const rows = shown.slice(offset, offset + 6);
  const labels: Record<string, string> = items[statement];
  const keys = Object.keys(labels).filter((id) => all.some((r) => r.values[id] != null));
  const current = keys.includes(metric) ? metric : keys[0];
  const unit = view === "amount" ? "" : "%";
  function read(row: ReportRow, key: string) {
    const v = row.values[key];
    if (view === "share" && statement !== "cash") return commonSize(row, key, statement);
    if (view === "amount") return v == null ? null : v / 1e8;
    return compare(
      v,
      all.find((x) => x.period === lag(row.period, view === "yoy" ? 4 : 1))?.values[key],
      statement === "income" && key.includes("PROFIT"),
    );
  }
  const chart = shown.slice(offset, offset + 12).reverse();
  const values = chart.map((r) => read(r, current));
  const base = balances ? "期末总资产" : "营业总收入";
  const basis = view === "share" ? "占" + base + "比例" : view === "amount" ? "亿元" : displays[view] + " %";
  return (
    <section className={s.panel}>
      <header>
        <h2>{stock.name} · 历史财报</h2>
        <label className={f.cutoff}>
          截至日
          <input
            type="date"
            value={asOf}
            max={today}
            onChange={(e) => {
              setDate(e.target.value > today ? today : e.target.value);
              move(0);
            }}
          />
        </label>
      </header>
      <div className={f.filters}>
        <Selector
          title="报表类型"
          options={reports}
          value={statement}
          set={(v) => {
            choose(v);
            move(0);
            select("");
            if (
              (v === "cash" && display === "share") ||
              (v !== "balance" && mode === "reported" && display === "qoq")
            )
              change("amount");
          }}
        />
        <Selector
          title="时间口径"
          options={modes}
          value={mode}
          set={(v) => {
            period(v);
            move(0);
            filter("");
            if (display === "qoq" && v !== "quarter") change("amount");
          }}
        />
      </div>
      <div className={f.filters}>
        <Selector
          title="分析方式"
          options={
            Object.fromEntries(
              Object.entries(displays).filter(([key]) =>
                key === "share" ? statement !== "cash" : key === "qoq" ? allowSequential : true,
              ),
            ) as typeof displays
          }
          value={view}
          set={change}
        />
        {mode === "quarter" && (
          <select
            aria-label="同季度对比"
            value={quarter}
            onChange={(e) => {
              filter(e.target.value);
              move(0);
            }}
          >
            <option value="">连续季度</option>
            {[1, 2, 3, 4].map((n) => (
              <option key={n} value={n}>
                历年 Q{n}
              </option>
            ))}
          </select>
        )}
      </div>
      {error || (reportsData && !reportsData[statement]?.length) ? (
        <div role="status">
          暂未获取到这张报表。
          <button
            onClick={() => {
              load(undefined);
              reload((n) => n + 1);
            }}
          >
            重试
          </button>
        </div>
      ) : !reportsData ? (
        <p>正在读取财报…</p>
      ) : !rows.length || !keys.length ? (
        <p>截至该日没有可用报表。</p>
      ) : (
        <>
          <div className={f.trend}>
            <div className={f.filters}>
              <h3>
                {labels[current]} · {basis}
              </h3>
              <small>
                {balances
                  ? "期末余额"
                  : mode === "quarter"
                    ? "单季发生额"
                    : mode === "annual"
                      ? "全年发生额"
                      : "年初至报告期末累计"}
              </small>
            </div>
            {values.some((v) => typeof v === "number") ? (
              <TerminalChart
                notMerge
                style={{ height: 188, width: "100%" }}
                option={{
                  grid: { left: 12, right: 18, bottom: 8, top: 18, containLabel: true },
                  tooltip: {
                    trigger: "axis",
                    renderMode: "richText",
                    valueFormatter: (v: number) => format(v, unit),
                  },
                  xAxis: {
                    type: "category",
                    data: chart.map((r) => periodName(r.period, mode)),
                    axisLabel: { hideOverlap: true },
                  },
                  yAxis: {
                    type: "value",
                    scale: view === "share",
                    splitNumber: 4,
                    axisLabel: { formatter: "{value}" + unit },
                  },
                  series: [
                    {
                      name: labels[current],
                      type: view === "amount" ? "bar" : "line",
                      barMaxWidth: 34,
                      itemStyle: { color: "#729785" },
                      data: values.map((v) => (typeof v === "number" ? v : null)),
                    },
                  ],
                }}
              />
            ) : (
              <p>缺少可比较的数值。</p>
            )}
          </div>
          <div className={f.filters}>
            <small>点选科目查看趋势 · {basis}</small>
            <div className={f.pager}>
              <button disabled={offset === 0} onClick={() => move(Math.max(0, offset - 6))}>
                较新
              </button>
              <span>
                {offset + 1}–{offset + rows.length} / {shown.length}
              </span>
              <button disabled={offset + 6 >= shown.length} onClick={() => move(offset + 6)}>
                较早
              </button>
            </div>
          </div>
          <div className={f.sheet}>
            <table aria-label={reports[statement] + "明细"}>
              <thead>
                <tr>
                  <th>科目</th>
                  {rows.map((r) => (
                    <th key={r.period} title={"报告期 " + r.period + " · 版本可用 " + r.available}>
                      {periodName(r.period, mode)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {keys.map((id) => (
                  <tr key={id} data-active={current === id}>
                    <td>
                      <button aria-pressed={current === id} onClick={() => select(id)}>
                        {labels[id]}
                      </button>
                    </td>
                    {rows.map((r) => {
                      const v = read(r, id);
                      const sign =
                        view === "yoy" || view === "qoq"
                          ? typeof v === "number"
                            ? v
                            : v === "扭亏"
                              ? 1
                              : v === "转亏"
                                ? -1
                                : 0
                          : 0;
                      return (
                        <td
                          key={r.period}
                          className={sign > 0 ? s.up : sign < 0 ? s.down : ""}
                          title={
                            view === "amount"
                              ? undefined
                              : "金额 " + format(r.values[id] == null ? null : r.values[id]! / 1e8, " 亿元")
                          }
                        >
                          {format(v, unit)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details>
            <summary>计算口径与披露时间</summary>
            <p>
              单季金额用本期累计减同年上期累计，一季度直接取原值。资产负债表比较期末余额。同比对照上年同期，环比对照上个季度，增幅分母取对照期绝对值。缺少相邻数据、分母为零时显示「—」。
            </p>
            <p>
              百分比报表以总资产或营业总收入为分母。历史明细只展示截至日已披露且更新的版本，原始版本缺失时不回填。
            </p>
            {rows.map((r) => (
              <small key={r.period}>
                报告期 {r.period}　版本可用 {r.available}
              </small>
            ))}
          </details>
        </>
      )}
    </section>
  );
}
