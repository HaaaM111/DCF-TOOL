"use client";
import { useEffect, useRef, useState } from "react";
import type { Stock, Book } from "@/lib/investment";
import type { Brief, Sizing, Parameters } from "@/lib/investment-sizing";
import type { Draft } from "./allocation";
import s from "./desk.module.css";

const money = (n: number | null) =>
  n === null ? "—" : "¥" + n.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = (v: number | null) => (v === null ? "—" : (v * 100).toFixed(2) + "%");
const tone = (n: number | null) => (!n ? "" : n > 0 ? s.up : s.down);
const fields = [
  ["weight", "目标仓位", 0, 100],
  ["budget", "单只损失预算", 0, 100],
  ["stress", "压力跌幅下限", 1, 100],
  ["discount", "最低折价", 0, 99],
] as const;
const initial: Parameters = { weight: 10, budget: 1, stress: 20, discount: 15 };
async function load(
  ticker: string,
  version: number,
  params: Parameters,
  signal?: AbortSignal,
): Promise<Sizing> {
  const timeout = AbortSignal.timeout(18000);
  const res = await fetch("/api/investment/sizing", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticker, version, params }),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const json = await res.json();
  if (!res.ok) throw Error(json.error || "核验失败");
  return json;
}
function message(e: unknown) {
  return e instanceof Error && e.name === "Error" ? e.message : "暂时无法核验，请重试";
}
type Props = {
  stock: Stock;
  book: Book;
  version: number;
  go: (tab: number) => void;
  stage: (d: Draft) => void;
  onBrief: (v: Brief) => void;
};
export function SizingPanel({ stock, book, version, go, stage, onBrief }: Props) {
  const ticker = stock.ticker,
    pos = book.positions[ticker];
  const [result, setResult] = useState<Sizing>(),
    [params, setParams] = useState(initial),
    [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(true),
    [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const c = new AbortController();
    active.current = c;
    load(ticker, version, initial, c.signal)
      .then((r) => {
        if (!c.signal.aborted) setResult(r);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(message(e));
      })
      .finally(() => {
        if (!c.signal.aborted) setBusy(false);
      });
    return () => c.abort();
  }, [ticker, version]);
  async function run(values: Parameters, transfer = false) {
    const ctrl = active.current;
    if (!ctrl || ctrl.signal.aborted) return;
    setBusy(true);
    setError("");
    try {
      const fresh = await load(ticker, version, values, ctrl.signal);
      if (ctrl.signal.aborted) return;
      setResult(fresh);
      setParams(values);
      setDirty(false);
      if (transfer) {
        const calc = fresh.calculation;
        if (!calc?.trade || !fresh.price || JSON.stringify(fresh) !== JSON.stringify(result)) {
          setError("行情或研究依据发生变化，已重新计算，请核对后再带入。");
          return;
        }
        stage({
          ticker,
          price: fresh.price,
          quantity: Math.abs(calc.trade),
          side: calc.trade > 0 ? "buy" : "sell",
          note:
            "动态仓位 · " +
            fresh.date +
            " · 计划 #" +
            pos.version +
            (fresh.forecast ? " · 预测 V" + fresh.forecast.revision : "") +
            " · 目标 " +
            values.weight +
            "% / 预算 " +
            values.budget +
            "% / 压力 " +
            percent(fresh.stress) +
            " / 最低折价 " +
            values.discount +
            "% · " +
            calc.binding +
            "约束",
        });
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  if (!result)
    return (
      <section className={s.panel}>
        <h2>{stock.name} · 动态仓位</h2>
        {busy ? (
          <p>核对研究版本、持仓与行情…</p>
        ) : (
          <div role="alert">
            {error}　<button onClick={() => run(params)}>重试</button>
          </div>
        )}
      </section>
    );
  const r = result,
    f = r.forecast,
    calc = r.calculation;
  const pending = !book.capital || !pos;
  return (
    <>
      <section className={s.panel}>
        <div className={s.metrics + " " + s.quoteStrip}>
          <div>
            <h2>{stock.name}</h2>
            <small>
              {ticker}　{r.industry}
            </small>
          </div>
          <div>
            <small>{r.date ? r.date + " 报价" : "暂无有效行情"}</small>
            <strong>{money(r.price)}</strong>
          </div>
          {pos ? (
            <>
              <div>
                <small>折现上限</small>
                <strong>{money(r.anchor)}</strong>
              </div>
              <div>
                <small>安全边际</small>
                <strong className={tone(r.margin)}>{percent(r.margin)}</strong>
              </div>
              <div>
                <small>情景加权年化</small>
                <strong className={tone(r.annual)}>{percent(r.annual)}</strong>
              </div>
            </>
          ) : (
            <>
              <div>
                <small>每股收益</small>
                <strong>{stock.eps?.toFixed(3) ?? "—"}</strong>
              </div>
              <div>
                <small>{r.aligned ? "同日经营估值" : "模拟净资产"}</small>
                <strong>{money(r.aligned ?? r.nav)}</strong>
              </div>
              <div>
                <small>可用资金</small>
                <strong>{book.capital ? money(book.cash / 100) : "未开户"}</strong>
              </div>
            </>
          )}
          <div>
            <small>当前仓位</small>
            <strong>{percent(r.weight)}</strong>
          </div>
        </div>
      </section>
      <div className={s.workspace}>
        <div className={s.stack}>
          {pending && (
            <section className={s.panel}>
              <header>
                <h2>研究进度</h2>
                <small>计划按标的保存</small>
              </header>
              {[
                {
                  name: "盈利预测",
                  desc: f ? "已保存 V" + f.revision + " · " + f.date : "可选 · 对照券商预期，提取基准增速",
                  tab: 12,
                  ready: !!f,
                },
                {
                  name: "投资计划",
                  desc: pos ? "已保存 #" + pos.version : "设定三种情景、目标年化收益率与失效条件",
                  tab: 0,
                  ready: !!pos,
                },
                {
                  name: "模拟账户",
                  desc: book.capital ? "初始资金 " + money(book.capital / 100) : "设定初始资金后计算可用股数",
                  tab: 1,
                  ready: !!book.capital,
                },
              ].map((x) => (
                <div key={x.tab} className={s.step}>
                  <span data-ready={x.ready} aria-hidden="true">
                    {x.ready ? "✓" : "·"}
                  </span>
                  <div>
                    {x.name}
                    <small>{x.desc}</small>
                  </div>
                  <button onClick={() => go(x.tab)}>
                    {x.ready ? "查看" : x.tab === 1 ? "开户" : x.tab === 0 ? "建计划" : "去预测"} →
                  </button>
                </div>
              ))}
            </section>
          )}
          {calc && (
            <section className={s.panel}>
              <header>
                <h2>仓位试算</h2>
                <small>{dirty ? "参数已变动" : calc.binding + " · 限制最严"}</small>
              </header>
              {dirty ? (
                <p>请重新试算以更新股数、压力损失与资金占用。</p>
              ) : (
                <>
                  <div className={s.metrics}>
                    <div>
                      <small>当前 → 模拟股数</small>
                      <strong>
                        {r.current} → {calc.target}
                      </strong>
                    </div>
                    <div>
                      <small>模拟仓位</small>
                      <strong>{percent(calc.weight)}</strong>
                    </div>
                    <div>
                      <small>压力损失 / 预算</small>
                      <b>
                        {money(calc.loss)} / {money(calc.budget)}
                      </b>
                    </div>
                  </div>
                  <div className={s.context}>
                    <div>
                      <h3>
                        {calc.trade
                          ? (calc.trade > 0 ? "拟增持 " : "拟减持 ") + Math.abs(calc.trade) + " 股"
                          : "保持当前股数"}
                      </h3>
                      <small>模拟后现金 {money(calc.cash)} · 未扣费用</small>
                    </div>
                    {calc.trade !== 0 && (
                      <button className={s.primary} disabled={busy} onClick={() => run(params, true)}>
                        带入模拟记账 →
                      </button>
                    )}
                    {r.flags.length > 0 && <button onClick={() => go(2)}>复核逻辑 →</button>}
                  </div>
                  <small>
                    压力跌幅 {percent(r.stress)}　·　约束内最多持有 {calc.ceiling.toLocaleString("zh-CN")}{" "}
                    股　·　各项金额为持仓上限
                  </small>
                  <div className={s.caps}>
                    {calc.caps.map((c) => (
                      <div key={c.name} data-binding={c.name === calc.binding}>
                        <span>{c.name}</span>
                        <div>
                          <i
                            style={{
                              width:
                                Math.min(
                                  100,
                                  (100 * c.amount) / Math.max(...calc.caps.map((x) => x.amount), 1),
                                ) + "%",
                            }}
                          />
                        </div>
                        <b>{money(c.amount)}</b>
                      </div>
                    ))}
                  </div>
                  {calc.reasons.length > 0 && (
                    <p className={s.warn}>
                      {calc.trade < 0 ? "核对事项" : "未增持"} · {calc.reasons.join(" · ")}
                    </p>
                  )}
                  {calc.residual > 0 && (
                    <p className={s.warn}>仍超上限 {calc.residual} 股，请人工核对交易单位和持仓。</p>
                  )}
                </>
              )}
            </section>
          )}
          {!pending && !calc && <div className={s.warn}>{r.issues.join(" · ")}。本次不生成股数。</div>}
          {(pos || f) && (
            <section className={s.panel}>
              <header>
                <h2>研究依据</h2>
                <button onClick={() => go(12)}>盈利预测 →</button>
              </header>
              {f ? (
                <>
                  <div className={s.metrics}>
                    <div>
                      <small>
                        {f.year}E 预测 EPS · V{f.revision}
                      </small>
                      <strong>{f.eps.toFixed(3)}</strong>
                    </div>
                    <div>
                      <small>同年券商 EPS</small>
                      <strong>{f.consensus?.toFixed(3) ?? "—"}</strong>
                    </div>
                    <div>
                      <small>相对预期</small>
                      <strong className={tone(f.gap)}>{percent(f.gap)}</strong>
                    </div>
                  </div>
                  <div className={s.context}>
                    <small>
                      版本日期 {f.date}　财报期 {f.period}
                    </small>
                    {f.growth !== null && <button onClick={() => onBrief(f)}>引用预测到计划 →</button>}
                  </div>
                </>
              ) : (
                <p>暂无已保存的盈利预测，仍可自行建立三情景计划。</p>
              )}
              {pos && (
                <>
                  <p>{pos.plan.thesis}</p>
                  <small>
                    失效条件 · {pos.plan.invalidation}　下次复核 {pos.due}
                  </small>
                </>
              )}
              {pos && (
                <details>
                  <summary>折价与压力损失怎么算</summary>
                  <p>
                    计划折现上限 {money(r.limit)}。若存在同一报价日、非事后复算的正经营估值 {money(r.aligned)}
                    ，取两者较低值。安全边际 = 1 − 核验价 ÷ 折现上限。预期差仅供核对，不直接增减仓。
                  </p>
                  <p>
                    压力跌幅取输入下限与悲观情景折现价 {money(r.bear)}{" "}
                    相对市价的跌幅中较大值。损失预算按净资产计，除以压力跌幅得到该标的可持有金额上限。单标的试算不预支其他交易的现金，费用在模拟记账时复核。
                  </p>
                </details>
              )}
            </section>
          )}
        </div>
        <section className={s.panel}>
          <header>
            <h2>仓位参数</h2>
            <small>仅本次试算</small>
          </header>
          <form
            onChange={() => {
              setDirty(true);
              setError("");
            }}
            onSubmit={(e) => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              void run({
                weight: Number(form.get("weight")),
                budget: Number(form.get("budget")),
                stress: Number(form.get("stress")),
                discount: Number(form.get("discount")),
              });
            }}
          >
            <div className={s.paramGrid}>
              {fields.map(([k, title, min, max]) => (
                <label key={k}>
                  {title} %
                  <input
                    name={k}
                    type="number"
                    required
                    min={min}
                    max={max}
                    step="0.01"
                    disabled={busy}
                    defaultValue={initial[k]}
                  />
                </label>
              ))}
            </div>
            <small>默认值仅作演示。目标与损失预算均以模拟净资产为基数，压力损失可能低于实际亏损。</small>
            <button disabled={busy} className={s.primary}>
              {busy ? "核对中…" : "重新试算"}
            </button>
            {error && (
              <div role="alert" className={s.warn}>
                {error}
              </div>
            )}
          </form>
          {pending && !dirty && (
            <p>
              按当前压力跌幅 {percent(r.stress)}，仅考虑损失预算时，仓位上限为{" "}
              {percent(Math.min(1, params.budget / 100 / r.stress))}。完成计划与开户后再核验其余约束。
            </p>
          )}
          <div className={s.limitList}>
            <div>
              <span>单只上限</span>
              <b>{book.policy.single}%</b>
            </div>
            <div>
              <span>行业上限</span>
              <b>{book.policy.sector}%</b>
            </div>
            <div>
              <span>现金底线</span>
              <b>{book.policy.reserve}%</b>
            </div>
          </div>
          <button onClick={() => go(8)}>组合约束与优化 →</button>
        </section>
      </div>
    </>
  );
}
