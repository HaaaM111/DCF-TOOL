import type { PriceBar } from "./price-candles";
export type Notice = { title: string; date: string; url: string };
export function marketMove(prices: PriceBar[], benchmark: PriceBar[], date: string) {
  const rows = prices
    .filter((b) => b.date <= date && b.close > 0 && Number.isFinite(b.close))
    .sort((a, b) => a.date.localeCompare(b.date));
  const now = rows.at(-1),
    prev = rows.at(-2);
  if (!now || now.date !== date || !prev || prev.date === date) return null;
  const before = benchmark.find((x) => x.date === prev.date)?.close,
    after = benchmark.find((x) => x.date === date)?.close;
  const change = (now.close / prev.close - 1) * 100;
  const market = before && before > 0 && after && after > 0 ? (after / before - 1) * 100 : null;
  const volume = rows
    .slice(-6, -1)
    .map((x) => x.volume ?? 0)
    .filter((x) => x > 0);
  const ratio =
    now.volume && now.volume > 0 && volume.length === 5
      ? (now.volume * 5) / volume.reduce((s, v) => s + v, 0)
      : null;
  const gap = now.open && now.open > 0 ? 100 * (now.open / prev.close - 1) : null;
  const intraday = now.open && now.open > 0 ? 100 * (now.close / now.open - 1) : null;
  return {
    date,
    prior: prev.date,
    prev: prev.close,
    close: now.close,
    change,
    market,
    excess: market === null ? null : change - market,
    ratio,
    gap,
    intraday,
  };
}
export type Move = NonNullable<ReturnType<typeof marketMove>>;
const percent = (n: number) => (n > 0 ? "+" : "") + n.toFixed(2) + "%";
export function describeMove(m: Move) {
  const facts = [
    m.prior +
      " 收盘 " +
      m.prev.toFixed(2) +
      " 元，" +
      m.date +
      " 收盘 " +
      m.close.toFixed(2) +
      " 元，区间涨跌 " +
      percent(m.change) +
      "。",
  ];
  if (m.gap !== null && m.intraday !== null)
    facts.push("开盘较前收 " + percent(m.gap) + "，收盘较开盘 " + percent(m.intraday) + "。");
  if (m.market !== null && m.excess !== null)
    facts.push(
      "同期沪深 300 " +
        percent(m.market) +
        "，个股" +
        (m.excess >= 0 ? "跑赢" : "跑输") +
        Math.abs(m.excess).toFixed(2) +
        " 个百分点。",
    );
  if (m.ratio !== null) facts.push("成交量为此前五个交易日均量的 " + m.ratio.toFixed(2) + " 倍。");
  return facts;
}
export function followUp(m: Move) {
  const focus =
    m.gap !== null && m.intraday !== null && Math.abs(m.gap) > Math.abs(m.intraday)
      ? "波动主要发生在开盘前后，优先核对隔夜披露、除权除息和停复牌安排。"
      : "先排除除权除息影响，再比对当天行业和同行走势。";
  return (
    focus +
    (m.excess === null
      ? "缺少同期指数，暂时无法判断市场影响。"
      : Math.abs(m.excess) >= 2
        ? "个股与大盘差距较大，需结合公司披露和行业事件判断。"
        : "与指数的涨跌幅差距较小，仅凭价格无法确认公司发生了重大变化。")
  );
}
export function pickNotices(rows: Notice[], start: string, end: string) {
  return [
    ...new Map(
      rows
        .filter((x) => x.date >= start && x.date <= end && x.title.trim())
        .map((x) => [
          x.title.trim(),
          {
            ...x,
            title: x.title.slice(0, 160),
            url: /^https?:\/\/(?:static\.cninfo\.com\.cn|(?:www\.)?sse\.com\.cn)\//i.test(x.url)
              ? x.url.replace(/^http:/, "https:")
              : "",
          },
        ]),
    ).values(),
  ]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 6);
}
export type EventResult = {
  views:import("./public-viewpoints").Viewpoint[];
  unmatched:boolean;
  discussion:{comment:string;references:number[]}|null;
  facts: string[];
  notices: Notice[];
  check: string;
  analysis: { interpretation: string; verify: string; references: number[] } | null;
  missing: boolean;
};

export function marketSignals(m: Move) {
  const direction = (value: number) => (value > 0 ? "上涨" : value < 0 ? "下跌" : "持平");
  return [
    "相对前收" + direction(m.change),
    m.gap === null ? "缺开盘价" : m.gap > 0 ? "高开" : m.gap < 0 ? "低开" : "平开",
    ...(m.intraday === null ? [] : ["盘中" + direction(m.intraday)]),
    ...(m.market === null ? [] : ["大盘" + direction(m.market)]),
    ...(m.excess === null
      ? []
      : [Math.abs(m.excess) < 0.3 ? "与指数涨跌幅接近" : m.excess > 0 ? "跑赢指数" : "跑输指数"]),
    ...(m.ratio === null
      ? []
      : [m.ratio >= 1.5 ? "明显放量" : m.ratio <= 0.7 ? "缩量" : "成交量接近近期水平"]),
  ];
}

export function compareMoves(move: Move, peers: { name: string; bars: PriceBar[] }[]) {
  const valid = peers
    .flatMap(({ name, bars }) => {
      const before = bars.find((x) => x.date === move.prior)?.close,
        after = bars.find((x) => x.date === move.date)?.close;
      return before && after && before > 0 && after > 0 ? [{ name, change: (after / before - 1) * 100 }] : [];
    })
    .sort((a, b) => a.change - b.change);
  if (valid.length < 2) return null;
  const median =
    (valid[Math.floor((valid.length - 1) / 2)].change + valid[Math.floor(valid.length / 2)].change) / 2;
  const gap = move.change - median;
  return {
    fact:
      "可比公司同期涨跌幅中位数 " +
      percent(median) +
      "（" +
      valid.map((p) => p.name + " " + percent(p.change)).join("、") +
      "）。",
    signal:
      "可比公司中位数" +
      (median === 0 ? "持平" : median > 0 ? "上涨" : "下跌") +
      "，个股" +
      (Math.abs(gap) < 0.5 ? "与同行接近" : gap > 0 ? "强于同行" : "弱于同行"),
  };
}

/** Prices and announcement titles do not establish a participant's identity, a rating or a motive. */
export function supportedComment(text: string) {
  return !/[0-9０-９%％<>]|建议买|买入|卖出|加仓|减仓|抄底|建仓|目标价|必涨|必跌|导致了|原因是|https?:|机构|研报|专家|评级|盘后披露|盘前发布|盘后发布|盘前披露|分析师|主力|游资|北向|南向|外资|大单|资金(?:流|出|进|撤|抛|抢)|投资者情绪|恐慌|传闻|据报道/i.test(
    text,
  );
}

/** Preserve the visible list's reference numbers. A calendar date cannot establish release before the close. */
export function priorDisclosures(notices: Notice[], eventDay: string) {
  return notices.flatMap(({ title, date }, i) => (date < eventDay ? [{ index: i + 1, title }] : []));
}
