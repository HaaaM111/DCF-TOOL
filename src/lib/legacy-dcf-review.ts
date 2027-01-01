import { calcDcf } from "./dcf";
import type { CompanyBasics, DcfAssumptions, DcfOutput } from "@/types/dcf";

export const nonpositiveCashFlowReason = "简化 DCF 要求起始现金流为正。请在经营估值中逐年预测经营利润和再投资，核验现金流何时转正以及终值是否可持续。";
export const equityShortfallReason = "当前模型的股权剩余价值未超过零。请核验现金、净债务和经营预测，并评估偿债压力。";

export function reviewLegacyDcf(assumptions: DcfAssumptions, company: CompanyBasics): { issue: string } | { output: DcfOutput } {
  if (assumptions.baseFcf <= 0) return { issue: nonpositiveCashFlowReason };
  const output = calcDcf(assumptions, company);
  if (output.forward.fcfY20 <= 0 || output.forward.pvTerminal <= 0) {
    return { issue: "简化 DCF 的终值现金流未达到正向稳态，请核验末期现金流和派现率。" };
  }
  if (output.forward.adjustedTargetPrice <= 0) return { issue: equityShortfallReason };
  return { output };
}
