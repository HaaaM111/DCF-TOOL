"use client";

/** 自动展示所选公司公告，仅手动保存时解析 PDF。 */
import { useEffect, useState, useCallback, useRef } from "react";
import { Grid, Card, Select, Button, Space, Table, Tag, App, Typography, Empty } from "antd";
import { ReloadOutlined, SaveOutlined, DeleteOutlined, RobotOutlined } from "@ant-design/icons";
import { useRouter } from "next/navigation";
import AppHeader from "@/components/app-header";
import type { ColumnsType } from "antd/es/table";

const { Paragraph, Text } = Typography;

/** 标的（与 /api/companies 返回一致） */
interface CompanyOption {
  id: string;
  name: string;
  ticker: string;
}

/** 信号（AnnouncementSignal） */
interface Signal {
  id: string;
  expectation: string;
  direction: string;
  summary: string;
  evidence: string;
  suggestedChanges: {
    field: string;
    action: string;
    from?: number;
    to?: number;
    reason: string;
  }[];
}

/** 公告（Announcement + signals，已入库） */
interface AnnouncementItem {
  id: string;
  companyId: string;
  source: string;
  code: string;
  title: string;
  publishAt: string;
  category: string;
  pdfUrl: string;
  analyzed: boolean;
  signals: Signal[];
}

/** 候选公告（拉取后未入库，待用户选择） */
interface CandidateItem {
  code: string;
  title: string;
  publishAt: string;
  category: string;
  pdfUrl: string;
  adjunctSizeKb: number;
}

interface FetchResult {
  fetched: number;
  candidates: CandidateItem[];
  cached: boolean;
}

interface StoreResult {
  stored: number;
  skipped: number;
  failed: { code: string; title: string; reason: string }[];
}

interface DeleteResult {
  deleted: number;
}

const CATEGORIES = ["业绩预告", "定期报告", "回购", "增减持", "重大合同", "股权激励", "分红", "风险", "其他"];

/** 分类 → Tag 颜色 */
const CATEGORY_COLORS: Record<string, string> = {
  业绩预告: "volcano",
  定期报告: "blue",
  回购: "green",
  增减持: "orange",
  重大合同: "cyan",
  股权激励: "purple",
  分红: "gold",
  风险: "red",
  其他: "default",
};

/** 预期 → Tag 颜色 */
const EXPECTATION_COLORS: Record<string, string> = {
  超预期: "green",
  符合预期: "blue",
  低于预期: "red",
  无法判断: "default",
};

const fmtTime = (s: string) =>
  s ? new Date(s).toLocaleDateString("sv-SE", { timeZone: "Asia/Shanghai" }) : "—";

export default function StockNotices({ stock, onAsk }: { stock?: CompanyOption; onAsk?: () => void }) {
  const router = useRouter();
  const mobile = Grid.useBreakpoint().xs;
  const { message } = App.useApp();

  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [companyId, setCompanyId] = useState<string | undefined>(stock?.id);
  const [category, setCategory] = useState<string>();
  const [days, setDays] = useState(30);

  // 已保存公告列表
  const [items, setItems] = useState<AnnouncementItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(false);
  const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);

  // 拉取候选（未入库）
  const [candidates, setCandidates] = useState<CandidateItem[]>([]);
  const [candidateKeys, setCandidateKeys] = useState<React.Key[]>([]);
  const [fetchLoading, setFetchLoading] = useState(false);
  const [storeLoading, setStoreLoading] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState(false);

  // 加载标的列表
  useEffect(() => {
    if (stock) return;
    (async () => {
      try {
        const res = await fetch("/api/companies", { cache: "no-store" });
        const json = await res.json();
        setCompanies(json.companies ?? []);
        setCompanyId((prev) => prev ?? json.companies?.[0]?.id);
      } catch {
        message.error("加载标的列表失败");
      }
    })();
  }, [message, stock]);

  const savedRequest = useRef<AbortController | null>(null);
  const loadAnnouncements = useCallback(
    async (targetPage: number) => {
      if (!companyId) return;
      savedRequest.current?.abort();
      const req = new AbortController();
      savedRequest.current = req;
      setLoading(true);
      try {
        const params = new URLSearchParams({
          companyId,
          page: String(targetPage),
          pageSize: String(pageSize),
          days: String(days),
        });
        if (category) params.set("category", category);
        const res = await fetch(`/api/announcements?${params}`, { cache: "no-store", signal: req.signal });
        if (!res.ok) throw Error();
        const json = await res.json();
        if (req.signal.aborted) return;
        setItems(json.items ?? []);
        setTotal(json.total ?? 0);
        setPage(json.page ?? 1);
        setSelectedRowKeys([]);
      } catch {
        if (!req.signal.aborted) message.error("加载公告列表失败");
      } finally {
        if (!req.signal.aborted) setLoading(false);
      }
    },
    [companyId, category, days, pageSize, message],
  );

  useEffect(() => {
    if (companyId) loadAnnouncements(page);
    return () => savedRequest.current?.abort();
  }, [companyId, category, days, pageSize, page, loadAnnouncements]);

  const [revision, refresh] = useState(0);
  const [feedError, fail] = useState(false);
  useEffect(() => {
    setCandidates([]);
    setCandidateKeys([]);
    fail(false);
    if (!companyId) return;
    const request = new AbortController();
    setFetchLoading(true);
    void (async () => {
      try {
        const res = await fetch(
          "/api/announcements/" + encodeURIComponent(companyId) + "/sync?days=" + days,
          {
            method: "POST",
            cache: "no-store",
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(24000)]),
          },
        );
        if (!res.ok) throw Error();
        const result: FetchResult = await res.json();
        if (!request.signal.aborted) setCandidates(result.candidates);
      } catch {
        if (!request.signal.aborted) fail(true);
      } finally {
        if (!request.signal.aborted) setFetchLoading(false);
      }
    })();
    return () => request.abort();
  }, [companyId, days, revision]);
  const visible = candidates.filter((c) => !category || category === c.category);
  /** 保存选中的候选公告（正式入库） */
  const handleStore = async () => {
    if (!companyId || !candidateKeys.length) {
      message.warning("请先勾选要存储的候选公告");
      return;
    }
    setStoreLoading(true);
    try {
      const res = await fetch(`/api/announcements/${companyId}/store`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codes: candidateKeys }),
      });
      const json = await res.json();
      if (!res.ok) {
        message.error(json.error ?? "存储失败");
        return;
      }
      const result = json as StoreResult;
      setCandidateKeys([]);
      message.success(
        `已存储 ${result.stored} 条，跳过 ${result.skipped} 条（已存在/无正文）` +
          (result.failed.length ? `，失败 ${result.failed.length} 条` : ""),
      );
      loadAnnouncements(1);
    } catch {
      message.error("存储请求失败");
    } finally {
      setStoreLoading(false);
    }
  };

  /** 删除已入库的选中公告（关联信号级联删除） */
  const handleDelete = async () => {
    if (!companyId || !selectedRowKeys.length) {
      message.warning("请先勾选要删除的公告");
      return;
    }
    setDeleteLoading(true);
    try {
      const res = await fetch(`/api/announcements/${companyId}/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: selectedRowKeys }),
      });
      const json = await res.json();
      if (!res.ok) {
        message.error(json.error ?? "删除失败");
        return;
      }
      const result = json as DeleteResult;
      message.success(`已删除 ${result.deleted} 条公告（关联信号一并删除）`);
      loadAnnouncements(1);
    } catch {
      message.error("删除请求失败");
    } finally {
      setDeleteLoading(false);
    }
  };

  /** 候选表格列 */
  const candidateColumns: ColumnsType<CandidateItem> = [
    {
      title: "公告日期",
      dataIndex: "publishAt",
      width: 130,
      responsive: ["sm"],
      render: (v: string) => <span className="font-mono text-terminal-muted">{fmtTime(v)}</span>,
    },
    {
      title: "公告标题",
      dataIndex: "title",
      render: (v: string, r) => (
        <div style={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>
          {mobile && (
            <small style={{ display: "block", color: "var(--text-secondary)" }}>
              {fmtTime(r.publishAt)}　{r.category}
            </small>
          )}
          {r.pdfUrl ? (
            <a href={r.pdfUrl} target="_blank" rel="noreferrer" className="text-terminal-link">
              {v} ↗
            </a>
          ) : (
            v
          )}
        </div>
      ),
    },
    {
      title: "分类",
      dataIndex: "category",
      width: 100,
      responsive: ["sm"],
      render: (v: string) => <Tag color={CATEGORY_COLORS[v] ?? "default"}>{v}</Tag>,
    },
  ];

  /** 已入库表格列 */
  const savedColumns: ColumnsType<AnnouncementItem> = [
    {
      title: "公告日期",
      dataIndex: "publishAt",
      width: 150,
      render: (v: string) => <span className="text-terminal-muted">{fmtTime(v)}</span>,
    },
    {
      title: "公告标题",
      dataIndex: "title",
      width: 420,
      render: (v: string, r) => (
        <a href={r.pdfUrl} target="_blank" rel="noreferrer" className="text-terminal-link">
          {v}
        </a>
      ),
    },
    {
      title: "分类",
      dataIndex: "category",
      width: 100,
      render: (v: string) => <Tag color={CATEGORY_COLORS[v] ?? "default"}>{v}</Tag>,
    },
    {
      title: "分析状态",
      dataIndex: "analyzed",
      width: 110,
      render: (_, r) =>
        r.signals.length ? (
          <Tag color="green">已分析</Tag>
        ) : (
          <a
            className="text-terminal-link"
            onClick={(e) => {
              e.preventDefault();
              onAsk ? onAsk() : router.push(`/agent?companyId=${encodeURIComponent(r.companyId)}`);
            }}
          >
            去个股问答
          </a>
        ),
    },
    {
      title: "预期判断",
      key: "expectation",
      width: 110,
      render: (_, r) =>
        r.signals[0] ? (
          <Tag color={EXPECTATION_COLORS[r.signals[0].expectation] ?? "default"}>
            {r.signals[0].expectation}
          </Tag>
        ) : (
          "-"
        ),
    },
  ];

  /** 展开行：信号卡片（摘要 + 原文证据 + 假设修正建议） */
  const expandableRender = (r: AnnouncementItem) => {
    if (!r.signals.length) {
      return <div className="py-2 text-terminal-muted text-sm">可在个股问答中分析这份公告。</div>;
    }
    return (
      <div className="py-2">
        {r.signals.map((s) => (
          <Card key={s.id} size="small" className="mb-2 w-full max-w-[900px]">
            <Space wrap className="mb-2">
              <Tag color={EXPECTATION_COLORS[s.expectation] ?? "default"}>{s.expectation}</Tag>
              <Tag
                color={s.direction === "positive" ? "green" : s.direction === "negative" ? "red" : "default"}
              >
                {s.direction === "positive" ? "利好" : s.direction === "negative" ? "利空" : "中性"}
              </Tag>
            </Space>
            <Paragraph className="mb-1">{s.summary || "-"}</Paragraph>
            {s.evidence && (
              <div className="text-sm text-terminal-muted border-l-2 border-terminal-line pl-3 mb-2">
                <div className="text-xs text-terminal-muted mb-1">原文证据：</div>
                {s.evidence.split("\n").map((line, i) => (
                  <div key={i}>“{line}”</div>
                ))}
              </div>
            )}
            {s.suggestedChanges.length > 0 && (
              <div className="mt-2">
                <Text strong className="text-sm">
                  假设修正建议：
                </Text>
                <Table
                  size="small"
                  rowKey={(c) => `${c.field}-${c.action}`}
                  pagination={false}
                  dataSource={s.suggestedChanges}
                  columns={[
                    {
                      title: "字段",
                      dataIndex: "field",
                      width: 140,
                      render: (v: string) => <code>{v}</code>,
                    },
                    {
                      title: "动作",
                      dataIndex: "action",
                      width: 70,
                      render: (v: string) => (
                        <Tag color={v === "上调" ? "green" : v === "下调" ? "red" : "default"}>{v}</Tag>
                      ),
                    },
                    {
                      title: "从 → 到",
                      key: "range",
                      width: 140,
                      render: (_, c) => (
                        <span className="font-mono-num">
                          {c.from != null ? c.from : "-"} → {c.to != null ? c.to : "-"}
                        </span>
                      ),
                    },
                    { title: "理由", dataIndex: "reason" },
                  ]}
                />
              </div>
            )}
          </Card>
        ))}
      </div>
    );
  };

  return (
    <div className="min-w-0">
      {!stock && (
        <AppHeader
          title="公告中心"
          subtitle=""
          actions={
            <Button
              icon={<RobotOutlined />}
              onClick={() =>
                onAsk
                  ? onAsk()
                  : router.push(companyId ? "/agent?companyId=" + encodeURIComponent(companyId) : "/agent")
              }
            >
              个股问答
            </Button>
          }
        />
      )}

      <div className={stock ? "min-w-0" : "terminal-page"}>
        <Card className="mb-4">
          <Space wrap>
            {stock && <strong>{stock.name} · 公告中心</strong>}
            {!stock && (
              <Select
                showSearch
                placeholder="选择标的"
                style={{ width: 260 }}
                value={companyId}
                onChange={(v) => {
                  setCompanyId(v);
                  setPage(1);
                  setCandidates([]);
                  setCandidateKeys([]);
                }}
                optionFilterProp="label"
                options={companies.map((c) => ({
                  value: c.id,
                  label: `${c.name}（${c.ticker}）`,
                }))}
              />
            )}
            <Select
              allowClear
              placeholder="全部分类"
              style={{ width: 150 }}
              value={category}
              onChange={(v) => {
                setCategory(v);
                setCandidateKeys([]);
                setPage(1);
              }}
              options={CATEGORIES.map((c) => ({ value: c, label: c }))}
            />
            <Select
              style={{ width: 130 }}
              value={days}
              onChange={(v) => {
                setDays(v);
                setPage(1);
              }}
              options={[
                { value: 7, label: "近 7 天" },
                { value: 30, label: "近 30 天" },
                { value: 90, label: "近 90 天" },
              ]}
            />
            <Button
              icon={<ReloadOutlined />}
              loading={fetchLoading}
              onClick={() => {
                refresh((v) => v + 1);
                void loadAnnouncements(1);
              }}
            >
              刷新
            </Button>
            {onAsk && <Button onClick={onAsk}>个股问答 →</Button>}
          </Space>
        </Card>

        {companyId && (
          <Card
            className="mb-4"
            title={`最新公告（${visible.length} 条）`}
            extra={
              <Space>
                <Button
                  type="primary"
                  icon={<SaveOutlined />}
                  loading={storeLoading}
                  disabled={!candidateKeys.length}
                  onClick={handleStore}
                >
                  保存选中（{candidateKeys.length}）
                </Button>
              </Space>
            }
          >
            <Table
              key={[companyId, days, category].join(":")}
              rowKey="code"
              size="small"
              columns={candidateColumns}
              dataSource={visible}
              loading={fetchLoading}
              locale={{
                emptyText: fetchLoading
                  ? "正在获取公告…"
                  : feedError
                    ? "最新公告暂不可用，请稍后刷新"
                    : "当前条件下暂无公告",
              }}
              pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
              tableLayout="fixed"
              rowSelection={{
                selectedRowKeys: candidateKeys,
                onChange: setCandidateKeys,
              }}
            />
          </Card>
        )}

        {(total > 0 || items.length > 0) && (
          <Card
            title={`已保存公告（${total} 条）`}
            extra={
              <Button
                danger
                icon={<DeleteOutlined />}
                loading={deleteLoading}
                disabled={!selectedRowKeys.length}
                onClick={handleDelete}
              >
                删除选中（{selectedRowKeys.length}）
              </Button>
            }
          >
            {items.length === 0 && !loading ? (
              <Empty description="暂无已保存的公告。" />
            ) : (
              <Table
                rowKey="id"
                columns={savedColumns}
                dataSource={items}
                loading={loading}
                expandable={{ expandedRowRender: expandableRender }}
                scroll={{ x: 900 }}
                size="middle"
                className="fin-table"
                rowSelection={{
                  selectedRowKeys,
                  onChange: setSelectedRowKeys,
                }}
                pagination={{
                  current: page,
                  pageSize,
                  total,
                  showSizeChanger: true,
                  showTotal: (t) => `共 ${t} 条`,
                  onChange: (p, ps) => {
                    setPage(p);
                    setPageSize(ps);
                  },
                }}
              />
            )}
          </Card>
        )}
      </div>
    </div>
  );
}
