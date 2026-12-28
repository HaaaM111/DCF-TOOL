# ValueInsight 变更记录（Changes Log）

> **强制规则**：本仓库所有代码、配置、Schema、脚本及测试改动均须在完成时同步记录于本文件（规则定义见根目录 `AGENTS.md`）。最新记录写在最上方。

---

## 2026-12-28 — 全项目安全加固、数据库/性能调优与工程清理（P0–P3）

- **类型**：`security` / `fix` / `perf` / `refactor` / `chore`
- **分支**：`fix/known-issues`

### 1. P0：安全加固与隐蔽 Bug 修复
- **公告 PDF 正文提取 HTTPS 修复**：
  - 将巨潮资讯公告客户端拼接的 `pdfUrl` 由 `http://static.cninfo.com.cn/...` 升级为 `https://static.cninfo.com.cn/...`，修复与 `safeRemoteFetch` 强制 HTTPS 校验冲突导致 `extractPdfText` 静默返回 `null` 的问题。
  - 新增 `normalizeDocumentUrl`，兼容历史上已落库的 `http://static.cninfo.com.cn/` 公告链接，同时保持其他非 HTTPS 域名严格拦截；在 PDF 解析失败时记录警告日志。
- **全局 LLM 配置管理员鉴权与密钥加密落库**：
  - 新增 `src/lib/security/secret-box.ts`，基于 `AES-256-GCM`（优先使用 `SETTINGS_ENCRYPTION_KEY`，未配置时回退至 `ADMIN_SESSION_SECRET`）加密数据库中的 `llm_api_key`，兼容读取历史明文记录并防密文篡改。
  - `POST /api/agent/config` 与 `POST /api/agent/config/test` 强制限制为管理员权限（非管理员返回 `403 FORBIDDEN`）；`GET /api/agent/config` 对非管理员仅返回就绪状态与 `canManage: false`，隐藏掩码密钥与服务地址；智能体页面仅向管理员展示「API 配置」入口。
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
- `npm test`：82/82 通过
- `npm run build`：通过
