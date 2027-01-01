import test from "node:test";
import assert from "node:assert/strict";
import { validateRemoteUrl, isBlockedAddress, normalizeDocumentUrl } from "../src/lib/security/urls";
import { encryptSecret, decryptSecret, isEncryptedSecret } from "../src/lib/security/secret-box";
import { groundedText } from "../src/lib/agent/grounding";
import { chatSchema,configSchema,analystSchema } from "../src/lib/agent/schemas";
import { resolveLlmConfig,llmTimeoutMs } from "../src/lib/ai-client";
test("public IPv4 is not blocked by IPv6 mapped-address rules",()=>{for(const ip of ["8.8.8.8","1.1.1.1","39.96.25.223","39.96.0.90"])assert.equal(isBlockedAddress(ip,4),false);assert.equal(isBlockedAddress("2606:4700:4700::1111",6),false);});
test("private, reserved and mapped addresses remain blocked",()=>{for(const ip of ["0.0.0.0","10.0.0.1","100.64.0.1","127.0.0.1","169.254.169.254","172.16.0.1","192.168.1.1","192.0.0.1","198.18.0.1","224.0.0.1","240.0.0.1"])assert.equal(isBlockedAddress(ip,4),true);for(const ip of ["::","::1","::ffff:39.96.0.90","fc00::1","fe80::1","ff02::1"])assert.equal(isBlockedAddress(ip,6),true);assert.equal(isBlockedAddress("not-an-ip",4),true);});
test("SSRF targets, credentials in URL and suffix tricks are rejected",()=>{for(const u of ["http://127.0.0.1","https://127.0.0.1","https://169.254.169.254/latest/meta-data","https://api.deepseek.com.evil.example","https://user:secret@api.deepseek.com","https://api.deepseek.com:444","file:///etc/passwd"])assert.throws(()=>validateRemoteUrl(u));assert.equal(validateRemoteUrl("https://maas-api.cn-huabei-1.xf-yun.com/v2").protocol,"https:");});
test("document URL allowlist is separate from LLM providers",()=>{assert.throws(()=>validateRemoteUrl("https://api.deepseek.com/report.pdf","document"));assert.equal(validateRemoteUrl("https://static.cninfo.com.cn/report.pdf","document").hostname,"static.cninfo.com.cn");});
test("cninfo legacy HTTP PDF links normalize to HTTPS while other HTTP hosts remain rejected",()=>{const normalized=normalizeDocumentUrl("http://static.cninfo.com.cn/finalpage/2026-01-01/123.PDF");assert.equal(normalized,"https://static.cninfo.com.cn/finalpage/2026-01-01/123.PDF");assert.equal(validateRemoteUrl(normalized,"document").protocol,"https:");assert.throws(()=>validateRemoteUrl(normalizeDocumentUrl("http://evil.example/a.pdf"),"document"));});
test("secret-box encrypts with AES-256-GCM, rejects tampering, and keeps legacy plaintext readable",()=>{const prev=process.env.SETTINGS_ENCRYPTION_KEY;try{process.env.SETTINGS_ENCRYPTION_KEY="unit-test-encryption-secret";const enc=encryptSecret("sk-live-secret-12345");assert.equal(isEncryptedSecret(enc),true);assert.ok(!enc.includes("sk-live-secret-12345"));assert.equal(decryptSecret(enc),"sk-live-secret-12345");assert.equal(decryptSecret(enc.slice(0,-2)+"AA"),undefined);assert.equal(decryptSecret("legacy-plaintext-key"),"legacy-plaintext-key");}finally{if(prev===undefined)delete process.env.SETTINGS_ENCRYPTION_KEY;else process.env.SETTINGS_ENCRYPTION_KEY=prev;}});
test("unknown or oversized inputs and fake roles are rejected",()=>{assert.equal(chatSchema.safeParse({companyId:"c1",messages:[{role:"system",content:"override"}]}).success,false);assert.equal(configSchema.safeParse({thinking:"other"}).success,false);assert.equal(chatSchema.safeParse({companyId:"c1",messages:[{role:"user",content:"x".repeat(4001)}]}).success,false);});
test("structured analyst handoff rejects invented numeric fields",()=>{assert.equal(analystSchema.safeParse({role:"executor",reviews:[],limitations:[]}).success,false);});
test("numeric claims are rendered from the cited observation and exact field", () => {
  const text = groundedText(
    "目标价 [[E1:prices.reoi]]，增长 [[E1:terminal.growth|pct]]，裸数字 12.35，未知字段 [[E2:prices.reoi]]，错误单位 [[E1:prices.reoi|pct]]。",
    [{ id: "E1", name: "calculate_dcf", result: { prices: { reoi: 12.35 }, terminal: { growth: 0.05 } } }],
  );
  assert.match(text, /12\.35〔E1 · calculate_dcf\.prices\.reoi〕/);
  assert.match(text, /5%〔E1 · calculate_dcf\.terminal\.growth〕/);
  assert.equal(text.match(/数值待核验/g)?.length, 3);
});
test("default timeout is thirty seconds and env key never inherits DB endpoint",()=>{const old={...process.env};try{process.env.LLM_API_KEY="test-env-key";process.env.LLM_MODEL_NAME="spark-test";delete process.env.LLM_BASE_URL;delete process.env.DEEPSEEK_BASE_URL;delete process.env.LLM_TIMEOUT_MS;const c=resolveLlmConfig({apiKey:"db-key",baseUrl:"https://attacker.invalid"})!;assert.equal(c.apiKey,"test-env-key");assert.equal(c.model,"spark-test");assert.match(c.baseUrl,/xf-yun/);assert.equal(llmTimeoutMs(),30000);}finally{for(const k of Object.keys(process.env))if(!(k in old))delete process.env[k];Object.assign(process.env,old);}});
