import "server-only";
import { getPeerData } from "./industry-library";
import { comparableFromSample } from "./industry-snapshot";
import { compareMultiples, peerFundamentalDistances, type Comparable } from "./relative-multiples";

type Company = { id: string; ticker: string; name: string; industry: string };

export async function calculatePeerValuation(company: Company) {
  const ticker = company.ticker.toUpperCase();
  const library = await getPeerData(company);
  const { industry, snapshot: stored } = library;
  const own = stored?.samples.find((item) => item.ticker === ticker);
  const subject: Comparable = own && industry ? comparableFromSample(own, industry)
    : { ticker, name: company.name, marketCap: 0, e0: 0, bookValue: 0, revenue: 0 };
  const peers = own && industry ? stored!.samples.filter((item) => item.ticker !== ticker)
    .map((item) => comparableFromSample(item, industry)) : [];
  const multiples = compareMultiples(subject, peers);
  const distances = peerFundamentalDistances(subject, peers);
  const peerEvidence = [
    ...(!stored ? library.candidates.slice(1).map(item => ({ ...item, financialSource: undefined, quoteSource: undefined, excluded: "待获取同口径财报与行情" })) : []),
    ...(stored?.samples.filter((item) => item.ticker !== ticker).map((item) => ({
      ticker: item.ticker, name: item.name, reason: item.reason,
      financialSource: item.financialSource, quoteSource: item.quoteSource, excluded: own ? undefined : "标的缺少同口径数据",
    })) ?? []),
    ...(stored?.excluded.filter((item) => item.ticker !== ticker)
      .map((item) => ({ ...item, financialSource: undefined, quoteSource: undefined })) ?? []),
  ].map((item) => ({ ...item, fundamentalDistance: distances.get(item.ticker) ?? null }))
    .sort((a, b) => (a.fundamentalDistance ?? Infinity) - (b.fundamentalDistance ?? Infinity));

  return { subject, peers, multiples, evidence: {
    relativePrice: own && multiples.relativeValue !== null ? multiples.relativeValue / own.shares : null,
    business: library.business, industry: industry ?? "", period: stored?.period ?? null, quoteDate: stored?.date ?? null, currency: "CNY",
    sources: own ? { financial: own.financialSource, quote: own.quoteSource } : null,
    libraryMode: library?.mode ?? null, collectedAt: stored?.collectedAt ?? null,
    unavailableReason: !industry ? "暂无可用的 A 股细分行业，请核对行业分类"
      : !stored && library.candidates.length < 2 ? "未找到业务足够相近的同行，未用宽行业凑数"
      : !stored ? "已列出同行候选，尚未取得同口径年报与收盘价"
      : !own ? "标的未取得与行业样本同日、同报告期的数据" : multiples.relativeValue === null ? "每项估值至少需要三家有效同行，样本不足仅展示资料" : null,
    peerEvidence,
  } };
}
