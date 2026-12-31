import { supportedComment, priorDisclosures } from "../src/lib/investment-event";
import { financialLookup } from "../src/lib/agent/financial-lookup";
import { compareMoves, marketSignals } from "../src/lib/investment-event";
import test from "node:test";
import assert from "node:assert/strict";
import { marketMove, pickNotices, describeMove } from "../src/lib/investment-event";
import { quality } from "../src/lib/investment-analytics";
import type { Stock } from "../src/lib/investment";
const days = [1, 2, 3, 4, 5, 8, 9].map((i) => ({
  date: "2026-06-0" + i,
  volume: i === 8 ? 200 : 100,
  open: 10,
  close: i === 8 ? 9 : 10,
}));
test("event aligns stock and index closes across weekends and ignores future data", () => {
  const move = marketMove([...days].reverse(), days, "2026-06-08")!;
  assert.equal(move.prior, "2026-06-05");
  assert.equal(move.ratio, 2);
  assert.equal(move.excess, 0);
  assert.ok(describeMove(move).join("").includes("-10.00%"));
  assert.equal(marketMove(days, days.slice(5), "2026-06-08")!.market, null);
  assert.equal(marketMove(days, [], "2026-06-06"), null);
  assert.equal(marketMove(days, [], "2026-06-01"), null);
});
test("review reports never invent volume ratios or intraday changes", () => {
  const m = marketMove(
    days.map(({ date, close }) => ({ date, close })),
    [],
    "2026-06-08",
  )!;
  assert.equal(m.gap, null);
  assert.equal(m.intraday, null);
  assert.equal(m.ratio, null);
  assert.equal(describeMove(m).length, 1);
});
test("only linked exchange disclosures in event window are displayed", () => {
  const a = { date: "2026-06-08", title: "公告", url: "http://static.cninfo.com.cn/a.pdf" };
  const notices = pickNotices(
    [a, a, { ...a, title: "另", url: "javascript:invalid" }, { ...a, title: "晚", date: "2026-06-09" }],
    "2026-06-05",
    "2026-06-08",
  );
  assert.equal(notices.length, 2);
  assert.equal(notices[0].url, "https://static.cninfo.com.cn/a.pdf");
  assert.equal(notices[1].url, "");
});
test("screening explains exactly the points used to rank", () => {
  const c = {
    industry: "制造业",
    financials: { profit: 12, sales: 150, book: 100, cfo: 12, capex: 5, debt: 60, shares: 1 },
  } as Stock;
  const pass = quality(c);
  assert.equal(pass.score, 100);
  const miss = quality({ ...c, financials: { ...c.financials!, cfo: 11, debt: 61 } });
  assert.deepEqual(miss.checks, [true, true, false, false]);
  assert.equal(miss.score, 50);
  assert.equal(quality({ ...c, industry: "银行" }).score, null);
});

test("peer median excludes non-trading peers and requires two matches", () => {
  const m = marketMove(days, days, "2026-06-08")!;
  const peers = [
    { name: "同行甲", bars: days },
    { name: "同行乙", bars: days.map((d) => ({ ...d, close: 10 })) },
    { name: "停牌", bars: days.slice(0, 5) },
  ];
  assert.equal(compareMoves(m, peers.slice(1)), null);
  assert.ok(compareMoves(m, peers)?.fact.includes("-5.00%"));
  assert.ok(marketSignals(m).includes("明显放量"));
  assert.ok(marketSignals(m).includes("盘中下跌"));
});
test("direct financial questions use the current company, leaving forecasts to the agent", () => {
  const c = {
    name: "测试企业",
    shares: 100,
    e0: 120,
    cfo: 240,
    capex: 100,
    bookValue: 400,
    debt: 120,
    cash: 20,
    revenue: 2000,
  };
  const reply = financialLookup("每股收益是多少，现金流如何？", c)!;
  assert.ok(reply.includes("1.2 元") && reply.includes("2 倍") && reply.includes("140 亿元"));
  assert.equal(financialLookup("明年每股收益预测", c), null);
  assert.ok(financialLookup("现金流如何？", { ...c, cfo: 0 })!.includes("核实"));
});

test("event commentary does not attribute a move to unidentified investors", () => {
  assert.equal(supportedComment("机构观点较谨慎"), false);
  assert.equal(supportedComment("主力出逃"), false);
  assert.equal(supportedComment("放量下跌且弱于同行，需要核对是否存在公司层面的消息。"), true);
});

test("same-day notices remain visible but are excluded from causal analysis", () => {
  const input = [
    { date: "2026-06-08", title: "当天公告", url: "" },
    { date: "2026-06-07", title: "此前公告", url: "" },
  ];
  assert.deepEqual(priorDisclosures(input, "2026-06-08"), [{ index: 2, title: "此前公告" }]);
  assert.equal(supportedComment("本公告为盘后披露信息"), false);
});
