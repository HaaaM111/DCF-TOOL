"use client";
import {pageRead} from "@/lib/page-read";
import { reviewAssumptions } from "@/lib/assumption-review";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Card,
  Collapse,
  Row,
  Col,
  Statistic,
  InputNumber,
  Tag,
  Table,
  Button,
  Space,
  Alert,
  Typography,
  Divider,
  Spin,
  Empty,
} from "antd";
import {
  CheckCircleFilled,
  CloseCircleFilled,
} from "@ant-design/icons";
import { useRouter } from "next/navigation";
import { useMarketQuotes } from "@/components/use-market-quotes";
import { marketQuoteCaption, marketQuotePrice } from "@/lib/market-quote";
import OperatingValuationPanel from "@/components/operating-valuation-panel";
import CompanySensitivityPanel from "@/components/company-sensitivity-panel";
import CompanyOperatingSimulation from "@/components/company-operating-simulation";
import { ValueDonut, FcfBars, TrendChart, ConfidenceChart } from "@/components/charts";
import { calcDcf } from "@/lib/dcf";
import { reviewLegacyDcf } from "@/lib/legacy-dcf-review";
import type { DcfOutput, MonteCarloResult } from "@/types/dcf";
import type { PriceBar } from "@/lib/price-candles";
import type { CompanySection } from "./sections";
import type { CompanyData, ValidationResponse } from "./report-types";
import ComparablesSection from "./comparables-section";
import NotesSection from "./notes-section";

const { Title, Paragraph, Text } = Typography;

export default function CompanyReport({ id, section }: { id: string; section: CompanySection }) {
  const router = useRouter();
  const overview = section === "overview";
  const sensitivity = section === "sensitivity";
  const comparables = section === "comparables";
  const needsValidation = comparables;

  const [company, setCompany] = useState<CompanyData | null>(null);
  const { quotes, failed: quoteFailed } = useMarketQuotes(overview && company ? [company.ticker] : []);
  const quote = company ? quotes[company.ticker.toUpperCase()] : null;
  const [loading, setLoading] = useState(true);
  const [knobPayout, setKnobPayout] = useState<number>();
  const [knobExitPe, setKnobExitPe] = useState<number>();
  const [knobG, setKnobG] = useState<number>();
  const [prices, setPrices] = useState<PriceBar[]>([]);
  const [priceLoading, setPriceLoading] = useState(false);
  const [publishedPrices, setPublishedPrices] = useState<{ date: string; targetPrice: number | null }[]>([]);
  const [priceCurrency, setPriceCurrency] = useState<string>();
  const [mcResult, setMcResult] = useState<MonteCarloResult | null>(null);
  const [mcLoading, setMcLoading] = useState(false);
  const [mcError, setMcError] = useState("");
  const [jumpEnabled,setJumpEnabled]=useState(false);
  const [jumpLambda,setJumpLambda]=useState(0.1);
  const [jumpMean,setJumpMean]=useState(-0.2);
  const [jumpStd,setJumpStd]=useState(0.1);
  const [validation, setValidation] = useState<ValidationResponse | null>(null);
  const [validationLoading, setValidationLoading] = useState(needsValidation);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const json = await pageRead<{company:CompanyData}>("/api/companies/"+encodeURIComponent(id));
      setCompany(json.company);
    } catch {
      setCompany(null);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (!overview) return;
    const controller = new AbortController();
    setPriceLoading(true);
    setPrices([]);
    setPublishedPrices([]);
    fetch("/api/companies/" + encodeURIComponent(id) + "/prices?range=24m", {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    })
      .then((response) => {
        if (!response.ok) throw new Error("无法读取历史行情");
        return response.json();
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        setPrices(data.prices ?? []);
        setPublishedPrices(data.valuation ?? []);
        setPriceCurrency(data.currency ?? undefined);
      })
      .catch(() => {})
      .finally(() => { if (!controller.signal.aborted) setPriceLoading(false); });
    return () => controller.abort();
  }, [id, overview]);

  useEffect(() => {
    load();
  }, [load]);

  // 蒙特卡洛模拟（假设就绪后触发）
  useEffect(() => {
    if (!sensitivity || !company?.assumption || company.primaryValuation.kind !== "legacy") return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    setMcLoading(true);
    setMcResult(null);
    setMcError("");
    fetch("/api/simulation/monte-carlo", {
      signal,
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        assumptions: company.assumption,
        company: {
          currentPrice: company.currentPrice,
          shares: company.shares,
          netCash: company.netCash,
          e0: company.e0,
        },
        samples: 3000,
        seed:42,
        jump:{enabled:jumpEnabled,lambda:jumpLambda,mean:jumpMean,std:jumpStd},
      }),
    })
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok || !body.result) throw new Error(body.error || "估值模拟失败");
        if (!controller.signal.aborted) setMcResult(body.result);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) {
          setMcError(signal.aborted ? "模拟计算超时" : cause instanceof Error ? cause.message : "估值模拟失败");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setMcLoading(false);
      });
    return () => controller.abort();
  }, [company, sensitivity, jumpEnabled, jumpLambda, jumpMean, jumpStd]);

  // 同行对比允许依赖外部行情；敏感性独立读取底稿。
  useEffect(() => {
    if (!company || !needsValidation) return;
    let cancelled = false;
    setValidationLoading(true);
    fetch("/api/validation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId: company.id }),
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((d) => {
        if (!cancelled && d.validation) setValidation(d);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setValidationLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [company, needsValidation]);

  // 用客户端引擎重算（用于三旋钮与敏感性交互）
  const output: DcfOutput | null = useMemo(() => {
    if (!company?.assumption || company.primaryValuation.kind === "unavailable") return null;
    try {
      const a = company.assumption;
      return calcDcf(a, {
        currentPrice: company.currentPrice,
        shares: company.shares,
        netCash: company.netCash,
        e0: company.e0,
      });
    } catch (e) {
      console.error("DCF 计算失败:", e);
      return null;
    }
  }, [company]);

  // 三旋钮：调整派现率/ExitPE/永续g 后重算隐含 Ke
  const knobOutput = useMemo(() => {
    if (!sensitivity || company?.primaryValuation.kind !== "legacy" || !company.assumption) return null;
    const saved = company.assumption;
    const a = { ...saved, payoutRate2: knobPayout ?? saved.payoutRate2, exitPe: knobExitPe ?? saved.exitPe, perpetualG: knobG ?? saved.perpetualG };
    try { const reviewed = reviewLegacyDcf(a, {
      currentPrice: company.currentPrice,
      shares: company.shares,
      netCash: company.netCash,
      e0: company.e0,
    }); return "output" in reviewed ? reviewed.output : null; } catch { return null; }
  }, [company, sensitivity, knobPayout, knobExitPe, knobG]);

  // 公司画像（规则引擎）—— 必须在 early return 之前调用
  const profile = useMemo(() => {
    const f = output?.forward;
    const r = output?.reverse;
    const g = output?.gordon;
    if (!company || !f || !r || !g) return null;
    const c = company;
    const positioning =
      c.netCash > c.marketCap
        ? "现金覆盖型：市值低于净现金，市场给生意的定价为负——本质是现金底 + 困境反转期权，跟踪重心是止血而非增长。"
        : r.lE3 < 0
          ? "在当前折现假设下，股价反推的终局自由现金流为负。"
          : r.lE3 > 40
            ? "市场隐含的终局现金流相对第 3 年净利润较高。"
            : "市场隐含的终局现金流处于规则设定的参考区间。";
    const cashShare = f.adjustedEquityValue > 0 ? `，占模型股权价值 ${(c.netCash / f.adjustedEquityValue * 100).toFixed(0)}%` : "";
    const capexShare = c.da > 0 && c.capex > 0 ? (c.capex / c.da).toFixed(2) : "待核验";
    const body = `市值 ${c.marketCap.toFixed(0)} 亿，净现金 ${c.netCash.toFixed(0)} 亿${cashShare}。本期 Capex/D&A ${capexShare}，模型前五年现金流增速假设 ${((c.assumption?.g1 ?? 0) * 100).toFixed(1)}%。`;
    const marketBet = `隐含终局现金流 ${r.l.toFixed(0)} 亿，终局现金流 / E3 为 ${r.lE3.toFixed(1)}x，17 年折算值 ${r.impliedCagr.toFixed(1)}%。`;
    const modelSays = `股东回报口径 +${f.adjustedUpside.toFixed(1)}%（原版 +${f.originalUpside.toFixed(1)}%，裂口 ${(f.adjustedUpside - f.originalUpside).toFixed(0)}pct = 留存再投资回报 vs 无风险的分歧）；价值构成以「${f.composition.netCash > f.composition.explicit ? "净现金" : "显性期"}」为主。`;
    const check = g.isConsistent
      ? `自洽：隐含 Ke ${(g.impliedKe * 100).toFixed(1)}% ≈ 正向 Ke ${(g.forwardKe * 100).toFixed(1)}%。`
      : `不自洽 ${g.deviation.toFixed(0)}%：隐含 Ke ${(g.impliedKe * 100).toFixed(1)}% vs 正向 Ke ${(g.forwardKe * 100).toFixed(1)}%。`;
    return { positioning, body, marketBet, modelSays, check };
  }, [company, output]);

  if (loading)
    return (
      <div aria-busy="true">
        <div className="p-10 text-center">
          <Spin />
        </div>
      </div>
    );
  if (!company)
    return (
      <div>
        <div className="p-10 text-center">
          <Empty description="暂时无法读取标的，请重试" /><Button className="mt-4" onClick={load}>重试</Button>
          <Button className="mt-4" onClick={() => router.push("/valuation/board")}>
            返回看板
          </Button>
        </div>
      </div>
    );

  const c = company;
  const primary = c.primaryValuation;
  const publication = primary.kind === "operating" ? primary.publication : undefined;
  const hasPublishedPrices = publishedPrices.some((item) => item.targetPrice !== null);
  const f = output?.forward;
  const g = output?.gordon;
  const sens = primary.kind === "legacy" ? output?.sensitivity : undefined;
  const payout = knobPayout ?? c.assumption?.payoutRate2 ?? 0;
  const exitPe = knobExitPe ?? c.assumption?.exitPe ?? 0;
  const perpetualG = knobG ?? c.assumption?.perpetualG ?? 0;
  const formatRate = (v: number) => `${Number((v * 100).toFixed(4))}%`;

  const sensitivityColumns = (label: string, metric: "现金流" | "净利润") => [
    { title: label, dataIndex: "param", width: 100 },
    {
      title: `隐含终局${metric}（亿）`,
      dataIndex: "l",
      width: 120,
      render: (v: number | null) => v === null ? "—" : <span className="txt-mid">{v.toFixed(2)}</span>,
    },
    {
      title: `${metric} / E3`,
      dataIndex: "lE3",
      width: 100,
      render: (v: number | null) => v === null ? "—" : `${v.toFixed(2)}x`,
    },
  ];

  return (
    <div className="min-w-0">
      <div className="min-w-0">
      {overview && <>
      {/* 核心指标卡 */}
      <div className="market-strip research-strip mb-3 grid grid-cols-2 overflow-hidden rounded-md border border-terminal-line bg-terminal-surface sm:grid-cols-3 xl:grid-cols-5">

          <div className="research-metric min-w-0">
            <Statistic title="最新市价" value={marketQuotePrice(quote?.price ?? c.currentPrice, c.ticker)} />
            <div className="text-xs text-terminal-muted">{marketQuoteCaption(quote, quoteFailed)}</div>
            <div className="text-xs text-terminal-muted">{quote ? "估算市值" : "估值时市值"} {(quote ? quote.price * c.shares : c.marketCap).toFixed(1)} 亿 ｜ 总股本 {c.shares} 亿股</div>
          </div>

          <div className="research-metric min-w-0">
            <Statistic
              title={publication ? "已发布经营估值" : primary.kind === "legacy" ? "简化估值参考" : "主估值待核验"}
              value={c.targetPrice ?? "—"}
              precision={2}
              suffix={c.targetPrice === null ? undefined : `${publication?.currency ?? "CNY"}/股`}
            />
            {publication && <div className="text-xs text-terminal-muted">
              估值基准日 {publication.valuationDate}
            </div>}
          </div>

          <div className="research-metric min-w-0">
            <Statistic
              title="同日隐含上行空间"
              value={c.upside ?? "—"}
              precision={1}
              suffix={c.upside === null ? undefined : "%"}
              prefix={c.upside !== null && c.upside > 0 ? "+" : ""}
              styles={{ content: { color: c.upside === null || c.upside === 0 ? undefined : c.upside > 0 ? "var(--pos-green)" : "var(--neg-red)" } }}
            />
            <div className="text-xs text-terminal-muted">{c.upside !== null ? publication?.valuationDate : "需同日收盘价及当时可得资料"}</div>
          </div>

          <div className="research-metric min-w-0">
            <Statistic title={publication ? "经营估值 WACC" : "WACC 资本结构诊断"} value={publication ? publication.wacc * 100 : c.assumption ? (reviewAssumptions(c.assumption,c).wacc ?? c.assumption.ke)*100 : "—"} precision={2} suffix="%" />
            {!publication && <div className="text-xs text-terminal-muted">Ke {((c.forwardKe ?? 0) * 100).toFixed(1)}% ｜ Kd 税后 {(c.kd * (1 - c.taxRate) * 100).toFixed(2)}%</div>}
          </div>

          <div className="research-metric min-w-0">
            <Statistic title={publication ? "终值 / 经营价值" : "派现终值 / 股权价值"}
              value={publication ? publication.terminalValueShare === null ? "—" : publication.terminalValueShare * 100 : f?.composition.total ? f.pvTerminal / f.composition.total * 100 : "—"}
              precision={1} suffix="%" />
          </div>
      </div>

      {primary.kind !== "operating" && <Alert className="mb-4" type="warning" showIcon title={primary.reason}
        action={primary.kind === "unavailable" ? <Button size="small"
          onClick={() => router.push(`/company/${encodeURIComponent(c.ticker)}/models`)}>经营估值</Button> : undefined} />}

      <div className={g ? "grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]" : undefined}>
      {/* 股价 vs DCF 估值趋势图 */}
        <Card
          size="small"
          title={hasPublishedPrices ? "股价走势与主估值" : "股价走势"}
          extra={hasPublishedPrices && <span className="text-xs text-terminal-muted">目标价从发布日期起显示</span>}
          className="mb-4 min-w-0"
        >
          {prices.length > 0 ? <TrendChart
            prices={prices}
            valuation={publishedPrices}
            currency={priceCurrency}
          /> : priceLoading ? <div className="py-6 text-center"><Spin description="正在读取历史行情…" /></div>
            : <Empty description="暂无可用历史行情" />}
        </Card>

      {/* Gordon 自洽校验 */}
      {g && (
        <Card
          className="mb-4 min-w-0"
          size="small"
          title="Gordon 镜像自洽校验"
          extra={
            g.isApplicable === false ? <Tag color="default">不适用</Tag> : g.isConsistent ? (
              <Tag icon={<CheckCircleFilled />} color="success">自洽</Tag>
            ) : (
              <Tag icon={<CloseCircleFilled />} color="error">不自洽 ({g.deviation.toFixed(0)}%)</Tag>
            )
          }
        >
          <Paragraph>
            <Text strong>隐含 Ke {g.isApplicable === false ? "不适用" : `${(g.impliedKe * 100).toFixed(1)}%`}</Text> vs{" "}
            <Text strong>正向 Ke {(g.forwardKe * 100).toFixed(1)}%</Text> ｜ 偏差{" "}
            <span className={g.isConsistent ? "txt-pos" : "txt-neg"}>{g.deviation.toFixed(1)}%</span>
          </Paragraph>
          <Alert
            type={g.isConsistent ? "success" : "error"}
            showIcon
            title={g.reason}
          />
        </Card>
      )}

      </div>
      </>}

      {sensitivity && <CompanySensitivityPanel key={c.id} companyId={c.id} />}
      {publication && (sensitivity || section === "models") && (
        <CompanyOperatingSimulation key={publication.revision} companyId={c.id} revision={publication.revision} />
      )}

      {sensitivity && primary.kind === "legacy" && c.assumption && <>
      {/* 三旋钮解算 */}
      <Card title="简化模型情景试算" className="mb-4">
        <Row gutter={[16, 16]}>
          <Col xs={24} md={8}>
            <Card size="small" className="scenario-knob scenario-knob-payout">
              <div className="text-sm">终局派现率：{formatRate(payout)}</div>
              <Button size="small" onClick={() => setKnobPayout(payout >= 0.7 ? 0.5 : 0.75)}>
                切换派现率
              </Button>
            </Card>
          </Col>
          <Col xs={24} md={8}>
            <Card size="small" className="scenario-knob scenario-knob-exit">
              <div className="text-sm">Exit PE：{exitPe}x</div>
              <Button size="small" onClick={() => setKnobExitPe(exitPe >= 7 ? 4.7 : 7)}>
                切换 Exit PE
              </Button>
            </Card>
          </Col>
          <Col xs={24} md={8}>
            <Card size="small" className="scenario-knob scenario-knob-growth">
              <div className="text-sm">永续 g：{formatRate(perpetualG)}</div>
              <Button size="small" onClick={() => setKnobG(perpetualG > 0 ? 0 : 0.012)}>
                切换永续 g
              </Button>
            </Card>
          </Col>
        </Row>
        {knobOutput && (
          <Alert
            type="warning"
            showIcon
            title={`Exit PE 镜像 Ke：${knobOutput.gordon.isApplicable ? formatRate(knobOutput.gordon.impliedKe) : "不适用"} · Gordon 每股估值 ${knobOutput.forward.adjustedTargetPrice.toFixed(2)}`}
            description="Exit PE 只用于镜像校验，不进入正向 Gordon 终值公式；试算不会保存假设。"
          />
        )}
        {!knobOutput && <Alert type="info" showIcon title="当前试算参数无有效估值，请检查永续增长率和折现率。" />}
      </Card>

      </>}

      {section === "models" && <>
      <OperatingValuationPanel key={c.id} ticker={c.ticker} companyId={c.id} publication={publication} onPublished={(next) => {
        const upside = next.comparableQuote === null || next.retrospective ? null : (next.price / next.comparableQuote - 1) * 100;
        setCompany((previous) => previous ? { ...previous, targetPrice: next.price, upside,
          primaryValuation: { kind: "operating", publication: next, price: next.price, upside } } : previous);
      }} />

      {f && <Collapse items={[{ key: "legacy", label: "存量简化模型 · 口径与价值拆解", children: <>
      <Alert
        className="mb-3"
        type="info"
        showIcon
        title="存量简化模型口径"
        description={
          <ul className="mb-0">
            <li>正向 Y20（{f?.fcfY20.toFixed(1)} 亿）= 基于 baseFcf 按 20 年增长率推演出的第 20 年自由现金流（FCF 口径）。</li>
            <li>终局利润估计（{(c.terminalProfitEst ?? 0).toFixed(0)} 亿）= 用户对第 20 年净利润的假设值，用于 Exit PE 镜像自洽校验。</li>
            <li>股东回报口径 = 派现折现 + 留存现金（按 2% 复利累积至第 20 年再折现）+ 净现金。</li>
          </ul>
        }
      />


      {/* 一、正向 DCF 价值拆解 */}
      <Card
        title="一、简化股东回报模型 · 结构拆解"
        extra={<Tag color="blue">Ke {(c.forwardKe * 100).toFixed(2)}%</Tag>}
        className="mb-4"
      >
        <Row gutter={[16, 16]} className="mb-4">
          <Col xs={12} md={6}>
            <Statistic title="显性期现值合计 (0-20年)" value={f?.pvExplicitFcf} precision={1} suffix="亿" />
          </Col>
          <Col xs={12} md={6}>
            <Statistic title="第20年永续价值现值 (PV of TV)" value={f?.pvTerminal} precision={1} suffix="亿" />
          </Col>
          <Col xs={12} md={6}>
            <Statistic title="净现金 (现金-负债+调整)" value={f?.composition.netCash} precision={1} suffix="亿" styles={{ content: { color: "#16a34a" } }} />
          </Col>
          <Col xs={12} md={6}>
            <Statistic title="DCF 实体价值 EV" value={f?.originalEv} precision={1} suffix="亿" styles={{ content: { color: "#1d4ed8" } }} />
          </Col>
        </Row>

        <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <section className="min-w-0">
            <Title level={5}>价值构成拆解（分红修正口径）</Title>
            {f && <ValueDonut comp={f.composition} />}
          </section>
          <section className="min-w-0">
            <Title level={5}>20 年自由现金流与折现现值（亿元）</Title>
            {f && <FcfBars rows={f.rows} />}
          </section>
        </div>
      </Card>
      </> }]} />}
      </>}

      {sensitivity && <>
      {/* 二、逆向 DCF */}
      {sens && (
        <Card
          title="二、逆向 DCF 财务穿透 · 市场隐含终局分析"
          extra={<Tag>参数 r={formatRate(c.assumption?.reverseR ?? 0)} / 退出PE={c.assumption?.exitPe}x</Tag>}
          className="mb-4"
        >
          <Table
            size="small"
            pagination={false}
            columns={[
              { title: "折现率 r", dataIndex: "param", align: "right", render: formatRate },
              { title: "隐含终局现金流 L", dataIndex: "l", align: "right", render: (v: number | null) => v === null ? "—" : `${v.toFixed(2)} 亿` },
              { title: "现金流 / E3", dataIndex: "lE3", align: "right", render: (v: number | null) => v === null ? "—" : `${v.toFixed(2)}x` },
              { title: "现金流 / E0", dataIndex: "l", align: "right", responsive: ["md"], render: (v: number | null) => v !== null && c.e0 > 0 ? `${(v / c.e0).toFixed(2)}x` : "—" },
              {
                title: "叙事分级诊断",
                responsive: ["md"],
                render: () => <Tag color={c.diagnosis.includes("现金") ? "green" : "blue"}>{c.diagnosis}</Tag>,
              },
            ]}
            dataSource={sens.r.map((cell) => ({ ...cell, key: cell.param }))}
          />

          <Divider>逆向情景切片</Divider>
          <p className="mb-3 text-xs text-terminal-muted">Gordon 切片反推终局现金流，退出 PE 切片反推终局净利润。E3 是第 3 年预测净利润。</p>
          <Row gutter={[16, 16]}>
            <Col xs={24} md={8}>
              <Card size="small" title="① L_conservative 对折现率 r">
                <Table size="small" pagination={false} columns={sensitivityColumns("折现率", "现金流")} dataSource={sens.r.map((x) => ({ ...x, param: formatRate(x.param), key: x.param }))} />
              </Card>
            </Col>
            <Col xs={24} md={8}>
              <Card size="small" title="② L_multiple 对退出 PE">
                <Table size="small" pagination={false} columns={sensitivityColumns("退出PE", "净利润")} dataSource={sens.exitPe.map((x) => ({ ...x, param: `${x.param}x`, key: x.param }))} />
              </Card>
            </Col>
            <Col xs={24} md={8}>
              <Card size="small" title="③ L_gordon 对永续 g">
                <Table size="small" pagination={false} columns={sensitivityColumns("永续g", "现金流")} dataSource={sens.g.map((x) => ({ ...x, param: formatRate(x.param), key: x.param }))} />
              </Card>
            </Col>
          </Row>
        </Card>
      )}

      {primary.kind === "legacy" && <Card
        title="四、简化模型蒙特卡洛 · 每股估值分布"
        extra={
          <Space>
            <Tag color="green">P5 ¥{mcResult?.p5?.toFixed(2) ?? "-"}</Tag>
            <Tag color="blue">中位数 ¥{mcResult?.median?.toFixed(2) ?? "-"}</Tag>
            <Tag color="red">P95 ¥{mcResult?.p95?.toFixed(2) ?? "-"}</Tag>
          </Space>
        }
        className="mb-4"
      >
        <div className="simulation-controls"><label><input type="checkbox" checked={jumpEnabled} onChange={e=>setJumpEnabled(e.target.checked)}/> 启用跳跃压力情景</label><label>λ/年 <InputNumber min={0} max={5} step={0.05} value={jumpLambda} onChange={v=>setJumpLambda(v??0.1)}/></label><label>跳跃对数均值 <InputNumber min={-2} max={1} step={0.05} value={jumpMean} onChange={v=>setJumpMean(v??-0.2)}/></label><label>幅度标准差 <InputNumber min={0} max={1} step={0.05} value={jumpStd} onChange={v=>setJumpStd(v??0.1)}/></label></div>
        <Text type="secondary">逐年现金流泊松跳跃。负向冲击压低正现金流，并扩大负现金流的缺口；该情景使用未校准参数。</Text>
        {mcResult?.base && <div className="mt-3">
          基础 P5/P95：¥{mcResult.base.p5.toFixed(2)} / ¥{mcResult.base.p95.toFixed(2)}
          {mcResult.jump && <> ｜含跳跃：¥{mcResult.jump.p5.toFixed(2)} / ¥{mcResult.jump.p95.toFixed(2)}</>}
        </div>}
        {mcResult && <div className="mt-1 text-terminal-muted">
          有效样本 {mcResult.samples} / {mcResult.samples + (mcResult.rejected ?? 0)}，
          剔除 {mcResult.rejected ?? 0}（{((mcResult.rejected ?? 0) / (mcResult.samples + (mcResult.rejected ?? 0)) * 100).toFixed(1)}%）。
        </div>}
        {mcLoading ? (
          <div className="text-center py-8"><Spin description="蒙特卡洛模拟中（3000 次采样）..." /></div>
        ) : mcResult ? (
          <div>
            <ConfidenceChart mc={mcResult} currentPrice={c.currentPrice} />
            <Row gutter={[16, 8]} className="mt-4">
              <Col span={6}><Statistic title="P5（保守）" value={mcResult.p5} precision={2} prefix="¥" styles={{ content: { color: "#EF4444" } }} /></Col>
              <Col span={6}><Statistic title="P25" value={mcResult.p25} precision={2} prefix="¥" /></Col>
              <Col span={6}><Statistic title="中位数" value={mcResult.median} precision={2} prefix="¥" styles={{ content: { color: "#4F46E5" } }} /></Col>
              <Col span={6}><Statistic title="P95（乐观）" value={mcResult.p95} precision={2} prefix="¥" styles={{ content: { color: "#10B981" } }} /></Col>
            </Row>
            <Alert
              className="mt-3"
              type={mcResult.pricePercentile > 75 ? "warning" : mcResult.pricePercentile < 25 ? "success" : "info"}
              showIcon
              title={`模型基准市价处于分布的第 ${mcResult.pricePercentile.toFixed(0)} 分位`}
              description={
                mcResult.pricePercentile > 75
                  ? "市价接近分布上沿，市场定价偏乐观，安全边际不足。"
                  : mcResult.pricePercentile < 25
                    ? "市价处于分布下沿，市场定价偏悲观，存在安全边际。"
                    : "市价处于分布中部，定价相对中性。"
              }
            />
          </div>
        ) : (
          <Empty description={mcError || "等待模拟结果"} />
        )}
      </Card>}

      </>}

      {needsValidation && <ComparablesSection validation={validation} loading={validationLoading} />}

      {section === "notes" && (
        <NotesSection
          companyId={id}
          timeline={c.timeline}
          profile={profile}
          isConsistent={Boolean(g?.isConsistent)}
          onReload={load}
        />
      )}

      </div>
    </div>
  );
}
