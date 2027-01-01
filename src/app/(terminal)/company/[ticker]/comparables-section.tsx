"use client";

import { Alert, Card, Col, Empty, Row, Spin, Statistic, Table, Tag, Typography } from "antd";
import { PeerCompareChart, ValidationGauge } from "@/components/validation-charts";
import type { ValidationResponse } from "./report-types";

const { Paragraph } = Typography;

export default function ComparablesSection({
  validation,
  loading,
}: {
  validation: ValidationResponse | null;
  loading: boolean;
}) {
  return (
    <Card
        title="绝对与相对估值交叉验证"
        extra={(
          <Tag color={validation?.validation?.conclusion === "一致" ? "green" : "orange"}>
            {loading ? "计算中" : validation?.validation?.diffRate == null ? "绝对估值待对齐" : "交叉验证 · "+validation.validation.conclusion}
          </Tag>
        )}
        className="mb-4"
      >
        {loading ? (
          <div className="text-center py-8">
            <Spin description="正在计算确定性交叉验证…" />
          </div>
        ) : validation?.validation ? (
          <>
            <>
            <div className="mb-4 flex flex-wrap items-center gap-3 border-b border-terminal-line pb-3">
              <div className="mr-3">
                <p className="text-xs text-terminal-muted">相对估值 / 股 · 各有效方法中位数</p>
                <strong className="font-mono text-xl">{validation.validation.peerSelection.relativePrice == null ? "样本不足" : "¥"+validation.validation.peerSelection.relativePrice.toFixed(2)}</strong>
              </div>
              <div className="min-w-0 flex-1 basis-64">
                <p className="mb-1 text-xs text-terminal-muted">{validation.validation.peerSelection.industry || "待核验"} · 同行候选 {validation.validation.peerSelection.peerEvidence.length} 家</p>
                <div className="flex flex-wrap gap-1">{validation.validation.peerSelection.peerEvidence.map(peer =>
                  <Tag key={peer.ticker} title={peer.reason+" · "+(peer.excluded??peer.ticker)}>{peer.name}{peer.excluded?" · 未纳入":""}</Tag>)}</div>
              </div>
            </div>
            <Row gutter={[16, 16]}>
              <Col xs={24} lg={12}>
                <Card size="small" title="同行交易倍数（中位数为主）">
                  <PeerCompareChart methods={validation.validation.multiples.methods} />
                </Card>
              </Col>
              <Col xs={24} lg={12}>
                <Card size="small" title="绝对 vs 相对 估值差异">
                  <ValidationGauge
                    absoluteValue={validation.validation.absoluteValue}
                    relativeValue={validation.validation.relativeValue}
                    diffRate={validation.validation.diffRate}
                    conclusion={validation.validation.conclusion}
                  />
                </Card>
              </Col>
            </Row>

            <Row gutter={[16, 16]} className="mt-4">
              <Col xs={24} sm={8}>
                <Card size="small">
                  <Statistic
                    title="当前 PE / 历史分位"
                    value={validation.validation.multiples.methods[0]?.current ?? "—"}
                    precision={1}
                    suffix={validation.hasHistory && validation.validation.multiples.methods[0]?.current != null ? `(${validation.validation.pePercentile.toFixed(0)}%)` : undefined}
                  />
                </Card>
              </Col>
              <Col xs={24} sm={8}>
                <Card size="small">
                  <Statistic
                    title="同行 PE 中位数"
                    value={(validation.validation.multiples.methods[0]?.count ?? 0) >= 3 ? validation.validation.multiples.methods[0].median ?? "—" : "—"}
                    precision={1}
                  />
                </Card>
              </Col>
              <Col xs={24} sm={8}>
                <Card size="small">
                  <Statistic
                    title="相对行业溢价率"
                    value={(validation.validation.multiples.methods[0]?.count ?? 0) >= 3 && validation.validation.multiples.methods[0]?.current != null ? validation.validation.premiumDiscount : "—"}
                    precision={1}
                    suffix="%"
                    styles={{
                      content: {
                        color: validation.validation.premiumDiscount > 0 ? "#EA580C" : "#16A34A",
                      },
                    }}
                  />
                </Card>
              </Col>
            </Row>

            {validation.validation.multiples && <Table size="small" pagination={false} rowKey="name" className="mt-4 fin-table" scroll={{ x: 640 }} dataSource={validation.validation.multiples.methods} columns={[
              { title: "倍数", dataIndex: "name" },
              { title: "有效同行", dataIndex: "count", align: "right" },
              { title: "均值", dataIndex: "mean", align: "right", render: (v: number | null) => v?.toFixed(2) ?? "—" },
              { title: "中位数", dataIndex: "median", align: "right", render: (v: number | null) => v?.toFixed(2) ?? "—" },
              { title: "剔除一家后的中位数范围", align: "right", render: (_, row) =>
                row.leaveOneOut ? `${row.leaveOneOut.low.toFixed(2)}–${row.leaveOneOut.high.toFixed(2)}×（余 ${row.leaveOneOut.remainingCount} 家）` : "—" },
              { title: "股权价值/亿元", dataIndex: "equityValue", align: "right", render: (v: number | null) => v?.toFixed(1) ?? "数据不足" },
            ]}/>}
            <Paragraph type="secondary" className="mt-4">
              {validation.validation.peerSelection.industry || "待配置细分行业"} · 年报 {validation.validation.peerSelection.period ?? "待核验"}
              {" "}· 收盘日 {validation.validation.peerSelection.quoteDate ?? "待核验"} · CNY
              {validation.validation.peerSelection.quoteDate && " · 行业资料库快照"}
              {validation.validation.peerSelection.libraryMode === "fallback" && "（上次有效快照）"}
            </Paragraph>
            {validation.validation.peerSelection.business && <Paragraph ellipsis={{rows: 2, expandable: true, symbol: "展开"}}>主营业务 · {validation.validation.peerSelection.business}</Paragraph>}
            <p className="mb-2 text-xs text-terminal-muted">每项倍数独立剔除无效分母，至少三家才估值。</p>
            {validation.validation.peerSelection.unavailableReason && (
              <Alert type="info" showIcon title={validation.validation.peerSelection.unavailableReason} className="mb-3" />
            )}
            <Table size="small" pagination={false} rowKey="ticker" scroll={{ x: 730 }} dataSource={validation.validation.peerSelection.peerEvidence.map((peer) => ({
              ...peer, ratios: validation.peers.find(({ ticker }) => ticker === peer.ticker),
            }))} columns={[
              { title: "同行", render: (_, peer) => `${peer.name}（${peer.ticker}）` },
              { title: "入选依据", dataIndex: "reason" },
              { title: "基本面距离", align: "right", render: (_, peer) => peer.fundamentalDistance === null ? "—" : peer.fundamentalDistance.toFixed(2) },
              ...(["pe", "pb", "ps"] as const).map((key) => ({
                title: { pe: "P/E", pb: "P/B", ps: "P/S" }[key],
                key, align: "right" as const,
                render: (_: unknown, peer: { ratios?: ValidationResponse["peers"][number] }) =>
                  (peer.ratios?.[key] ?? 0) > 0 ? peer.ratios![key].toFixed(2) : "—",
              })),
              { title: "数据核验", render: (_, peer) => peer.excluded ?? "已核验" },
            ]} />
            <p className="mt-2 text-xs text-terminal-muted">基本面距离取归母 ROE 与归母净利率的同行排名差，越低越接近。剔除一家用于检查小样本对异常值的敏感程度。</p>
            </>
          </>
        ) : (
          <Empty description="估值验证失败，请稍后重试" />
        )}
      </Card>
  );
}
