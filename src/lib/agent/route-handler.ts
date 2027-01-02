import {financialLookup} from "./financial-lookup";
import { reviewAssumptions } from "@/lib/assumption-review";
import { readMetrics } from "@/lib/financial-metrics";
import "server-only";
import { NextRequest } from "next/server";
import { createUIMessageStream,createUIMessageStreamResponse,streamText,stepCountIs } from "ai";
import { randomUUID } from "node:crypto";
import { guardRequest,jsonError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { companyAccessWhere, getAuthenticatedUserId } from "@/lib/auth";
import { assumptionsSchema,companySchema } from "@/lib/validation";
import { chatCompletion,createLlmModel,resolveLlmConfig,SERVICE_UNAVAILABLE } from "@/lib/ai-client";
import { readLlmDbSettings } from "@/lib/llm-settings";
import { writeAppSetting } from "@/lib/app-setting-write";
import { analystSchema,chatSchema } from "./schemas";
import { createValuationTools } from "./tools";
import { buildAnalystPrompt,buildExecutorPrompt } from "./roles";
import { computeFinancialDiagnostics,resolveFinancialProfile } from "./financial-framework";
import { groundedText, type ToolEvidence } from "./grounding";
import { calculatePeerValuation } from "@/lib/peer-valuation-service";
import { getOperatingPublication, getOperatingRevision } from "@/lib/operating-model-store";
import { selectPrimaryValuation } from "@/lib/primary-valuation";

export async function handleAgentChat(req:NextRequest){
  const guard=await guardRequest(req);if(guard)return guard;
  if(Number(req.headers.get("content-length")||0)>100000)return jsonError("请求过大",413);
  const parsed=chatSchema.safeParse(await req.json().catch(()=>null));
  if(!parsed.success)return jsonError("对话参数校验失败",422,"VALIDATION_ERROR");
  const {companyId,messages}=parsed.data;
  const mode=parsed.data.mode??"general";
  const owner=getAuthenticatedUserId(req);
  const [company, assumption, snapshot, publication] = await Promise.all([
    prisma.company.findFirst({where:companyAccessWhere(req,companyId)}), prisma.assumption.findUnique({where:{companyId}}),
    prisma.companySnapshot.findUnique({where:{companyId}}), getOperatingPublication(companyId),
  ]);
  if(!company)return jsonError("标的不存在",404);
  const ca=companySchema.safeParse(company),aa=assumptionsSchema.safeParse(assumption);
  if(!ca.success)return jsonError("已保存公司档案无效",422);
  const assumptions = aa.success ? aa.data : null;
  const primary = selectPrimaryValuation({ ...company, targetPrice: snapshot?.targetPrice, terminalProfitY20: snapshot?.terminalProfitY20 }, publication);
  const operatingInput = primary.kind === "operating" ? await getOperatingRevision(companyId, primary.publication.revision) : null;
  let cfg;try{cfg=resolveLlmConfig(await readLlmDbSettings(owner));}catch{return jsonError("LLM配置地址不受信任",422);}
  const direct=mode==="general"?financialLookup(messages.filter(m=>m.role==="user").at(-1)?.content??"",ca.data):null;
  if(!cfg&&!direct)return jsonError(SERVICE_UNAVAILABLE,503,"LLM_UNAVAILABLE");
  const metrics=await readMetrics(companyId);
  const announcements=await prisma.announcement.findMany({
    where:{companyId},
    orderBy:{publishAt:"desc"},
    take:8,
    select:{
      title:true,
      category:true,
      publishAt:true,
      rawText:true,
      signals:{select:{expectation:true,direction:true,summary:true,suggestedChanges:true}},
    },
  });
  const profile=resolveFinancialProfile(ca.data.industry);
  const companyWithMetrics={...ca.data,ebit:metrics?.ebit??undefined,ebitda:metrics?.ebitda??undefined};
  const diagnostics=computeFinancialDiagnostics(companyWithMetrics);
  const signal=AbortSignal.any([req.signal,AbortSignal.timeout(30000)]);
  const configured=Number(process.env.AGENT_MAX_STEPS)||6;
  const maxSteps=Math.min(10,Math.max(1,parsed.data.maxSteps??configured));
  const runId=randomUUID(),evidence:ToolEvidence[]=[],trace:{name:string;result:unknown;id?:string}[]=[];
  const stream=createUIMessageStream({onError:()=>SERVICE_UNAVAILABLE,execute:async({writer})=>{
    const status=(label:string)=>writer.write({type:"data-status",data:{label,runId},transient:true});
    const observe=(name:string,result:unknown)=>{
      const id = `E${evidence.length + 1}`;
      const entry = { id, name, result };
      evidence.push(entry);
      trace.push(entry);
      return id;
    };
    let reply="",completed=false;
    try{
      let peerRun: ReturnType<typeof calculatePeerValuation> | undefined;
      if(direct){
        const id=randomUUID();observe("get_financial_context",ca.data);
        writer.write({type:"text-start",id});writer.write({type:"text-delta",id,delta:direct});writer.write({type:"text-end",id});reply=direct;completed=true;return;
      }
      if(!cfg)throw Error(SERVICE_UNAVAILABLE);
      const tools=createValuationTools({companyId,owner,assumptions,primary,operatingInput,company:companyWithMetrics,profile,
        peerValuation:()=>peerRun??=calculatePeerValuation(company),cfg,signal,announcements},observe,status);
      status(`假设分析师（${profile.label}框架）：审视财务质量与模型假设…`);
      const context={company:ca.data,profile:{key:profile.key,label:profile.label,valuationMethod:profile.valuationMethod,redFlags:profile.redFlags},diagnostics,primary,legacyAssumptionReview:assumptions && primary.kind==="legacy"?reviewAssumptions(assumptions,ca.data):null,announcements};
      const contextId = observe("get_financial_context",context);
      let handoff=analystSchema.parse({role:"assumption_analyst",reviews:[{field:primary.kind==="operating"?"wacc":"ke",assessment:"证据不足",reason:"缺少可核验资本市场参数，仅审视现有用户假设"}],limitations:["当前假设尚未独立校准"]});
      try{
        const analysis=await chatCompletion({config:cfg,signal,messages:[{role:"system",content:buildAnalystPrompt(profile,primary.kind)},{role:"user",content:JSON.stringify(context)}],maxTokens:900});
        const raw=analysis?.content||"";const candidate=JSON.parse(raw.slice(raw.indexOf("{"),raw.lastIndexOf("}")+1));
        handoff=analystSchema.parse(candidate);
      }catch{signal.throwIfAborted();status("假设分析暂不可用，保留已保存假设并标注证据不足");}
      trace.push({name:"analyst_handoff",result:handoff});
      status("估值执行者：接收结构化假设审视，调度金融工具…");
      const result=streamText({model:createLlmModel(cfg),system:buildExecutorPrompt(profile,mode)+"\n【结构化交接】"+JSON.stringify(handoff),messages:[{role:"user",content:"【工具观察】"+JSON.stringify({ ...context, evidenceId: contextId })},...messages],tools,
        stopWhen:stepCountIs(maxSteps),prepareStep:({stepNumber})=>stepNumber===0?{toolChoice:"required" as const}:{},maxRetries:0,maxOutputTokens:2200,abortSignal:signal});
      const textId=randomUUID();writer.write({type:"text-start",id:textId});
      let pending="";
      const emit=(text:string)=>{const grounded=groundedText(text,evidence);reply+=grounded;writer.write({type:"text-delta",id:textId,delta:grounded});};
      for await(const part of result.fullStream){
        if(part.type==="text-delta"){
          pending+=part.text;let index;
          while((index=pending.search(/[。！？\n]/))>=0){emit(pending.slice(0,index+1));pending=pending.slice(index+1);}
        }else if(part.type==="error"||part.type==="abort")throw Error(SERVICE_UNAVAILABLE);
      }
      signal.throwIfAborted();
      if(pending)emit(pending);
      if(!reply)emit("已达到本轮工具调用上限。已完成工具："+trace.filter(x=>x.name!=="analyst_handoff").map(x=>x.name).join("、")+"。请缩小问题范围后继续，未生成最终估值判断。");
      writer.write({type:"text-end",id:textId});completed=true;status("完成；请复核假设与证据后使用估值");
    }catch{writer.write({type:"error",errorText:SERVICE_UNAVAILABLE});}
    finally{
      // Persist only compact server-produced audit records and messages, never credentials or raw document blobs.
      try{
        const compactTrace=trace.map(({name,result})=>name==="get_financial_context"
          ? {name,announcementCount:announcements.length}
          : {name,result});
        await writeAppSetting(
          prisma,
          `agent_run:${companyId}:${runId}`,
          JSON.stringify({runId,companyId,completed,maxSteps,trace:compactTrace,createdAt:new Date().toISOString()}),
          true,
        );
        const staleRuns=await prisma.appSetting.findMany({
          where:{key:{startsWith:"agent_run:"}},
          orderBy:{updatedAt:"desc"},
          skip:100,
          select:{key:true},
        });
        if(staleRuns.length>0){
          await prisma.appSetting.deleteMany({where:{key:{in:staleRuns.map((r)=>r.key)}}});
        }
        const last=messages.filter(m=>m.role==="user").at(-1);
        if(last)await prisma.agentConversation.createMany({data:[{companyId,role:"user",content:last.content},...(reply?[{companyId,role:"assistant",content:reply}]:[])]});
      }catch{ /* Do not fail a completed stream because history storage is unavailable. */ }
    }
  }});
  return createUIMessageStreamResponse({stream,headers:{"Cache-Control":"no-store","X-Accel-Buffering":"no"}});
}
