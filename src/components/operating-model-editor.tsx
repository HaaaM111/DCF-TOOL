"use client";

import { Button, Collapse, Input, InputNumber, Select, Tabs } from "antd";
import type { OperatingModelInput } from "@/lib/operating-model-input";
import { operatingEvidenceFields } from "@/lib/operating-valuation";

type CompleteBalance = NonNullable<OperatingModelInput["openingBalance"]>;
type CompleteDriver = NonNullable<OperatingModelInput["forecastDrivers"]>[number];
type DraftDriver = Partial<Omit<CompleteDriver, "segments">> & { segments: Partial<CompleteDriver["segments"][number]>[] };
type Evidence = NonNullable<OperatingModelInput["evidence"]>[number];
type Source = Partial<OperatingModelInput["openingSource"]>;
type Simulation = NonNullable<NonNullable<OperatingModelInput["scenarios"]>["simulation"]>;
type DraftSimulation = Omit<Partial<Simulation>, "business"> & { business?: Partial<NonNullable<Simulation["business"]>> };

export type OperatingDraft = Partial<Omit<OperatingModelInput,
  "openingBalance" | "forecastDrivers" | "forecast" | "openingSource" | "forecastSource" | "evidence" | "quote" | "scenarios">> & {
    openingBalance?: Partial<CompleteBalance>;
    forecastDrivers?: DraftDriver[];
    forecast?: Partial<OperatingModelInput["forecast"][number]>[];
    openingSource?: Source;
    forecastSource?: Source;
    evidence?: Partial<Evidence>[];
    quote?: Partial<NonNullable<OperatingModelInput["quote"]>>;
    scenarios?: Omit<NonNullable<OperatingModelInput["scenarios"]>, "simulation"> & { simulation?: DraftSimulation };
  };

export function asEditableOperatingDraft(input: OperatingModelInput): OperatingDraft {
  const draft = { ...input };
  if (draft.forecastDrivers) delete (draft as OperatingDraft).forecast;
  if (draft.openingBalance) {
    delete (draft as OperatingDraft).openingNoa;
    delete (draft as OperatingDraft).netFinancialObligations;
  }
  return draft;
}

const grid = "grid gap-3 sm:grid-cols-2 xl:grid-cols-3";
const balanceItems = [
  ["operatingAssets", "经营资产"], ["operatingLiabilities", "经营负债"],
  ["financialAssets", "金融资产"], ["financialLiabilities", "金融负债"],
  ["parentBookEquity", "归母权益账面值"], ["minorityBookEquity", "少数股东权益账面值"],
] as const;
const editions = [
  { value: "original", label: "原始披露" }, { value: "restated", label: "重述披露" },
  { value: "assumption", label: "分析假设" }, { value: "unverified", label: "待核验" },
] as const;

function NumericField({ label, value, change, step }: {
  label: string; value?: number; change: (value?: number) => void; step?: number;
}) {
  return <label className="grid min-w-0 gap-1 text-xs text-terminal-muted">
    {label}
    <InputNumber className="w-full font-mono" value={value ?? null} step={step}
      onChange={(value) => change(value ?? undefined)} />
  </label>;
}

function TextField({ label, value, change, date }: {
  label: string; value?: string; change: (value: string) => void; date?: boolean;
}) {
  return <label className="grid min-w-0 gap-1 text-xs text-terminal-muted">
    {label}
    <Input value={value ?? ""} type={date ? "date" : "text"} onChange={(event) => change(event.target.value)} />
  </label>;
}

const updateAt = <T,>(rows: T[], index: number, value: T) => rows.map((row, i) => i === index ? value : row);
const toPercent = (rate?: number) => rate === undefined ? undefined : Number((rate * 100).toPrecision(14));

export default function OperatingModelEditor({ value, onChange, disabled }: {
  value: OperatingDraft; onChange: (value: OperatingDraft) => void; disabled: boolean;
}) {
  const change = (patch: Partial<OperatingDraft>) => onChange({ ...value, ...patch });
  const baseYear = value.baseYear;
  const drivers = value.forecastDrivers;
  const forecast = value.forecast ?? [];
  const balance = value.openingBalance;
  const quote = value.quote;
  const evidence = value.evidence ?? [];
  const simulation = value.scenarios?.simulation;
  const setSimulation = (next: DraftSimulation | undefined) => change({ scenarios: { ...value.scenarios, simulation: next } });
  const scale = value.scale === "ones" ? "元" : value.scale === "millions" ? "百万元" : "亿元";
  const nextYear = baseYear === undefined ? undefined : baseYear + (drivers?.length ?? forecast.length) + 1;
  return (
    <fieldset disabled={disabled} className="w-full min-w-0 border-0 p-0">
      <Tabs size="small" items={[
        { key: "base", label: "日期与资本结构", children: <div className="space-y-3">
          <div className={grid}>
            <NumericField label="估值基期年份" value={baseYear} change={(baseYear) => change({ baseYear })} />
            <TextField label="资料截止日" date value={value.informationCutoff} change={(informationCutoff) => change({ informationCutoff })} />
            <label className="grid gap-1 text-xs text-terminal-muted">币种
              <Select aria-label="币种" value={value.currency} onChange={(currency) => change({ currency })} options={
                ["CNY", "HKD", "USD"].map((currency) => ({ value: currency, label: currency }))
              } />
            </label>
            <label className="grid gap-1 text-xs text-terminal-muted">金额及股数单位
              <Select aria-label="金额及股数单位" value={value.scale} onChange={(scale) => change({ scale })} options={[
                { value: "ones", label: "元 / 股" }, { value: "millions", label: "百万元 / 百万股" },
                { value: "hundredMillions", label: "亿元 / 亿股" },
              ]} />
            </label>
            <NumericField label="同数量级总股数" value={value.shares} change={(shares) => change({ shares })} />
            <NumericField label={`权益桥接的少数股东权益（${scale}）`} value={value.minorityInterest}
              change={(minorityInterest) => change({ minorityInterest })} />
            <NumericField label="WACC (%)" value={toPercent(value.wacc)} step={0.1}
              change={(wacc) => change({ wacc: wacc === undefined ? undefined : wacc / 100 })} />
            <NumericField label="永续增长率 (%)" value={toPercent(value.terminalGrowth)} step={0.1}
              change={(g) => change({ terminalGrowth: g === undefined ? undefined : g / 100 })} />
          </div>
          {balance ? <div className={grid}>
            <TextField label="期初报表日" date value={balance.periodEnd}
              change={(periodEnd) => change({ openingBalance: { ...balance, periodEnd } })} />
            {balanceItems.map(([key, label]) => <NumericField key={key} label={`${label}（${scale}）`} value={balance[key]}
              change={(amount) => change({ openingBalance: { ...balance, [key]: amount } })} />)}
          </div> : <div className={grid}>
            <NumericField label={`期初净经营资产（${scale}）`} value={value.openingNoa} change={(openingNoa) => change({ openingNoa })} />
            <NumericField label={`期初净金融负债（${scale}）`} value={value.netFinancialObligations}
              change={(netFinancialObligations) => change({ netFinancialObligations })} />
            {value.openingNoa === undefined && value.netFinancialObligations === undefined && <Button onClick={() =>
              change({ openingBalance: { periodEnd: baseYear === undefined ? undefined : `${baseYear}-12-31` } })
            }>按资产负债表桥接</Button>}
          </div>}
        </div> },
        { key: "forecast", label: "年度经营预测", children: <div className="space-y-3">
          <Collapse items={drivers ? drivers.map((row, index) => ({
            key: index, label: `${row.year ?? "待填"} · 分部经营驱动`,
            children: <div className="space-y-3">
              <div className={grid}>
                <NumericField label="预测年度" value={row.year} change={(year) => change({ forecastDrivers: updateAt(drivers, index, { ...row, year }) })} />
                <NumericField label="净经营资产周转率 (×)" value={row.assetTurnover} step={0.1}
                  change={(assetTurnover) => change({ forecastDrivers: updateAt(drivers, index, { ...row, assetTurnover }) })} />
                <NumericField label={`其他税后经营利润（${scale}）`} value={row.otherAfterTaxOperatingIncome}
                  change={(otherAfterTaxOperatingIncome) => change({ forecastDrivers: updateAt(drivers, index, { ...row, otherAfterTaxOperatingIncome }) })} />
              </div>
              {row.segments.map((segment, segmentIndex) => {
                const update = (patch: Partial<typeof segment>) => change({ forecastDrivers: updateAt(drivers, index, {
                  ...row, segments: updateAt(row.segments, segmentIndex, { ...segment, ...patch }),
                }) });
                return <div className="rounded-md border border-terminal-line p-2" key={segmentIndex}>
                  <div className={grid}>
                    <TextField label="分部名称" value={segment.name} change={(name) => update({ name })} />
                    <NumericField label={`收入（${scale}）`} value={segment.revenue} change={(revenue) => update({ revenue })} />
                    <NumericField label="税后经营利润率 (%)" value={toPercent(segment.afterTaxOperatingMargin)}
                      step={0.1} change={(margin) => update({ afterTaxOperatingMargin: margin === undefined ? undefined : margin / 100 })} />
                  </div>
                  <Button type="link" danger disabled={row.segments.length < 2} onClick={() => change({ forecastDrivers: updateAt(drivers, index, {
                    ...row, segments: row.segments.filter((_, i) => i !== segmentIndex),
                  }) })}>移除分部</Button>
                </div>;
              })}
              <Button size="small" disabled={row.segments.length >= 20} onClick={() => change({
                forecastDrivers: updateAt(drivers, index, { ...row, segments: [...row.segments, {}] }),
              })}>添加分部</Button>
            </div>,
          })) : forecast.map((row, index) => ({
            key: index, label: `${row.year ?? "待填"} · 经营利润与资产`,
            children: <div className={grid}>
              <NumericField label="预测年度" value={row.year} change={(year) => change({ forecast: updateAt(forecast, index, { ...row, year }) })} />
              <NumericField label={`税后经营利润（${scale}）`} value={row.afterTaxOperatingIncome}
                change={(afterTaxOperatingIncome) => change({ forecast: updateAt(forecast, index, { ...row, afterTaxOperatingIncome }) })} />
              <NumericField label={`期末净经营资产（${scale}）`} value={row.closingNoa}
                change={(closingNoa) => change({ forecast: updateAt(forecast, index, { ...row, closingNoa }) })} />
            </div>,
          }))} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={(drivers?.length ?? forecast.length) >= 30} onClick={() => change(drivers
              ? { forecastDrivers: [...drivers, { year: nextYear, segments: [{}] }] } : { forecast: [...forecast, { year: nextYear }] })}>添加预测年度</Button>
            <Button disabled={!(drivers?.length ?? forecast.length)} onClick={() => change(drivers
              ? { forecastDrivers: drivers.slice(0, -1) } : { forecast: forecast.slice(0, -1) })}>移除末年</Button>
            {!drivers && !forecast.length && <Button onClick={() => change({ forecast: undefined, forecastDrivers: [] })}>按分部驱动</Button>}
            {drivers && !drivers.length && <Button onClick={() => change({ forecastDrivers: undefined, forecast: [] })}>直接录入年度利润与资产</Button>}
          </div>
        </div> },
        { key: "evidence", label: "资料与凭证", children: <div className="space-y-3">
          <div className={grid}>
            {(["openingSource", "forecastSource"] as const).map((key) => <div className="grid gap-2" key={key}>
              <TextField label={key === "openingSource" ? "期初报表名称" : "预测依据"} value={value[key]?.name}
                change={(name) => change({ [key]: { ...value[key], name } })} />
              <TextField label="资料可得日" date value={value[key]?.availableOn}
                change={(availableOn) => change({ [key]: { ...value[key], availableOn } })} />
            </div>)}
          </div>
          {evidence.map((item, index) => {
            const update = (patch: Partial<Evidence>) => change({ evidence: updateAt(evidence, index, { ...item, ...patch }) });
            return <div key={index} className="rounded-md border border-terminal-line p-2">
              <div className={grid}>
                <Select aria-label="凭证字段" placeholder="字段" value={item.field} onChange={(field) => update({ field })}
                  options={Object.entries(operatingEvidenceFields).map(([value, label]) => ({ value, label }))} />
                <Select aria-label="披露版本" placeholder="披露版本" value={item.edition} onChange={(edition) => update({ edition })}
                  options={[...editions]} />
                <TextField label="报告期末" date value={item.periodEnd} change={(periodEnd) => update({ periodEnd: periodEnd || undefined })} />
                <TextField label="凭证可得日" date value={item.availableOn} change={(availableOn) => update({ availableOn })} />
                <TextField label="底稿名称" value={item.source} change={(source) => update({ source })} />
                <TextField label="页码、科目或公告编号" value={item.locator} change={(locator) => update({ locator })} />
              </div>
              <Button type="link" danger onClick={() => change({ evidence: evidence.filter((_, i) => i !== index) })}>移除凭证</Button>
            </div>;
          })}
          <Button size="small" disabled={evidence.length >= 24} onClick={() => change({ evidence: [...evidence, {}] })}>添加字段凭证</Button>
        </div> },
        { key: "risk", label: "市场反算与风险", children: <div className="space-y-3">
          {quote ? <div className={grid}>
            <NumericField label="锚点日股价" value={quote.price} change={(price) => change({ quote: { ...quote, price } })} />
            <TextField label="报价日" date value={quote.date} change={(date) => change({ quote: { ...quote, date } })} />
            <TextField label="报价依据" value={quote.source} change={(source) => change({ quote: { ...quote, source } })} />
            <Button onClick={() => change({ quote: undefined })}>移除报价</Button>
          </div> : <Button onClick={() => change({ quote: {} })}>填写锚点日报价</Button>}
          {simulation ? <>
            <div className={grid}>
              <NumericField label="模拟样本数" value={simulation.samples} change={(samples) => setSimulation({ ...simulation, samples })} />
              <NumericField label="随机种子" value={simulation.seed} change={(seed) => setSimulation({ ...simulation, seed })} />
              {([
                ["waccStd", "WACC 标准差"], ["growthStd", "永续增长率标准差"], ["minimumSpread", "WACC 与永续增长率最小差值"],
              ] as const).map(([key, label]) => <NumericField key={key} label={`${label} (百分点)`} step={0.1}
                value={toPercent(simulation[key])}
                change={(x) => setSimulation({ ...simulation, [key]: x === undefined ? undefined : x / 100 })} />)}
              {simulation.business && ([
                ["revenueStd", "收入对数变动标准差 (%)"], ["marginStd", "税后经营利润率标准差 (百分点)"],
                ["turnoverStd", "周转率对数变动标准差 (%)"],
              ] as const).map(([key, label]) => <NumericField key={key} label={label} step={0.1}
                value={toPercent(simulation.business?.[key])}
                change={(x) => setSimulation({ ...simulation, business: { ...simulation.business, [key]: x === undefined ? undefined : x / 100 } })} />)}
            </div>
            <div className="flex flex-wrap gap-2">
              {drivers?.length && !simulation.project ? <Button onClick={() =>
                setSimulation({ ...simulation, business: simulation.business ? undefined : {} })
              }>{simulation.business ? "移除联合业务波动" : "配置联合业务波动"}</Button> : null}
              <Button onClick={() => setSimulation(undefined)}>关闭模拟</Button>
            </div>
            {simulation.project && <p className="text-xs text-terminal-muted">当前底稿含 Excel 项目三角分布，可在 JSON 中编辑。</p>}
          </> : <Button onClick={() => setSimulation({ samples: 3000, seed: 42, waccStd: 0.01, growthStd: 0.006, minimumSpread: 0.01 })}>
            配置蒙特卡洛
          </Button>}
        </div> },
      ]} />
    </fieldset>
  );
}
