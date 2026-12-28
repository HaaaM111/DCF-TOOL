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
      extra={
        <Tag color={validation?.validation?.conclusion === "一致" ? "green" : "orange"}>
          {validation?.validation?.conclusion ?? (loading ? "计算中" : "待验证")}
        </Tag>
      }
      className="mb-4"
    >
      {loading ? (
        <div className="text-center py-8">
          <Spin description="正在计算确定性交叉验证…" />
        </div>
      ) : validation?.validation ? (
        <>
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
            <Col span={8}>
              <Card size="small">
                <Statistic
                  title="当前 PE / 历史分位"
                  value={validation.validation.multiples.methods[0]?.current ?? "—"}
                  precision={1}
                  suffix={
                    validation.hasHistory && validation.validation.multiples.methods[0]?.current != null
                      ? `(${validation.validation.pePercentile.toFixed(0)}%)`
                      : undefined
                  }
                />
              </Card>
            </Col>
            <Col span={8}>
              <Card size="small">
                <Statistic
                  title="同行 PE 中位数"
                  value={
                    (validation.validation.multiples.methods[0]?.count ?? 0) >= 3
                      ? validation.validation.multiples.methods[0].median ?? "—"
                      : "—"
                  }
                  precision={1}
                />
              </Card>
            </Col>
            <Col span={8}>
              <Card size="small">
                <Statistic
                  title="相对行业溢价率"
                  value={
                    (validation.validation.multiples.methods[0]?.count ?? 0) >= 3 &&
                    validation.validation.multiples.methods[0]?.current != null
                      ? validation.validation.premiumDiscount
                      : "—"
                  }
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

          {validation.validation.multiples && (
            <Table
              size="small"
              pagination={false}
              rowKey="name"
              className="mt-4 fin-table"
              scroll={{ x: 640 }}
              dataSource={validation.validation.multiples.methods}
              columns={[
                { title: "倍数", dataIndex: "name" },
                { title: "有效同行", dataIndex: "count", align: "right" },
                { title: "均值", dataIndex: "mean", align: "right", render: (v: number | null) => v?.toFixed(2) ?? "—" },
                { title: "中位数", dataIndex: "median", align: "right", render: (v: number | null) => v?.toFixed(2) ?? "—" },
                { title: "股权价值/亿元", dataIndex: "equityValue", align: "right", render: (v: number | null) => v?.toFixed(1) ?? "数据不足" },
              ]}
            />
          )}

          <Paragraph type="secondary" className="mt-4">
            {validation.validation.peerSelection.industry || "待配置细分行业"} · 年报 {validation.validation.peerSelection.period ?? "待核验"}
            {" "}· 收盘日 {validation.validation.peerSelection.quoteDate ?? "待核验"} · CNY
            {validation.validation.peerSelection.sources && ` · 标的财报 ${validation.validation.peerSelection.sources.financial} / 行情 ${validation.validation.peerSelection.sources.quote}`}
            {validation.validation.peerSelection.quoteDate && " · 行业资料库快照"}
            {validation.validation.peerSelection.libraryMode === "fallback" && "（数据源未取得新资料）"}
          </Paragraph>

          {validation.validation.peerSelection.unavailableReason && (
            <Alert type="info" showIcon title={validation.validation.peerSelection.unavailableReason} className="mb-3" />
          )}

          <Table
            size="small"
            pagination={false}
            rowKey="ticker"
            scroll={{ x: 730 }}
            dataSource={validation.validation.peerSelection.peerEvidence.map((peer) => ({
              ...peer,
              ratios: validation.peers.find(({ ticker }) => ticker === peer.ticker),
            }))}
            columns={[
              { title: "同行", render: (_, peer) => `${peer.name}（${peer.ticker}）` },
              { title: "入选依据", dataIndex: "reason" },
              ...(["pe", "pb", "ps"] as const).map((key) => ({
                title: { pe: "P/E", pb: "P/B", ps: "P/S" }[key],
                key,
                align: "right" as const,
                render: (_: unknown, peer: { ratios?: ValidationResponse["peers"][number] }) =>
                  (peer.ratios?.[key] ?? 0) > 0 ? peer.ratios![key].toFixed(2) : "—",
              })),
              { title: "数据核验", render: (_, peer) => peer.excluded ?? `财报 ${peer.financialSource} / 行情 ${peer.quoteSource}` },
            ]}
          />
        </>
      ) : (
        <Empty description="估值验证失败，请稍后重试" />
      )}
    </Card>
  );
}
