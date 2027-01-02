export const AGENT_MODES = [
  "general",
  "valuation",
  "quality",
  "catalyst",
  "committee",
] as const;

export type AgentMode = (typeof AGENT_MODES)[number];

export interface AgentModeMeta {
  key: AgentMode;
  label: string;
  shortLabel: string;
  description: string;
  promptStructure: string;
  quickPrompts: readonly string[];
}

export const AGENT_MODE_META: Record<AgentMode, AgentModeMeta> = {
  general: {
    key: "general",
    label: "综合投研",
    shortLabel: "综合",
    description: "结合公司基本面、主估值口径、同行倍数与公告做综合买方研究",
    promptStructure:
      "先给核心研究结论，再依次列出已核验的财务与估值事实、关键假设风险与待验证事项。",
    quickPrompts: [
      "结合财务质量、估值和同行倍数，给一份简要买方体检",
      "经营现金流能覆盖净利润吗？自由现金流和负债安全边际如何？",
    ],
  },
  valuation: {
    key: "valuation",
    label: "深度估值",
    shortLabel: "估值",
    description: "拆解主估值口径、逆向隐含预期、同行交叉验证与 What-if 情景试算",
    promptStructure:
      "按以下结构输出：核心估值结论 → 主估值与逆向隐含预期拆解 → 同行相对估值交叉验证 → 情景试算/敏感性区间 → 核心假设证伪点。",
    quickPrompts: [
      "拆解主估值口径、逆向隐含预期与同行相对估值差异",
      "做情景试算：如果折现率上调 100bps 且永续增长下调 50bps，目标价变化多少？",
    ],
  },
  quality: {
    key: "quality",
    label: "财报排雷",
    shortLabel: "排雷",
    description: "基于杜邦拆解、现金转化率、历史季度趋势与同行业质量分做会计与盈利质量诊断",
    promptStructure:
      "按以下结构输出：盈利质量与杜邦拆解 → 现金流与资产负债安全边际 → 行业质量分与历史趋势 → 重点排雷与需核查科目。",
    quickPrompts: [
      "做一次全面财报排雷与杜邦拆解，重点核查现金转化率和有息负债",
      "拉取近几年历史财报趋势与细分行业质量分，对比同行中位数",
    ],
  },
  catalyst: {
    key: "catalyst",
    label: "公告预期差",
    shortLabel: "预期差",
    description: "核对最新公告信号、盈利预测与券商一致预期差，识别需要复核的模型假设",
    promptStructure:
      "按以下结构输出：最新公告与信号拆解 → 个人盈利预测与券商一致预期差 → 对核心估值假设的潜在影响（仅提示复核，不自动修改）。",
    quickPrompts: [
      "对比已保存的盈利预测与券商一致预期差，并结合最近公告分析催化与风险",
      "梳理已入库公告里的预期差信号，指出哪些模型假设最需要复核",
    ],
  },
  committee: {
    key: "committee",
    label: "投委会辩论",
    shortLabel: "投委会",
    description: "从买方投委会视角组织多空质询、列出核心证伪条件与关键跟踪指标",
    promptStructure:
      "按以下结构输出：核心投资逻辑综述 → 多方核心论据（带证据引用） → 空方犀利质询与潜在陷阱 → 证伪条件与下次复核观察指标。",
    quickPrompts: [
      "按买方投委会标准做一次多空质询，给出最关键的证伪条件和跟踪指标",
      "结合最新投委会纪要、估值分歧和财报质量，指出当前最大的下修风险",
    ],
  },
};
