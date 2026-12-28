# ValueInsight · 估值研究与预期差分析终端

面向 A 股 / 港股基本面研究的多用户估值工作台，基于 **Next.js 16 + React 19 + TypeScript + Ant Design 6 + ECharts 6 + Prisma 6 (SQLite)** 构建，集经营估值模型、正向/逆向 DCF、敏感性与蒙特卡洛压力测试、同行相对估值交叉验证、巨潮公告预期差智能体及实时快讯于一体。

> 运行环境要求：**Node.js ≥ 22.16.0**（或 **≥ 23.8.0**）。更多方法论与升级细节请参阅 [文档索引](#文档与规范)。

---

## 核心功能

- **双轨估值体系（经营估值 + 简化 DCF）**
  - **版本化经营估值模型**：支持分业务驱动预测、FCFF / ReOI / AOIG 三口径对账、正式发布快照与历史版本留痕。
  - **正向 / 逆向 DCF 与自洽校验**：20 年三阶段自由现金流推演、Gordon 镜像自洽校验、市场隐含终局现金流 `L` 与隐含 CAGR 反算、四象限诊断与叙事分级。
  - **敏感性与风险模拟**：WACC / Ke × 永续增长率 `g` 二维热力图、逆向情景切片、可复现蒙特卡洛分布（P5 / P25 / 中位数 / P75 / P95）及现金流泊松跳跃压力情景。
- **绝对 × 相对估值交叉验证**
  - 同行业筛选与 P/E、P/B、P/S、EV 倍数中位数对标，行业资料库快照管理，以及受证据约束的 AI 归因分析。
- **公告智能体与研究对话工作台**
  - **巨潮资讯（cninfo）公告采集**：按需拉取 A 股公告 → HTTPS 安全下载 PDF 与 `pdf-parse` 正文提取 → 标题规则分类 → LLM 输出结构化预期差信号与假设复核建议（仅给信号，不自动改写模型假设）。
  - **AI 研究智能体**：基于 Vercel AI SDK 流式工具调用，采用「假设审视 → 执行分析」双阶段交接与数值证据落地校验（grounded output），按标的持久化对话记录。
- **行情、K 线与财经快讯**
  - 同花顺 iFinD 为主、东方财富与腾讯免费接口分流兜底；支持日/周/月 K 线与已发布目标价叠加、历史行情分批事务落库缓存。
  - 合并东方财富与新浪 7×24 财经快讯，共享内存缓存、并发请求合并与失败退避。
- **多用户隔离与终端体验**
  - 用户名 + 密码独立账户体系（`scrypt` 哈希 + SQLite 持久化 `HttpOnly` 会话 Cookie），新账号自动从只读基准库初始化个人研究清单，标的/模型/笔记/公告/对话按账号隔离。
  - 深浅主题切换、响应式侧边栏、ECharts 核心模块按需加载与路由级代码/样式拆分。

---

## 技术栈

| 层级 | 技术选型 |
| --- | --- |
| 框架与运行时 | Next.js 16（App Router / Standalone）、React 19、TypeScript 5、Node.js ≥ 22.16 |
| UI 与可视化 | Ant Design 6、Tailwind CSS 3、ECharts 6（`echarts/core` 按需打包） |
| 数据与 ORM | Prisma 6、双 SQLite 架构（用户库 `WAL` 模式 + 只读基准库 `mode=ro`） |
| AI 与文档解析 | Vercel AI SDK (`ai` + `@ai-sdk/openai-compatible`)、`pdf-parse@1.1.1`、Zod 4 |
| 测试与质量 | `node:test` + `tsx`、ESLint 9 Flat Config（Next + React Hooks + TypeScript） |

---

## 快速开始

### 1. 安装依赖与生成 Prisma 客户端

```bash
npm ci
npm run db:generate
```

### 2. 配置环境变量

复制 `.env.example` 为 `.env.local` 并填写必要配置：

```bash
cp .env.example .env.local
```

常用环境变量说明：

| 变量 | 说明 |
| --- | --- |
| `DATABASE_URL` | 用户库 SQLite 路径（推荐相对路径 `file:./prisma/user.db`） |
| `BASELINE_DATABASE_URL` | 只读基准库 SQLite 路径（如 `file:./prisma/baseline.db`） |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | 本地管理员账号与密码（建议 ≥ 10 位，独立于用户表） |
| `ADMIN_SESSION_SECRET` | 管理员签名会话密钥（必填随机长字符串） |
| `SETTINGS_ENCRYPTION_KEY` | 数据库敏感配置（如 `llm_api_key`）AES-256-GCM 加密密钥；未设置时回退使用 `ADMIN_SESSION_SECRET` |
| `ALLOW_INSECURE_COOKIE` | 仅本地 HTTP 预览时可设为 `true`；生产 HTTPS 环境保持 `false` |
| `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL_NAME` | OpenAI 兼容模型配置（环境变量优先于页面全局配置） |
| `LLM_THINKING` / `LLM_TIMEOUT_MS` / `AGENT_MAX_STEPS` | 推理模式（讯飞建议 `disabled`）、单次超时（默认 `30000`ms）、Agent 工具步数上限 |
| `LLM_ALLOWED_HOSTS` / `DOCUMENT_ALLOWED_HOSTS` | 额外放行的 HTTPS 域名白名单（逗号分隔，禁止通配符与内网地址） |
| `VISION_MODEL_NAME` | 可选：支持图片/PDF 的视觉模型名称（实验性财务文档提取工具） |
| `IFIND_REFRESH_TOKEN` | 可选：同花顺 iFinD 刷新令牌（未配置时自动降级至免费公开行情/财报源） |
| `CORS_ORIGIN` | 可选：显式允许的跨站前端源（逗号分隔；未配置时不下发 `Access-Control-Allow-Origin`） |
| `RATE_LIMIT_PER_MINUTE` | API 限流阈值（次/分钟/登录账户，默认 `60`） |

### 3. 初始化数据与启动

```bash
# 可选：初始化种子数据
npx tsx prisma/seed.ts

# 质量检查与单元测试
npm run lint
npx tsc --noEmit
npm test

# 生产构建与启动（推荐日常使用）
npm run build
npm run start
# 访问 http://localhost:3000

# 开发模式
npm run dev
```

---

## 双数据库架构

系统将只读基准档案与用户研究数据物理分离：

| 数据库 | 用途 | 访问模式 |
| --- | --- | --- |
| `prisma/baseline.db` | 基准公司档案（供新注册账号复制初始化） | **只读**（文件只读属性 + SQLite `mode=ro`） |
| `prisma/user.db` | 用户账户、会话、各账号独立的标的/假设/报告/经营模型/公告/对话/设置 | 可读写（启动自动启用 `WAL`、`busy_timeout=5000`、`synchronous=NORMAL`） |

基准库维护统一通过命令行脚本执行（唯一写入口）：

```bash
npx tsx scripts/manage-baseline.ts list
npx tsx scripts/manage-baseline.ts add company.json
npx tsx scripts/manage-baseline.ts update <id|ticker> company.json
npx tsx scripts/manage-baseline.ts delete <id|ticker>
npx tsx scripts/manage-baseline.ts import export.json
npx tsx scripts/manage-baseline.ts sync-market
```

其他常用运维脚本（见 `scripts/`）：
- `scripts/sync-initial-companies.ts`：同步初始基准标的
- `scripts/repair-legacy-user-schema.mjs`：旧版用户库表结构修复
- `scripts/provision-admin.ts`：管理员初始化辅助
- `scripts/dedupe-price-snapshots.ts`：清理重复历史行情快照
- `scripts/package-windows-release.mjs`：打包 Windows Standalone 发布包

---

## 安全设计

- **鉴权与多租户隔离**：公开页仅限 `/`、`/sign-in`、`/sign-up`、`/admin-setup`；所有业务路由与 API 经 `guardRequest` 强制会话校验，标的读写按 `userId` 严格隔离。
- **管理员权限与密钥加密**：全局 LLM 配置（`POST /api/agent/config`、`/api/agent/config/test`）仅管理员可操作；数据库存储的 `llm_api_key` 使用 `AES-256-GCM` 加密落盘，前端不回显明文且非管理员不暴露掩码与端点。
- **CSRF 与安全头**：所有写接口（`POST`/`PUT`/`PATCH`/`DELETE`）在 `guardRequest` 中统一校验 `Origin` / `Referer` 同源或白名单；全站启用 `X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy`、`Permissions-Policy` 及 `Content-Security-Policy`。
- **SSRF 防护**：远程 LLM 端点与公告文档下载经 `validateRemoteUrl` + `safeRemoteFetch` 严格校验 HTTPS、域名白名单、DNS 解析结果禁私有/保留/映射 IP 段，并禁止重定向。

---

## 部署指南

### Linux / ECS（PM2 + Nginx）

- `deploy/init-server.sh`：初始化服务器环境（Node 22、PM2、Nginx、Certbot 等）
- `deploy/deploy.sh`：拉取代码、安装依赖、生成 Prisma 客户端、构建并重启 PM2
- `deploy/nginx.conf`：Nginx 反向代理配置（含 HTTPS、静态资源安全头保留，以及仅针对 `/api/agent/chat` 关闭 `proxy_buffering` 保障 SSE 流式输出）
- `ecosystem.config.cjs`：PM2 托管配置（监听 `127.0.0.1:3000`）

### Windows Standalone 发布

- `deploy/windows-release.ps1` / `deploy/windows-https.ps1`：Windows 发布构建、健康检查与 HTTPS 配置脚本

---

## 目录结构

```text
ValueInsight/
├── AGENTS.md                 # 仓库级开发与 AI 协作强制规则（变更必须记入 changes.md）
├── changes.md                # 项目变更日志（时间倒序）
├── prisma/
│   ├── schema.prisma         # 用户库 Prisma Schema
│   ├── schema-base.prisma    # 基准库 Prisma Schema（只读）
│   └── seed.ts               # 种子数据脚本
├── src/
│   ├── app/                  # App Router 页面与 API 路由
│   │   ├── (terminal)/       # 登录态终端工作台（看板/公司报告/模型编辑/公告/智能体/设置）
│   │   ├── api/              # REST / SSE 接口（auth/companies/dcf/validation/announcements/agent/ifind/news 等）
│   │   └── admin/            # 管理员控制台
│   ├── components/           # 通用组件与按需加载的 ECharts 图表组件
│   ├── lib/                  # 核心引擎（dcf/operating/monte-carlo/announcement/agent/security/data-source）
│   └── types/                # TypeScript 类型定义
├── tests/                    # node:test 自动化测试套件
├── scripts/                  # 数据库维护、迁移与打包脚本
├── deploy/                   # Linux / Windows 部署脚本与 Nginx 配置
└── docs/                     # 估值方法论、连通性与升级文档
```

---

## 文档与规范

- [AGENTS.md](AGENTS.md)：仓库级强制规则（任何文件改动须同步记录至 `changes.md`）
- [changes.md](changes.md)：版本与日常变更记录
- [docs/valuation-methodology.md](docs/valuation-methodology.md)：估值方法论说明
- [docs/valuation-logic-and-sensitivity.md](docs/valuation-logic-and-sensitivity.md)：估值逻辑与敏感性分析说明
- [docs/settings-dcf-data-audit.md](docs/settings-dcf-data-audit.md)：DCF 数据口径与核验说明
- [docs/CONNECTIVITY.md](docs/CONNECTIVITY.md)：外部数据源与网络连通性说明
- [docs/UPGRADE.md](docs/UPGRADE.md)：升级说明与迁移注意事项
