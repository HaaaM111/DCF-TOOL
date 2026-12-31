"use client";

import { useId, useState } from "react";
import { Alert, App, Button, Card, Collapse, Descriptions, Input, Popconfirm, Segmented, Space, Table, Typography } from "antd";
import { OperatingSimulationResults } from "./company-operating-simulation";
import { SensitivityHeatmap } from "./validation-charts";
import { operatingModelInputSchema, type OperatingModelReport, type operatingPriceBridge } from "@/lib/operating-model-input";
import { operatingEvidenceFields } from "@/lib/operating-valuation";
import type { OperatingPublication } from "@/lib/primary-valuation";
import OperatingModelEditor, { asEditableOperatingDraft, type OperatingDraft } from "./operating-model-editor";

const { Paragraph, Text } = Typography;
const maxInputLength = 32000;
const money = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2 });
const units = { ones: ["元", "股"], millions: ["百万元", "百万股"], hundredMillions: ["亿元", "亿股"] };

function ValuationResult({ result }: { result: OperatingModelReport }) {
  const { input, prices, bridge, terminal, reconciliation } = result;
  const { opening: openingAudit, forecast: forecastAudit } = result.inputAudit;
  const [amountUnit, shareUnit] = units[input.scale];
  const amount = (v: number) => money.format(v);
  const price = (v: number) => `${amount(v)} ${input.currency}/股`;
  return (
    <Space orientation="vertical" size="middle" className="w-full" aria-live="polite">
      <Descriptions size="small" bordered column={{ xs: 1, sm: 2, lg: 3 }} items={[
        { key: "fcff", label: "FCFF 折现", children: price(prices.fcff) },
        { key: "reoi", label: "剩余经营收益", children: price(prices.reoi) },
        { key: "aoig", label: "异常经营收益增长", children: price(prices.aoig) },
        { key: "valuation", label: "年末折现锚点", children: result.valuationDate },
        { key: "cutoff", label: "资料截止日", children: input.informationCutoff },
        { key: "rates", label: "WACC / 永续 g", children: `${pct.format(input.wacc)} / ${pct.format(input.terminalGrowth)}` },
        { key: "terminal", label: "终值占经营价值", children: terminal.operatingValueShare === null ? "—" : pct.format(terminal.operatingValueShare) },
      ]} />
      <Alert
        type={reconciliation.passed ? "success" : "error"}
        title={reconciliation.passed ? "三模型公式勾稽通过" : "三模型公式勾稽失败"}
        description={`最大差额 ${reconciliation.maximumGap.toExponential(2)} ${input.currency}/股。勾稽检验采用同一组预测和终值假设。`}
        showIcon
      />
      {(openingAudit || forecastAudit) && <Collapse items={[{
        key: "input-audit",
        label: `报表桥接与分部预测（${input.currency} ${amountUnit}）`,
        children: <Space orientation="vertical" className="w-full">
          {openingAudit && <Text>
            期初净经营资产 {amount(openingAudit.openingNoa)}，净金融负债 {amount(openingAudit.netFinancialObligations)}，
            勾稽归母净资产 {amount(openingAudit.parentBookEquity)}，与输入报表差额 {amount(openingAudit.parentBookEquityDifference)}。
          </Text>}
          {forecastAudit && <Table size="small" rowKey="year" pagination={false} scroll={{ x: 660 }} dataSource={forecastAudit}
            columns={[
              { title: "年度", dataIndex: "year" },
              { title: "分部合计收入", dataIndex: "revenue", align: "right", render: amount },
              { title: "分部税后经营利润", dataIndex: "segmentOperatingIncome", align: "right", render: amount },
              { title: "其他经营损益", dataIndex: "otherAfterTaxOperatingIncome", align: "right", render: amount },
              { title: "资产周转率", dataIndex: "assetTurnover", align: "right", render: (v: number) => `${amount(v)}×` },
              { title: "期末 NOA", dataIndex: "closingNoa", align: "right", render: amount },
            ]} />}
        </Space>,
      }]} />}
      {input.quote && !result.marketComparable && <Alert type="warning" showIcon
        title="市价比较与市场反算待核验"
        description={`报价日 ${input.quote.date}。市价校验需要锚点同日价格及当日已可得的资料，凭证须完成核验。`}
      />}
      {bridge.equityValue <= 0 && <Alert type="warning" showIcon title="模型股权价值为非正值，请复核持续经营假设和权益桥接" />}
      <Paragraph className="break-words" style={{ marginBottom: 0 }}>
        经营价值 {amount(bridge.operatingValue)} − 净金融负债（{amount(bridge.netFinancialObligations)}）
        {" "}− 少数股东权益 {amount(bridge.minorityInterest)} = 归母股权价值 {amount(bridge.equityValue)}
        {" "}{input.currency} {amountUnit}。总股数 {amount(input.shares)} {shareUnit}。
      </Paragraph>
      {input.quote && result.marketComparable && <Text>
        同日市价 {price(input.quote.price)}，完整显性期模型隐含 g
        {" "}{result.impliedGrowth === null ? "无有效解" : pct.format(result.impliedGrowth)}。
        {input.forecastDrivers && ` 固定收入、再投资和折现率后，市场隐含各年、各分部税后经营利润率统一调整 ${
          result.impliedMarginShift === null ? "无有效解" : `${(result.impliedMarginShift * 100).toFixed(2)} 个百分点`}。`}
      </Text>}
      <Collapse items={[...(input.evidence?.length ? [{
        key: "evidence",
        label: "字段凭证",
        children: <Table size="small" rowKey={(_, index) => String(index)} pagination={false} scroll={{ x: 720 }}
          dataSource={input.evidence} columns={[
            { title: "字段", dataIndex: "field", render: (field: keyof typeof operatingEvidenceFields) => operatingEvidenceFields[field] },
            { title: "期末", dataIndex: "periodEnd" },
            { title: "可得日", dataIndex: "availableOn" },
            { title: "版本", dataIndex: "edition", render: (edition: keyof typeof editionLabels) => editionLabels[edition] },
            { title: "定位", dataIndex: "locator" },
          ]} />,
      }] : []), {
        key: "valuation-date",
        label: "估值日期与资料截止",
        children: <Text>基准日 {result.valuationDate} · 资料截止 {input.informationCutoff}
          {result.retrospective && "。部分资料在基准日后才公布，本版本不计算同日上行空间。"}</Text>,
      }, {
        key: "cash-flow",
        label: `年度经营预测和终值（${input.currency} ${amountUnit}）`,
        children: <>
          <Table size="small" rowKey="year" pagination={false} scroll={{ x: 625 }} dataSource={result.rows} columns={[
            { title: "年度", dataIndex: "year" },
            { title: "税后经营利润", dataIndex: "income", align: "right", render: amount },
            { title: "期末 NOA", dataIndex: "closingNoa", align: "right", render: amount },
            { title: "净再投资", dataIndex: "reinvestment", align: "right", render: amount },
            { title: "FCFF", dataIndex: "fcff", align: "right", render: amount },
            { title: "ReOI", dataIndex: "reoi", align: "right", render: amount },
            { title: "AOIG", dataIndex: "aoig", align: "right", render: (v: number | null) => v === null ? "—" : amount(v) },
          ]} />
          <Text type="secondary">
            {terminal.year}E 永续期首年 FCFF {amount(terminal.fcff)}，ReOI {amount(terminal.reoi)}，
            经营终值现值 {amount(terminal.pvOperatingTerminal)}。隐含 ROIC {terminal.impliedRoic === null ? "不适用" : pct.format(terminal.impliedRoic)}，
            隐含再投资率 {terminal.reinvestmentRate === null ? "不适用" : pct.format(terminal.reinvestmentRate)}。
          </Text>
        </>,
      }, {
        key: "sensitivity",
        label: "WACC × 永续增长率热力图",
        children: <>
          <Paragraph type="secondary">每格按情景 WACC 重算资本费用和现值。空白表示参数超出模型范围。</Paragraph>
          <SensitivityHeatmap rateLabel="WACC" currency={input.currency}
            base={{ wacc: input.wacc, g: input.terminalGrowth, price: result.prices.reoi }} matrix={result.heatmap.map((cell) => ({
            wacc: cell.wacc, g: cell.g, targetPrice: cell.coherentPrice,
          }))} />
        </>,
      }, ...(result.simulation ? [{
        key: "simulation",
        label: "经营估值蒙特卡洛",
        children: <OperatingSimulationResults simulation={result.simulation} currency={input.currency} />,
      }] : [])]} />
    </Space>
  );
}

const editionLabels = { original: "原始披露", restated: "重述披露", assumption: "分析假设", unverified: "待核验" };
const scenarioNames = { bear: "下行", base: "基准", bull: "上行" } as const;
type Scenario = keyof typeof scenarioNames;
type Slot = { form: OperatingDraft; json: string; mode: "form" | "json"; result: OperatingModelReport | null };

export default function OperatingValuationPanel({ ticker, companyId, publication, onPublished }: {
  ticker: string;
  companyId: string;
  publication?: OperatingPublication;
  onPublished: (publication: OperatingPublication) => void;
}) {
  const fileId = useId();
  const [scenario, setScenario] = useState<Scenario>("base");
  const [slots, setSlots] = useState<Partial<Record<Scenario, Slot>>>({});
  const [changes, setChanges] = useState<ReturnType<typeof operatingPriceBridge>>(null);
  const [history, setHistory] = useState<OperatingPublication[]>([]);
  const [loadedVersion, setLoadedVersion] = useState<OperatingPublication | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { message } = App.useApp();
  const endpoint = `/api/companies/${encodeURIComponent(companyId)}/operating-model`;
  const slot = slots[scenario] ?? { form: { ticker: ticker.toUpperCase(), currency: publication?.currency ?? (/\.HK$/i.test(ticker) ? "HKD" : "CNY"), scale: "millions", forecastDrivers: [] },
    json: "", mode: "form", result: null } satisfies Slot;
  const result = slot.result;
  const draft = slot.mode === "form" ? JSON.stringify(slot.form) : slot.json;

  function update(next: Partial<Slot>) {
    setSlots((previous) => ({ ...previous, [scenario]: { ...slot, ...next } }));
    setError("");
  }

  function chooseMode(mode: Slot["mode"]) {
    if (mode === "json") {
      update({ mode, json: JSON.stringify(slot.form, null, 2) });
      return;
    }
    let data: unknown;
    try { data = JSON.parse(slot.json); } catch { setError("请先修正 JSON 格式"); return; }
    const parsed = operatingModelInputSchema.safeParse(data);
    if (!parsed.success || parsed.data.ticker !== ticker.toUpperCase()) {
      setError("请先按当前标的校验导入底稿，或在 JSON 中补齐字段后再切换表单");
      return;
    }
    update({ mode, form: asEditableOperatingDraft(parsed.data) });
  }

  function fillExample() {
    const source = { name: "虚拟示例", availableOn: "2025-12-31" };
    const example: OperatingDraft = {
      ticker: ticker.toUpperCase(), baseYear: 2025, informationCutoff: "2025-12-31", currency: "CNY", scale: "millions",
      openingSource: source, forecastSource: source,
      openingBalance: { periodEnd: "2025-12-31", operatingAssets: 1200, operatingLiabilities: 200,
        financialAssets: 80, financialLiabilities: 50, minorityBookEquity: 12, parentBookEquity: 1018 },
      minorityInterest: 12, shares: 100, wacc: 0.095, terminalGrowth: 0.028,
      forecastDrivers: [
        { year: 2026, assetTurnover: 1.2, segments: [{ name: "主营业务", revenue: 1200, afterTaxOperatingMargin: 0.10 }] },
        { year: 2027, assetTurnover: 1.25, segments: [{ name: "主营业务", revenue: 1300, afterTaxOperatingMargin: 0.105 }] },
      ],
      scenarios: { simulation: { samples: 10000, seed: 42, waccStd: 0.01, growthStd: 0.006, minimumSpread: 0.01 } },
    };
    update({ form: example, mode: "form", result: null });
  }

  async function calculate() {
    update({ result: null });
    setError("");
    let parsed: { ticker?: string } | null;
    try {
      parsed = JSON.parse(draft);
    } catch {
      setError("输入需要是有效的 JSON");
      return;
    }
    if (parsed?.ticker !== ticker.toUpperCase()) {
      setError(`输入中的 ticker 须与当前公司 ${ticker} 一致`);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch("/api/dcf/operating-validation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: draft,
        signal: AbortSignal.timeout(10000),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "估值校验请求失败");
      update({ result: body });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "估值校验请求失败");
    } finally {
      setLoading(false);
    }
  }

  async function loadPublished(asOf?: string) {
    setLoading(true);
    try {
      const url = asOf ? `${endpoint}?asOf=${encodeURIComponent(asOf)}` : endpoint;
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      update({ form: asEditableOperatingDraft(body.input), mode: "form", result: null });
      setChanges(body.changes ?? null);
      setLoadedVersion(body.publication);
      if (!asOf) {
        setHistory(body.history ?? []);
        onPublished(body.publication);
      }
    } catch {
      setError("读取已发布底稿失败");
    } finally {
      setLoading(false);
    }
  }

  async function publish() {
    if (!result?.reconciliation.passed) return;
    setLoading(true);
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ input: result.input, expectedRevision: publication?.revision ?? null }),
        signal: AbortSignal.timeout(10000),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "发布失败");
      onPublished(body.publication);
      setChanges(body.changes ?? null);
      setLoadedVersion(body.publication);
      setHistory((previous) => [body.publication, ...previous.filter((item) => item.publishedAt !== body.publication.publishedAt)]);
      message.success("经营底稿已发布为主估值");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "发布底稿失败");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card size="small" title="经营估值模型" className="mb-3"
      extra={<span className="font-mono text-xs text-terminal-muted">FCFF / ReOI / AOIG</span>}>
      <Space orientation="vertical" size="middle" className="w-full">
        {publication && <Descriptions size="small" bordered column={{ xs: 1, sm: 2, xl: 4 }} items={[
          { key: "price", label: "已发布目标价", children: <span className="font-mono">{money.format(publication.price)} {publication.currency}/股</span> },
          { key: "anchor", label: "估值锚点", children: <span className="font-mono">{publication.valuationDate}</span> },
          { key: "cutoff", label: "资料截止", children: <span className="font-mono">{publication.informationCutoff}</span> },
          { key: "revision", label: "底稿版本", children: <span className="font-mono">{publication.revision.slice(0, 12)}</span> },
        ]} />}
        {changes && <Descriptions size="small" bordered title={`版本变动（固定顺序替换，${loadedVersion?.currency ?? publication?.currency}/股）`}
          column={{ xs: 1, sm: 2, xl: 3 }} items={[
            { key: "start", label: "上一版", children: money.format(changes.start) },
            ...changes.changes.map(({ label, change }) => ({ key: label, label, children: `${change > 0 ? "+" : ""}${money.format(change)}` })),
            { key: "end", label: "当前版", children: money.format(changes.end) },
          ]} />}
        {result && <ValuationResult result={result} />}
        <div className="flex flex-wrap items-center gap-2">
          <Segmented aria-label="估值情景" value={scenario} disabled={loading} onChange={(next) => { setScenario(next); setError(""); }}
            options={Object.entries(scenarioNames).map(([value, label]) => ({ value: value as Scenario, label }))} />
          {scenario !== "base" && slots.base && !slots[scenario] && <Button size="small" disabled={loading} onClick={() =>
            update({ ...slots.base, result: null })
          }>复制基准假设</Button>}
          <span className="text-xs text-terminal-muted">情景草稿随当前页面保留</span>
        </div>
        {Object.values(slots).some((item) => item.result) && <Descriptions size="small" bordered column={{ xs: 1, sm: 3 }}
          items={Object.entries(scenarioNames).map(([key, label]) => {
            const run = slots[key as Scenario]?.result;
            return { key, label, children: run ? `${money.format(run.prices.reoi)} ${run.input.currency}/股 · ${run.valuationDate}` : "待复算" };
          })} />}
        <Collapse items={[{
          key: "input",
          label: "经营预测与假设",
          children: <Space orientation="vertical" className="w-full">
            <Space wrap>
              <Segmented aria-label="录入方式" disabled={loading} value={slot.mode} onChange={chooseMode}
                options={[{ label: "表单", value: "form" }, { label: "JSON", value: "json" }]} />
              <Button onClick={fillExample} disabled={loading}>填入虚拟示例</Button>
              {publication && <Button onClick={() => loadPublished()} disabled={loading}>加载已发布底稿</Button>}
              <label htmlFor={fileId}>导入校验文件</label>
              <input id={fileId} type="file" accept=".json,application/json" disabled={loading}
                className="max-w-full text-sm"
                onChange={async (event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (!file) return;
                  if (file.size > maxInputLength) {
                    setError("校验文件须小于 32 KB");
                    return;
                  }
                  try {
                    update({ json: await file.text(), mode: "json", result: null });
                  } catch {
                    setError("无法读取校验文件");
                  }
                }}
              />
            </Space>
            {history.length > 1 && <Space wrap>
              <span className="text-xs text-terminal-muted">按实际发布时间回看底稿</span>
              <select aria-label="已发布版本" className="max-w-full rounded-md border border-terminal-line bg-terminal-canvas p-1 text-xs"
                disabled={loading} value={loadedVersion?.publishedAt ?? ""} onChange={(event) => void loadPublished(event.target.value)}>
                {history.map((item) => <option key={item.publishedAt} value={item.publishedAt}>
                  {item.publishedAt.slice(0, 16).replace("T", " ")} UTC · {item.revision.slice(0, 8)} · {money.format(item.price)} {item.currency}/股
                </option>)}
              </select>
            </Space>}
            {slot.mode === "form" ? <OperatingModelEditor value={slot.form} disabled={loading}
              onChange={(form) => update({ form, result: null })} /> : <Input.TextArea aria-label="经营价值校验 JSON" value={slot.json} disabled={loading} maxLength={maxInputLength}
              rows={9} className="font-mono" placeholder="填入示例查看字段，或导入已有校验文件"
              onChange={(event) => update({ json: event.target.value, result: null })}
            />}
            <Button type="primary" onClick={calculate} loading={loading} disabled={!draft.trim()}>复算并校验</Button>
          </Space>,
        }]} />
        {error && <Alert type="error" title={error} showIcon />}
        {result?.reconciliation.passed && result.input.forecastSource.name !== "虚拟示例" && (
          <Popconfirm title={`发布${scenarioNames[scenario]}情景为主估值？`} description="发布后看板、报告和智能体将读取本版底稿。"
            okText="发布" cancelText="取消" onConfirm={publish}>
            <Button type="primary" loading={loading}>发布为主估值</Button>
          </Popconfirm>
        )}
      </Space>
    </Card>
  );
}
