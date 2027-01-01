import { normalizeDocumentUrl, safeRemoteFetch } from "@/lib/security/urls";
/**
 * 公告解析模块：PDF 文本提取 + 标题关键词分类
 * ------------------------------------------------------------------
 * 分类用标题关键词规则（稳定、免费、不进 LLM），控制 token 成本。
 * 图片型扫描件 / 提取失败返回 null，只入库不分析、不报错。
 */
export { classify,type ParsedAnnouncement } from "./classify";

// pdf-parse 为 CJS 模块（@types 声明 export =），无默认导出；
// 配合 next.config 的 serverComponentsExternalPackages 保持外部 require，
// 避免 webpack 打包触发其 debug 模式读取测试文件而崩溃。
const pdfParse = require("pdf-parse") as (
  dataBuffer: Buffer,
) => Promise<{ text?: string }>;

/** 超大 PDF 多为图片型扫描件，直接跳过 */
const MAX_PDF_SIZE_KB = 5000;
/** 入库正文截断长度（控制存储与 token 成本） */
const MAX_TEXT_CHARS = 6000;
/** 过短视为空/扫描件 */
const MIN_TEXT_CHARS = 50;

/** 下载并提取 PDF 文本；失败或扫描件返回 null */
export async function extractPdfText(
  url: string,
  sizeKb?: number,
): Promise<string | null> {
  if (!url) return null;
  if (sizeKb && sizeKb > MAX_PDF_SIZE_KB) return null;
  try {
    const normalized = normalizeDocumentUrl(url);
    const res = await safeRemoteFetch(normalized, { signal: AbortSignal.timeout(30000) }, "document");
    if (!res.ok) return null;
    if(Number(res.headers.get("content-length"))>MAX_PDF_SIZE_KB*1024)return null;
    const reader=res.body?.getReader();if(!reader)return null;const chunks:Uint8Array[]=[];let length=0;
    try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.byteLength;if(length>MAX_PDF_SIZE_KB*1024)return null;chunks.push(value);}}finally{await reader.cancel();}
    const buf = Buffer.concat(chunks);if(buf.subarray(0,5).toString()!=="%PDF-")return null;
    const data = await pdfParse(buf);
    const text = (data.text ?? "").trim();
    return text.length > MIN_TEXT_CHARS ? text.slice(0, MAX_TEXT_CHARS) : null;
  } catch (err) {
    console.warn("[announcement/parser] PDF 提取失败:", err instanceof Error ? err.message : err);
    return null;
  }
}
