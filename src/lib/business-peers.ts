import { z } from "zod";
import { isMainlandTicker, type PeerCandidate } from "./peer-selection";
import { industryCatalog, industryForIssuer } from "./industry-catalog";
import { isEastMoneyEnabled } from "./eastmoney-client";

type Issuer = { ticker: string; name: string; industry: string };
export type BusinessProfile = { ticker: string; name: string; board: string; business: string };
const boardPattern = /^[\p{L}\p{N}._&、（）()+ -]{1,50}$/u;
const profileSchema = z
  .object({
    SECUCODE: z.string().regex(/^(?:60\d{4}|68\d{4})\.SH$|^(?:00\d{4}|30\d{4})\.SZ$/),
    SECURITY_NAME_ABBR: z.string().trim().min(1).max(80),
    BOARD_NAME_LEVEL: z.string().trim().regex(boardPattern),
    MAIN_BUSINESS: z.string().trim().min(2).max(10000),
  })
  .transform((row) => ({
    ticker: row.SECUCODE,
    name: row.SECURITY_NAME_ABBR,
    board: row.BOARD_NAME_LEVEL,
    business: row.MAIN_BUSINESS.slice(0, 600),
  }));

// Only fixed filters and validated symbols / industry paths reach the upstream query.
const cache = new Map<string, { expires: number; rows: Promise<BusinessProfile[]> }>();
async function profiles(field: "SECUCODE" | "BOARD_NAME_LEVEL", value: string) {
  if (!isEastMoneyEnabled() || !(field === "SECUCODE" ? isMainlandTicker(value) : boardPattern.test(value)))
    return [];
  const key = field + ":" + value;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.rows;
  const params = new URLSearchParams({
    reportName: "RPT_F10_BASIC_ORGINFO",
    pageSize: "1000",
    columns: "SECUCODE,SECURITY_NAME_ABBR,BOARD_NAME_LEVEL,MAIN_BUSINESS",
    filter: "(" + field + '="' + value + '")',
  });
  const rows = fetch("https://datacenter-web.eastmoney.com/api/data/v1/get?" + params, {
    cache: "no-store",
    signal: AbortSignal.timeout(4500),
  })
    .then(async (response) => {
      if (!response.ok) return [];
      const result = z
        .object({ result: z.object({ data: z.array(z.unknown()).max(1000) }) })
        .parse(await response.json());
      return result.result.data.flatMap((raw) => {
        const item = profileSchema.safeParse(raw);
        return item.success && (field === "SECUCODE" ? item.data.ticker : item.data.board) === value
          ? [item.data]
          : [];
      });
    })
    .catch(() => []);
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  cache.set(key, { expires: Date.now() + 6 * 3600000, rows });
  if (!(await rows).length) cache.delete(key);
  return rows;
}

export function industryMembers(board:string){return profiles("BOARD_NAME_LEVEL",board)}
export async function businessProfile(ticker: string) {
  return (await profiles("SECUCODE", ticker.toUpperCase()))[0] ?? null;
}

// Product words take precedence over generic text similarity within a provider sub-industry.
const products =
  "曲轴 齿轮 离合器 锻件 汽车玻璃 汽车电子 控制器 控制系统 智能座舱 车载 车灯 商用车 乘用车 新能源汽车 电动汽车 锂电池 动力电池 储能电池 正极材料 负极材料 逆变器 光伏组件 光模块 光器件 光通信 激光器 服务器 数据中心 印制电路板 PCB 半导体设备 芯片设计 集成电路 晶圆 证券经纪 白酒 水电 火电 核电 风电 煤炭 乳制品 空调 冰箱 洗衣机".split(
    " ",
  );
function terms(business: string) {
  const clean = business
    .toUpperCase()
    .replace(
      /主要从事|主要包括|主要有|主要|公司|从事|业务|产品|包括|提供|生产|研发|制造|加工|销售|服务|经营|开发|设计|技术|相关|以及|各类|领域|为主|应用|解决方案|零部件|配套|专业|一体化|核心|综合|国内|市场|专注|客户|行业|各种|高端|系列|材料的|用于/g,
      " ",
    );
  const words = new Set<string>();
  for (const word of clean.split(/[^\p{L}\p{N}]+|[的和与及等为]/u)) {
    for (let i = 0; i + 3 <= word.length; i++) words.add(word.slice(i, i + 3));
  }
  return { words, tags: products.filter((p) => clean.includes(p)) };
}

export function rankBusinessPeers(own: BusinessProfile, rows: BusinessProfile[]): PeerCandidate[] {
  const target = terms(own.business);
  const seen = new Set([own.ticker]);
  const leaf = own.board.split("-").at(-1);
  return rows
    .flatMap((row) => {
      if (!isMainlandTicker(row.ticker) || seen.has(row.ticker) || own.board !== row.board) return [];
      seen.add(row.ticker);
      const other = terms(row.business);
      const tags = target.tags.filter((tag) => other.tags.includes(tag));
      const shared = [...target.words].filter(
        (word) =>
          other.words.has(word) &&
          !/有限公|高新技|全产业|产业链|供应商|国内外|解决方|一站式|为客户|零组件|零配件|为用户/.test(word),
      );
      if (target.tags.length && !tags.length) return [];
      if (!tags.length && !shared.length) return [];
      const score =
        tags.length * 3 + shared.length / Math.sqrt(Math.max(1, target.words.size * other.words.size));
      const reason = leaf + " · 主营重合「" + (tags.length ? tags : shared).slice(0, 3).join("、") + "」";
      return [{ ticker: row.ticker, name: row.name, score, reason }];
    })
    .sort((a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker))
    .slice(0, 7)
    .map(({ ticker, name, reason }) => ({ ticker, name, reason }));
}

export async function peerGroup(issuer: Issuer, workspace: Issuer[]) {
  const ticker = issuer.ticker.toUpperCase();
  const profile = await businessProfile(ticker);
  const industry = industryForIssuer(issuer);
  const reviewed = industry ? [...(industryCatalog([]).get(industry)?.values() ?? [])] : [];
  const group = new Map<string, PeerCandidate>();
  if (profile) {
    const matches = rankBusinessPeers(profile, await profiles("BOARD_NAME_LEVEL", profile.board));
    for (const peer of matches) group.set(peer.ticker, peer);
  }
  // Reviewed product groups remain usable during upstream outages. Never pad a broad industry.
  if (reviewed.some((p) => p.ticker === ticker) || !profile) {
    for (const peer of reviewed)
      if (peer.ticker !== ticker && !group.has(peer.ticker)) group.set(peer.ticker, peer);
  }
  if (!profile && industry && !reviewed.length) {
    for (const peer of industryCatalog(workspace).get(industry)?.values() ?? []) {
      if (peer.ticker !== ticker) group.set(peer.ticker, peer);
    }
  }
  return {
    industry: profile?.board ?? industry,
    business: profile?.business ?? null,
    candidates: [{ ticker, name: issuer.name, reason: "估值标的" }, ...[...group.values()].slice(0, 8)],
  };
}
