"use client";

import dynamic from "next/dynamic";
import { useTheme } from "@/app/providers";
import { terminalPalette } from "@/lib/terminal-palette";
import type { SensitivityHeatmapCell } from "@/lib/valuation-validation";

const ReactECharts = dynamic(() => import("@/components/terminal-chart"), {
  ssr: false,
  loading: () => <div className="flex h-[280px] items-center justify-center text-xs text-terminal-muted">正在载入图表…</div>,
});

export function PeerCompareChart({ methods }: {
  methods: { name: string; count: number; current: number | null; mean: number | null; median: number | null }[];
}) {
  const { mode } = useTheme();
  const palette = terminalPalette[mode];
  const comparable = ["P/E", "P/B", "P/S"].map((name) => methods.find((method) => method.name === name));
  const series = [
    { name: "本公司", key: "current", color: palette.link },
    { name: "同行中位数", key: "median", color: palette.positive },
    { name: "同行均值", key: "mean", color: palette.muted },
  ] as const;
  const option = {
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
    legend: { top: 0 },
    grid: { left: 60, right: 30, top: 40, bottom: 30 },
    xAxis: { type: "category", data: ["PE", "PB", "PS"] },
    yAxis: { type: "value" },
    series: series.map(({ name, key, color }) => ({
      name, type: "bar", itemStyle: { color }, barMaxWidth: 24,
      data: comparable.map((method) => {
        const value = method && (key === "current" || method.count >= 3) ? method[key] : null;
        return value == null ? null : Number(value.toFixed(2));
      }),
    })),
  };
  return <ReactECharts option={option} style={{ height: 280 }} />;
}

/**
 * 绝对 vs 相对 估值差异仪表盘
 * 用进度条直观展示 DCF 估值与相对估值的差异率
 */
export function ValidationGauge({
  absoluteValue,
  relativeValue,
  diffRate,
  conclusion,
}: {
  absoluteValue: number | null;
  relativeValue: number | null;
  diffRate: number | null;
  conclusion: string;
}) {
  if(diffRate === null || absoluteValue === null || relativeValue === null) return <div role="status">交叉验证需要同一估值日、币种及有效同行数据。</div>;
  const isDeviating = diffRate >= 20;
  const maxVal = Math.max(absoluteValue, relativeValue) * 1.1 || 1;
  const absPct = (absoluteValue / maxVal) * 100;
  const relPct = (relativeValue / maxVal) * 100;

  return (
    <div className="space-y-4">
      <div>
        <div className="flex justify-between text-sm mb-1">
          <span style={{ color: "var(--terminal-link)" }}>DCF 绝对估值</span>
          <span style={{ color: "var(--terminal-link)", fontWeight: 600 }}>{absoluteValue.toFixed(1)} 亿</span>
        </div>
        <div style={{ height: 22, background: "var(--terminal-hover)", borderRadius: 11, overflow: "hidden" }}>
          <div
            style={{
              width: `${absPct}%`,
              height: "100%",
              background: "#3b82f6",
              borderRadius: 11,
              transition: "width 0.5s",
            }}
          />
        </div>
      </div>
      <div>
        <div className="flex justify-between text-sm mb-1">
          <span style={{ color: "var(--accent)" }}>相对估值（有效倍数估值中位数）</span>
          <span style={{ color: "var(--accent)", fontWeight: 600 }}>{relativeValue.toFixed(1)} 亿</span>
        </div>
        <div style={{ height: 22, background: "var(--terminal-hover)", borderRadius: 11, overflow: "hidden" }}>
          <div
            style={{
              width: `${relPct}%`,
              height: "100%",
              background: "var(--accent)",
              borderRadius: 11,
              transition: "width 0.5s",
            }}
          />
        </div>
      </div>
      <div
        style={{
          padding: "10px 14px",
          borderRadius: 8,
          background: isDeviating ? "var(--warning-soft)" : "var(--success-soft)",
          border: `1px solid ${isDeviating ? "var(--warn-amber)" : "var(--pos-green)"}`,
          textAlign: "center",
        }}
      >
        <div style={{ fontSize: 13, color: "var(--text-secondary)" }}>差异率</div>
        <div style={{ fontSize: 28, fontWeight: 700, color: isDeviating ? "var(--warn-amber)" : "var(--pos-green)" }}>
          {diffRate.toFixed(1)}%
        </div>
        <div style={{ fontSize: 13, color: isDeviating ? "var(--warn-amber)" : "var(--pos-green)", marginTop: 4 }}>
          {conclusion}（阈值 20%）
        </div>
      </div>
    </div>
  );
}

/**
 * 敏感性热力图：Ke × 永续 g
 * 颜色越绿估值越高，越红估值越低
 */
export function SensitivityHeatmap({
  matrix, rateLabel = "Ke", currency = "CNY", base,
}: {
  matrix: SensitivityHeatmapCell[];
  rateLabel?: string;
  currency?: string;
  base?: { wacc: number; g: number; price: number };
}) {
  const { mode } = useTheme();
  const palette = terminalPalette[mode];
  if (!Array.isArray(matrix) || matrix.length === 0) {
    return <div style={{ height: 360, display: "flex", alignItems: "center", justifyContent: "center", color: palette.muted }}>暂无热力图数据</div>;
  }
  const waccValues = Array.from(new Set(matrix.map((c) => c.wacc))).sort((a, b) => a - b);
  const gValues = Array.from(new Set(matrix.map((c) => c.g))).sort((a, b) => a - b);

  const prices = matrix.flatMap(({ targetPrice }) => targetPrice === null || !Number.isFinite(targetPrice) ? [] : [targetPrice]);
  const minP = prices.length ? Math.min(...prices) : 0;
  const maxP = prices.length ? Math.max(...prices) : 1;
  const rate = (value: number) => `${Number((value * 100).toFixed(4))}%`;

  const data = matrix.flatMap((c) => {
    if (c.targetPrice === null || !Number.isFinite(c.targetPrice)) return [];
    const x = gValues.indexOf(c.g);
    const y = waccValues.indexOf(c.wacc);
    const isBase = base?.wacc === c.wacc && base.g === c.g;
    return [{ value: [x, y, c.targetPrice], itemStyle: isBase ? { borderWidth: 2, borderColor: palette.link } : undefined }];
  });
  const invalid = matrix.flatMap((c) => c.targetPrice === null || !Number.isFinite(c.targetPrice)
    ? [[gValues.indexOf(c.g), waccValues.indexOf(c.wacc), 0]] : []);

  const option = {
    tooltip: {
      position: "top",
      formatter: (p: { value: number[]; seriesIndex: number }) => {
        const [x, y, v] = p.value;
        const axes = `${rateLabel}=${rate(waccValues[y])}<br/>永续 g=${rate(gValues[x])}`;
        if (p.seriesIndex === 1) return `${axes}<br/>超出模型范围或不满足利率条件`;
        const isBase = base && waccValues[y] === base.wacc && gValues[x] === base.g;
        return `${axes}<br/>${isBase ? "基准 · " : ""}每股价值=${v.toFixed(2)} ${currency}`;
      },
    },
    grid: { height: "60%", top: "10%", left: 60, right: 30 },
    xAxis: {
      type: "category",
      data: gValues.map(rate),
      splitArea: { show: true },
      name: "永续增长率 g",
      nameLocation: "middle",
      nameGap: 28,
    },
    yAxis: {
      type: "category",
      data: waccValues.map(rate),
      splitArea: { show: true },
      name: rateLabel,
      inverse: true,
      nameLocation: "middle",
      nameGap: 40,
    },
    visualMap: [{
      min: minP,
      max: maxP > minP ? maxP : minP + 1,
      seriesIndex: 0,
      calculable: true,
      orient: "horizontal",
      left: "center",
      bottom: "5%",
      inRange: {
        color: mode === "dark" ? ["#a85f54", "#a58a55", "#5f8f72"] : ["#DC2626", "#F59E0B", "#10B981"],
      },
    }, { show: false, min: 0, max: 1, seriesIndex: 1, inRange: { color: ["#a5aaa6", "#a5aaa6"] } }],
    series: [
      {
        name: "目标价",
        type: "heatmap",
        data,
        label: { show: true, fontSize: 10, color: palette.ink, formatter: (p: { value: number[] }) => p.value[2].toFixed(2) },
        emphasis: { itemStyle: { shadowBlur: 10, shadowColor: "rgba(0,0,0,0.5)" } },
      },
      {
        name: "不可用组合",
        type: "heatmap",
        data: invalid,
        itemStyle: { color: "#a5aaa6", opacity: 0.32 },
        label: { show: true, color: palette.muted, formatter: "—" },
      },
    ],
  };

  return <>
    {base && <p className="mb-1 text-xs text-terminal-muted">
      基准：{rateLabel} {rate(base.wacc)} · 永续 g {rate(base.g)} · {base.price.toFixed(2)} {currency}/股（图中描边）
    </p>}
    <ReactECharts option={option} style={{ width: "100%", height: 360 }} notMerge lazyUpdate />
    {invalid.length > 0 && <p className="text-xs text-terminal-muted">灰格「—」为不可用组合，不计入色阶。</p>}
  </>;
}
