"use client";
import { Switch, ReturnCurve, AllocationGraph, industryValues } from "./visual";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { project, markBook, reviewFlags, type Book, type Plan, type Stock } from "@/lib/investment";
import { quickPlan, type CockpitData, type Mode } from "@/lib/investment-cockpit";
import type { Screen, Task } from "@/lib/investment-monitor";
import s from "./desk.module.css";
import c from "./cockpit.module.css";

type Go = (n: number, t?: string, note?: string) => void;
const fmt = (n: number, d = 2) =>
  n.toLocaleString("zh-CN", { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (n: number) => "¥" + fmt(n);
const pct = (x: number) => fmt(100 * x, 1) + "%";
const color = (n: number) => (n > 0 ? s.up : n < 0 ? s.down : "");
const presets = [
  ["model", "经营模型"],
  ["street", "券商预期"],
  ["stress", "偏弱情景"],
] as const;
export function Drawer({
  title,
  close,
  children,
  locked = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  locked?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-label={title}
      ref={ref}
      className={c.drawer}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) close();
      }}
      onClick={(e) => {
        if (
          e.target === e.currentTarget &&
          !locked &&
          e.clientX < e.currentTarget.getBoundingClientRect().left
        )
          close();
      }}
    >
      <div className={s.panel}>
        <header>
          <h2>{title}</h2>
          <button disabled={locked} aria-label="关闭抽屉" onClick={close}>
            关闭 ×
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
export function useAutoData(stock: Stock, version: number, enabled = true) {
  const [answer, set] = useState<CockpitData>();
  const [reload, retry] = useState(0);
  const t = stock.ticker;
  useEffect(() => {
    if (!enabled) return;
    const ctrl = new AbortController();
    async function run() {
      try {
        const res = await fetch("/api/investment/cockpit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(25000)]),
          body: JSON.stringify({ ticker: t, version }),
        });
        const value = await res.json();
        if (!ctrl.signal.aborted)
          set(res.ok ? value : { facts: null, reason: value.error || "暂时无法读取", warnings: [] });
      } catch {
        if (!ctrl.signal.aborted)
          set({ facts: null, reason: "请求暂时未完成，可以重试或手动填写。", warnings: [] });
      }
    }
    void run();
    return () => ctrl.abort();
  }, [t, version, reload, enabled]);
  return {
    answer,
    refresh: () => {
      set(undefined);
      retry((n) => n + 1);
    },
  };
}
type Props = {
  book: Book;
  companies: Stock[];
  stock?: Stock;
  marks: Record<string, number | undefined>;
  today: string;
  version: number;
  go: Go;
  edit: (plan: Plan) => void;
  save: (p: Plan) => Promise<boolean>;
  busy: boolean;
  error: string;
  failed: boolean;
};
function Quick({
  stock,
  book,
  version,
  today,
  go,
  edit,
  save,
  busy,
  error,
  marks,
  quoteDate,
}: { stock: Stock; quoteDate?: string } & Props) {
  const existing = book.positions[stock.ticker];
  const { answer, refresh } = useAutoData(stock, version);
  const [mode, choose] = useState<Mode | "saved">(existing ? "saved" : "model");
  const [chart, setChart] = useState(0);
  const [review, open] = useState<Plan>();
  const [hurdle, setHurdle] = useState<number>();
  const f = answer?.facts;
  const generated = f && mode !== "saved" ? quickPlan(stock, f, today, mode) : null;
  const selected = mode === "saved" ? existing?.plan : generated;
  const current =
    quoteDate &&
    marks[stock.ticker] &&
    quoteDate <= today &&
    Date.parse(today) - Date.parse(quoteDate) <= 864000000 &&
    (!f || quoteDate >= f.date);
  const price = current ? marks[stock.ticker] : f?.price;
  const priceDate = current ? quoteDate : f?.date;
  const plan =
    selected && price
      ? {
          ...selected,
          forecast: {
            ...selected.forecast,
            price: +price.toFixed(2),
            hurdle: mode === "saved" ? selected.forecast.hurdle : (hurdle ?? selected.forecast.hurdle),
          },
        }
      : null;
  const model = plan ? project(plan.forecast) : null;
  const options = presets.map(([key, title]) => ({
    key,
    title,
    available: !!f && !!quickPlan(stock, f, today, key),
  }));
  const gap = f && f.street !== null && f.street > 0 ? f.eps / f.street - 1 : null;
  return (
    <section className={s.panel}>
      <header>
        <div>
          <h2>{stock.name} · 情景试算</h2>
          <small>
            {stock.ticker}　{mode === "saved" ? "已保存计划 #" + existing.version : "未保存 · 模拟研究"}
          </small>
        </div>
        <div className={s.selection}>
          {existing && (
            <button className={s.member} aria-pressed={mode === "saved"} onClick={() => choose("saved")}>
              我的计划
            </button>
          )}
          {options.map((x) => (
            <button
              key={x.key}
              className={s.member}
              disabled={!x.available}
              aria-pressed={mode === x.key}
              onClick={() => choose(x.key)}
            >
              {x.title}
            </button>
          ))}
        </div>
      </header>
      {model && plan && price ? (
        <>
          <div className={c.summary}>
            <div>
              <small>参考价 · {priceDate}</small>
              <strong>{money(price)}</strong>
            </div>
            <div>
              <small>按年回报 {plan.forecast.hurdle}% 折算的上限</small>
              <strong>{money(model.limit)}</strong>
            </div>
            <div>
              <small>{plan.forecast.years} 年模拟年化回报</small>
              <strong className={color(model.annualized)}>{pct(model.annualized)}</strong>
            </div>
          </div>
          {mode !== "saved" && (
            <div className={c.slider}>
              <label htmlFor="annual-return">希望每年回报</label>
              <input
                type="range"
                id="annual-return"
                min={0}
                max={Math.max(30, selected?.forecast.hurdle ?? 0)}
                step="0.5"
                value={plan.forecast.hurdle}
                onChange={(e) => setHurdle(+e.target.value)}
              />
              <b>{plan.forecast.hurdle}%</b>
              <button onClick={() => setHurdle(undefined)} disabled={hurdle === undefined}>
                还原
              </button>
            </div>
          )}
          <Switch names={["情景对比", "回报曲线"]} active={chart} set={setChart} label="试算视图" />
          {chart === 1 ? (
            <ReturnCurve forecast={plan.forecast} maxRate={selected?.forecast.hurdle ?? 30} />
          ) : (
            <div className={c.chart} role="img" aria-label="三种情景折现价格与现价比较">
              {model.cases.map((x, i) => {
                const max = Math.max(price, ...model.cases.map((x) => x.limit));
                return (
                  <div key={i}>
                    <span>{x.label}</span>
                    <div>
                      <i style={{ width: pct(x.limit / max) }} />
                      <em style={{ left: pct(price / max) }} />
                    </div>
                    <b>{money(x.limit)}</b>
                  </div>
                );
              })}
              <small>竖线代表现价。横条越长，达到回报要求时能接受的价格越高。</small>
            </div>
          )}
          <div className={c.verdict}>
            {Math.abs(price - model.limit) < 0.005
              ? "按这组假设，现价与价格上限接近。"
              : "按这组假设，现价比价格上限" +
                (price > model.limit ? "高 " : "低 ") +
                money(Math.abs(price - model.limit)) +
                "。"}
            悲观情景下，模拟年化回报为 {pct(model.cases[0].cagr)}。
          </div>
          <div className={s.context}>
            {existing ? (
              <button className={s.primary} onClick={() => go(13)}>
                查看已存计划仓位 →
              </button>
            ) : (
              <button className={s.primary} onClick={() => open(plan)}>
                查看并保存计划 →
              </button>
            )}
            <button onClick={() => (mode === "saved" ? go(0) : edit(plan))}>调整假设</button>
            <button onClick={() => go(12)}>查看盈利预测</button>
          </div>
          <details>
            <summary>怎么算的 · 查看假设与依据</summary>
            <p>{plan.source}</p>
            <p>
              起算每股收益 {fmt(plan.forecast.eps, 3)} 元，持有 {plan.forecast.years} 年，要求年化回报{" "}
              {plan.forecast.hurdle}%。将各情景的含息终值按权重加总，再按回报要求折现。
            </p>
            <div className={s.wrap}>
              <table>
                <thead>
                  <tr>
                    <th>情景</th>
                    <th>盈利年增速</th>
                    <th>退出市盈率</th>
                    <th>累计股息</th>
                    <th>权重</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.forecast.cases.map((x, i) => (
                    <tr key={i}>
                      <td>{model.cases[i].label}</td>
                      <td>{fmt(x.growth)}%</td>
                      <td>{fmt(x.pe)} 倍</td>
                      <td>{money(x.dividend)}</td>
                      <td>{x.weight}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {mode !== "saved" && (
              <p>
                取首年和第三年每股收益推算两年复合增速，悲观与乐观情景分别调整 5 个百分点、退出倍数上下浮动
                20%。偏弱情景提高悲观权重。情景范围与权重为示例，可自行修改。
              </p>
            )}
          </details>
          {mode !== "saved" && f && (
            <small>
              {mode === "street" ? "按券商每股收益预测" : f.basis} · {f.source} {fmt(f.pe)} 倍 · 仅供试算
              {existing ? "，不会替换已有计划" : ""}
            </small>
          )}
        </>
      ) : !answer ? (
        <p role="status">正在核对财报、预测与行情…</p>
      ) : (
        <div className={s.line}>
          <p>{answer.reason ?? "当前每股收益不足以支持两年复合增长试算，请检查盈利或选择其他可用情景。"}</p>
          <button onClick={refresh}>重新核对</button>
          <button onClick={() => go(0)}>手动填写计划 →</button>
        </div>
      )}
      {answer?.reason && model && <p>{answer.reason} 当前沿用已保存的计划。</p>}
      {f && (
        <p>
          {f.year} 年模型每股收益 {fmt(f.eps, 3)} 元
          {f.street === null ? "，暂无同年券商预期" : "，券商预期 " + fmt(f.street, 3) + " 元"}
          {gap === null
            ? ""
            : Math.abs(gap) < 0.0005
              ? "，两者基本持平。"
              : "，模型比预期" + (gap > 0 ? "高 " : "低 ") + pct(Math.abs(gap)) + "。"}
          {answer?.warnings
            .filter((x) => x.includes("缺口") || x.includes("税率异常") || x.includes("合并口径"))
            .join(" ")}
        </p>
      )}
      {review && (
        <Drawer title="确认研究计划" locked={busy} close={() => open(undefined)}>
          <h2>
            {stock.name} · {review.forecast.years} 年情景
          </h2>
          <p>{review.source}</p>
          <p>
            参考价 {money(review.forecast.price)}　要求年回报 {review.forecast.hurdle}%　折算上限{" "}
            {money(project(review.forecast).limit)}
          </p>
          <p>下列内容已预填，可直接修改。保存会登记一版研究并进入仓位试算，不会生成交易。</p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              const edited: Plan = {
                ...review,
                thesis: String(fd.get("thesis")),
                catalyst: String(fd.get("catalyst")),
                invalidation: String(fd.get("invalidation")),
                reviewDate: String(fd.get("reviewDate")),
              };
              if ((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "edit") edit(edited);
              else void save(edited);
            }}
          >
            {(["thesis", "catalyst", "invalidation"] as const).map((k, i) => (
              <label key={k}>
                {["跟踪逻辑", "下次关注", "重新评估条件"][i]}
                <textarea name={k} required maxLength={1000} defaultValue={review[k]} />
              </label>
            ))}
            <label>
              复核日期
              <input type="date" name="reviewDate" min={today} required defaultValue={review.reviewDate} />
            </label>
            {error && (
              <p role="alert" className={s.warn}>
                {error}
              </p>
            )}
            <button className={s.primary} disabled={busy}>
              确认保存并试算仓位
            </button>
            <button type="submit" value="edit" disabled={busy}>
              返回修改假设
            </button>
          </form>
        </Drawer>
      )}
    </section>
  );
}
export function Cockpit(props: Props & { quoteDate?: string }) {
  const { book, marks, companies, stock, go, today, failed } = props;
  const { rows, nav, estimated, change } = markBook(book, marks);
  const [tasks, set] = useState<Task[] | null>();
  const [scanDate, date] = useState("");
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/investment/monitor", {
      cache: "no-store",
      signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
    })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data: Screen = await r.json();
        if (!ctrl.signal.aborted) {
          date(data.state.days[0]?.date ?? "");
          set(
            data.state.tasks
              .filter((t) => !t.done && !t.resolved)
              .sort(
                (a, b) =>
                  Number(b.priority === "优先") - Number(a.priority === "优先") ||
                  b.date.localeCompare(a.date),
              ),
          );
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) set(null);
      });
    return () => ctrl.abort();
  }, []);
  const due = rows
    .map((p) => ({
      p,
      flags: reviewFlags(
        p,
        companies.find((x) => x.ticker === p.ticker),
        today,
      ),
    }))
    .filter((x) => x.flags.length);
  const parts = industryValues(rows, companies);
  const largest = parts[0];
  const active = !!book.capital;
  const cash = nav > 0 ? book.cash / nav : 0;
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>投资驾驶舱</h2>
          <div className={s.selection}>
            <button onClick={() => go(1)}>{active ? "查看模拟组合" : "开立模拟账户"} →</button>
            <button onClick={() => go(5)}>组合绩效 →</button>
          </div>
        </header>
        <div className={s.metrics + " " + c.balance}>
          <div>
            <small>模拟总资产</small>
            <strong>{active ? money(nav / 100) : "未开户"}</strong>
          </div>
          <div>
            <small>累计盈亏</small>
            <strong className={color(nav - book.capital)}>
              {active ? money((nav - book.capital) / 100) : "—"}
            </strong>
          </div>
          <div>
            <small>累计收益率</small>
            <strong className={color(change ?? 0)}>{change === null ? "—" : pct(change)}</strong>
          </div>
          <div>
            <small>现金占比</small>
            <strong>{active && nav ? pct(cash) : "—"}</strong>
          </div>
          {largest && nav > 0 && (
            <div>
              <small>最大行业占比 · {largest[0]}</small>
              <strong>{pct(largest[1] / nav)}</strong>
            </div>
          )}
        </div>
        {(failed || estimated) && (
          <p className={s.warn}>部分行情暂不可用，缺价持仓按最近一次模拟成交价暂估。</p>
        )}
      </section>
      <div className={s.workspace}>
        <div className={s.stack}>
          {stock ? (
            <Quick {...props} stock={stock} key={stock.ticker} />
          ) : (
            <section className={s.panel}>
              <h2>开始一份研究</h2>
              <Link href="/valuation/new">添加标的 →</Link>
            </section>
          )}
          {parts.length > 0 && (
            <section className={s.panel}>
              <header>
                <h2>行业风险</h2>
                <button onClick={() => go(6)}>风险分析 →</button>
              </header>
              <AllocationGraph
                cash={book.cash}
                policy={book.policy}
                sectors={parts}
                holdings={rows
                  .filter((p) => p.shares > 0)
                  .map((p) => [p.snapshot.name + " · " + p.ticker, p.market])}
              />
            </section>
          )}
        </div>
        <div className={s.stack}>
          <section className={s.panel}>
            <header>
              <h2>待处理</h2>
              <button onClick={() => go(11)}>监控简报 →</button>
            </header>
            {due.slice(0, 2).map((x) => (
              <button key={x.p.ticker} className={c.task} onClick={() => go(2, x.p.ticker)}>
                {x.p.snapshot.name} · 复核投资逻辑<small>{x.flags.join(" · ")}</small>
              </button>
            ))}
            {tasks === undefined ? (
              <p>读取监控…</p>
            ) : tasks === null ? (
              <p>监控暂不可用，稍后请刷新。</p>
            ) : (
              <>
                {!tasks.length && !due.length && <p>暂无待处理事项。</p>}
                {tasks.slice(0, 4).map((t) => (
                  <button key={t.id} className={c.task} onClick={() => go(11, t.ticker, t.id)}>
                    <small>
                      {companies.find((x) => x.ticker === t.ticker)?.name ?? t.ticker} · {t.priority} ·{" "}
                      {t.kind}
                    </small>
                    {t.title}
                  </button>
                ))}
                <small>
                  {scanDate ? "最近扫描 " + scanDate : "尚未扫描"}　共 {tasks.length} 条监控待办
                </small>
              </>
            )}
          </section>
          <section className={s.panel}>
            <header>
              <h2>我的标的</h2>
              <Link href="/valuation/new">新增估值 →</Link>
            </header>
            <div className={c.symbols}>
              {companies.map((x) => (
                <button
                  key={x.ticker}
                  aria-pressed={x.ticker === stock?.ticker}
                  onClick={() => go(14, x.ticker)}
                >
                  <span>
                    {x.name}
                    <small>{x.ticker}</small>
                  </span>
                  <small>
                    {book.positions[x.ticker]?.shares
                      ? "持仓中"
                      : book.positions[x.ticker]
                        ? "已建计划"
                        : "查看试算"}{" "}
                    →
                  </small>
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
