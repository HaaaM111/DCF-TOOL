import type { NextRequest } from "next/server";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import { principal } from "@/lib/investment-auth";
import { readBook } from "@/lib/investment-store";
import { replay } from "@/lib/investment";
import { loadMarketQuotes } from "@/lib/market-quote-service";
import { latestForecast } from "@/lib/investment-forecast-service";
import { forecastBrief, sizePosition, sizingRequest } from "@/lib/investment-sizing";

export const runtime = "nodejs";
export async function POST(req: NextRequest) {
  const guard = await guardRequest(req);
  if (guard) return guard;
  const owner = principal(req);
  if (!owner) return jsonError("需要登录", 401);
  const input = sizingRequest.safeParse(await req.json().catch(() => null));
  if (!input.success) return jsonError("请检查股票代码与仓位参数", 422);
  try {
    const { ticker, version, params } = input.data;
    const { events, companies, today } = await readBook(owner);
    if (version !== (events.at(-1)?.seq ?? 0)) return jsonError("账本有变化，请刷新工作台", 409);
    const stock = companies.find((x) => x.ticker === ticker);
    if (!stock) return jsonError("请选择已有档案的标的", 422);
    const book = replay(events);
    const tickers = [
      ...new Set([
        ticker,
        ...Object.values(book.positions)
          .filter((p) => p.shares > 0)
          .map((p) => p.ticker),
      ]),
    ];
    const [quotes, latest] = await Promise.all([loadMarketQuotes(tickers), latestForecast(owner, ticker)]);
    const reviewed = events
      .filter(
        (e) => (e.command.type === "plan" || e.command.type === "review") && e.command.ticker === ticker,
      )
      .at(-1);
    const result = sizePosition(
      book,
      companies,
      quotes,
      today,
      stock,
      params,
      latest ? forecastBrief(latest.last, latest.revision) : null,
      reviewed?.date ?? null,
    );
    const response = jsonOk(result);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch {
    return jsonError("暂时无法核验持仓与预测，请稍后重试", 503);
  }
}
