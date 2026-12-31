"use client";
import { useState } from "react";
import Link from "next/link";
import type { Allocation } from "@/lib/investment-allocation";
import type { Stock, Book, Command } from "@/lib/investment";
import { checkBuy, policySchema, type Policy } from "@/lib/investment-risk";
import type { MarketQuotes } from "@/lib/market-quote";
import s from "./desk.module.css";

const pct = (n: number) => (n * 100).toFixed(2) + "%";
const money = (n: number) =>
  n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rules = { single: "单只上限", sector: "行业上限", reserve: "现金底线", deviation: "成交价偏差上限" };
export type Draft = { ticker: string; price: number; quantity: number; side: "buy" | "sell"; note?: string };
export function AllocationPanel({
  book,
  companies,
  version,
  go,
  save,
  stage,
  waiting,
}: {
  book: Book;
  companies: Stock[];
  version: number;
  go: (tab: number, t?: string) => void;
  save: (cmd: Command) => Promise<boolean>;
  stage: (draft: Draft) => void;
  waiting: boolean;
}) {
  const held = Object.values(book.positions)
    .filter((p) => p.shares)
    .map((p) => p.ticker);
  const choices = companies.filter((c) => /\.S[HZ]$/.test(c.ticker) && !/ST|退/i.test(c.name));
  const [selected, setSelected] = useState(
    [...new Set([...held, ...choices.map((c) => c.ticker)])].slice(0, 12),
  );
  const [windowDays, setWindow] = useState(120);
  const [capital, setCapital] = useState("100000");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState(false);
  const [result, setResult] = useState<Allocation>();
  const busy = pending || waiting;
  async function run() {
    setResult(undefined);
    setError("");
    setPending(true);
    try {
      const response = await fetch("/api/investment/research", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(26000),
        body: JSON.stringify({
          mode: "allocation",
          version,
          window: windowDays,
          tickers: selected,
          capital: book.capital ? 100000 : Number(capital),
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "试算失败");
      setResult(body);
    } catch (e) {
      setError(e instanceof Error && e.name === "Error" ? e.message : "行情暂不可用，请稍后重试");
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>组合约束</h2>
          <small>模拟账户 · 保存后对所有新增买入生效</small>
        </header>
        <form
          onChange={() => {
            setEditing(true);
            setResult(undefined);
            setError("");
          }}
          onSubmit={async (e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const checked = policySchema.safeParse(
              Object.fromEntries(Object.keys(rules).map((k) => [k, Number(fd.get(k))])),
            );
            if (!checked.success) {
              setError("单只仓位上限不能超过行业上限，请核对百分比");
              return;
            }
            setError("");
            await save({ type: "policy", policy: checked.data });
          }}
        >
          <div className={s.inputs}>
            {(Object.keys(rules) as (keyof Policy)[]).map((k) => (
              <label key={k}>
                {rules[k]} %
                <input
                  name={k}
                  disabled={busy}
                  required
                  type="number"
                  defaultValue={book.policy[k]}
                  step=".1"
                  min={k === "reserve" ? 0 : k === "deviation" ? 0.1 : 1}
                  max={k === "reserve" ? 95 : k === "deviation" ? 50 : 100}
                />
              </label>
            ))}
          </div>
          <div className={s.context}>
            <button disabled={busy || !editing}>保存约束</button>
            <small>
              {editing ? "保存约束后再试算。" : "行业按当前档案分组。降低上限不会自动卖出已有持仓。"}{" "}
              观察或失效的计划仍可减仓。
            </small>
          </div>
        </form>
      </section>
      <section className={s.panel}>
        <header>
          <h2>仓位试算</h2>
          <small>按收盘价测算 · 最多 12 家 · 已有持仓自动纳入</small>
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
          onChange={() => setResult(undefined)}
        >
          <div className={s.selection}>
            {choices.map((c) => (
              <button
                type="button"
                key={c.ticker}
                disabled={
                  busy || held.includes(c.ticker) || (!selected.includes(c.ticker) && selected.length >= 12)
                }
                className={s.member}
                aria-pressed={selected.includes(c.ticker)}
                onClick={() => {
                  setError("");
                  setResult(undefined);
                  setSelected((x) =>
                    x.includes(c.ticker) ? x.filter((t) => t !== c.ticker) : [...x, c.ticker],
                  );
                }}
              >
                {selected.includes(c.ticker) ? "✓ " : ""}
                {c.name}
                {held.includes(c.ticker) ? " · 持有" : ""}
              </button>
            ))}
            {!choices.length && <Link href="/valuation/new">添加沪深公司档案 →</Link>}
          </div>
          <div className={s.context}>
            {!book.capital && (
              <label>
                试算本金 / 元
                <input
                  required
                  name="capital"
                  type="number"
                  min="1000"
                  max="100000000"
                  value={capital}
                  disabled={busy}
                  onChange={(e) => setCapital(e.target.value)}
                />
              </label>
            )}
            <label>
              收益样本
              <select
                name="window"
                value={windowDays}
                disabled={busy}
                onChange={(e) => setWindow(Number(e.target.value))}
              >
                {[60, 120, 250].map((n) => (
                  <option key={n} value={n}>
                    近 {n} 个交易日
                  </option>
                ))}
              </select>
            </label>
            <button disabled={busy || editing || !selected.length} className={s.primary}>
              {pending ? "核对日线与权益分派…" : "计算目标仓位"}
            </button>
          </div>
        </form>
        {error && (
          <p className={s.warn} role="alert">
            {error}
          </p>
        )}
        {result && (
          <>
            <header>
              <h3>等权与最小方差对比</h3>
              <small>
                {result.start} — {result.end}　{result.count} 个日收益
              </small>
            </header>
            <div className={s.stats}>
              {[
                [result.existing ? "收盘净资产" : "独立试算本金", "¥" + money(result.capital)],
                ["受限等权波动率", pct(result.equalVol)],
                ["优化后波动率", pct(result.volatility)],
                ["整手后波动率", pct(result.roundedVol)],
                ["剩余现金", "¥" + money(result.cash)],
              ].map(([k, v]) => (
                <div key={k}>
                  <small>{k}</small>
                  <strong>{v}</strong>
                </div>
              ))}
            </div>
            {result.budget < 1 - book.policy.reserve / 100 - 1e-6 && (
              <p className={s.warn}>
                受单只或行业上限约束，最大可配置比例为 {pct(result.budget)}，其余保留现金。
              </p>
            )}
            <div className={s.wrap}>
              <table>
                <thead>
                  <tr>
                    {[
                      "公司",
                      "行业",
                      "当前股数",
                      "受限等权",
                      "优化权重",
                      "风险贡献",
                      "整手权重",
                      "目标股数",
                      "增减股数",
                      "调仓金额 / 元",
                      "操作",
                    ].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {result.rows.map((r) => (
                    <tr key={r.ticker}>
                      <td>
                        <Link href={"/company/" + r.ticker}>
                          {companies.find((c) => c.ticker === r.ticker)?.name ?? r.ticker}
                        </Link>
                        <small>{r.ticker}</small>
                      </td>
                      <td>{r.industry}</td>
                      <td>{r.current}</td>
                      <td>{pct(r.equal)}</td>
                      <td>
                        <b>{pct(r.weight)}</b>
                        <meter className={s.meter} min={0} max={1} value={r.weight} />
                      </td>
                      <td>{pct(r.risk)}</td>
                      <td>{pct(r.rounded)}</td>
                      <td>{r.target}</td>
                      <td className={r.diff > 0 ? s.up : r.diff < 0 ? s.down : ""}>
                        {r.diff > 0 ? "+" : ""}
                        {r.diff}
                      </td>
                      <td>{money(r.amount)}</td>
                      <td>
                        {r.status === "未建计划" ? (
                          <button onClick={() => go(0, r.ticker)}>建计划 →</button>
                        ) : !book.capital ? (
                          <button onClick={() => go(1, r.ticker)}>开户 →</button>
                        ) : !r.diff ? (
                          "无需调整"
                        ) : r.diff > 0 && r.status !== "维持" ? (
                          <button onClick={() => go(2, r.ticker)}>先复核</button>
                        ) : (
                          <button
                            onClick={() =>
                              stage({
                                ticker: r.ticker,
                                price: r.price,
                                quantity: Math.abs(r.diff),
                                side: r.diff > 0 ? "buy" : "sell",
                              })
                            }
                          >
                            {r.diff > 0 ? "拟买入" : "拟卖出"} →
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p>
              目标按整手向下取整，不含费用。草稿只带入单笔股数和价格，需核对后手动登记。若现金不足，请先处理减仓。仓位试算不判断投资逻辑是否成立。
            </p>
          </>
        )}
        <details>
          <summary>估计方法与适用范围</summary>
          <p>
            使用沪深普通 A 股共同交易日，按已实施送转和分红调整日收益。样本协方差的非对角项缩减 20%，按 252
            日年化。等权与最小方差使用相同的可投预算、单股和行业上限，不做空。风险贡献为整手取整之前各标的对组合方差的占比，负值表示有分散作用。历史波动不代表未来风险。
          </p>
        </details>
      </section>
    </>
  );
}

export function OrderFields({
  action,
  book,
  ticker,
  companies,
  quotes,
  today,
  draft,
}: {
  action: "buy" | "sell";
  book: Book;
  ticker: string;
  companies: Stock[];
  quotes: MarketQuotes;
  today: string;
  draft?: Draft;
}) {
  const [price, setPrice] = useState<string | undefined>(draft ? String(draft.price) : undefined);
  const [quantity, setQuantity] = useState(draft ? String(draft.quantity) : "");
  const [fee, setFee] = useState("0");
  const selected = price ?? String(quotes[ticker]?.price ?? "");
  const valid = +selected > 0 && Number.isInteger(+quantity) && +quantity > 0 && fee !== "" && +fee >= 0;
  const check =
    valid && action === "buy"
      ? checkBuy(
          book,
          companies,
          quotes,
          { type: "buy", ticker, price: +selected, quantity: +quantity, fee: +fee, note: "预检" },
          today,
        )
      : null;
  return (
    <>
      {draft && <small>来自仓位试算 · 提交前请核对价格、股数及费用</small>}
      <label>
        模拟成交价 / 元
        <input
          required
          type="number"
          step=".01"
          min=".01"
          name="price"
          value={selected}
          onChange={(e) => setPrice(e.target.value)}
        />
      </label>
      <label>
        成交股数
        <input
          required
          type="number"
          min="1"
          name="quantity"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
      </label>
      <label>
        费用合计 / 元
        <input
          required
          type="number"
          step=".01"
          min="0"
          name="fee"
          value={fee}
          onChange={(e) => setFee(e.target.value)}
        />
      </label>
      {action === "buy" && (
        <div className={s.line} aria-live="polite">
          <h3>买入预检</h3>
          <small>
            单只 ≤ {book.policy.single}% · 行业 ≤ {book.policy.sector}% · 现金 ≥ {book.policy.reserve}% · 价差
            ≤ {book.policy.deviation}%
          </small>
          {check?.audit && (
            <p>
              成交后预计 单只 {pct(check.audit.single)} · 行业 {pct(check.audit.sector)} · 现金{" "}
              {pct(check.audit.cash)}
            </p>
          )}
          {check ? (
            <p className={check.blocked.length ? s.warn : s.up}>
              {check.blocked.join(" · ") || "通过预检，提交时将重新核验"}
            </p>
          ) : (
            <small>填写价格和股数后计算。</small>
          )}
        </div>
      )}
    </>
  );
}
