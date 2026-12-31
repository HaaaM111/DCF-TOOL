type Facts = {
  name: string;
  e0: number;
  shares: number;
  cfo: number;
  capex: number;
  revenue: number;
  bookValue: number;
  debt: number;
  cash: number;
};
/** Answer direct financial lookups from the same server observation as the research tools. */
export function financialLookup(q: string, c: Facts) {
  if (
    !/每股收益|EPS|净利润|现金流|净利率|营业收入|营收|净资产收益率|ROE|有息负债/i.test(q) ||
    /同比|环比|季度|[0-9]|去年|明年|今年|上年|增长|增速|预测|对比|原因|为什么|分析|估值|行业|同行|股价|公告|风险|如何影响|变化|走势|DCF|推算|预期|假设/i.test(
      q,
    )
  )
    return null;
  const lines: string[] = [];
  const n = (x: number) => x.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  const ratio = (v: number, b: number) => (b > 0 ? n((100 * v) / b) + "%" : "暂无法计算");
  if (/营收|营业收入|净利率/.test(q))
    lines.push("营业收入 " + n(c.revenue) + " 亿元，净利率 " + ratio(c.e0, c.revenue) + "。");
  if (/每股收益|EPS|净利润/i.test(q))
    lines.push(
      "归母净利润 " +
        n(c.e0) +
        " 亿元" +
        (c.shares > 0
          ? "，按总股本 " + n(c.shares) + " 亿股折算，每股收益约 " + n(c.e0 / c.shares) + " 元。"
          : "，缺少总股本，无法折算每股收益。"),
    );
  if (/净资产收益率|ROE/i.test(q))
    lines.push("按期末净资产计算的净资产收益率为 " + ratio(c.e0, c.bookValue) + "。");
  if (/现金流/.test(q) && !c.cfo) lines.push("经营现金流为零或缺失，请核实财报原值。");
  else if (/现金流/.test(q))
    lines.push(
      "经营现金流净额 " +
        n(c.cfo) +
        " 亿元" +
        (c.e0 > 0
          ? "，" +
            (c.cfo >= c.e0 ? "覆盖" : "低于") +
            "同期归母净利润，现金流与利润之比为 " +
            n(c.cfo / c.e0) +
            " 倍"
          : "") +
        "。扣除资本开支 " +
        n(c.capex) +
        " 亿元后，剩余 " +
        n(c.cfo - c.capex) +
        " 亿元。",
    );
  if (/有息负债/.test(q)) lines.push("有息负债 " + n(c.debt) + " 亿元，货币资金 " + n(c.cash) + " 亿元。");
  return lines.length ? c.name + " · 已保存财务数据\n\n" + lines.join("\n\n") : null;
}
