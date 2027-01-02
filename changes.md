# ValueInsight 变更记录（Changes Log）

> **强制规则**：本仓库所有代码、配置、Schema、脚本及测试改动均须在完成时同步记录于本文件（规则定义见根目录 `AGENTS.md`）。最新记录写在最上方。

---

## 2027-01-02 — 金融投研智能体全面升级（专业工具层、分行业框架与防误伤 Grounding）

- **类型**：`feat` / `refactor` / `fix`
- **变更内容**：
  - **新增金融投研核心引擎与工具层**：新增 `src/lib/agent/financial-framework.ts` 与 `src/lib/agent/modes.ts`，在 `src/lib/agent/tools.ts` 中新增 5 个确定性金融研究工具：`financial_diagnostics`（盈利能力、现金转化率、负债安全边际与会计排雷体检）、`industry_quality_and_statements`（沪深 A 股历史三表、三因素杜邦拆解与细分行业质量分）、`forecast_and_consensus`（已保存三表盈利预测与券商一致预期差）、`committee_brief`（脱敏投委会多空研究纪要）以及 `what_if_valuation`（经营估值与简化 DCF 双轨无副作用情景试算）。
  - **分行业分析框架与买方研究模式**：在 `src/lib/agent/roles.ts`、`src/lib/agent/schemas.ts` 与 `src/lib/agent/route-handler.ts` 中按标的实际行业自动匹配 6 类买方行业框架（银行、非银金融、周期制造、消费医药、科技高端制造、通用非金融），支持 5 种研究模式（综合投研 / 深度估值 / 财报排雷 / 公告预期差 / 投委会辩论），并将 `analystSchema` 扩展至经营估值与财务质量字段，公告上下文同时包含已分析的预期差信号。
  - **优化防幻觉 Grounding 规则**：更新 `src/lib/agent/grounding.ts`，保留对所有未核验裸数字的 `［数值待核验］` 拦截，同时放行标准金融标识（`Q1`–`Q4`、`E0`–`E3`、`g1`–`g3`、`P5`–`P95`、`10Y`、`沪深300` 等与列表序号）避免误伤，并新增 `|pp` 百分点数格式化与完整字段路径校验。
  - **升级智能体前端交互**：在 `src/app/(terminal)/agent/panel.tsx` 与 `src/app/(terminal)/agent/agent.module.css` 中新增金融研究模式切换栏与按模式联动的快捷金融提问入口。
  - **补齐自动化单测**：新增 `tests/financial-agent.test.ts`，覆盖行业框架映射、财务排雷诊断、历史三表杜邦拆解、双轨 What-if 情景试算、防误伤 Grounding 及 Schema/Prompt 校验。
- **涉及文件**：`src/lib/agent/modes.ts`、`src/lib/agent/financial-framework.ts`、`src/lib/agent/schemas.ts`、`src/lib/agent/roles.ts`、`src/lib/agent/grounding.ts`、`src/lib/agent/tools.ts`、`src/lib/agent/route-handler.ts`、`src/app/(terminal)/agent/panel.tsx`、`src/app/(terminal)/agent/agent.module.css`、`tests/financial-agent.test.ts`、`changes.md`
- **验证情况**：
  - `npm run lint`：通过（0 错误、0 警告）
  - `npx tsc --noEmit`：通过（0 错误）
  - `npm test`：通过（209/209 用例全部通过）
  - `npm run build`：通过（Webpack 生产构建、TypeScript 检查与 27 个页面/路由产物均正常）

---

## 2027-01-01 — 添加 MIT License 并标注版权归属 `18321771590`

- **类型**：`chore`
- **变更内容**：
  - 在仓库根目录新增标准 `MIT License` 文件（`LICENSE`），标注版权归属 `Copyright (c) 2026-2027 18321771590`，便于 GitHub 自动识别并展示许可协议。
  - 在 `package.json` 补充 `"license": "MIT"` 字段。
- **涉及文件**：`LICENSE`、`package.json`、`changes.md`
- **验证情况**：纯文档与元数据变更，已通过 `git diff` 核对文件格式及 `package.json` 合法性（`node -e "JSON.parse(...)"`）。

---

## 2027-01-01 — 合并 PR #9 后补齐 CODEOWNERS、环境变量模板与事件接口守卫

- **类型**：`chore` / `security` / `fix`
- **变更内容**：
  - 按团队权限调整将 `@18321771590` 加入 `.github/CODEOWNERS`（与 `@HaaaM111`、`@Leez-Xa` 共同承担 Code Owner 评审权限），并在 GitHub 仓库移除 `wanwanyan252-alt` 写入协作者权限。
  - 在 `.env.example` 补齐 `INVESTMENT_MONITOR_ENABLED=false` 说明，与 `src/instrumentation.ts` 及 Windows 发布脚本保持配置项一致。
  - 为 `src/app/api/investment/event/route.ts` 补齐显式 `owner` 登录态空值守卫并复用同一 `owner` 变量，与其他 `/api/investment/*` 路由保持一致。
- **涉及文件**：`.github/CODEOWNERS`、`.env.example`、`src/app/api/investment/event/route.ts`、`changes.md`
- **验证情况**：
  - `npm run db:generate`：通过（用户库与基准库 Prisma Client 均生成成功）
  - `npm run build`：通过（Webpack 生产构建与 TypeScript 检查均通过，27 个页面/路由产物正常）
  - `npx tsc --noEmit`：通过（0 错误）
  - `npm run lint`：通过（0 错误）
  - `npm test`：通过（203/203 用例全部通过）

---

## 2027-01-01 — 上海投资工作台与主分支安全更新合并

- **类型**　`feat` / `fix` / `security` / `perf`
- **变更内容**　整合投资驾驶舱、模拟组合与研究复盘、细分行业质量分、季度及百分比报表、行情评论核对、公告自动加载和日周月 K 线。统一导航，避免选股后出现两条行情。保留主分支的密钥加密、账号隔离、CSRF 防护、价格快照保护与图表按需加载，投资相关 AI 接口按当前用户取配置。合并共享 SQLite 连接和 WAL 设置。发布包包含投资账本初始化脚本，运行前校验备份能力。
- **核心文件**　`src/app/(terminal)/investment/*`、`src/app/(terminal)/announcements/panel.tsx`、`src/app/(terminal)/company/[ticker]/comparables-section.tsx`、`src/app/api/investment/*`、`src/lib/{investment*,industry-quality,financial-periods,market-community,public-viewpoints,prisma,market-news-service}.ts`、`src/lib/agent/route-handler.ts`、`src/components/{charts,app-shell}.tsx`、`prisma/{schema.prisma,investment.sql}`、`deploy/windows-release.ps1`、`scripts/package-windows-release.mjs`、`docs/investment-workflow.md`、`tests/*.test.ts`。
- **验证**　直接调用项目 Node 依赖执行两份 Prisma Client 生成、`tsc --noEmit`、`eslint src --ignore-pattern "src/generated/**"`、`node --conditions=react-server --import tsx --test tests/*.test.ts`（203 项通过）及 `next build --webpack`。Next.js 仍提示 middleware 迁移到 proxy。

---

## 2026-12-28 — 全项目安全加固、数据库/性能调优与工程清理（P0–P3）

- **类型**：`security` / `fix` / `perf` / `refactor` / `chore`
- **分支**：`fix/known-issues`

### 1. P0：安全加固与隐蔽 Bug 修复
- **公告 PDF 正文提取 HTTPS 修复**：
  - 将巨潮资讯公告客户端拼接的 `pdfUrl` 由 `http://static.cninfo.com.cn/...` 升级为 `https://static.cninfo.com.cn/...`，修复与 `safeRemoteFetch` 强制 HTTPS 校验冲突导致 `extractPdfText` 静默返回 `null` 的问题。
  - 新增 `normalizeDocumentUrl`，兼容历史上已落库的 `http://static.cninfo.com.cn/` 公告链接，同时保持其他非 HTTPS 域名严格拦截；在 PDF 解析失败时记录警告日志。
- **LLM 配置账号隔离与密钥加密落库**：
  - 合并主分支按账号隔离存储（`user:<userId>:llm_*`）机制，并叠加新增的 `src/lib/security/secret-box.ts`，基于 `AES-256-GCM`（优先使用 `SETTINGS_ENCRYPTION_KEY`，未配置时回退至 `ADMIN_SESSION_SECRET`）加密数据库中的 `llm_api_key`，兼容读取历史明文记录并防密文篡改；非管理员不暴露服务端环境变量密钥掩码与端点。
- **写接口 CSRF 防护与安全响应头收敛**：
  - 在 `guardRequest` 中为所有写请求（`POST`/`PUT`/`PATCH`/`DELETE`）增加 `Origin` / `Referer` 同源或白名单校验，拒绝跨站写请求（`403 CSRF_FORBIDDEN`）。
  - `next.config.mjs` 仅在配置 `CORS_ORIGIN` 时输出 `/api/*` 的 `Access-Control-Allow-Origin` 响应头，并补全兼容 Next.js / Ant Design / ECharts 的 `Content-Security-Policy`。

### 2. P1：数据库并发、存储膨胀与缓存优化
- **SQLite PRAGMA 调优**：在 `src/lib/prisma.ts` 为可写用户库初始化配置 `WAL`、`busy_timeout = 5000`、`synchronous = NORMAL`（构建阶段跳过，只读基准库保持不变）。
- **`AppSetting` 膨胀与扫描治理**：
  - `src/lib/app-setting-write.ts` 通过 `WeakMap` 缓存 `PRAGMA table_info("AppSetting")` 检测结果。
  - `src/lib/dual-db.ts` 的 `getAllCompaniesMerged` 改为按当前用户标的 ID 列表精准 `in` 查询，消除全表前缀扫描。
  - `src/lib/agent/route-handler.ts` 精简 `agent_run` 审计记录、按 `agent_run:${companyId}:${runId}` 归属存储，并自动裁剪保留最近 100 条。
- **标的删除级联清理与共享行情保护**：
  - `DELETE /api/companies/[id]` 补齐清理 `announcement`（级联 `announcementSignal`）、`agentConversation` 以及 `AppSetting` 中的 `financial_metrics` / `validation_details` / `agent_run`；仅当无其他用户持有同一 `ticker` 时才删除 `priceSnapshot`。
  - 移除 `prisma/schema.prisma` 中 `PriceSnapshot` 与 `@@unique([ticker, date])` 重复的 `@@index([ticker, date])`。
- **行情批量入库与缓存回写**：
  - 新增 `src/lib/price-snapshot-store.ts` 分批单事务批量写入；`GET /api/ifind/history` 改为批量事务提交，`GET /api/companies/[id]/prices` 拉取到外部历史 K 线后异步回写 `PriceSnapshot`。

### 3. P2：前端打包体积与模块拆分
- **ECharts 按需打包与懒加载**：
  - `src/components/terminal-chart.tsx` 切换为 `echarts-for-react/lib/core` + `echarts/core`，仅注册实际使用的 6 类图表、7 个组件与 `CanvasRenderer`。
  - `src/components/charts.tsx` 与 `src/components/validation-charts.tsx` 改为 `next/dynamic(..., { ssr: false })` 懒加载。
- **大页面拆分与样式瘦身**：
  - 拆分 `company-report.tsx` 为 `report-types.ts`、`comparables-section.tsx`、`notes-section.tsx`。
  - 拆分 `model/edit/page.tsx` 为 `types.ts`、`result-tab.tsx`（顺带修正文案「不自治」→「不自洽」）。
  - 清理 `src/app/globals.css` 废弃的 `.agent-*` / `.chat-bubble*` 死样式，并将落地页与管理台样式拆分为路由专属 `src/app/landing.css` 和 `src/app/admin/admin.css`。

### 4. P3：工程质量、死代码清理与运维配置
- **ESLint 规则补全**：删除废弃 `.eslintrc.json`，在 `eslint.config.mjs` 启用 `react-hooks` 与 `@typescript-eslint` 规则，并清零全仓 8 个未用变量/导入及 1 处 Hook 依赖告警。
- **重复路由合并与死代码移除**：
  - 新增 `src/lib/market-news-service.ts`，使 `/api/news` 与 `/api/market-news` 共享上游拉取与内存缓存。
  - 清理 `src/app/api/ifind/[action]/route.ts` 中被静态路由遮蔽的不可达 `quote`/`financials` 分支。
  - 删除未引用的 `src/components/dashboard-charts.tsx`、`src/components/module-placeholder.tsx`，移除 `package.json` 中未使用的 `node-cron` / `@types/node-cron`。
- **Nginx 反代调优**：`deploy/nginx.conf` 将 `proxy_buffering off` 收敛至 `location = /api/agent/chat`，并在 `location /_next/static/` 显式保留安全响应头。
- **文档与仓库规范**：重写根目录 `README.md` 以对齐当前双库架构、经营估值、安全机制、环境变量与运维脚本；新增 `AGENTS.md`（强制变更留痕规则）与 `changes.md`（变更日志）。

### 5. 涉及主要文件
- **新增**：`AGENTS.md`、`changes.md`、`src/lib/security/secret-box.ts`、`src/lib/price-snapshot-store.ts`、`src/lib/market-news-service.ts`、`src/app/landing.css`、`src/app/admin/admin.css`、`src/app/(terminal)/company/[ticker]/report-types.ts`、`src/app/(terminal)/company/[ticker]/comparables-section.tsx`、`src/app/(terminal)/company/[ticker]/notes-section.tsx`、`src/app/(terminal)/model/edit/types.ts`、`src/app/(terminal)/model/edit/result-tab.tsx`
- **修改**：`README.md`、`src/lib/security/urls.ts`、`src/lib/announcement/cninfo-client.ts`、`src/lib/announcement/parser.ts`、`src/lib/agent/document-tool.ts`、`src/lib/llm-settings.ts`、`src/lib/api.ts`、`src/lib/prisma.ts`、`src/lib/app-setting-write.ts`、`src/lib/dual-db.ts`、`src/lib/agent/route-handler.ts`、`src/app/api/agent/config/route.ts`、`src/app/api/agent/config/test/route.ts`、`src/app/api/companies/[id]/route.ts`、`src/app/api/companies/[id]/prices/route.ts`、`src/app/api/ifind/[action]/route.ts`、`src/app/api/news/route.ts`、`src/app/api/market-news/route.ts`、`src/components/terminal-chart.tsx`、`src/components/charts.tsx`、`src/components/validation-charts.tsx`、`src/app/(terminal)/company/[ticker]/company-report.tsx`、`src/app/(terminal)/model/edit/page.tsx`、`src/app/(terminal)/agent/page.tsx`、`src/app/(terminal)/valuation/board/page.tsx`、`src/app/admin-setup/form.tsx`、`src/app/admin/page.tsx`、`src/app/page.tsx`、`src/app/globals.css`、`next.config.mjs`、`eslint.config.mjs`、`package.json`、`prisma/schema.prisma`、`deploy/nginx.conf`、`.env.example`、`tests/security.test.ts`、`tests/access.test.ts`
- **删除**：`.eslintrc.json`、`src/components/dashboard-charts.tsx`、`src/components/module-placeholder.tsx`

### 6. 验证情况
- `npm run lint`：通过（0 error，0 warning）
- `npx tsc --noEmit`：通过
- `npm test`：83/83 通过
- `npm run build`：通过
