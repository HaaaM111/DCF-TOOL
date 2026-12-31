"use client";
import { useState } from "react";
import { measures, observed, compareChecks, type Check } from "@/lib/investment-checks";
import type { Stock } from "@/lib/investment";
import s from "./desk.module.css";

const metrics = Object.keys(measures) as Check["metric"][];
const show = (x: number | null) =>
  x === null ? "—" : x.toLocaleString("zh-CN", { maximumFractionDigits: 6 });
export function readChecks(fd: FormData): Check[] {
  return fd.getAll("metric").map((key, i) => ({
    metric: String(key) as Check["metric"],
    op: fd.getAll("op")[i] as Check["op"],
    threshold: Number(fd.getAll("threshold")[i]),
  }));
}
export function EditChecks({ initial, stock }: { initial?: Check[]; stock: Stock }) {
  const [rows, set] = useState<(Omit<Check, "threshold"> & { threshold: string })[]>(
    () => initial?.map((x) => ({ ...x, threshold: String(x.threshold) })) ?? [],
  );
  const add = () => {
    const metric = metrics.find((m) => !rows.some((x) => x.metric === m));
    if (metric) set([...rows, { metric, op: "gte", threshold: "" }]);
  };
  return (
    <div className={s.line}>
      <header>
        <h3>量化复核条件 · {rows.length} / 3</h3>
        <button type="button" disabled={rows.length >= 3} onClick={add}>
          ＋ 添加条件
        </button>
      </header>
      {rows.map((row, i) => (
        <div key={i}>
          <div className={s.rule}>
            <select
              aria-label={"复核指标 " + (i + 1)}
              name="metric"
              value={row.metric}
              onChange={(e) =>
                set(
                  rows.map((r, j) =>
                    j === i
                      ? {
                          metric: e.target.value as Check["metric"],
                          op: e.target.value === "leverage" ? "lte" : "gte",
                          threshold: "",
                        }
                      : r,
                  ),
                )
              }
            >
              {metrics.map((k) => (
                <option key={k} value={k} disabled={rows.some((r, j) => i !== j && r.metric === k)}>
                  {measures[k]}
                </option>
              ))}
            </select>
            <select
              aria-label={"比较方式 " + (i + 1)}
              name="op"
              value={row.op}
              onChange={(e) =>
                set(rows.map((r, j) => (j === i ? { ...r, op: e.target.value as Check["op"] } : r)))
              }
            >
              <option value="gte">≥</option>
              <option value="lte">≤</option>
            </select>
            <input
              aria-label={"阈值 " + (i + 1)}
              name="threshold"
              required
              type="number"
              placeholder="阈值"
              min="-1000000000"
              max="1000000000"
              step="any"
              value={row.threshold}
              onChange={(e) => set(rows.map((r, j) => (j === i ? { ...r, threshold: e.target.value } : r)))}
            />
            <button
              type="button"
              aria-label={"移除条件 " + (i + 1)}
              onClick={() => set(rows.filter((_, j) => j !== i))}
            >
              移除
            </button>
          </div>
          <small>已保存数据 {show(observed(stock, row.metric))}</small>
        </div>
      ))}
      <small>可选。保存后按公司财务数据核对，未达标时提示复核。百分比填 12 表示 12%。</small>
    </div>
  );
}
export function CheckTable({
  rows,
  version,
  updated,
}: {
  rows: ReturnType<typeof compareChecks>;
  version: number;
  updated?: string | null;
}) {
  if (!rows.length) return null;
  return (
    <div className={s.line}>
      <header>
        <h3>计划 #{version} · 条件核验</h3>
        <small>{updated ? "财务更新 " + updated : "更新日期待核"}</small>
      </header>
      {rows.map((r) => (
        <div key={r.metric}>
          <header>
            <b>{r.label}</b>
            <b className={r.met === null ? "" : r.met ? s.up : s.down}>{r.status}</b>
          </header>
          <small>
            建档 {show(r.baseline)}　→　核验 {show(r.value)}
          </small>
        </div>
      ))}
      <small>仅核对已保存的已保存数据。请确认数据已更新且报告期一致，再判断假设是否成立。</small>
    </div>
  );
}
