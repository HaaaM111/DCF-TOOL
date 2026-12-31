export const modules = [
  ["plan", "回报与决策"],
  ["portfolio", "模拟组合"],
  ["track", "投后跟踪"],
  ["ledger", "决策流水"],
  ["screen", "基本面筛选"],
  ["performance", "组合绩效"],
  ["risk", "风险分析"],
  ["backtest", "历史回测"],
  ["allocation", "组合优化"],
  ["factors", "因子研究"],
  ["committee", "AI 投委会"],
  ["monitor", "监控简报"],
  ["forecast", "盈利预测"],
  ["sizing", "动态仓位"],
  ["cockpit", "投资驾驶舱"],
] as const;
export const groups = [
  { name: "投资决策", items: [14, 0, 13, 10] },
  { name: "选股研究", items: [4, 12, 9, 7] },
  { name: "组合管理", items: [1, 8, 6] },
  { name: "跟踪复盘", items: [11, 2, 5, 3] },
];
