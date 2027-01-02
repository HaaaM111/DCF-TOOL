import { reviewAssumptions } from "@/lib/assumption-review";
import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { calcDcf } from "@/lib/dcf";
import { simulateWithJumps,simulationConfigSchema } from "@/lib/jump-simulation";
import { calcSensitivityHeatmap } from "@/lib/valuation-validation";
import type { Comparable } from "@/lib/relative-multiples";
import type { calculatePeerValuation } from "@/lib/peer-valuation-service";
import { syncCompanyAnnouncements } from "@/lib/announcement/sync-service";
import { analyzeCompanyAnnouncements } from "@/lib/announcement/analyze-service";
import { parseFinancialDocument } from "./document-tool";
import type { LlmConfig } from "@/lib/ai-client";
import type { DcfAssumptions,CompanyBasics } from "@/types/dcf";
import { operatingSensitivity } from "@/lib/operating-scenarios";
import { analyzeOperatingModel, operatingInputAudit, operatingSimulationReport, type OperatingModelInput } from "@/lib/operating-model-input";
import { calculateOperatingValuation } from "@/lib/operating-valuation";
import type { PrimaryValuation } from "@/lib/primary-valuation";
import { scoreIndustry, statements } from "@/lib/fundamental-research";
import { latestForecast } from "@/lib/investment-forecast-service";
import { minuteSchema } from "@/lib/investment-minutes";
import { chinaMarketDate } from "@/lib/financial-data-quality";
import { prisma } from "@/lib/prisma";
import {
  computeFinancialDiagnostics,
  resolveFinancialProfile,
  simulateWhatIfValuation,
  summarizeStatements,
  whatIfInputSchema,
  type FinancialProfile,
} from "./financial-framework";

const isMainlandAShare = (ticker: string) => /^\d{6}\.S[HZ]$/.test(ticker.toUpperCase());

export interface ToolContext {
  companyId:string;
  owner?:string;
  assumptions:DcfAssumptions|null;
  primary:PrimaryValuation;
  operatingInput:OperatingModelInput|null;
  company:CompanyBasics&Comparable&{name?:string;ticker?:string;industry?:string;marketCap?:number;cash?:number;debt?:number;revenue?:number;bookValue?:number;cfo?:number;capex?:number;da?:number;kd?:number;taxRate?:number};
  profile?:FinancialProfile;
  peerValuation:()=>ReturnType<typeof calculatePeerValuation>;
  cfg:LlmConfig;
  signal:AbortSignal;
  announcements:unknown[];
}
export function createValuationTools(ctx:ToolContext,observe:(name:string,result:unknown)=>string,status:(text:string)=>void){
  const legacy = ctx.primary.kind === "legacy" ? ctx.assumptions : null;
  const operating = ctx.operatingInput;
  const profile = ctx.profile ?? resolveFinancialProfile(ctx.company.industry ?? "");
  const ticker = (ctx.company.ticker ?? "").toUpperCase();
  const unavailable = { status: "insufficient_data", message: "缺少可用于此计算的已核验底稿或假设" };
  const execute=<T>(name:string,label:string,fn:(args:T)=>Promise<unknown>|unknown)=>async(args:T)=>{
    ctx.signal.throwIfAborted();status(label);
    try {
      const result = await fn(args);
      ctx.signal.throwIfAborted();
      const data = result && typeof result === "object" && !Array.isArray(result) ? result : { data: result };
      return { ...data, evidenceId: observe(name, data) };
    } catch {
      ctx.signal.throwIfAborted();
      const error = { status: "error", message: "工具执行失败或数据不可用，请检查参数与服务配置" };
      return { ...error, evidenceId: observe(name, error) };
    }
  };
  return {
    get_financial_context:tool({description:"读取公司财务数据、行业分析框架、财务质量初筛、已发布估值、来源和已分析公告信号。数值解读须引用工具证据。",inputSchema:z.object({}).strict(),execute:execute("get_financial_context","读取已保存财务与研究上下文…",()=>({company:ctx.company,profile:{key:profile.key,label:profile.label,valuationMethod:profile.valuationMethod,coreMetrics:profile.coreMetrics,redFlags:profile.redFlags},diagnostics:computeFinancialDiagnostics(ctx.company),primary:ctx.primary,announcements:ctx.announcements,review:legacy?reviewAssumptions(legacy,ctx.company):null}))}),
    financial_diagnostics:tool({description:"对公司已保存财报档案做确定性财务体检：盈利能力、现金流转化率（CFO/净利润、自由现金流、Capex/D&A）、净现金安全边际、估值倍数与会计排雷风险提示。",inputSchema:z.object({}).strict(),execute:execute("financial_diagnostics","正在执行财务质量与排雷体检…",()=>computeFinancialDiagnostics(ctx.company))}),
    industry_quality_and_statements:tool({description:"读取沪深A股近4年年度与近4期单季历史三表（含杜邦三因素拆解：ROE/净利率/资产周转率/权益乘数、应收与存货占比）以及细分行业质量评分与同行中位数。非沪深A股或数据源不可用时返回数据不足。",inputSchema:z.object({includeQuality:z.boolean().default(true),includeStatements:z.boolean().default(true)}).strict(),execute:execute<{includeQuality:boolean;includeStatements:boolean}>("industry_quality_and_statements","正在读取历史财报与细分行业质量分…",async({includeQuality,includeStatements})=>{
      if(!isMainlandAShare(ticker)){
        return {status:"insufficient_data",ticker,message:"历史三表与细分行业质量分目前仅覆盖沪深 A 股（.SH/.SZ），其他市场请结合已保存公司档案与同行估值分析。"};
      }
      const asOf = chinaMarketDate(new Date());
      const [quality, rawStatements] = await Promise.all([
        includeQuality ? scoreIndustry(ticker).catch(()=>null) : Promise.resolve(null),
        includeStatements ? statements(ticker).catch(()=>null) : Promise.resolve(null),
      ]);
      const statementSummary = rawStatements ? summarizeStatements(rawStatements, asOf) : null;
      if(!quality && !statementSummary){
        return {status:"insufficient_data",ticker,message:"公开历史财报与行业质量数据暂时不可用，请基于已保存档案继续分析。"};
      }
      return {
        status:"ok",
        ticker,
        asOf,
        quality: quality ? {
          industry: quality.industry,
          year: quality.year,
          model: "model" in quality ? quality.model : undefined,
          score: quality.score,
          universe: quality.universe,
          coverage: "coverage" in quality ? quality.coverage : undefined,
          annualRoe: "annualRoe" in quality ? quality.annualRoe : undefined,
          annualMargin: "annualMargin" in quality ? quality.annualMargin : undefined,
          reason: quality.reason,
          metrics: "metrics" in quality ? quality.metrics : [],
        } : null,
        statements: statementSummary,
      };
    })}),
    forecast_and_consensus:tool({description:"读取当前用户在该标的下保存的三表驱动盈利预测（未来三年营收/归母净利润/EPS）以及券商一致预期 EPS 与预期差。",inputSchema:z.object({}).strict(),execute:execute("forecast_and_consensus","正在核对盈利预测与一致预期差…",async()=>{
      if(!ctx.owner || !ticker){
        return {status:"insufficient_data",message:"当前上下文缺少用户或代码信息，无法读取已保存盈利预测。"};
      }
      const saved = await latestForecast(ctx.owner, ticker).catch(()=>null);
      if(!saved){
        return {status:"insufficient_data",ticker,message:"该标的尚未在投资工作台保存盈利预测版本。"};
      }
      const { last, revision } = saved;
      const consensusMap = new Map(last.consensus.map((item)=>[item.year, item.eps]));
      const yearly = last.rows.map((row)=>{
        const consensusEps = consensusMap.get(row.year) ?? null;
        const epsGapPct = consensusEps !== null && consensusEps > 0 ? Number(((row.eps / consensusEps) - 1).toFixed(6)) : null;
        return {
          year: row.year,
          revenue: row.revenue,
          parentNetProfit: row.parent,
          modelEps: row.eps,
          consensusEps,
          epsGapPct,
        };
      });
      return {
        status:"ok",
        ticker,
        unit:"亿元",
        revision,
        date: last.date,
        period: last.period,
        exitPe: last.inputs.exitPE,
        hurdleRatePctPoints: last.inputs.hurdle,
        quotePrice: last.quote?.price ?? null,
        quoteDate: last.quote?.date ?? null,
        yearly,
      };
    })}),
    committee_brief:tool({description:"读取当前标的最新归档的 AI 投委会研究纪要（研究逻辑、多空证据、证伪条件、催化剂与同行预检，不含账户持仓金额与余额）。",inputSchema:z.object({}).strict(),execute:execute("committee_brief","正在读取投委会研究纪要…",async()=>{
      if(!ctx.owner || !ticker){
        return {status:"insufficient_data",message:"缺少用户或代码信息，无法读取投委会纪要。"};
      }
      const last = await prisma.appSetting.findFirst({
        where:{key:{startsWith:`committee:v1:${ctx.owner}:${ticker}:`}},
        orderBy:{key:"desc"},
        select:{value:true},
      });
      if(!last){
        return {status:"insufficient_data",ticker,message:"该标的尚未归档投委会研究纪要，可直接基于财务、估值和公告开展多空质询。"};
      }
      const parsed = minuteSchema.safeParse(JSON.parse(last.value));
      if(!parsed.success){
        return {status:"insufficient_data",ticker,message:"已归档投委会纪要格式不可解析。"};
      }
      const m = parsed.data;
      return {
        status:"ok",
        ticker: m.ticker,
        date: m.at.slice(0, 10),
        period: m.period,
        state: m.state,
        price: m.price,
        priceDate: m.priceDate,
        modelPrice: m.model,
        relativePrice: m.relative,
        thesis: m.thesis,
        catalyst: m.catalyst,
        invalidation: m.invalidation,
        support: m.support,
        challenge: m.challenge,
        focus: m.focus,
        blockers: m.blockers,
        peers: m.peers,
        checks: m.checks,
      };
    })}),
    what_if_valuation:tool({description:"对当前主估值模型（经营估值或简化 DCF）执行无副作用情景试算（如调整 WACC/Ke、永续增长率、营收增速、营业利润率或退出 PE），返回基准值、情景值及变动幅度，不修改已保存参数。",inputSchema:whatIfInputSchema,execute:execute("what_if_valuation","正在运行 What-if 估值情景试算…",(args)=>simulateWhatIfValuation(args,{operatingInput:operating,assumptions:legacy,company:ctx.company}))}),
    calculate_dcf:tool({description:"读取主估值口径。已发布经营底稿用于 FCFF、ReOI 与 AOIG 勾稽，简化模型仅作参考。",inputSchema:z.object({}).strict(),execute:execute("calculate_dcf","正在计算 DCF…",()=>{
      if (operating) {
        const result=calculateOperatingValuation(operating);
        return {primary:ctx.primary,prices:result.prices,bridge:result.bridge,terminal:result.terminal,reconciliation:result.reconciliation,inputAudit:operatingInputAudit(operating),evidence:operating.evidence ?? []};
      }
      return legacy ? { primary: ctx.primary, legacy: calcDcf(legacy,ctx.company) } : { ...unavailable, primary: ctx.primary };
    })}),
    relative_valuation:tool({description:"按同行筛选依据、同日收盘价和同一年度财报计算PE/PB/PS及可用EV倍数，返回均值、中位数、来源与剔除原因。",inputSchema:z.object({}).strict(),execute:execute("relative_valuation","正在交叉验证同行倍数…",async()=>{const {multiples,evidence}=await ctx.peerValuation();return {...multiples,evidence};})}),
    monte_carlo:tool({description:"按已发布经营底稿的配置复放蒙特卡洛。泊松跳跃仅用于简化股东回报模型。",inputSchema:simulationConfigSchema,execute:execute("monte_carlo","正在运行蒙特卡洛模拟…",args=>operating
      ? operatingSimulationReport(analyzeOperatingModel(operating, false).simulation) ?? unavailable : legacy ? simulateWithJumps(legacy,ctx.company,args) : unavailable)}),
    sensitivity_analysis:tool({description:"计算主估值口径的折现率与永续增长率敏感性网格。",inputSchema:z.object({}).strict(),execute:execute("sensitivity_analysis","正在计算敏感性…",()=>operating
      ? {heatmap:operatingSensitivity(operating, false).map(({wacc,g,coherentPrice})=>({wacc,g,targetPrice:coherentPrice})),discountRate:"WACC"}
      : legacy ? {heatmap:calcSensitivityHeatmap(legacy,ctx.company),slices:calcDcf(legacy,ctx.company).sensitivity,discountRate:"Ke"} : unavailable)}),
    parse_financial_document:tool({description:"实验性：解析受信任HTTPS PDF/图片URL，以视觉模型提取带页码、单位、证据的财务字段。必须人工核对后使用。",inputSchema:z.object({url:z.string().url().max(2000)}).strict(),execute:execute<{url:string}>("parse_financial_document","正在实验性解析财报…",args=>parseFinancialDocument(args.url,ctx.cfg,ctx.signal))}),
    sync_announcements:tool({description:"仅在用户明确要求同步/拉取公告时采集入库。",inputSchema:z.object({days:z.number().int().min(1).max(90).default(30)}).strict(),execute:execute<{days:number}>("sync_announcements","正在同步公告…",args=>syncCompanyAnnouncements(ctx.companyId,args.days))}),
    analyze_announcements:tool({description:"仅在用户要求分析公告时，分析已存公告，生成信号，不修改估值假设。",inputSchema:z.object({announcementIds:z.array(z.string().max(100)).max(20).optional()}).strict(),execute:execute<{announcementIds?:string[]}>("analyze_announcements","正在分析公告信号…",args=>analyzeCompanyAnnouncements(ctx.companyId,{...args,config:ctx.cfg,signal:ctx.signal}))}),
  };
}
