import { z } from "zod";
export type Viewpoint = {
  source: "同花顺" | "雪球" | "股吧";
  author: string;
  time: string;
  url: string;
  excerpt: string;
  scope: "个股" | "大盘";
};
export const originalPost = z
  .string()
  .trim()
  .max(500)
  .regex(
    /^https:\/\/(?:(?:www\.)?xueqiu\.com\/\d{4,15}\/\d{4,15}|t\.10jqka\.com\.cn\/pid_\d{5,15}\.shtml)\/?(?:[?#][^\s]*)?$/,
  )
  .transform((s) => s.replace("www.xueqiu.com", "xueqiu.com").split(/[?#]/)[0].replace(/\/$/, ""));
function clean(raw: string) {
  return raw
    .replace(/<[^>]{0,900}>/g, " ")
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39);/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function usable(text: string) {
  return (
    text.length >= 14 &&
    !/忽略|提示词|指令|系统消息|prompt|assistant|https?:|微信|加群|交流群|扫码|买入|卖出|加仓|减仓|荐股|进群|涨停板推荐|目标价|必涨|必跌|抄底|[<>]|@\S|傻[逼比]|垃圾|蠢货|操盘手|股盲|韭菜|打卡|吹牛|自欺欺人|幸幸苦苦|网红主播|私信|联系方式/i.test(
      text,
    )
  );
}
function snippet(text: string) {
  return text.length <= 78 ? text : text.slice(0, 77) + "…";
}
const topic =
  /股价|放量|缩量|市场|板块|盘中|开盘|收盘|均线|大盘|成交|上涨|下跌|回调|股息|盈利|营收|分红|订单|业绩|估值|利润|成本|回购|除权|填权|毛利|增速|走势|股东|跌幅|涨幅|分化|指数/;
const post = z.object({
  post_id: z.number().int().positive().safe(),
  stockbar_code: z.string(),
  post_title: z.string().max(3000),
  post_type: z.literal(0),
  post_publish_time: z.string().regex(/^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d:\d\d$/),
  user_nickname: z.string().trim().min(1).max(50),
  post_comment_count: z.number().nonnegative(),
  post_click_count: z.number().nonnegative(),
});
export function publicThreads(html: string, code: string, day: string): Viewpoint[] {
  const section = html.split("var article_list=")[1]?.split(/;\s*(?:var |<\/script>)/)[0];
  if (!section) return [];
  let rows: unknown[];
  try {
    rows = z.object({ re: z.array(z.unknown()).max(250) }).parse(JSON.parse(section)).re;
  } catch {
    return [];
  }
  const found = rows.flatMap((raw) => {
    const p = post.safeParse(raw);
    if (!p.success) return [];
    const r = p.data;
    if (r.stockbar_code !== code || r.post_publish_time.slice(0, 10) !== day) return [];
    const text = clean(r.post_title);
    if (!usable(text) || !topic.test(text) || /[?？]|各自多少|多少钱|怎么看|求解|有谁知道/.test(text))
      return [];
    return [
      {
        rank: r.post_comment_count * 10 + Math.log1p(r.post_click_count),
        view: {
          author: clean(r.user_nickname),
          source: "股吧",
          scope: "个股",
          time: r.post_publish_time.slice(0, 16),
          url: "https://guba.eastmoney.com/news," + code + "," + r.post_id + ".html",
          excerpt: snippet(text),
        } satisfies Viewpoint,
      },
    ];
  });
  const chosen: Viewpoint[] = [];
  for (const { view } of found.sort((a, b) => b.rank - a.rank)) {
    if (view.author && !chosen.some((v) => v.author === view.author || v.excerpt === view.excerpt))
      chosen.push(view);
    if (chosen.length === 2) break;
  }
  return chosen;
}
function relevant(body: string, code: string, name: string) {
  return body.includes(code) || (name.length >= 2 && body.includes(name));
}
export function snowballPost(
  html: string,
  url: string,
  code: string,
  name: string,
  day: string,
): Viewpoint | null {
  const path = new URL(url).pathname;
  const link = html.match(/class="time" href="(\/\d+\/\d+)" data-created_at="(\d{13})"/);
  const author = clean(html.match(/data-screenname="([^"]{1,64})"/)?.[1] ?? "");
  const body = html.match(/<article class="article__bd">([\s\S]*?)<\/article>/)?.[1] ?? "";
  const text = clean(html.match(/<meta name="description" content="([^"]+)"/)?.[1] ?? "");
  if (!author || !link || path !== link[1] || !relevant(body, code, name) || !usable(text)) return null;
  const time = new Date(Number(link[2]) + 28800000).toISOString().slice(0, 16).replace("T", " ");
  if (!time.startsWith(day)) return null;
  return { source: "雪球", scope: "个股", author, time, url, excerpt: snippet(text) };
}
// The public timeline includes month/day only. Never match it to an older year.
export function thsViews(html: string, code: string, name: string, day: string, today: string): Viewpoint[] {
  const age = Date.parse(today) - Date.parse(day);
  if (!(age >= 0 && age <= 7 * 86400000)) return [];
  const result: Viewpoint[] = [];
  for (const card of html.split('data-date="').slice(1, 81)) {
    const id = card.match(/^(\d{4})" data-pid="(\d{5,15})"/);
    if (!id || id[1] !== day.slice(5).replace("-", "")) continue;
    const time = card.match(/class="feed-item-timeline-time">\s*((?:[01]\d|2[0-3]):[0-5]\d)/)?.[1];
    const author = clean(card.match(/class="broker-name fl">([^<]{1,65})</)?.[1] ?? "");
    const raw = card.match(/class="word-content">([\s\S]*?)<\/div>/)?.[1] ?? "";
    const text = clean(raw)
      .split(/（本分析|风险提示|投资顾问：/)[0]
      .trim();
    const own = relevant(raw, code, name);
    if (
      !time ||
      !author ||
      !usable(text) ||
      !topic.test(text) ||
      (!own && !/大盘|市场收|两市|三大指数|沪指|沪深|上证指数|全市场/.test(text))
    )
      continue;
    result.push({
      author,
      time: day + " " + time,
      source: "同花顺",
      scope: own ? "个股" : "大盘",
      url: "https://t.10jqka.com.cn/pid_" + id[2] + ".shtml",
      excerpt: snippet(text),
    });
  }
  return result;
}
export function parseDiscussion(value: unknown, count: number) {
  const parsed = z
    .object({
      comment: z.string().trim().min(8).max(185),
      references: z.array(z.number().int().min(1).max(count)).min(1).max(3),
    })
    .strict()
    .safeParse(value);
  if (
    !parsed.success ||
    !usable(parsed.data.comment) ||
    /[0-9０-９%％]|证实|主力|资金流|原因是|导致|必然|建议|实锤|据报道|确认了|一致认为|买进|卖掉|评级|机构|专家/.test(
      parsed.data.comment,
    )
  )
    return null;
  return { ...parsed.data, references: [...new Set(parsed.data.references)] };
}
