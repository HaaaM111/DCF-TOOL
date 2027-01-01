import "server-only";
import { publicThreads, thsViews, snowballPost, originalPost, type Viewpoint } from "./public-viewpoints";
import { chinaMarketDate } from "./financial-data-quality";
import { isEastMoneyEnabled } from "./eastmoney-client";
const cache = new Map<string, { until: number; pending: Promise<string> }>();
async function read(url: string) {
  const cached = cache.get(url);
  if (cached && cached.until > Date.now()) return cached.pending;
  const pending = (async () => {
    const r = await fetch(url, {
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
      signal: AbortSignal.timeout(4200),
    });
    if (!r.ok || !r.body) return "";
    const reader = r.body.getReader();
    let total = 0;
    const parts: Uint8Array[] = [];
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > 750000) return "";
        parts.push(value);
      }
    } finally {
      void reader.cancel().catch(() => {});
    }
    return Buffer.concat(parts).toString("utf8");
  })().catch(() => "");
  if (cache.size >= 48) cache.delete(cache.keys().next().value!);
  cache.set(url, { pending, until: Date.now() + 240000 });
  return pending;
}
export async function publicViews(ticker: string, name: string, day: string, link?: string) {
  const code = ticker.slice(0, 6),
    today = chinaMarketDate(new Date());
  const recent = Date.parse(today) - Date.parse(day) <= 7 * 86400000;
  const target = link ? originalPost.parse(link) : null;
  const [ths, em, snow] = await Promise.all([
    recent ? read("https://t.10jqka.com.cn/") : "",
    recent && isEastMoneyEnabled() ? read("https://guba.eastmoney.com/list," + code + ",f.html") : "",
    target?.startsWith("https://xueqiu.com/")
      ? read(target.replace("https://xueqiu.com/", "https://www.xueqiu.com/"))
      : "",
  ]);
  const featured = thsViews(ths, code, name, day, today);
  const views: Viewpoint[] = [];
  const requested = target
    ? snow
      ? snowballPost(snow, target, code, name, day)
      : featured.find((v) => v.url === target)
    : null;
  if (requested) views.push(requested);
  for (const v of [
    featured.find((v) => v.scope === "个股"),
    ...publicThreads(em, code, day),
    featured.find((v) => v.scope === "大盘"),
  ]) {
    if (v && !views.some((x) => x.url === v.url || x.author === v.author || x.excerpt === v.excerpt))
      views.push(v);
  }
  return { views: views.slice(0, 4), unmatched: Boolean(target && !requested) };
}
