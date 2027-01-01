import { chinaMarketDate } from "./financial-data-quality";
import { mainlandCloseWindow } from "./peer-selection";

export function closeWindow(ticker: string, now: Date) {
  const offset = ticker.endsWith(".HK") ? 3600000 : 0;
  const { start, end } = mainlandCloseWindow(new Date(now.getTime() - offset));
  const day = new Date(end);
  const weekday = day.getUTCDay();
  if (weekday === 0 || weekday === 6) day.setUTCDate(day.getUTCDate() - (weekday === 0 ? 2 : 1));
  return { start, end: day.toISOString().slice(0, 10) };
}
type Snapshot = {
  price: number;
  volume: number;
  timestamp: string;
  date: string;
  kind: "snapshot";
  source: "tencent";
};
export function parseBatch(text: string, tickers: string[], now: Date) {
  const map = new Map<string, Snapshot>();
  const today = chinaMarketDate(now);
  for (const row of text.split(";")) {
    const match = row.trim().match(/^v_(sh|sz)(\d{6})="([^"]+)"$/);
    if (!match) continue;
    const ticker = match[2] + "." + match[1].toUpperCase();
    const fields = match[3].split("~");
    const time = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(fields[30] ?? "");
    if (!time || !tickers.includes(ticker) || fields[2] !== match[2]) continue;
    const date = time[1] + "-" + time[2] + "-" + time[3];
    const timestamp = date + "T" + time[4] + ":" + time[5] + ":" + time[6] + "+08:00";
    const seconds = Date.parse(timestamp);
    const price = Number(fields[3]),
      volume = Number(fields[6]);
    if (
      date !== today ||
      !Number.isFinite(seconds) ||
      seconds > now.getTime() ||
      !Number.isFinite(price) ||
      price <= 0 ||
      !Number.isFinite(volume) ||
      volume < 0
    )
      continue;
    map.set(ticker, { price, volume, timestamp, date, kind: "snapshot", source: "tencent" });
  }
  return map;
}
export async function batchFallback(tickers: string[], now: Date) {
  const ids = tickers
    .filter((t) => /^\d{6}\.(SH|SZ)$/.test(t))
    .map((t) => t.slice(-2).toLowerCase() + t.slice(0, 6));
  const empty = new Map<string, Snapshot>();
  if (!ids.length || process.env.PUBLIC_QUOTE_BACKUP_ENABLED === "false") return empty;
  try {
    const response = await fetch("https://qt.gtimg.cn/q=" + ids.join(","), {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(2300),
    });
    if (!response.ok) return empty;
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > 512000) return empty;
    return parseBatch(new TextDecoder("gbk").decode(buffer), tickers, now);
  } catch {
    return empty;
  }
}
