import type { NextRequest } from "next/server";
import { guardRequest, jsonError, jsonOk } from "@/lib/api";
import { principal } from "@/lib/investment-auth";
import { readBook } from "@/lib/investment-store";
import { forecast } from "@/lib/investment-forecast-service";
import { ForecastError } from "@/lib/investment-forecast";
import { readPeerSnapshot } from "@/lib/industry-library";
import { peerGroup } from "@/lib/business-peers";
import { peerPrice } from "@/lib/investment-committee";
import { cockpitInput, factsFrom } from "@/lib/investment-cockpit";

export const runtime = "nodejs";
export async function POST(req: NextRequest) {
  const guard = await guardRequest(req);
  if (guard) return guard;
  const owner = principal(req);
  if (!owner) return jsonError("需要登录", 401);
  const parsed = cockpitInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return jsonError("请核对标的与账本版本", 422);
  const { ticker, version } = parsed.data;
  try {
    const { events, companies, today } = await readBook(owner);
    if ((events.at(-1)?.seq ?? 0) !== version) return jsonError("账本已变化，请刷新", 409);
    const c = companies.find((x) => x.ticker === ticker);
    if (!c || !/\.S[HZ]$/.test(ticker)) return jsonError("自动试算仅覆盖已建档的沪深非金融企业", 422);
    async function readPE() {
      if(!c)return null;
      const saved = await readPeerSnapshot(ticker,c.id);
      if (!saved || !c) return null;
      const group = await peerGroup(c, companies);
      const relative = peerPrice(c, group, saved, today);
      const method = relative?.methods.find((m) => m.name === "P/E");
      return method?.median && relative
        ? { date: relative.date, multiple: method.median, count: method.count }
        : null;
    }
    const [data, peer] = await Promise.all([
      forecast(owner, c, today, { ticker, action: "read" }),
      readPE().catch(() => null),
    ]);
    const res = jsonOk(factsFrom(data, peer, today));
    res.headers.set("Cache-Control", "private, no-store");
    return res;
  } catch (e) {
    if (e instanceof ForecastError) return jsonError(e.message, 422);
    return jsonError("自动试算暂不可用，可继续查看组合或手动建计划", 503);
  }
}
