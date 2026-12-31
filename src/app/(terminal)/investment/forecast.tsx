"use client";
import { ForecastGraph } from "./visual";
import { useEffect, useState, type FormEvent } from "react";
import type { Stock } from "@/lib/investment";
import type { ForecastScreen as Screen } from "@/lib/investment-forecast-service";
import type { Drivers, Projection } from "@/lib/investment-forecast";
import s from "./desk.module.css";

const num = (v: number | null | undefined, d = 2) =>
  v == null ? "—" : v.toLocaleString("zh-CN", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (v: number | null) => (v == null ? "—" : num(v) + "%");
const color = (x: number | null) => (x == null || x === 0 ? "" : x > 0 ? s.up : s.down);
const stamp = (x: string) =>
  new Date(x).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
const tabs = ["业务驱动", "三表预测", "预期差", "预测复盘", "预测总览"];
const fields = [
  ["burden", "综合费用率 %", -100, 200],
  ["tax", "所得税率 %", 0, 100],
  ["capex", "资本开支 / 收入 %", 0, 300],
  ["interest", "借款利率 %", 0, 100],
  ["payout", "分红率 %", 0, 100],
  ["shares", "预测股本 · 亿股", 0.0001, 1000000],
  ["hurdle", "要求年化价差 %", 0, 100],
  ["exitPE", "期末市盈率 · 倍", 0.01, 500],
] as const;
const axes = [
  ["volume", "销量"],
  ["price", "单价"],
  ["unitCost", "单位成本"],
] as const;

async function request(
  ticker: string,
  action: string,
  body: object = {},
  signal?: AbortSignal,
): Promise<Screen> {
  const res = await fetch("/api/investment/forecast", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticker, action, ...body }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(25000)]) : AbortSignal.timeout(25000),
  });
  const result = await res.json();
  if (!res.ok) throw Error(result.error || "读取失败");
  return result;
}
const message = (e: unknown) =>
  e instanceof Error && e.name === "Error" ? e.message : "请求未确认，请更新数据后核对版本。";

const sheets: [string, [keyof Omit<Projection[number], "pieces">, string][]][] = [
  [
    "利润表",
    [
      ["revenue", "营业收入"],
      ["cost", "营业成本"],
      ["burden", "综合净费用"],
      ["ebit", "息税前利润"],
      ["interest", "利息"],
      ["pretax", "税前利润"],
      ["tax", "所得税"],
      ["adjustment", "已披露业绩与季节性调整（税后）"],
      ["net", "净利润"],
      ["minority", "少数股东损益"],
      ["parent", "归母净利润"],
      ["eps", "模型 EPS · 元"],
    ],
  ],
  [
    "资产负债表",
    [
      ["cash", "货币资金"],
      ["ar", "应收款项"],
      ["inventory", "存货"],
      ["otherAssets", "其余资产"],
      ["assets", "资产合计"],
      ["ap", "应付款项"],
      ["debt", "有息负债"],
      ["otherLiabilities", "其余负债"],
      ["liabilities", "负债合计"],
      ["equity", "权益合计"],
      ["balance", "资产 − 负债 − 权益"],
    ],
  ],
  [
    "现金流量表",
    [
      ["openingCash", "期初资金"],
      ["net", "净利润"],
      ["da", "折旧摊销"],
      ["delta", "营运资金增加"],
      ["cfo", "经营净流量"],
      ["cfi", "投资净流量（资本开支）"],
      ["borrow", "需新增借款"],
      ["dividends", "现金分红"],
      ["cff", "筹资净流量"],
      ["cash", "期末资金"],
    ],
  ],
];
function Overview({
  data,
  edit,
  save,
  busy,
}: {
  data: Screen;
  edit: () => void;
  save: () => void;
  busy: boolean;
}) {
  const { projection, base } = data;
  const metrics = [
    ["营业收入", base.revenue, ...projection.map((x) => x.revenue)],
    [
      "毛利率",
      100 * (1 - base.cost / base.revenue),
      ...projection.map((x) => 100 * (1 - x.cost / x.revenue)),
    ],
    ["归母净利润", base.parent, ...projection.map((x) => x.parent)],
    ["经营现金流", base.cfo, ...projection.map((x) => x.cfo)],
    ["模型每股收益 · 元", null, ...projection.map((x) => x.eps)],
    ["券商每股收益 · 元", null, ...data.comparison.map((x) => x.eps)],
    ["较券商预期", null, ...data.comparison.map((x) => x.gap)],
  ] as const;
  const diff = projection[0].parent - base.parent;
  return (
    <>
      <div className={s.context}>
        <p>
          按当前假设，{projection[0].year} 年归母净利润较上年
          {Math.abs(diff) < 0.005
            ? "基本持平"
            : (diff > 0 ? "增加 " : "减少 ") + num(Math.abs(diff)) + " 亿元"}
          。{projection.some((x) => x.borrow > 0.0001) ? "存在融资缺口，请核对现金流。" : ""}
        </p>
      </div>
      <ForecastGraph data={data} />
      <div className={s.wrap + " " + s.sheet}>
        <table>
          <thead>
            <tr>
              <th>科目 · 亿元</th>
              <th>{base.year} 实际</th>
              {projection.map((x) => (
                <th key={x.year}>{x.year} 预测</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {metrics.map(([label, ...values], i) => (
              <tr key={label}>
                <td>{label}</td>
                {values.map((v, j) => (
                  <td key={j} className={i === 6 ? color(v) : ""}>
                    {i === 1 || i === 6 ? pct(v) : num(v, i === 4 || i === 5 ? 3 : 2)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={s.context}>
        <button onClick={edit}>修改业务与成本假设</button>
        <button className={s.primary} disabled={busy || data.blocked} onClick={save}>
          保存当前预测
        </button>
      </div>
      <small>实际列为年报披露值。预测列为模型试算，保存后才会纳入自动跟踪。横向滑动可查看全部年度。</small>
    </>
  );
}
function Statements({ data }: { data: Screen }) {
  const [index, setIndex] = useState(0);
  const { base: a, projection: years } = data;
  const base: Partial<Record<keyof Projection[number], number>> = {
    ...a,
    burden: a.revenue - a.cost - a.pretax - a.interest,
    ebit: a.pretax + a.interest,
    tax: a.pretax - a.net,
    minority: a.net - a.parent,
    otherAssets: a.assets - a.cash - a.ar - a.inventory,
    otherLiabilities: a.liabilities - a.debt - a.ap,
    balance: a.assets - a.liabilities - a.equity,
  };
  return (
    <>
      <div className={s.selection}>
        {sheets.map(([title], i) => (
          <button className={s.member} key={i} aria-pressed={index === i} onClick={() => setIndex(i)}>
            {title}
          </button>
        ))}
      </div>
      <div className={s.wrap + " " + s.sheet}>
        <table>
          <thead>
            <tr>
              <th>项目 · 亿元</th>
              <th>{a.year}A</th>
              {years.map((y) => (
                <th key={y.year}>{y.year}E</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheets[index][1].map(([k, label]) => (
              <tr key={k}>
                <td>{label}</td>
                <td>{num(base[k])}</td>
                {years.map((y) => (
                  <td key={y.year}>{num(Math.abs(y[k]) < 1e-7 ? 0 : y[k], k === "eps" ? 3 : 2)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <small>
        简化年表 ·
        应收按收入、存货和应付按成本同比例变化。折旧按收入占比延续，综合净费用含基期非经营损益。分红、借款在年末结算。基期未列项目留空。
      </small>
      <details>
        <summary>分产品收入与毛利 · 亿元</summary>
        <div className={s.wrap}>
          <table>
            <thead>
              <tr>
                <th>产品</th>
                {years.map((y) => (
                  <th key={y.year}>{y.year}E 收入 / 毛利</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {a.segments.map((x, i) => (
                <tr key={x.name}>
                  <td>{x.name}</td>
                  {years.map((y) => (
                    <td key={y.year}>
                      {num(y.pieces[i].revenue)} / {num(y.pieces[i].revenue - y.pieces[i].cost)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
function Compare({ data: d }: { data: Screen }) {
  return (
    <>
      <h3>
        个人模型与券商一致预期 <small>聚合预期采集于 {stamp(d.captured)}</small>
      </h3>
      <div className={s.wrap}>
        <table>
          <thead>
            <tr>
              <th>财年</th>
              <th>预测 EPS</th>
              <th>券商 EPS</th>
              <th>差额 · 元</th>
              <th>偏离</th>
            </tr>
          </thead>
          <tbody>
            {d.comparison.map((x) => (
              <tr key={x.year}>
                <td>{x.year}E</td>
                <td>{num(x.model, 3)}</td>
                <td>{num(x.eps, 3)}</td>
                <td className={color(x.spread)}>{num(x.spread, 3)}</td>
                <td className={color(x.gap)}>{pct(x.gap)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        模型 EPS 按固定 {num(d.inputs.shares, 4)}{" "}
        亿股折算。券商预测可能采用不同股本，缺失时留空，非正基数只列差额。
      </p>
      <h3>
        股价隐含的盈利要求{" "}
        <small>{d.quote ? d.quote.date + "　¥" + num(d.quote.price) : "暂无有效报价"}</small>
      </h3>
      {d.quote && (
        <div className={s.wrap}>
          <table>
            <thead>
              <tr>
                <th>退出年末</th>
                <th>所需 EPS</th>
                <th>模型 − 所需 · 元</th>
                <th>基年至退出年归母 CAGR</th>
              </tr>
            </thead>
            <tbody>
              {d.comparison.map((x) => (
                <tr key={x.year}>
                  <td>{x.year}</td>
                  <td>{num(x.required, 3)}</td>
                  <td className={color(x.delta)}>{num(x.delta, 3)}</td>
                  <td>{pct(x.growth)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p>
        所需 EPS = 报价 × (1 + {num(d.inputs.hurdle)}%) ^ 剩余年数 ÷ {num(d.inputs.exitPE)} 倍
        PE。仅计价格变化，不含分红。已到期的年度留空，基年亏损时不算增速。期末市盈率与回报要求可在业务驱动中调整。
      </p>
    </>
  );
}
function Review({ data: d, apply }: { data: Screen; apply: (v: Drivers) => void }) {
  const { records, mae, wape, correction } = d.review;
  const target = correction === null ? null : d.inputs.burden - correction / (1 - d.inputs.tax / 100);
  return (
    <>
      <h3>
        首年归母预测复核{" "}
        <small>
          {records.length} 个独立年度　平均绝对误差 {num(mae)} 亿元　WAPE {pct(wape)}
        </small>
      </h3>
      {records.length > 0 ? (
        <div className={s.wrap}>
          <table>
            <thead>
              <tr>
                <th>年度</th>
                <th>版本日期</th>
                <th>预测</th>
                <th>实际</th>
                <th>实际 − 预测</th>
                <th>绝对偏差率</th>
              </tr>
            </thead>
            <tbody>
              {records.map((r) => (
                <tr key={r.year}>
                  <td>{r.year}</td>
                  <td>{r.date}</td>
                  <td>{num(r.forecast)}</td>
                  <td>{num(r.profit)}</td>
                  <td>{num(r.error)}</td>
                  <td>{pct(r.percent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>
          暂无可复核年度。每年仅取年末前（含当日）且早于年报披露的最后一版首年预测，对照首次披露的归母净利润。仅有修订数据时跳过。
        </p>
      )}
      {target !== null && Number.isFinite(target) && target >= -100 && target <= 200 ? (
        <div className={s.line}>
          <p>
            历史平均归母偏差占预测收入 {pct(correction)}。按当前税率粗估，可试算综合费用率 {num(target)}%。
          </p>
          <button onClick={() => apply({ ...d.inputs, burden: +target.toFixed(5) })}>载入纠偏草稿</button>
        </div>
      ) : (
        <small>积累 3 个独立年度且税率可换算后提供纠偏草稿。需人工确认后保存。</small>
      )}
      <h3>
        历史版本 <small>只读快照 · 归母净利润单位为亿元</small>
      </h3>
      {d.versions.length === 0 ? (
        <p>保存第一版后，监控简报扫描到新财报时会按已保存的假设滚动预测。</p>
      ) : (
        <div className={s.wrap}>
          <table>
            <thead>
              <tr>
                <th>版本 / 时间</th>
                <th>财报期</th>
                <th>首年归母</th>
                <th>次年归母</th>
                <th>第三年归母</th>
                <th>首年券商 EPS</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {d.versions.map((v, i) => (
                <tr key={v.at}>
                  <td>
                    V{d.revision - i} · {v.cause}
                    <small>{stamp(v.at)}</small>
                  </td>
                  <td>{v.period}</td>
                  {v.rows.map((r) => (
                    <td key={r.year}>
                      {r.year}E　{num(r.parent)}
                    </td>
                  ))}
                  <td>{num(v.consensus.find((x) => x.year === v.rows[0].year)?.eps, 3)}</td>
                  <td>
                    <button
                      disabled={
                        d.base.segments.length !== v.inputs.drivers.length ||
                        d.base.segments.some((x) => !v.inputs.drivers.some((y) => y.name === x.name))
                      }
                      onClick={() => apply(v.inputs)}
                    >
                      载入假设
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
export function ForecastPanel({ stock, go }: { stock: Stock; go: (n: number) => void }) {
  const [data, setData] = useState<Screen>(),
    [draft, setDraft] = useState<Drivers>();
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(true),
    [tab, setTab] = useState(4),
    [dirty, setDirty] = useState(false),
    [key, setKey] = useState(0);
  const t = stock.ticker;
  useEffect(() => {
    const ctrl = new AbortController();
    request(t, "read", {}, ctrl.signal)
      .then((x) => {
        if (!ctrl.signal.aborted) setData(x);
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(message(e));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setBusy(false);
      });
    return () => ctrl.abort();
  }, [t]);
  async function send(action: string, inputs?: Drivers) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request(
        t,
        action,
        inputs ? { inputs, revision: data?.revision, stamp: data?.stamp } : {},
      );
      setData(result);
      setDraft(undefined);
      setKey((k) => k + 1);
      setDirty(false);
      setNotice(
        action === "save"
          ? "已保存 V" + result.revision + " · 下次监控扫描将跟踪新财报"
          : action === "preview"
            ? "试算完成 · 尚未保存"
            : result.blocked
              ? "仍有待核验数据，仅供试算"
              : "数据已更新",
      );
      if (action === "preview") setTab(4);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!data || busy) return;
    const f = new FormData(e.currentTarget);
    const values = { ...data.inputs };
    for (const [k] of fields) values[k] = Number(f.get(k));
    values.drivers = data.base.segments.map(({ name }, i) => ({
      name,
      volume: Number(f.get("volume" + i)),
      price: Number(f.get("price" + i)),
      unitCost: Number(f.get("unitCost" + i)),
    }));
    void send(
      (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "save" ? "save" : "preview",
      values,
    );
  }
  if (!data)
    return (
      <section className={s.panel}>
        {busy ? (
          "正在核对年报、分部和一致预期…"
        ) : (
          <div role="alert">
            {error}　<button onClick={() => send("refresh")}>重试</button>
          </div>
        )}
      </section>
    );
  const first = data.projection[0],
    gap = data.comparison[0].gap,
    d = draft ?? data.inputs;
  return (
    <section className={s.panel} aria-busy={busy}>
      <header>
        <div>
          <h2>{stock.name} · 盈利预测</h2>
          <small>
            {data.base.year} 年报基期　已纳入 {data.period}　
            {data.revision ? "历史版本 " + data.revision : "未建档"}
          </small>
        </div>
        <div className={s.selection}>
          <button disabled={busy || dirty || notice.includes("尚未保存")} onClick={() => go(13)}>
            动态仓位 →
          </button>
          <button onClick={() => go(11)}>监控简报 →</button>
          <button
            disabled={busy}
            onClick={() => {
              if (
                !(dirty || notice.includes("尚未保存")) ||
                window.confirm("更新将重新读取已保存的假设，放弃当前试算？")
              )
                void send("refresh");
            }}
          >
            更新数据
          </button>
        </div>
      </header>
      <div className={s.stats}>
        <div>
          <small>{first.year}E 营收 · 亿元</small>
          <strong>{num(first.revenue)}</strong>
        </div>
        <div>
          <small>归母净利润 · 亿元</small>
          <strong>{num(first.parent)}</strong>
        </div>
        <div>
          <small>模型 EPS · 元</small>
          <strong>{num(first.eps, 3)}</strong>
        </div>
        <div>
          <small>券商 EPS · 元</small>
          <strong>{num(data.comparison[0].eps, 3)}</strong>
        </div>
        <div>
          <small>相对一致预期</small>
          <strong className={color(gap)}>{pct(gap)}</strong>
        </div>
      </div>
      <div className={s.selection}>
        {[4, 0, 1, 2, 3].map((i) => (
          <button
            key={i}
            className={s.member}
            disabled={busy || (dirty && i !== 0)}
            aria-pressed={tab === i}
            onClick={() => setTab(i)}
          >
            {tabs[i]}
          </button>
        ))}
      </div>
      {(busy || error || notice || dirty) && (
        <div role="status" className={error || dirty ? s.warn : s.up}>
          {busy
            ? "正在核对数据…"
            : error || (dirty ? "参数已变动，上方仍为上次结果。请试算或保存。" : notice)}
        </div>
      )}
      {data.warnings.length > 0 && <p>{data.warnings.join(" ")}</p>}
      {tab === 4 && (
        <Overview data={data} edit={() => setTab(0)} save={() => send("save", data.inputs)} busy={busy} />
      )}
      {tab === 0 && (
        <form
          key={key}
          onSubmit={submit}
          onChange={() => {
            setDirty(true);
            setError("");
          }}
        >
          <h3>
            分产品假设 <small>按年复合 · 基期金额单位为亿元</small>
          </h3>
          <div className={s.selection}>
            <small>快捷试算 · 替换各产品销量增速</small>
            {[-5, 0, 5].map((x) => (
              <button
                key={x}
                type="button"
                disabled={busy || dirty}
                onClick={() => {
                  setDraft({
                    ...data.inputs,
                    drivers: data.inputs.drivers.map((v) => ({ ...v, volume: x })),
                  });
                  setKey((k) => k + 1);
                  setDirty(true);
                }}
              >
                {x === 0 ? "销量不变" : "销量 " + (x > 0 ? "+" : "") + x + "%"}
              </button>
            ))}
          </div>
          <div className={s.wrap + " " + s.sheet}>
            <table>
              <thead>
                <tr>
                  <th>业务</th>
                  <th>收入</th>
                  <th>成本</th>
                  <th>毛利率</th>
                  {axes.map(([k, label]) => (
                    <th key={k}>{label}变动 %</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.base.segments.map((x, i) => (
                  <tr key={x.name}>
                    <td>{x.name}</td>
                    <td>{num(x.revenue)}</td>
                    <td>{num(x.cost)}</td>
                    <td>{pct(100 * (1 - x.cost / x.revenue))}</td>
                    {axes.map(([k, label]) => (
                      <td key={k}>
                        <input
                          aria-label={x.name + label}
                          disabled={busy}
                          type="number"
                          required
                          name={k + i}
                          min={-95}
                          max={300}
                          step="any"
                          defaultValue={d.drivers.find((v) => v.name === x.name)?.[k]}
                          style={{ minWidth: 76, maxWidth: 110, textAlign: "right" }}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            收入按销量与单价变动，成本按销量与单位成本变动。未披露实物量时使用相对变化。
            {data.ytd &&
              "首年采用已披露累计值，加上按上年同期收入占比和利润季节性估算的剩余期。分部按模型占比分摊。"}
          </p>
          <div className={s.inputs}>
            {fields.map(([k, label, min, max]) => (
              <label key={k}>
                {label}
                <input
                  name={k}
                  disabled={busy}
                  type="number"
                  step="any"
                  required
                  min={min}
                  max={max}
                  defaultValue={d[k]}
                />
              </label>
            ))}
          </div>
          <div className={s.selection}>
            <button type="submit" value="preview" disabled={busy}>
              试算三表
            </button>
            <button
              type="submit"
              value="save"
              disabled={busy || data.blocked}
              className={s.primary}
              style={{ width: "auto" }}
            >
              保存预测版本
            </button>
            {dirty && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setDraft(undefined);
                  setDirty(false);
                  setError("");
                  setKey((k) => k + 1);
                }}
              >
                撤销修改
              </button>
            )}
          </div>
          <small>
            保存仅记录研究版本，不修改主估值、个人监控预期或模拟持仓。滚动时沿用已存参数，请在年报更新后复核。
          </small>
        </form>
      )}
      {tab === 1 && <Statements data={data} />}
      {tab === 2 && <Compare data={data} />}
      {tab === 3 && (
        <Review
          data={data}
          apply={(v) => {
            setDraft(v);
            setDirty(true);
            setTab(0);
            setKey((k) => k + 1);
          }}
        />
      )}
    </section>
  );
}
