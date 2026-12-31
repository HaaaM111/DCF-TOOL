import { useState, useEffect, useRef } from "react";
import type { EventResult } from "@/lib/investment-event";
import type { Stock } from "@/lib/investment";
import type { PriceBar } from "@/lib/price-candles";
import s from "./desk.module.css";
export function EventReview({
  stock,
  prices,
  ask,
  notices,
}: {
  stock: Stock;
  prices?: PriceBar[];
  ask: () => void;
  notices: () => void;
}) {
  const [day, set] = useState("");
  const [busy, loading] = useState(false);
  const [result, show] = useState<EventResult>();
  const [error, warn] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  if (!/\.S[HZ]$/.test(stock.ticker)) return null;
  const options =
    prices
      ?.slice(1)
      .map((row, i) => ({ date: row.date, change: 100 * (row.close / prices[i].close - 1) }))
      .reverse() ?? [];
  const date = day || options[0]?.date;
  const worst = options
    .slice(0, 60)
    .filter((o) => o.change < 0)
    .sort((a, b) => a.change - b.change)[0];
  async function review(d: string) {
    if (!d) return;
    set(d);
    warn("");
    show(undefined);
    loading(true);
    const request = new AbortController();
    controller.current = request;
    try {
      const res = await fetch("/api/investment/event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker: stock.ticker, date: d }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(50000)]),
      });
      const data = await res.json();
      if (!request.signal.aborted) {
        if (res.ok) show(data);
        else warn(data.error ?? "暂时无法复盘");
      }
    } catch {
      if (!request.signal.aborted) warn("分析服务暂时不可用，请稍后重试");
    } finally {
      if (!request.signal.aborted) loading(false);
    }
  }
  return (
    <section className={s.panel}>
      <header>
        <h2>{stock.name} · 股价异动复盘</h2>
        <div className={s.context}>
          <button onClick={notices}>查看公告</button>
          <button onClick={ask}>向智能体提问 →</button>
        </div>
      </header>
      <div className={s.context}>
        <select
          disabled={!date || busy}
          aria-label="复盘交易日"
          value={date ?? ""}
          onChange={(e) => {
            set(e.target.value);
            show(undefined);
            warn("");
          }}
        >
          {!options.length && <option value="">{prices ? "暂无完整日线" : "正在读取行情…"}</option>}
          {options.map((o) => (
            <option value={o.date} key={o.date}>
              {o.date}　{o.change > 0 ? "+" : ""}
              {o.change.toFixed(2)}%
            </option>
          ))}
        </select>
        <button
          disabled={busy || !date}
          className={s.primary}
          style={{ width: "auto" }}
          onClick={() => review(date)}
        >
          {busy ? "正在核对行情和公告…" : "解读当天走势"}
        </button>
        {worst && (
          <button disabled={busy} onClick={() => review(worst.date)}>
            近 {Math.min(60, options.length)} 个交易日最大跌幅 · {worst.date}　{worst.change.toFixed(2)}%
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {result && (
        <div className={s.review} aria-live="polite">
          <h3>当天发生了什么</h3>
          <ul className={s.factList}>
            {result.facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          {result.analysis ? (
            <>
              <h3>可能的解释</h3>
              <p>
                {result.analysis.interpretation}{" "}
                {result.analysis.references.map((n) => (
                  <a key={n} href={"#notice-" + n}>
                    [{n}]{" "}
                  </a>
                ))}
              </p>
              <h3>如何验证</h3>
              <p>{result.analysis.verify}</p>
            </>
          ) : (
            <>
              <h3>优先核查</h3>
              <p>{result.check}</p>
              <small>AI 分析服务暂时不可用，请稍后重试</small>
            </>
          )}
          <details open={!!result.notices.length}>
            <summary>近期公告（{result.notices.length}）</summary>
            {result.notices.map((a, i) => (
              <p id={"notice-" + (i + 1)} key={i}>
                [{i + 1}] {a.date}　
                {a.url ? (
                  <a target="_blank" rel="noreferrer" href={a.url}>
                    {a.title} ↗
                  </a>
                ) : (
                  a.title
                )}
                {a.date === date && " · 需核对盘前或盘后发布"}
              </p>
            ))}
            {result.missing ? (
              <p>外部公告暂不可用，仅核对本地记录。</p>
            ) : (
              !result.notices.length && <p>当日及此前五天未查到相关公告。</p>
            )}
          </details>
          <details>
            <summary>行情口径</summary>
            <p>
              涨跌幅按未复权收盘价计算，遇除权除息请核实分红和送转。比较指数与同行时，使用同一起止交易日。
            </p>
          </details>
        </div>
      )}
    </section>
  );
}
