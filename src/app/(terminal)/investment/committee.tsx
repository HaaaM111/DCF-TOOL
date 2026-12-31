"use client";
import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import type { Stock } from "@/lib/investment";
import { factorNames, roleKeys, type Meeting } from "@/lib/investment-committee";
import { reviewMinutes, type Minute, type CommitteeResponse } from "@/lib/investment-minutes";
import s from "./desk.module.css";
const num = (v?: number | null, suffix = "") =>
  v == null
    ? "—"
    : v.toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + suffix;
const rate = (v?: number | null) => num(v, "%");
const color = (v?: number | null) => (!v ? "" : v > 0 ? s.up : s.down);
const stamp = (v: string) =>
  new Date(v).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
const roles = { industry: "行业研究", company: "公司研究", bull: "多方验证", bear: "空方质询" };
function Points({ items, empty }: { items: string[]; empty: string }) {
  return items.length ? (
    <>
      {items.map((x, i) => (
        <p key={i}>{x}</p>
      ))}
    </>
  ) : (
    <small>{empty}</small>
  );
}
function Dossier({ m }: { m: Meeting }) {
  const { data: d, relative: r, valuation: v } = m;
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>行业与公司</h2>
          <small>{m.industry}</small>
        </header>
        <p>{m.business || "主营资料暂缺，请核对业务范围。"}</p>
        {m.facts.filing ? (
          <>
            <p>
              {m.facts.filing}　{m.facts.change}
            </p>
            <small>
              首次披露 {d.own?.notice} · 版本可用 {d.own?.available} · 年初至报告期末累计
            </small>
          </>
        ) : (
          <p className={s.warn}>暂未取得可用财报，未使用估算值补齐。</p>
        )}
        {!d.usable && d.own && (
          <p className={s.warn}>
            {d.stale ? "同步失败，沿用上次财报" : "报告期末距今超过半年"}，因子仅作历史参考。
          </p>
        )}
        {m.facts.notice && <p>近期公告 · {m.facts.notice}</p>}
        <div className={s.wrap}>
          <table>
            <thead>
              <tr>
                <th>同季指标</th>
                <th>标的</th>
                <th>同行中位数</th>
                <th>差值 / 百分点</th>
                <th>有效同行</th>
              </tr>
            </thead>
            <tbody>
              {d.factors.map((x) => (
                <tr key={x.key}>
                  <td>{factorNames[x.key]}</td>
                  <td>{rate(x.value)}</td>
                  <td>{rate(x.center)}</td>
                  <td className={color(x.delta)}>{num(x.delta)}</td>
                  <td>{x.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <details>
          <summary>同行样本与入选理由 · {d.peerRows.length} 家</summary>
          <small>仅比较同一报告期，剔除标的自身和同步失败的同行。每项至少三家有效样本才展示中位数。</small>
          <div className={s.wrap}>
            <table>
              <thead>
                <tr>
                  <th>公司</th>
                  <th>匹配依据</th>
                  <th>版本可用</th>
                  <th>营收同比</th>
                  <th>加权 ROE</th>
                  <th>毛利率</th>
                </tr>
              </thead>
              <tbody>
                {d.peerRows.map((x) => (
                  <tr key={x.ticker}>
                    <td>
                      {x.name} <small>{x.ticker}</small>
                    </td>
                    <td>{x.reason}</td>
                    <td>{x.available ?? "缺同季数据"}</td>
                    <td>{rate(x.growth)}</td>
                    <td>{rate(x.roe)}</td>
                    <td>{rate(x.margin)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </section>
      <section className={s.panel}>
        <header>
          <h2>估值交叉核对</h2>
          <Link href={"/company/" + m.ticker + "/comparables"}>可比公司 →</Link>
        </header>
        {v && (
          <p>
            {v.asOf} · {v.kind === "operating" ? "经营模型" : "股东回报模型"} {num(v.value, " 元")}　折现率{" "}
            {rate(v.rate * 100)}　终值占比 {rate(v.terminal == null ? null : v.terminal * 100)}　同日差异{" "}
            {rate(v.gap)}
          </p>
        )}
        <p>{m.valuationNote}</p>
        {r ? (
          <>
            <p>
              {m.facts.relative} · 年报 {r.period}
            </p>
            <div className={s.wrap}>
              <table>
                <thead>
                  <tr>
                    <th>估值倍数</th>
                    <th>标的</th>
                    <th>同行中位数</th>
                    <th>有效同行</th>
                  </tr>
                </thead>
                <tbody>
                  {r.methods.map((x) => (
                    <tr key={x.name}>
                      <td>{x.name}</td>
                      <td>{num(x.current, "×")}</td>
                      <td>{num(x.median, "×")}</td>
                      <td>{x.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <small>同行折算值采用各有效估值法的中位数。行情日期或价格不一致时仅作参考。</small>
          </>
        ) : (
          <small>暂无有效的同口径年报倍数，可点击「更新同行与财报」重新获取。</small>
        )}
      </section>
    </>
  );
}
function Verdict({
  m,
  cur,
  go,
  ticker,
}: {
  m: Meeting;
  cur: Minute;
  go: (n: number, t: string) => void;
  ticker: string;
}) {
  return (
    <div className={s.verdict}>
      <section className={s.panel}>
        <header>
          <h2>研究观点</h2>
        </header>
        <h3>{m.industry || "行业待核对"}</h3>
        <p>{cur.thesis || "尚未保存个人计划，可先查看多空证据。"}</p>
        <div>
          <h3>支持条件</h3>
          <Points items={m.support.slice(0, 3)} empty="暂无已核实的支持条件" />
        </div>
        <button onClick={() => go(12, ticker)}>查看盈利预测 →</button>
      </section>
      <section className={s.panel}>
        <header>
          <h2>多空质询</h2>
          <small>{cur.debate ? "AI 提问" : "规则核对"}</small>
        </header>
        {cur.debate ? (
          roleKeys.map((k) => (
            <div key={k}>
              <h3>{roles[k]}</h3>
              <p>{cur.debate![k].question}</p>
            </div>
          ))
        ) : (
          <>
            <div>
              <h3>反方证据与限制</h3>
              <Points items={m.challenge.slice(0, 3)} empty="暂无反方证据，仍需核对风险" />
            </div>
            <div>
              <h3>待验证事项</h3>
              <Points items={m.focus.slice(0, 3)} empty="可发起 AI 质询以补充问题" />
            </div>
          </>
        )}
      </section>
      <section className={s.panel}>
        <header>
          <h2>预检结论</h2>
        </header>
        <h3>{m.state}</h3>
        <Points items={m.blockers} empty="已满足本次研究预检条件" />
        <div>
          <h3>最小买入量 · {m.quantity} 股</h3>
          <Points items={m.risks} empty={m.audit ? "通过模拟仓位核验" : "暂无有效报价"} />
        </div>
        <button onClick={() => go(m.plan ? 13 : 14, ticker)}>
          {m.plan ? "核对动态仓位" : "查看情景试算"} →
        </button>
      </section>
    </div>
  );
}
function Discussion({ record: r }: { record: Minute }) {
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>多空证据</h2>
          <small>{stamp(r.at)} · 规则计算</small>
        </header>
        <div className={s.arguments}>
          <div>
            <h3 className={s.up}>支持条件</h3>
            <Points items={r.support} empty="暂无可核验的支持条件" />
          </div>
          <div>
            <h3 className={s.down}>反方证据与限制</h3>
            <Points items={r.challenge} empty="现有指标未发现反方证据，仍需复核行业与经营风险" />
          </div>
        </div>
        {r.focus.length > 0 && (
          <div className={s.line}>
            <h3>下次复核重点</h3>
            <Points items={r.focus} empty="" />
          </div>
        )}
        {r.thesis && (
          <>
            <p>原逻辑 · {r.thesis}</p>
            <p>催化事件 · {r.catalyst}</p>
            <p>失效条件 · {r.invalidation}</p>
          </>
        )}
      </section>
      {r.debate && (
        <section className={s.panel}>
          <header>
            <h2>AI 研究质询</h2>
            <small>以下问题为待验证假设</small>
          </header>
          <div className={s.arguments}>
            {roleKeys.map((key) => {
              const item = r.debate![key];
              return (
                <div key={key}>
                  <h3>{roles[key]}</h3>
                  <div>{item.question}</div>
                  <small>依据 · {r.facts[item.ref]}</small>
                </div>
              );
            })}
          </div>
        </section>
      )}
    </>
  );
}
function Review({ current, history }: { current: Minute; history: Minute[] }) {
  const [index, setIndex] = useState(0);
  const old = history[index];
  const diff = old ? reviewMinutes(current, old) : null;
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>模拟持仓复盘</h2>
          <small>{current.shares} 股 · 金额单位为元</small>
        </header>
        {old && (
          <label>
            对比纪要
            <select value={index} onChange={(e) => setIndex(Number(e.target.value))}>
              {history.map((x, i) => (
                <option value={i} key={i}>
                  {stamp(x.at)} · {x.state} · {x.debate ? "AI" : "规则"}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className={s.wrap}>
          <table>
            <thead>
              <tr>
                <th>盈亏分解</th>
                <th>归档时</th>
                <th>当前累计</th>
                <th>期间变化</th>
              </tr>
            </thead>
            <tbody>
              {(["realized", "floating", "dividends", "total"] as const).map((key, i) => (
                <tr key={key}>
                  <td>{["已实现", "未实现", "现金分红", "累计盈亏"][i]}</td>
                  <td>{num(old?.[key])}</td>
                  <td>{num(current[key])}</td>
                  <td className={color(diff?.[key])}>{num(diff?.[key])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <small>
          按模拟流水和最新有效报价计算，已实现和持仓成本已含登记费用。缺少持仓报价时浮盈与合计留空。
        </small>
        {diff ? (
          <>
            <h3>较所选纪要的变化</h3>
            <Points items={diff.changes} empty="计划、财报、公告和持仓等跟踪项暂无变化。" />
          </>
        ) : (
          <p>暂无更早的纪要。归档后，下次进入会自动对照财报、估值、研究逻辑和持仓变化。</p>
        )}
      </section>
      {old && (
        <>
          <section className={s.panel}>
            <header>
              <h2>历史纪要 · {old.state}</h2>
              <small>
                {stamp(old.at)} · 账本版本 {old.version}
              </small>
            </header>
            <p>
              报价 {num(old.price, " 元")} · {old.priceDate ?? "—"}　报告期 {old.period ?? "—"}
            </p>
            <Points items={old.blockers} empty="当时未触发预检限制" />
            <Points items={Object.values(old.facts)} empty="无历史证据" />
          </section>
          <Discussion record={old} />
        </>
      )}
    </>
  );
}
type Action = "brief" | "refresh" | "record" | "debate";
const loading = {
  brief: "正在读取研究资料…",
  refresh: "正在更新同行与财报…",
  record: "正在归档…",
  debate: "正在核对多空证据…",
};
async function query(
  ticker: string,
  version: number,
  action: Action,
  signal: AbortSignal,
): Promise<CommitteeResponse> {
  const r = await fetch("/api/investment/committee", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.any([signal, AbortSignal.timeout(action === "debate" ? 52000 : 38000)]),
    body: JSON.stringify({ ticker, version, action }),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error ?? "研究请求失败");
  return data;
}
export function CommitteePanel({
  stock,
  version,
  go,
}: {
  stock: Stock;
  version: number;
  go: (n: number, t: string, note?: string) => void;
}) {
  const [tab, show] = useState(3);
  const [result, set] = useState<CommitteeResponse>();
  const [pending, busy] = useState<Action | null>("brief");
  const [error, fail] = useState("");
  const request = useRef<AbortController | null>(null);
  const ticker = stock.ticker;
  useEffect(() => {
    const ctrl = new AbortController();
    request.current = ctrl;
    query(ticker, version, "brief", ctrl.signal)
      .then((data) => {
        if (!ctrl.signal.aborted) set(data);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) fail(e.name === "Error" ? e.message : "资料暂不可用，请重试");
      })
      .finally(() => {
        if (!ctrl.signal.aborted) busy(null);
      });
    return () => request.current?.abort();
  }, [ticker, version]);
  async function run(action: Action) {
    if (pending) return;
    const ctrl = new AbortController();
    request.current = ctrl;
    busy(action);
    fail("");
    try {
      const data = await query(ticker, version, action, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if (data.error) fail(data.error);
      set(data);
      show(action === "refresh" ? 0 : 3);
    } catch (e) {
      if (!ctrl.signal.aborted)
        fail(e instanceof Error && e.name === "Error" ? e.message : "请求中断，请刷新确认归档状态。");
    } finally {
      if (!ctrl.signal.aborted) busy(null);
    }
  }
  const m = result?.meeting;
  const cur = result?.current;
  const prev = result?.history[0];
  const deltas = prev && cur ? reviewMinutes(cur, prev).changes : [];
  const note =
    m && cur
      ? [
          "投委会草稿 · " + stamp(cur.at) + " · " + m.state,
          ...m.support.slice(0, 2),
          ...m.challenge.slice(0, 2),
          ...m.focus.slice(0, 2),
          ...deltas.slice(0, 2),
          ...(cur.debate ? [cur.debate.bull.question, cur.debate.bear.question] : []),
        ]
          .join("\n")
          .slice(0, 950)
      : "";
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>{stock.name} · AI 投委会</h2>
          <div className={s.selection}>
            <button disabled={!!pending} onClick={() => run("refresh")}>
              更新同行与财报
            </button>
            <button disabled={!!pending || !m} onClick={() => run("record")}>
              归档规则纪要
            </button>
            <button className={s.member} disabled={!!pending || !m?.data.own} onClick={() => run("debate")}>
              AI 质询并归档
            </button>
          </div>
        </header>
        {pending && <p role="status">{loading[pending]}</p>}
        {error && (
          <p role="alert" className={s.warn}>
            {error}
          </p>
        )}
        {m && result && cur && (
          <>
            <div className={s.stats}>
              {[
                ["预检结论", m.state],
                ["最近报价 / 元", num(m.q?.price)],
                ["同行折算 / 元", num(m.relative?.price)],
                ["门槛对应价格 / 元", num(m.plan?.limit)],
                ["同业占优指标", m.data.matched ? m.data.above + " / " + m.data.matched : "—"],
              ].map(([key, v]) => (
                <div key={key}>
                  <small>{key}</small>
                  <strong>{v}</strong>
                </div>
              ))}
            </div>
            <small>
              报价日 {m.q?.date ?? "—"} · 同行估值日 {m.relative?.date ?? "—"} ·
              门槛对应价格按加权终值与收益门槛折现。预检仅供模拟研究，不会下单。
            </small>
            {result.saved && !error && (
              <p role="status" className={s.up}>
                已归档 · {stamp(cur.at)} · {cur.debate ? "AI 质询" : "规则纪要"}
              </p>
            )}
            {deltas.length > 0 && (
              <p className={s.warn}>
                较上次归档 · {deltas.slice(0, 3).join(" / ")}{" "}
                <button onClick={() => show(2)}>查看复盘</button>
              </p>
            )}
            <details>
              <summary>查看核验明细与交易限制</summary>
              <div className={s.arguments}>
                <div>
                  <h3>研究条件</h3>
                  <Points items={m.blockers} empty="已满足本次研究预检条件" />
                  {m.plan && (
                    <small>
                      计划第 {m.plan.version} 版 · {m.plan.status} · {m.plan.due} 复核
                    </small>
                  )}
                  {m.plan?.checks.map((x) => (
                    <small key={x.metric}>
                      {x.label} · {x.status}
                    </small>
                  ))}
                </div>
                <div>
                  <h3>仓位预检 · {m.quantity} 股</h3>
                  <Points items={m.risks} empty={m.audit ? "最小买入量符合当前仓位限制" : "暂无可用报价"} />
                  {m.audit && (
                    <small>
                      预演后单股 {rate(m.audit.single * 100)} / 行业 {rate(m.audit.sector * 100)} / 现金{" "}
                      {rate(m.audit.cash * 100)}
                    </small>
                  )}
                  <small>按最小买入量、零手续费试算。实际模拟提交时会重新校验。</small>
                </div>
              </div>
            </details>
            <div className={s.selection}>
              <button disabled={!!pending} onClick={() => go(m.plan ? 2 : 0, ticker, note)}>
                {m.plan ? "带入复核草稿" : "带入研究草稿"} →
              </button>
              <button onClick={() => go(9, ticker)}>检验因子 →</button>
              <button onClick={() => go(1, ticker)}>模拟组合 →</button>
            </div>
            <small>
              AI
              仅读取行业、财报、公告和估值摘要，不发送账户流水或计划原文。归档会重新核对资料，草稿需人工确认。
            </small>
          </>
        )}
      </section>
      {m && cur && result && (
        <>
          <div className={s.selection}>
            {[3, 0, 1, 2].map((i) => (
              <button key={i} className={s.member} aria-pressed={tab === i} onClick={() => show(i)}>
                {["行业与公司", "质询详情", "投后复盘", "决策摘要"][i]}
              </button>
            ))}
          </div>
          {tab === 3 ? (
            <Verdict m={m} cur={cur} go={go} ticker={ticker} />
          ) : tab === 0 ? (
            <Dossier m={m} />
          ) : tab === 1 ? (
            <Discussion record={cur} />
          ) : (
            <Review key={cur.at} current={cur} history={result.history} />
          )}
        </>
      )}
    </>
  );
}
