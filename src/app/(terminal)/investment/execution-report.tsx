"use client";
import { useState } from "react";
import type { ExecutionSummary } from "@/lib/investment-execution";
import s from "./desk.module.css";

const money = (n: number) =>
  "¥" + n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rate = (n: number) => (n * 100).toFixed(2) + "%";
const headings = ["日期", "代码", "方向", "开盘价", "股数", "成本合计", "剩余现金", "剩余股数", "说明"];
function download(journal: ExecutionSummary["journal"]) {
  const lines = journal.map((x) => [
    x.date,
    x.ticker,
    x.side,
    x.open,
    x.quantity,
    x.cost,
    x.balance,
    x.shares,
    x.reason,
  ]);
  const content = [headings, ...lines].map((row) => row.join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\uFEFF", content], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "模拟执行流水.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function ExecutionReport({
  summary: x,
  net,
  names,
}: {
  summary: ExecutionSummary;
  net: number;
  names: Map<string, string>;
}) {
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(0);
  const entries = x.journal.filter(
    (j) =>
      filter === "all" ||
      (filter === "blocked" && j.quantity === 0 && j.side !== "权益分派") ||
      j.ticker === filter,
  );
  const size = 10;
  return (
    <>
      <div className={s.stats}>
        {[
          ["理想成交收益", rate(x.idealReturn)],
          ["约束影响", ((net - x.idealReturn) * 100).toFixed(2) + " pp"],
          ["交易费用", money(x.fees)],
          ["滑点成本", money(x.slippage)],
          ["期末现金", money(x.cash)],
        ].map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <strong>{v}</strong>
          </div>
        ))}
      </div>
      <div className={s.line}>
        <header>
          <h3>模拟执行明细</h3>
          <button disabled={!x.journal.length} onClick={() => download(x.journal)}>
            导出全部 CSV
          </button>
        </header>
        <div className={s.context}>
          <b>未成交 {x.blocked}</b>
          <b>部分成交 {x.partial}</b>
          <b>权益分派 {x.distributions}</b>
          <small>理想线同信号、零成本、可分割。约束影响为两条曲线的累计收益差。</small>
        </div>
        {x.distributions > 0 && (
          <p className={s.warn}>
            除权日模拟计入税前现金及送转股，零股按参考价计入现金。实际到账时间、税费与零股处理可能不同。
          </p>
        )}
        <header>
          <select
            aria-label="筛选执行记录"
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setPage(0);
            }}
          >
            <option value="all">所有记录</option>
            <option value="blocked">只看未成交</option>
            {[...new Set(x.journal.map((j) => j.ticker))].map((t) => (
              <option value={t} key={t}>
                {names.get(t) ?? t}
              </option>
            ))}
          </select>
          <div className={s.context}>
            <small>共 {entries.length} 条</small>
            <button disabled={!page} onClick={() => setPage(page - 1)}>
              上一页
            </button>
            <button disabled={(page + 1) * size >= entries.length} onClick={() => setPage(page + 1)}>
              下一页
            </button>
          </div>
        </header>
        {entries.length > 0 ? (
          <div className={s.wrap}>
            <table>
              <thead>
                <tr>
                  {headings.map((h, i) => (
                    <th key={h}>{i === 1 ? "公司" : h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {entries.slice(page * size, (page + 1) * size).map((j, i) => (
                  <tr key={i}>
                    <td>{j.date}</td>
                    <td>{names.get(j.ticker)}</td>
                    <td>{j.side}</td>
                    <td>{j.open.toFixed(2)}</td>
                    <td>{j.quantity}</td>
                    <td>{money(j.cost)}</td>
                    <td>{money(j.balance)}</td>
                    <td>{j.shares}</td>
                    <td className={!j.quantity ? s.down : ""}>{j.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>没有符合条件的记录。</p>
        )}
        <small>
          金额为人民币。剩余现金按单个标的独立核算，成本合计含费用和滑点。部分成交与未成交按尝试次数统计。
        </small>
      </div>
    </>
  );
}
