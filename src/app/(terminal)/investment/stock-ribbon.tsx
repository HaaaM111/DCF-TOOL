"use client";
import { Modal } from "antd";
import dynamic from "next/dynamic";
import { useRef, useEffect, useMemo, useState, type ReactNode } from "react";
import { aggregatePriceBars, type PricePeriod, type PriceBar } from "@/lib/price-candles";
import { marketQuoteCaption, marketQuotePrice, type MarketQuote } from "@/lib/market-quote";
import { pageRead } from "@/lib/page-read";
import type { Stock } from "@/lib/investment";
import s from "./desk.module.css";

const FullChart = dynamic(() => import("@/components/charts").then((m) => m.TrendChart), {
  ssr: false,
  loading: () => <p>正在绘制行情…</p>,
});
export function useStockHistory(id: string | undefined, refresh: number, day?: string) {
  const [state, set] = useState<{ id: string; prices: PriceBar[] }>();
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    pageRead<{ prices: PriceBar[] }>(
      "/api/companies/" + encodeURIComponent(id) + "/prices?range=24m",
      controller.signal,
      18000,
    )
      .then(({ prices }) => {
        if (!controller.signal.aborted) set({ id, prices });
      })
      .catch(() => {
        if (!controller.signal.aborted) set({ id, prices: [] });
      });
    return () => controller.abort();
  }, [id, refresh, day]);
  return id ? (state?.id === id ? state.prices : undefined) : [];
}

export function StockRibbon({
  stock,
  ticker,
  quote,
  failed,
  prices,
  children,
  actions,
}: {
  stock?: Stock;
  ticker: string;
  quote?: MarketQuote | null;
  failed: boolean;
  prices?: PriceBar[];
  children: ReactNode;
  actions: ReactNode;
}) {
  const [period, set] = useState<PricePeriod>("day");
  const [hover, inspect] = useState<number>();
  const [expanded, expand] = useState(false);
  const slot = useRef<HTMLDivElement>(null);
  const [count, resize] = useState(40);
  useEffect(() => {
    if (!slot.current) return;
    const watcher = new ResizeObserver(([e]) =>
      resize(Math.max(16, Math.min(90, Math.floor(e.contentRect.width / 9)))),
    );
    watcher.observe(slot.current);
    return () => watcher.disconnect();
  }, []);
  const bars = useMemo(() => aggregatePriceBars(prices ?? [], period).slice(-count), [prices, period, count]);
  const latest = prices?.at(-1);
  const live = quote && (!latest || quote.date >= latest.date) ? quote : null;
  const current = live?.price ?? latest?.close ?? stock?.price;
  const date = live?.date ?? latest?.date;
  const prior = prices?.findLast((b) => !!date && b.date < date);
  const change = current && prior ? 100 * (current / prior.close - 1) : null;
  const caption = live
    ? marketQuoteCaption(live, failed)
    : latest
      ? latest.date + " 收盘"
      : stock?.price
        ? "估值时股价"
        : "暂无行情";
  const levels = bars.flatMap((b) => b.candle ?? [b.close]);
  const hi = Math.max(...levels),
    lo = Math.min(...levels);
  const y = (v: number) => (hi === lo ? 29 : 54 - (50 * (v - lo)) / (hi - lo));
  const selected = bars[hover ?? bars.length - 1] ?? bars.at(-1);
  const x = (i: number) => i * 10 + 5;
  return (
    <section className={s.ribbon} aria-label="所选公司行情">
      <div className={s.picker}>{children}</div>
      <div className={s.price}>
        <div>
          <b>{current ? marketQuotePrice(current, ticker) : "—"}</b>
          {change !== null && (
            <span className={change > 0 ? s.up : change < 0 ? s.down : ""}>
              {change > 0 ? "+" : ""}
              {change.toFixed(2)}%
            </span>
          )}
        </div>
        <small>{caption}</small>
      </div>
      <div ref={slot} className={s.chart}>
        {bars.length ? (
          <>
            <button
              className={s.openChart}
              aria-label="放大 K 线"
              title="放大 K 线与成交量"
              onClick={() => expand(true)}
            >
              <svg
                role="img"
                aria-label={ticker + " 价格走势"}
                viewBox={"0 0 " + bars.length * 10 + " 58"}
                preserveAspectRatio="none"
                onMouseLeave={() => inspect(undefined)}
              >
                {bars.map(({ date, close, candle }, i) => {
                  const color = candle
                    ? candle[1] >= candle[0]
                      ? "var(--up)"
                      : "var(--down)"
                    : "var(--terminal-link)";
                  return (
                    <g key={date} onMouseEnter={() => inspect(i)} fill={color}>
                      {candle ? (
                        <>
                          <line
                            x1={x(i)}
                            x2={x(i)}
                            y1={y(candle[2])}
                            y2={y(candle[3])}
                            stroke={color}
                            vectorEffect="non-scaling-stroke"
                          />
                          <rect
                            x={x(i) - 3}
                            y={Math.min(y(close), y(candle[0]))}
                            width={6}
                            stroke={color}
                            fill={close >= candle[0] ? "var(--paper)" : color}
                            vectorEffect="non-scaling-stroke"
                            height={Math.max(1.3, Math.abs(y(close) - y(candle[0])))}
                          />
                        </>
                      ) : (
                        <circle cx={x(i)} cy={y(close)} r={2.5} />
                      )}
                      <rect
                        x={i * 10}
                        width={10}
                        height={58}
                        fill="currentColor"
                        opacity={hover === i ? 0.14 : 0}
                      />
                    </g>
                  );
                })}
              </svg>
            </button>
            <small>
              {selected?.date}{" "}
              {selected?.candle
                ? "开 " +
                  selected.candle[0].toFixed(2) +
                  " 高 " +
                  selected.candle[3].toFixed(2) +
                  " 低 " +
                  selected.candle[2].toFixed(2)
                : ""}{" "}
              收 {selected?.close.toFixed(2)}
            </small>
          </>
        ) : (
          <small>{prices ? "暂无历史行情" : "正在读取 K 线…"}</small>
        )}
      </div>
      <div className={s.period}>
        {(["day", "week", "month"] as const).map((p, i) => (
          <button
            key={p}
            aria-pressed={period === p}
            onClick={() => {
              set(p);
              inspect(undefined);
            }}
          >
            {["日", "周", "月"][i]}K
          </button>
        ))}
      </div>
      <div className={s.tools}>
        {actions}
        {bars.length > 0 && <button onClick={() => expand(true)}>大图 ↗</button>}
      </div>
      {expanded && prices && (
        <Modal
          title={(stock?.name ?? ticker) + " · 股价走势"}
          width={1100}
          open
          footer={null}
          onCancel={() => expand(false)}
          centered
        >
          <FullChart
            prices={prices}
            currency={/\.(SH|SZ|BJ)$/.test(ticker) ? "元" : "当地币"}
            initialPeriod={period}
            onPeriod={(p) => {
              set(p);
              inspect(undefined);
            }}
          />
        </Modal>
      )}
    </section>
  );
}
