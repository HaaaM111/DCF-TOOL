"use client";
import { useState } from "react";
import type { Forecast } from "@/lib/investment";
import type { ForecastScreen } from "@/lib/investment-forecast-service";
import { curve, barScale, allocation } from "@/lib/investment-visual";
import s from "./desk.module.css";
import v from "./visual.module.css";

const num = (n: number, d = 2) =>
  n.toLocaleString("zh-CN", { minimumFractionDigits: d, maximumFractionDigits: d });
const pc = (n: number) => num(n * 100, 1) + "%";
export function Switch({
  names,
  active,
  set,
  label,
}: {
  names: string[];
  active: number;
  set: (index: number) => void;
  label: string;
}) {
  return (
    <div className={s.selection} role="group" aria-label={label}>
      {names.map((name, i) => (
        <button
          type="button"
          key={name}
          className={s.member}
          onClick={() => set(i)}
          aria-pressed={active === i}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

export function ReturnCurve({ forecast: f, maxRate }: { forecast: Forecast; maxRate: number }) {
  const { points, max, top, active } = curve(f, maxRate);
  const x = (rate: number) => (rate / max) * 100;
  const y = (value: number) => 100 - (value / top) * 100;
  return (
    <div className={v.figure}>
      <div className={v.keys}>
        <span>价格上限 · 元</span>
        <span>虚线为现价 ¥{num(f.price)}</span>
      </div>
      <div
        className={v.plot}
        role="img"
        aria-label={
          "年回报要求从 0% 到 " +
          max +
          "%，价格上限从 " +
          num(points[0].price) +
          " 元降至 " +
          num(points.at(-1)!.price) +
          " 元。当前 " +
          f.hurdle +
          "% 对应 " +
          num(active.price) +
          " 元"
        }
      >
        {[0, 50, 100].map((t) => (
          <div className={v.grid} key={t} style={{ top: t + "%" }}>
            <span>{num((top * (100 - t)) / 100, top >= 1000 ? 0 : 2)}</span>
          </div>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <line
            x1={0}
            x2={100}
            y1={y(f.price)}
            y2={y(f.price)}
            stroke="var(--text-secondary)"
            strokeDasharray="5 4"
            vectorEffect="non-scaling-stroke"
          />
          <polyline
            points={points.map((p) => x(p.rate) + "," + y(p.price)).join(" ")}
            fill="none"
            stroke="var(--terminal-link)"
            strokeWidth={2.5}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <i style={{ left: x(f.hurdle) + "%", top: y(active.price) + "%" }} />
        <div className={v.axis}>
          {[0, 1, 2, 3].map((i) => (
            <span key={i}>{+((max * i) / 3).toFixed(1)}%</span>
          ))}
        </div>
      </div>
      <small aria-live="polite">
        年回报要求 {f.hurdle}% · 对应价格上限 ¥{num(active.price)}。要求越高，可接受的价格越低。
      </small>
    </div>
  );
}

const metrics = ["归母净利", "营业收入", "经营现金流", "每股收益"];
export function ForecastGraph({ data }: { data: ForecastScreen }) {
  const [index, set] = useState(0);
  const { projection, base, comparison } = data;
  const field = (["parent", "revenue", "cfo"] as const)[index];
  const eps = index === 3;
  const groups = eps
    ? comparison.map((p) => ({ year: p.year, values: [p.model, p.eps] }))
    : [base, ...projection].map((p) => ({ year: p.year, values: [p[field]] }));
  const { zero, bars } = barScale(groups.flatMap((p) => p.values));
  return (
    <div className={v.figure}>
      <Switch names={metrics} active={index} set={set} label="选择预测指标" />
      <div className={v.keys}>
        <span>{eps ? "模型 · 元/股" : "预测 · 亿元"}</span>
        <span>{eps ? "券商 · 缺失显示 —" : "年报实际 · 亿元"}</span>
      </div>
      <div
        className={v.bars}
        role="img"
        aria-label={
          metrics[index] +
          "，" +
          groups
            .map(
              (g) =>
                g.year +
                " 年 " +
                g.values.map((n) => (n === null ? "暂无" : num(n, eps ? 3 : 2))).join(" 对比 "),
            )
            .join("，")
        }
      >
        <div className={v.baseline} style={{ top: zero + "%" }} />
        {groups.map(({ year, values }, i) => (
          <div key={year}>
            {values.map((_, j) => {
              const bar = bars[i * values.length + j];
              const alt = eps ? j === 1 : i === 0;
              return (
                <div
                  key={j}
                  className={v.bar}
                  data-alt={alt}
                  style={{ top: (bar?.top ?? zero) + "%", height: (bar?.height ?? 0) + "%" }}
                >
                  <span data-negative={(bar?.value ?? 0) < 0}>{bar ? num(bar.value, eps ? 3 : 2) : "—"}</span>
                </div>
              );
            })}
            <small>
              {year}
              {!eps && i === 0 ? " 实际" : " 预测"}
            </small>
          </div>
        ))}
      </div>
    </div>
  );
}

const colors = [
  "var(--text-muted)",
  "var(--terminal-link)",
  "#b78542",
  "#8581cf",
  "#559aa6",
  "#c36d62",
  "#698853",
];
export function AllocationGraph({
  cash,
  sectors,
  holdings,
  policy,
}: {
  cash: number;
  sectors: [string, number][];
  holdings: [string, number][];
  policy: { sector: number; single: number; reserve: number };
}) {
  const [mode, set] = useState(0);
  const [focus, select] = useState<string>();
  const rows = allocation(cash, mode ? holdings : sectors);
  const active = rows.find((x) => x.name === focus);
  if (!rows.length) return null;
  return (
    <div className={v.figure}>
      <div className={s.context}>
        <h3>资产分布</h3>
        <Switch
          names={["按行业", "按持仓"]}
          active={mode}
          set={(i) => {
            set(i);
            select(undefined);
          }}
          label="资产分类"
        />
      </div>
      <div className={v.mix}>
        <div className={v.ring} aria-hidden>
          <svg viewBox="0 0 100 100">
            {rows.map(
              (x, i) =>
                x.share > 0 && (
                  <circle
                    key={x.name}
                    cx="50"
                    cy="50"
                    r="42"
                    pathLength="100"
                    fill="none"
                    stroke={colors[i % colors.length]}
                    strokeWidth="11"
                    strokeDasharray={x.share * 100 + " 100"}
                    strokeDashoffset={-100 * x.start}
                    opacity={!active || x === active ? 1 : 0.22}
                    transform="rotate(-90 50 50)"
                  />
                ),
            )}
          </svg>
          <div>
            <small>{active?.name ?? "持仓占比"}</small>
            <b>{pc(active?.share ?? 1 - rows[0].share)}</b>
          </div>
        </div>
        <div className={v.legend}>
          {rows.map((x, i) => {
            const warn = x.cash
              ? 100 * x.share < policy.reserve
              : 100 * x.share > (mode ? policy.single : policy.sector);
            return (
              <button
                type="button"
                key={x.name}
                aria-pressed={x === active}
                onClick={() => select(active === x ? undefined : x.name)}
              >
                <i style={{ background: colors[i % colors.length] }} />
                <span>
                  {x.name}
                  {warn && <small className={s.down}>{x.cash ? "低于底线" : "超过上限"}</small>}
                </span>
                <b>¥{num(x.value / 100)}</b>
                <b>{pc(x.share)}</b>
              </button>
            );
          })}
        </div>
      </div>
      <small>
        {rows.length === 1
          ? "当前全部为现金，尚无模拟持仓。"
          : (mode ? "单只上限 " + policy.single : "单一行业上限 " + policy.sector) +
            "%　现金底线 " +
            policy.reserve +
            "% · 点选一行突出显示"}
      </small>
    </div>
  );
}

export function industryValues(
  rows: ReturnType<typeof import("@/lib/investment").markBook>["rows"],
  companies: import("@/lib/investment").Stock[],
) {
  const sectors = new Map<string, number>();
  for (const p of rows.filter((x) => x.shares)) {
    const k = companies.find((x) => x.ticker === p.ticker)?.industry || p.snapshot.industry || "未分类";
    sectors.set(k, (sectors.get(k) ?? 0) + p.market);
  }
  return [...sectors].sort((a, b) => b[1] - a[1]);
}
