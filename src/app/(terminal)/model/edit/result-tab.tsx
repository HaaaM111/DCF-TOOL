"use client";

import { Alert, Card, Col, Divider, Row, Spin, Statistic } from "antd";
import { ValueDonut } from "@/components/charts";
import type { DcfOutput } from "@/types/dcf";

export default function ModelResultTab({
  calc,
  calcLoading,
  ke,
  crpBps,
  fairKe,
}: {
  calc: DcfOutput | null;
  calcLoading: boolean;
  ke: number;
  crpBps: number;
  fairKe: number;
}) {
  const f = calc?.forward;
  const r = calc?.reverse;
  const g = calc?.gordon;

  return (
    <div className="grid min-w-0 gap-3">
      {calc && (
        <Card size="small" className="terminal-kpis">
          <Row gutter={[12, 12]} align="middle">
            <Col xs={12} lg={6}>
              <Statistic title="目标价" value={f?.adjustedTargetPrice} precision={2} prefix="¥" />
              <div className={f && f.adjustedUpside >= 0 ? "font-mono txt-pos" : "font-mono txt-neg"}>
                上涨空间 {f?.adjustedUpside.toFixed(1)}%
              </div>
            </Col>
            <Col xs={12} lg={6}>
              <Statistic title="隐含终局现金流 L" value={r?.l} precision={1} suffix="亿" />
              <div className="text-xs text-terminal-muted">
                终局现金流 / E3 = {r?.lE3.toFixed(2)}x ｜ 17 年折算 {r?.impliedCagr.toFixed(1)}%
              </div>
            </Col>
            <Col xs={12} lg={6}>
              <Statistic
                title="隐含 Ke vs 正向 Ke"
                value={r?.impliedKe}
                precision={3}
                suffix=""
                styles={{ content: { color: g?.isConsistent ? "var(--pos-green)" : "var(--neg-red)" } }}
              />
              <div className="text-xs">
                正向 Ke {(ke * 100).toFixed(1)}% ｜{" "}
                <span className={g?.isConsistent ? "txt-pos" : "txt-neg"}>
                  {g?.isConsistent ? "自洽" : `不自洽(${g?.deviation.toFixed(0)}%)`}
                </span>
              </div>
            </Col>
            <Col xs={12} lg={6}>
              <Statistic title="CRP 幅度" value={crpBps} suffix="bps" />
              <div className="text-xs text-terminal-muted">公允 Ke ≈ {(fairKe * 100).toFixed(2)}%</div>
            </Col>
          </Row>
        </Card>
      )}
      <Card size="small" title="估值结果 · 价值构成" extra={calcLoading ? <Spin size="small" /> : null}>
        {calc && f ? (
          <>
            <ValueDonut comp={f.composition} />
            <Divider />
            <Row gutter={[8, 8]}>
              <Col span={12}>
                <Statistic title="显性期现值" value={f.pvExplicitFcf} precision={1} suffix="亿" />
              </Col>
              <Col span={12}>
                <Statistic title="永续价值现值" value={f.pvTerminal} precision={1} suffix="亿" />
              </Col>
              <Col span={12}>
                <Statistic title="留存现金累积" value={f.pvRetained} precision={1} suffix="亿" />
              </Col>
              <Col span={12}>
                <Statistic title="净现金" value={f.composition.netCash} precision={1} suffix="亿" />
              </Col>
            </Row>
            <Divider />
            <Statistic title="DCF 实体价值 EV" value={f.originalEv} precision={1} suffix="亿" />
            <div className="text-xs text-terminal-muted mt-1">
              股权价值 = EV + 净现金 = {f.adjustedEquityValue.toFixed(1)} 亿
            </div>
          </>
        ) : (
          <div className="text-center text-terminal-muted py-12">
            填写基础财务与估值假设后查看实时结果
          </div>
        )}
      </Card>
      {g && !g.isConsistent && (
        <Alert type="error" showIcon title="Gordon 镜像不自洽" description={g.reason} />
      )}
    </div>
  );
}
