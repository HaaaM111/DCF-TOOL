"use client";
import { useEffect, useState } from "react";
import { pageRead } from "@/lib/page-read";
import type { QualityResult } from "@/lib/industry-quality";
import s from "./desk.module.css";
import f from "./fundamentals.module.css";

export function useIndustryScores(tickers: string[]) {
  const [scores, set] = useState<Record<string, QualityResult | null>>({});
  const [retry, reload] = useState(0);
  const key = tickers.join(",");
  useEffect(() => {
    const controller = new AbortController();
    const queue = key.split(",").filter((t) => /^\d{6}\.S[HZ]$/.test(t));
    set({});
    async function worker() {
      while (queue.length && !controller.signal.aborted) {
        const ticker = queue.shift()!;
        const result = await pageRead<QualityResult>(
          "/api/investment/fundamentals?view=quality&ticker=" + encodeURIComponent(ticker),
          controller.signal,
          24000,
        ).catch(() => null);
        if (!controller.signal.aborted) set((old) => ({ ...old, [ticker]: result }));
      }
    }
    void Promise.all(Array.from({ length: 3 }, worker));
    return () => controller.abort();
  }, [key, retry]);
  return { scores, retry: () => reload((n) => n + 1) };
}
const rate = (v: number | null) => (v == null ? "—" : v.toFixed(2) + "%");
export function QualityBreakdown({
  name,
  result,
  history,
}: {
  name: string;
  result: QualityResult;
  history: () => void;
}) {
  const { metrics, score, coverage, peers } = result;
  if (!metrics || !coverage || !peers || score === null) return <p>{result.reason}</p>;
  return (
    <div className={f.detail} id="fund-quality">
      <header>
        <div>
          <h3>
            {name} · {result.year} 年报　{score.toFixed(1)} 分
          </h3>
          <small>
            {result.industry}　{peers.length} 家可比公司{peers.length < 5 ? " · 小样本" : ""}　有效权重{" "}
            {coverage}%
          </small>
        </div>
        <button onClick={history}>查看历史财报 →</button>
      </header>
      <div className={s.wrap}>
        <table aria-label="质量分拆解">
          <thead>
            <tr>
              {["指标", "本公司", "同行中位数", "同行数", "相对得分", "权重", "贡献"].map((x) => (
                <th key={x}>{x}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {metrics.map((m) => (
              <tr key={m.key}>
                <td>
                  {m.label} {m.lower ? "↓" : "↑"}
                </td>
                <td>{rate(m.value)}</td>
                <td>{rate(m.median)}</td>
                <td>{m.n}</td>
                <td>
                  <div className={f.track}>
                    <span>
                      <i style={{ width: (m.rank ?? 0) + "%" }} />
                    </span>
                    {m.rank?.toFixed(1) ?? "—"}
                  </div>
                </td>
                <td>{m.weight}%</td>
                <td>{m.rank === null ? "—" : ((m.rank * m.weight) / coverage).toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details>
        <summary>同行名单与计算方法</summary>
        <p>{peers.map((p) => p.name).join("、")}</p>
        <p>
          ↑ 越高越好，↓ 越低越好。每项得分 = 100 ×（表现不如本公司的同行数 + 并列数 × 0.5 + 1）÷（有效同行数 +
          2）。加入两个中性样本，减轻小行业排名波动。
        </p>
        <p>
          每项至少需要两家同行且覆盖六成同行。加权 ROE 必须可用，有效权重不足 80%
          不评分。贡献按有效权重归一化，单项显示值可能因四舍五入产生尾差。
        </p>
        <p>
          ROE 波动取连续三年加权 ROE 的总体标准差。
          {result.model === "一般企业"
            ? "现金盈利质量 =（经营现金流净额 − 营业利润）÷ 期末总资产。"
            : result.model === "银行"
              ? "银行重点比较不良贷款、拨备和核心资本。"
              : "非银金融侧重盈利能力与稳定性。"}
        </p>
      </details>
    </div>
  );
}
