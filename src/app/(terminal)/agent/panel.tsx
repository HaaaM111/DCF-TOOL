"use client";

/**
 * 智能体页 —— 独立研究工作区
 * ------------------------------------------------------------------
 * 顶部绑定标的；对话基于该标的 DCF 假设 + 已入库公告信号；
 * 用户可要求智能体重新拉取公告（sync_announcements）或分析公告（analyze_announcements）。
 * 对话持久化：由后端保存工具轨迹与服务端生成的对话；
 * 进入页面/切换标的时读取历史（GET），刷新不丢。
 * LLM 未配置（env/DB 均无 key）时对话不可用，页面引导配置。
 */
import { useEffect, useState, useCallback, useRef } from "react";
import { Select, Button, Tag, App, Alert, Modal, Form, Input, Typography } from "antd";
import { SendOutlined, SettingOutlined, PlusOutlined, MenuOutlined } from "@ant-design/icons";
import { readAgentReply } from "@/lib/agent/read-reply";
import { AGENT_MODES, AGENT_MODE_META, type AgentMode } from "@/lib/agent/modes";
import styles from "./agent.module.css";

const { Paragraph } = Typography;

/** 历史为空时的默认欢迎语 */
const DEFAULT_WELCOME =
  "你好，我是金融估值与投研智能体。选择标的后可按行业框架做深度估值、财报排雷与杜邦拆解、What-if 情景试算、盈利预测预期差对照与买方投委会质询。所有数值均由后端确定性工具核验。";

/** 历史列表项（一个标的对应一条连续会话） */
interface HistoryItem {
  company: CompanyOption;
  lastAt: string;
  lastContent: string;
  count: number;
}

/** 历史栏时间显示（今天 HH:mm / 昨天 / N 天前 / M-D） */
function relTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  const now = new Date();
  const dayStart = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((dayStart(now) - dayStart(d)) / 86400000);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (diffDays === 0) return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  if (diffDays === 1) return "昨天";
  if (diffDays < 7) return `${diffDays} 天前`;
  return `${d.getMonth() + 1}-${pad(d.getDate())}`;
}

/** 历史栏预览文案：折行压平并截断 */
function previewText(content: string): string {
  return content.replace(/\s+/g, " ").trim().slice(0, 30);
}

/** 绑定标的后统一标准开场语（所有标的一致） */
function buildBindMessage(name: string, ticker: string): string {
  return `正在研究 ${name}（${ticker}）。可切换下方研究模式，或直接提问财务质量、估值预期差、情景试算与多空质询。`;
}

interface CompanyOption {
  id: string;
  name: string;
  ticker: string;
}

interface ChatMsg {
  role: "user" | "assistant";
  content: string;
}

interface CfgState {
  baseUrl: string;
  model: string;
  thinking: string;
  hasKey: boolean;
  canManage?:boolean;
  keyMasked: string;
  source: "env" | "db" | "none";
}

export default function StockAgent({ stock }: { stock?: CompanyOption; onAsk?: () => void }) {
  const { message } = App.useApp();

  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [companyId, setCompanyId] = useState<string | undefined>(stock?.id);
  const [mode, setMode] = useState<AgentMode>("general");
  const [messages, setMessages] = useState<ChatMsg[]>([{ role: "assistant", content: DEFAULT_WELCOME }]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [toolStatus, setToolStatus] = useState("");
  const sendController = useRef<AbortController | null>(null);
  useEffect(() => () => sendController.current?.abort(), []);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [mobileOpen, setMobileOpen] = useState(false);

  const [cfg, setCfg] = useState<CfgState | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
  const [cfgSaving, setCfgSaving] = useState(false);
  const [cfgTesting, setCfgTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    text: string;
    detail?: string;
  } | null>(null);
  const [form] = Form.useForm();

  const bottomRef = useRef<HTMLDivElement>(null);

  /** 拉取历史会话列表：逐标的读取已有对话（复用现有 GET 接口），按最近时间排序 */
  const loadHistory = useCallback(async (list: CompanyOption[]) => {
    const items = await Promise.all(
      list.map(async (company) => {
        try {
          const res = await fetch(`/api/agent/conversations?companyId=${encodeURIComponent(company.id)}`, {
            cache: "no-store",
          });
          const json = await res.json();
          const msgs = (json.items ?? []) as {
            role: string;
            content: string;
            createdAt: string;
          }[];
          const last = msgs[msgs.length - 1];
          return {
            company,
            lastAt: last?.createdAt ?? "",
            lastContent: last?.content ?? "",
            count: msgs.length,
          };
        } catch {
          return { company, lastAt: "", lastContent: "", count: 0 };
        }
      }),
    );
    setHistory(items.filter((it) => it.count > 0).sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1)));
  }, []);

  /** 单次对话结束后刷新对应标的的历史栏条目 */
  const refreshOne = useCallback(
    async (cid: string) => {
      const company = companies.find((c) => c.id === cid);
      if (!company) return;
      try {
        const res = await fetch(`/api/agent/conversations?companyId=${encodeURIComponent(cid)}`, {
          cache: "no-store",
        });
        const json = await res.json();
        const msgs = (json.items ?? []) as {
          role: string;
          content: string;
          createdAt: string;
        }[];
        const last = msgs[msgs.length - 1];
        setHistory((prev) => {
          const rest = prev.filter((it) => it.company.id !== cid);
          if (!last) return rest;
          return [
            { company, lastAt: last.createdAt, lastContent: last.content, count: msgs.length },
            ...rest,
          ].sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
        });
      } catch {
        /* 刷新失败不影响对话 */
      }
    },
    [companies],
  );

  const loadCompanies = useCallback(async () => {
    if (stock) {
      setCompanies([stock]);
      return;
    }
    try {
      const res = await fetch("/api/companies", { cache: "no-store" });
      const json = await res.json();
      const list = (json.companies ?? []) as CompanyOption[];
      setCompanies(list);
      loadHistory(list);
    } catch {
      message.error("加载标的列表失败");
    }
  }, [message, loadHistory, stock]);

  const loadCfg = useCallback(async () => {
    try {
      const res = await fetch("/api/agent/config", { cache: "no-store" });
      const json = await res.json();
      setCfg(json as CfgState);
    } catch {
      setCfg(null);
    }
  }, []);

  useEffect(() => {
    loadCompanies();
    loadCfg();
  }, [loadCompanies, loadCfg]);

  /** 读取该标的的历史对话（正序）；无历史则保留标准绑定开场语 */
  const loadConversations = useCallback(
    async (cid: string) => {
      const company = companies.find((c) => c.id === cid);
      const bindMsg = company ? buildBindMessage(company.name, company.ticker) : DEFAULT_WELCOME;
      setMessages([{ role: "assistant", content: bindMsg }]);
      try {
        const res = await fetch(`/api/agent/conversations?companyId=${encodeURIComponent(cid)}`, {
          cache: "no-store",
        });
        const json = await res.json();
        const items = (json.items ?? []) as { role: string; content: string }[];
        if (items.length) {
          setMessages(
            items.map((m) => ({
              role: m.role === "user" ? "user" : "assistant",
              content: m.content,
            })),
          );
        }
        // 无历史：保留 bindMsg
      } catch {
        // 读取失败：保留 bindMsg
      }
    },
    [companies],
  );

  /** 从 URL 参数恢复标的（如从公告中心「去智能体分析」跳转）；仅首次生效，切换标的不受 URL 残留影响 */
  const urlInitRef = useRef(false);
  useEffect(() => {
    if (urlInitRef.current || typeof window === "undefined") return;
    const cid = stock?.id ?? new URLSearchParams(window.location.search).get("companyId");
    if (cid) {
      if (companies.length) {
        if (companies.some((c) => c.id === cid)) {
          urlInitRef.current = true;
          setCompanyId(cid);
          loadConversations(cid);
        }
      }
      // cid 存在但公司列表未加载完：等 companies 就绪后再次进入
    } else {
      urlInitRef.current = true;
    }
  }, [companies, loadConversations, stock]);

  const cancelSend = () => {
    sendController.current?.abort();
    sendController.current = null;
    setSending(false);
    setToolStatus("");
  };

  const onCompanyChange = (v: string) => {
    cancelSend();
    setCompanyId(v);
    setMobileOpen(false);
    loadConversations(v);
  };

  /** 新对话：清除当前标的与消息，回到欢迎态 */
  const newChat = () => {
    cancelSend();
    setCompanyId(undefined);
    setMessages([{ role: "assistant", content: DEFAULT_WELCOME }]);
    setInput("");
    setMobileOpen(false);
  };

  /** 消息更新后自动滚动到底部 */
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages, sending]);

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sendController.current) return;
    if (!companyId) {
      message.warning("请先选择标的");
      return;
    }
    const controller = new AbortController();
    const isCurrent = () => sendController.current === controller && !controller.signal.aborted;
    sendController.current = controller;
    const history = [...messages, { role: "user" as const, content: text }];
    setMessages(history);
    if (!overrideText) setInput("");
    setSending(true);
    try {
      const apiMsgs = history.slice(-20).map((m) => ({ role: m.role, content: m.content }));
      const res = await fetch("/api/agent/chat", {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyId, mode, messages: apiMsgs }),
      });
      if (!res.ok || !res.body) throw new Error("Agent request failed");

      await readAgentReply(
        res.body,
        (content) => {
          if (isCurrent()) setMessages([...history, { role: "assistant", content }]);
        },
        (label) => {
          if (isCurrent()) setToolStatus(label);
        },
      );
      if (!stock && isCurrent()) void refreshOne(companyId);
    } catch {
      if (isCurrent()) message.error("请求失败，请稍后重试");
    } finally {
      if (isCurrent()) {
        sendController.current = null;
        setSending(false);
        setToolStatus("");
      }
    }
  };

  /** 快捷按钮：拉取公告（仅采集）→ 分析未分析公告，串联完成后追加一条汇总说明 */
  const openConfig = () => {
    form.setFieldsValue({
      baseUrl: cfg?.baseUrl || "",
      model: cfg?.model || "",
      thinking: cfg?.thinking || "auto",
      apiKey: "",
    });
    setTestResult(null);
    setConfigOpen(true);
  };

  const saveConfig = async () => {
    const values = await form.validateFields();
    setCfgSaving(true);
    try {
      const body: { baseUrl?: string; model?: string; apiKey?: string; thinking?: string } = {};
      if (values.baseUrl?.trim()) body.baseUrl = values.baseUrl.trim();
      if (values.model?.trim()) body.model = values.model.trim();
      if (values.apiKey?.trim()) body.apiKey = values.apiKey.trim();
      if (values.thinking?.trim()) body.thinking = values.thinking.trim();
      const res = await fetch("/api/agent/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) {
        message.error(json.error ?? "保存失败");
        return;
      }
      setCfg(json as CfgState);
      setConfigOpen(false);
      message.success("配置已保存（空字段保持原值）");
    } catch {
      message.error("保存失败");
    } finally {
      setCfgSaving(false);
    }
  };

  /** 测试连接：用当前表单值（含未保存的）发一次最小请求，直接告诉用户卡在哪 */
  const testConnection = async () => {
    const values = form.getFieldsValue();
    setCfgTesting(true);
    setTestResult(null);
    try {
      const body: { baseUrl?: string; apiKey?: string; model?: string; thinking?: string } = {};
      if (values.baseUrl?.trim()) body.baseUrl = values.baseUrl.trim();
      if (values.model?.trim()) body.model = values.model.trim();
      if (values.apiKey?.trim()) body.apiKey = values.apiKey.trim();
      if (values.thinking?.trim()) body.thinking = values.thinking.trim();

      const res = await fetch("/api/agent/config/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        elapsedMs?: number;
        model?: string;
        thinking?: string;
        sample?: string;
        error?: string;
      };
      if (!res.ok) {
        setTestResult({ ok: false, text: json.error ?? "测试请求失败" });
        return;
      }
      if (json.ok) {
        setTestResult({
          ok: true,
          text: `连接成功，用时 ${json.elapsedMs} ms（模型 ${json.model}，思考模式 ${json.thinking}）`,
          detail: json.sample ? `模型回复：${json.sample}` : undefined,
        });
      } else {
        setTestResult({
          ok: false,
          text: `连接失败（${json.elapsedMs ?? "-"} ms）`,
          detail: json.error,
        });
      }
    } catch {
      setTestResult({ ok: false, text: "测试请求发送失败，请检查网络或稍后重试" });
    } finally {
      setCfgTesting(false);
    }
  };

  const activeHistory = history.find((it) => it.company.id === companyId);

  return (
    <div className={styles.workspace} data-embedded={stock ? "true" : undefined}>
      {mobileOpen && (
        <button
          type="button"
          className={styles.backdrop}
          aria-label="关闭会话列表"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {!stock && (
        <aside
          className={`${styles.sidebar}${mobileOpen ? ` ${styles.sidebarOpen}` : ""}`}
          aria-label="会话列表"
        >
          <div className={styles.sidebarHeader}>
            <span className={styles.sidebarTitle}>智能体</span>
            <Button
              type="text"
              className={styles.closeButton}
              icon={<MenuOutlined />}
              aria-label="关闭会话列表"
              onClick={() => setMobileOpen(false)}
            />
          </div>
          <Button className={styles.newChat} icon={<PlusOutlined />} onClick={newChat}>
            新对话
          </Button>
          <div className={styles.historyLabel}>历史会话</div>
          <div className={styles.historyList}>
            {history.length === 0 ? (
              <div className={styles.historyEmpty}>
                暂无历史会话
                <br />
                选择标的后开始研究，记录会自动保存在这里。
              </div>
            ) : (
              history.map((it) => (
                <button
                  key={it.company.id}
                  type="button"
                  aria-current={companyId === it.company.id ? "true" : undefined}
                  className={`${styles.historyItem}${companyId === it.company.id ? ` ${styles.active}` : ""}`}
                  onClick={() => onCompanyChange(it.company.id)}
                >
                  <span className={styles.historyName}>{it.company.name}</span>
                  <span className={styles.historyMeta}>
                    <span className={styles.historyTicker}>
                      {it.company.ticker} · {it.count} 条消息
                    </span>
                    <span>{relTime(it.lastAt)}</span>
                  </span>
                  <span className={styles.historyPreview}>{previewText(it.lastContent)}</span>
                </button>
              ))
            )}
          </div>
        </aside>
      )}

      <main className={styles.main}>
        <header className={styles.topbar}>
          {stock ? (
            <strong>{stock.name} · 个股问答</strong>
          ) : (
            <>
              <Button
                type="text"
                className={styles.menuButton}
                icon={<MenuOutlined />}
                aria-label="打开会话列表"
                aria-expanded={mobileOpen}
                onClick={() => setMobileOpen(true)}
              />
              <Select
                showSearch
                className={styles.companySelect}
                placeholder="选择研究标的"
                aria-label="研究标的"
                value={companyId}
                onChange={onCompanyChange}
                optionFilterProp="label"
                options={companies.map((c) => ({
                  value: c.id,
                  label: `${c.name}（${c.ticker}）`,
                }))}
              />
            </>
          )}
          <Tag color={cfg?.hasKey ? "green" : "orange"} className={styles.statusTag}>
            {cfg?.hasKey ? `已配置` : "未配置 API"}
          </Tag>
          {activeHistory && <span className={styles.historyCount}>{activeHistory.count} 条历史消息</span>}
          {cfg?.canManage && (<Button icon={<SettingOutlined />} aria-label="配置智能体 API" onClick={openConfig}>
            <span className="hidden sm:inline">API 配置</span>
          </Button>)}
        </header>

        {cfg && !cfg.hasKey && (
          <div className={styles.configNotice}>
            <Alert
              type="warning"
              showIcon
              message="LLM API 未配置，智能体暂不可用"
              description={cfg.canManage?"点击右上角「API 配置」填写模型信息。":"请联系管理员配置模型。"}
            />
          </div>
        )}

        <div className={styles.messages}>
          <div className={styles.messagesInner} aria-live="polite">
            {messages.map((m, i) => (
              <article
                key={i}
                className={`${styles.message}${m.role === "user" ? ` ${styles.messageUser}` : ""}`}
              >
                <div className={styles.messageLabel}>{m.role === "user" ? "你" : "研究智能体"}</div>
                <p className={m.role === "user" ? styles.userText : styles.assistantText}>{m.content}</p>
              </article>
            ))}
            {sending && (
              <div className={styles.message}>
                <span className={styles.toolStatus} role="status">
                  <i />
                  {toolStatus || "准备分析…"}
                </span>
              </div>
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        <div className={styles.composerArea}>
          <div className={styles.modeBar} role="radiogroup" aria-label="金融研究模式">
            {AGENT_MODES.map((m) => {
              const meta = AGENT_MODE_META[m];
              const selected = mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  title={meta.description}
                  className={`${styles.modeChip}${selected ? ` ${styles.modeChipActive}` : ""}`}
                  disabled={sending}
                  onClick={() => setMode(m)}
                >
                  {meta.label}
                </button>
              );
            })}
          </div>
          {companyId && !sending && (
            <div className={styles.quickPrompts} aria-label="快捷金融提问">
              {AGENT_MODE_META[mode].quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  className={styles.quickPromptChip}
                  onClick={() => void handleSend(prompt)}
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}
          <div className={styles.composer}>
            <Input.TextArea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                companyId
                  ? `${AGENT_MODE_META[mode].label}：${AGENT_MODE_META[mode].description}`
                  : "请先选择研究标的"
              }
              aria-label="发送给智能体的消息"
              autoSize={{ minRows: 2, maxRows: 5 }}
              disabled={!companyId || sending}
              onPressEnter={(e) => {
                if (!e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
            />
            <div className={styles.composerFooter}>
              <span className={styles.composerHint}>Enter 发送 · Shift + Enter 换行</span>
              {sending ? (
                <Button className={styles.stopButton} danger onClick={cancelSend}>
                  停止生成
                </Button>
              ) : (
                <Button
                  type="primary"
                  icon={<SendOutlined />}
                  disabled={!companyId || !input.trim()}
                  onClick={() => void handleSend()}
                >
                  发送
                </Button>
              )}
            </div>
          </div>
        </div>
      </main>

      <Modal
        title="智能体 API 配置"
        open={configOpen}
        onCancel={() => setConfigOpen(false)}
        confirmLoading={cfgSaving}
        okText="保存"
        cancelText="取消"
        footer={[
          <Button key="test" loading={cfgTesting} onClick={testConnection}>
            测试连接
          </Button>,
          <Button key="cancel" onClick={() => setConfigOpen(false)}>
            取消
          </Button>,
          <Button key="save" type="primary" loading={cfgSaving} onClick={saveConfig}>
            保存
          </Button>,
        ]}
      >
        <Paragraph type="secondary" style={{ fontSize: 12 }}>
          支持 OpenAI 兼容接口。留空的字段保持原值，密钥仅保存在服务端，页面不回显明文。
          {cfg?.hasKey && cfg.source === "db" && (
            <div>
              当前密钥：<code>{cfg.keyMasked}</code>
            </div>
          )}
          {cfg?.source === "env" && (
            <div>
              当前使用环境变量中的密钥（<code>{cfg.keyMasked}</code>），页面配置仅在环境变量缺失时生效。
            </div>
          )}
        </Paragraph>
        <Form form={form} layout="vertical">
          <Form.Item
            name="baseUrl"
            label="Base URL"
            rules={[
              {
                pattern: /^https?:\/\/.+/,
                message: "需以 http(s):// 开头",
              },
            ]}
            extra="讯飞星辰请填 https://maas-api.cn-huabei-1.xf-yun.com/v2 ；DeepSeek 填 https://api.deepseek.com"
          >
            <Input placeholder="https://api.deepseek.com" />
          </Form.Item>
          <Form.Item
            name="model"
            label="Model"
            extra="讯飞星辰示例：spark-x2.6-4b；DeepSeek 示例：deepseek-v4-flash"
          >
            <Input placeholder="deepseek-v4-flash" />
          </Form.Item>
          <Form.Item
            name="thinking"
            label="深度思考模式"
            extra="讯飞星辰必须设为 disabled，否则 token 会全耗在思考过程导致无正文"
          >
            <Select
              options={[
                { value: "auto", label: "auto（按模型自动，默认）" },
                { value: "disabled", label: "disabled（关闭思考，推荐讯飞用）" },
                { value: "enabled", label: "enabled（开启思考）" },
              ]}
            />
          </Form.Item>
          <Form.Item name="apiKey" label="API Key（留空保持原值）">
            <Input.Password placeholder="sk-… / ak-…" autoComplete="off" />
          </Form.Item>
        </Form>
        {testResult && (
          <Alert
            type={testResult.ok ? "success" : "error"}
            showIcon
            message={testResult.text}
            description={
              testResult.detail ? (
                <span style={{ wordBreak: "break-all", fontSize: 12 }}>{testResult.detail}</span>
              ) : undefined
            }
          />
        )}
      </Modal>
    </div>
  );
}
