"use client";
import { useEffect, useState, useRef } from "react";
import type { Stock } from "@/lib/investment";
import type { Digest, RequestAction, Screen, Signal, Task } from "@/lib/investment-monitor";
import s from "./desk.module.css";
type Go = (tab: number, ticker: string) => void;
const num = (v: number | null, suffix = "") => (v == null ? "—" : v.toFixed(2) + suffix);
const rate = (v: number | null) => num(v, "%");
const color = (v: number | null) => (!v ? "" : v > 0 ? s.up : s.down);
const time = (v: string) =>
  new Date(v).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
const priority = { 优先: 0, 关注: 1, 参考: 2 };
const compare = (a: Signal, b: Signal) =>
  priority[a.priority] - priority[b.priority] ||
  b.date.localeCompare(a.date) ||
  a.ticker.localeCompare(b.ticker);
const nameOf = (list: { ticker: string; name: string }[], t: string) =>
  list.find((c) => c.ticker === t)?.name ?? t;
function summary(d: Digest) {
  const due = d.events.filter((x) => x.priority === "优先");
  const g = d.rows.filter((x) => x.gap !== null).sort((a, b) => Math.abs(b.gap!) - Math.abs(a.gap!))[0];
  return [
    d.rows.length +
      " 只标的中有 " +
      d.events.filter((x) => x.kind === "公告").length +
      " 条近期公告，" +
      due.length +
      " 项优先信号。",
    g
      ? "偏离幅度最大的是 " +
        g.name +
        "，" +
        g.anchor +
        (g.gap! > 0 ? "高于" : "低于") +
        "同日市价 " +
        rate(Math.abs(g.gap!)) +
        "。"
      : "暂无同日可比的估值与行情。",
    d.events.some((x) => x.kind === "业绩") ? "有新的个人业绩预期核对结果。" : "",
  ].join("");
}
function download(d: Digest) {
  const text = [
    "投研简报  " + d.date,
    "扫描 " + time(d.at) + "（北京时间）",
    summary(d),
    ...d.errors,
    "",
    "公司跟踪",
    ...d.rows.map((x) =>
      [
        x.name,
        x.ticker,
        x.quoteDate ?? "报价缺失",
        num(x.price, " 元"),
        x.anchor,
        rate(x.gap),
        x.period ?? "财报缺失",
        "营收同比 " + rate(x.growth),
        "同业中位数 " + rate(x.median),
        x.unavailable.join("、"),
      ].join("  "),
    ),
    "",
    "信号与事件",
    ...d.events
      .slice()
      .sort(compare)
      .map((x) => [x.date, x.priority, x.ticker, x.kind, x.title, x.detail, x.url ?? ""].join("  ")),
    "",
    "估值偏离按估值除以同日市价减一计算。公告仅按标题分类，快讯仅按关键词匹配，需核对原文。",
  ].join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/plain;charset=utf-8" }));
  link.download = "投研简报-" + d.date + ".txt";
  link.click();
  URL.revokeObjectURL(link.href);
}
function EventList({
  focusTask,
  events,
  names,
  go,
  change,
  busy,
}: {
  focusTask?: string;
  events: (Task | Signal)[];
  names: { name: string; ticker: string }[];
  go: Go;
  change?: (a: RequestAction) => void;
  busy?: boolean;
}) {
  const [key, pick] = useState(focusTask);
  const id = (x: Task | Signal) => ("id" in x ? x.id : x.ticker + x.key);
  const list = events.slice().sort(compare);
  const selected = list.find((x) => id(x) === key) ?? list[0];
  if (!selected) return <p>当前筛选下没有记录。</p>;
  const x = selected;
  const isTask = (event: Signal): event is Task => "id" in event && "done" in event;
  const name = nameOf(names, x.ticker);
  const target = x.key.startsWith("forecast:") ? 12 : x.kind === "复核" ? 2 : 10;
  return (
    <div className={s.inbox}>
      <div role="group" aria-label="事件列表">
        {list.map((item) => (
          <button key={id(item)} aria-pressed={id(item) === id(x)} onClick={() => pick(id(item))}>
            <small>
              {nameOf(names, item.ticker)} · {item.kind} · {item.date}
            </small>
            <span>{item.title}</span>
          </button>
        ))}
      </div>
      <article className={s.stack}>
        <div>
          <small>
            {name} · {x.date} · {"resolved" in x && x.resolved ? "已解除" : x.priority}
          </small>
          <h2>{x.title}</h2>
        </div>
        <p>{x.detail}</p>
        <div className={s.selection}>
          {x.url && (
            <a href={x.url} target="_blank" rel="noopener noreferrer">
              原文 ↗
            </a>
          )}
          <button onClick={() => go(target, x.ticker)}>
            {target === 12 ? "查看盈利预测" : target === 2 ? "复核投资逻辑" : "查看投委会分析"} →
          </button>
          <button onClick={() => go(14, x.ticker)}>试算影响 →</button>
          {change && isTask(x) && !x.resolved && (
            <button disabled={busy} onClick={() => change({ action: "task", id: x.id, done: !x.done })}>
              {x.done ? "重新打开" : "标为已处理"}
            </button>
          )}
        </div>
      </article>
    </div>
  );
}
function Daily({ day: d, go }: { day: Digest; go: Go }) {
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>每日投研简报</h2>
          <button onClick={() => download(d)}>下载简报</button>
        </header>
        <div className={s.stats}>
          {[
            ["跟踪标的", d.rows.length],
            ["优先信号", d.events.filter((x) => x.priority === "优先").length],
            ["近期公告", d.events.filter((x) => x.kind === "公告").length],
            ["产业链线索", d.events.filter((x) => x.kind === "产业链").length],
          ].map(([k, v]) => (
            <div key={k}>
              <small>{k}</small>
              <strong>{v}</strong>
            </div>
          ))}
        </div>
        <p>{summary(d)}</p>
        <div className={s.wrap}>
          <table>
            <thead>
              <tr>
                {[
                  "标的",
                  "报价日",
                  "市价 / 元",
                  "估值口径",
                  "偏离",
                  "报告期",
                  "营收同比",
                  "归母净利 / 亿",
                  "近七日公告",
                ].map((k) => (
                  <th key={k}>{k}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r) => (
                <tr key={r.ticker}>
                  <td>
                    <button onClick={() => go(10, r.ticker)}>{r.name}</button>
                    <small>{r.ticker}</small>
                  </td>
                  <td>{r.quoteDate ?? "—"}</td>
                  <td>{num(r.price)}</td>
                  <td>{r.anchor || "—"}</td>
                  <td className={color(r.gap)}>{rate(r.gap)}</td>
                  <td>{r.period ?? "—"}</td>
                  <td>{rate(r.growth)}</td>
                  <td>{num(r.profit)}</td>
                  <td>{r.noticeCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <small>
          偏离 = 估值 ÷ 同日市价 − 1。主估值未对齐时单列可比公司的折算结果。偏离阈值 {d.rules.gap}
          %，营收同比观察线 {d.rules.growth}%，业绩偏差阈值 {d.rules.surprise}%。
        </small>
        {[
          ...d.errors,
          ...d.rows.filter((x) => x.unavailable.length).map((x) => x.name + " · " + x.unavailable.join("、")),
        ].map((x) => (
          <small className={s.warn} key={x}>
            {x}
          </small>
        ))}
      </section>
      <section className={s.panel}>
        <header>
          <h2>重点信号与公告</h2>
          <small>近七日公告按标题分类，需核对原文</small>
        </header>
        <EventList events={d.events.filter((x) => x.kind !== "产业链")} names={d.rows} go={go} />
      </section>
    </>
  );
}
function Industries({ day: d, go }: { day: Digest; go: Go }) {
  return (
    <section className={s.panel}>
      <header>
        <h2>行业景气跟踪</h2>
        <small>按标的的业务可比公司分组</small>
      </header>
      <div className={s.wrap}>
        <table>
          <thead>
            <tr>
              {[
                "行业与标的",
                "报告期",
                "有效同行",
                "营收增速中位数",
                "去年同期",
                "增速变化 / 百分点",
                "正增长占比",
              ].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.rows.map((x) => {
              const delta = x.median !== null && x.prior !== null ? x.median - x.prior : null;
              return (
                <tr key={x.ticker}>
                  <td>
                    {x.industry}
                    <small>
                      <button onClick={() => go(10, x.ticker)}>{x.name} →</button>
                    </small>
                  </td>
                  <td>{x.period ?? "—"}</td>
                  <td>{x.peerCount}</td>
                  <td>{rate(x.median)}</td>
                  <td>{rate(x.prior)}</td>
                  <td className={color(delta)}>{num(delta)}</td>
                  <td>{rate(x.positive)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <small>
        至少三家同季同行才计算中位数，去年同期需要全部样本均可匹配。正增长占比为营收同比大于零的同行比例。小样本仅反映所选同行。
      </small>
      <header>
        <h2>产业链事件</h2>
        <small>按当日快讯关键词匹配，未验证对公司的实际影响</small>
      </header>
      <EventList events={d.events.filter((x) => x.kind === "产业链")} names={d.rows} go={go} />
    </section>
  );
}
function Controls({
  data,
  send,
  busy,
  companies,
  ticker,
}: {
  data: Screen;
  send: (a: RequestAction) => void;
  busy: boolean;
  companies: Stock[];
  ticker: string;
}) {
  const { state, today } = data;
  const choices = companies.filter((x) => /\.S[HZ]$/.test(x.ticker));
  const periods = Array.from({ length: 3 }, (_, i) => Number(today.slice(0, 4)) + i)
    .flatMap((y) => ["03-31", "06-30", "09-30", "12-31"].map((x) => y + "-" + x))
    .filter((d) => d >= today && Date.parse(d) - Date.parse(today) <= 730 * 86400000);
  const disabled = busy || data.running;
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>监控设置</h2>
          <small>适用于已建档沪深 A 股</small>
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            send({
              action: "rules",
              enabled: f.get("enabled") === "yes",
              gap: Number(f.get("gap")),
              surprise: Number(f.get("surprise")),
              growth: Number(f.get("growth")),
            });
          }}
        >
          <div className={s.inputs}>
            <label>
              后台扫描
              <select name="enabled" defaultValue={state.enabled ? "yes" : "no"}>
                <option value="yes">每小时</option>
                <option value="no">暂停</option>
              </select>
            </label>
            <label>
              估值及计划价偏离 / %
              <input
                name="gap"
                type="number"
                min={1}
                max={200}
                step="0.1"
                defaultValue={state.rules.gap}
                required
              />
            </label>
            <label>
              营收同比低于或等于 / %
              <input
                name="growth"
                type="number"
                min={-100}
                max={100}
                step="0.1"
                defaultValue={state.rules.growth}
                required
              />
            </label>
            <label>
              个人业绩预期偏差 / %
              <input
                name="surprise"
                type="number"
                min={0}
                max={100}
                step="0.1"
                defaultValue={state.rules.surprise}
                required
              />
            </label>
          </div>
          <small>规则在下次扫描生效。暂停后仍可手动扫描。监控不会修改持仓、计划或代替人工复核。</small>
          <button disabled={disabled}>保存监控设置</button>
        </form>
      </section>
      <section className={s.panel}>
        <header>
          <h2>登记个人业绩预期</h2>
          <small>与正式财报的累计归母净利核对</small>
        </header>
        {choices.length > 0 && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              send({
                action: "estimate",
                ticker: String(f.get("issuer")),
                period: String(f.get("period")),
                profit: Number(f.get("profit")),
              });
            }}
          >
            <div className={s.inputs}>
              <label>
                公司
                <select name="issuer" key={ticker} defaultValue={ticker}>
                  {choices.map((x) => (
                    <option key={x.ticker} value={x.ticker}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                报告期末
                <select name="period">
                  {periods.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label>
                累计归母净利 / 亿元
                <input name="profit" type="number" min="-100000" max="100000" step="0.0001" required />
              </label>
            </div>
            <p>
              登记后该期锁定，不能覆盖。仅使用首次披露日前登记的预期。偏差按实际值与预期之差除以预期绝对值计算，预期为零时仅展示差额。
            </p>
            <button disabled={disabled}>锁定该期预期</button>
          </form>
        )}
        {state.estimates
          .slice()
          .reverse()
          .map((e) => (
            <div key={e.ticker + e.period} className={s.line}>
              <h3>
                {nameOf(companies, e.ticker)} · {e.period}　{e.profit} 亿元
              </h3>
              <small>{e.entered} 登记</small>
            </div>
          ))}
      </section>
    </>
  );
}
async function request(signal: AbortSignal, input?: RequestAction): Promise<Screen> {
  const response = await fetch("/api/investment/monitor", {
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    ...(input
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) }
      : {}),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error ?? "监控读取失败");
  return data;
}
export function MonitorPanel({
  ticker,
  companies,
  go,
  focusTask,
}: {
  focusTask?: string;
  ticker: string;
  companies: Stock[];
  go: Go;
}) {
  const [data, set] = useState<Screen>(),
    [day, date] = useState(""),
    [tab, show] = useState(focusTask ? 1 : 0),
    [mode, select] = useState(0),
    [busy, working] = useState(false),
    [info, message] = useState(""),
    [error, fail] = useState("");
  const ctrl = useRef<AbortController | null>(null);
  async function send(input?: RequestAction) {
    ctrl.current?.abort();
    const abort = new AbortController();
    ctrl.current = abort;
    working(true);
    message("");
    fail("");
    try {
      const result = await request(abort.signal, input);
      if (abort.signal.aborted) return;
      set(result);
      window.dispatchEvent(
        new CustomEvent("monitor:count", {
          detail: result.state.tasks.filter((t) => !t.done && !t.resolved).length,
        }),
      );
      if (input?.action === "scan") date("");
      if (input?.action === "rules") message("设置已保存，下次扫描生效。");
      if (input?.action === "estimate") message("个人预期已锁定。");
    } catch (e) {
      if (!abort.signal.aborted)
        fail(e instanceof Error && e.name === "Error" ? e.message : "监控请求未完成，请刷新确认。");
    } finally {
      if (!abort.signal.aborted) working(false);
    }
  }
  useEffect(() => {
    const start = setTimeout(() => {
      if (new URLSearchParams(window.location.search).get("panel") === "tasks") show(1);
      void send();
    }, 0);
    return () => {
      clearTimeout(start);
      ctrl.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!data || busy) return;
    const timer = setTimeout(() => void send(), data.running ? 2500 : 60000);
    return () => clearTimeout(timer);
  }, [data, busy]);
  if (!data)
    return (
      <section className={s.panel}>
        {error || "读取监控状态…"}
        {error && <button onClick={() => send()}>重新读取</button>}
      </section>
    );
  const { state } = data;
  const latest = state.days[0],
    d = state.days.find((x) => x.date === day) ?? latest;
  const pending = state.tasks.filter((t) => !t.done && !t.resolved);
  return (
    <>
      <section className={s.panel}>
        <header>
          <h2>投研监控</h2>
          <div className={s.selection}>
            {d && (tab === 0 || tab === 2) && (
              <select aria-label="简报日期" value={d.date} onChange={(e) => date(e.target.value)}>
                {state.days.map((x) => (
                  <option key={x.date} value={x.date}>
                    {x.date}
                  </option>
                ))}
              </select>
            )}
            <button disabled={busy || data.running} onClick={() => send({ action: "scan" })}>
              {data.running ? "扫描中…" : "立即扫描"}
            </button>
          </div>
        </header>
        <div className={s.context}>
          <b>{!data.scheduled ? "仅手动扫描" : !state.enabled ? "后台已暂停" : "每小时扫描"}</b>
          <span>{latest ? "最近" + latest.origin + "扫描 " + time(latest.at) : "暂无扫描记录"}</span>
          {data.next && !data.running && <span>预计下次 {time(data.next)}</span>}
          <span>北京时间</span>
        </div>
        <div className={s.selection}>
          {["每日简报", "研究待办 · " + pending.length, "行业与产业链", "预期与设置"].map((label, i) => (
            <button key={i} aria-pressed={tab === i} className={s.member} onClick={() => show(i)}>
              {label}
            </button>
          ))}
        </div>
        {(error || state.failure) && (
          <p className={s.warn} role="alert">
            {error || state.failure}
          </p>
        )}
        {info && (
          <p role="status" className={s.up}>
            {info}
          </p>
        )}
        {(tab === 0 || tab === 2) && d && d.date !== data.today && (
          <small>历史简报 · {time(d.at)} 快照，待办显示当前状态</small>
        )}
      </section>
      {tab === 3 ? (
        <Controls data={data} send={send} busy={busy} ticker={ticker} companies={companies} />
      ) : tab === 1 ? (
        <section className={s.panel}>
          <header>
            <h2>研究待办</h2>
            <div className={s.selection}>
              {["待处理", "已处理", "已解除"].map((x, i) => (
                <button key={x} className={s.member} aria-pressed={mode === i} onClick={() => select(i)}>
                  {x}
                </button>
              ))}
            </div>
          </header>
          <small>
            处理仅标记提醒。规则恢复正常后自动解除，再次触发时重新提醒。复核结论需在投后跟踪中保存。
          </small>
          <EventList
            focusTask={focusTask}
            names={companies}
            events={state.tasks.filter((t) =>
              mode === 2 ? t.resolved : !t.resolved && t.done === (mode === 1),
            )}
            change={send}
            go={go}
            busy={busy}
          />
        </section>
      ) : !d ? (
        <section className={s.panel}>
          {data.running ? "正在汇总行情、公告和财报…" : "暂无简报，请点击立即扫描。"}
        </section>
      ) : tab === 0 ? (
        <Daily day={d} go={go} />
      ) : (
        <Industries day={d} go={go} />
      )}
    </>
  );
}
