export type ToolEvidence = { id: string; name: string; result: unknown };

const reference = /\[\[(E\d+):([a-zA-Z0-9_.]{1,160})(\|(?:pct|pp))?\]\]/g;
const numeric = /-?\d+(?:\.\d+)?/g;
const unverified = "［数值待核验］";

/**
 * Standard non-claim financial tokens (report periods, model variable names, benchmark indices,
 * and Markdown list ordinals) should not be mangled into ［数值待核验］, while every bare
 * numeric financial claim (e.g. 12.35, 15%, 20倍) remains strictly masked.
 */
const safeFinancialToken =
  /(?:^|\n)[ \t]*[1-9]\.(?=[ \t])|\b(?:Q[1-4]|[1-4]Q|H[12]|FY\d{1,2}|E[0-3]|Y(?:[1-9]|1\d|20)|P(?:5|10|25|50|75|90|95)|g[1-3]|10Y|T\+1|F10|A50)\b|沪深300|中证(?:500|800|1000)|上证50|科创50|创业板50/g;

function maskBareNumbers(segment: string): string {
  let cursor = 0;
  let output = "";
  for (const match of segment.matchAll(safeFinancialToken)) {
    const start = match.index ?? 0;
    output += segment.slice(cursor, start).replace(numeric, unverified);
    output += match[0];
    cursor = start + match[0].length;
  }
  return output + segment.slice(cursor).replace(numeric, unverified);
}

function lookup(result: unknown, path: string) {
  return path.split(".").reduce<unknown>((value, key) => {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    return (value as Record<string, unknown>)[key];
  }, result);
}

const decimalPercentField =
  /(?:^|\.)(?:wacc|ke|kd|growth|terminalGrowth|impliedGrowth|impliedMarginShift|taxRate|reinvestmentRate|impliedRoic|operatingValueShare|perpetualG|g|g[123]|afterTaxOperatingMargin|netMargin|grossMargin|roe|fcfMargin|fcfYield|netCashRatio|debtRatio|receivablesToRevenue|inventoryToRevenue|revenueYoY|netIncomeYoY|upside|upsideChange|priceChangePct|impliedKe|forwardKe|transitionG|payoutRate[12])$/;

const percentagePointField =
  /(?:^|\.)(?:adjustedUpside|originalUpside|impliedCagr|annualRoe|annualMargin|coverage|score|value|median|rank|premiumDiscount|diffRate|pePercentile|pbPercentile|psPercentile)$/;

/** Render the cited field from the tool observation, never from model-generated digits. */
export function groundedText(text: string, evidence: ToolEvidence[]) {
  let cursor = 0;
  let output = "";
  for (const match of text.matchAll(reference)) {
    output += maskBareNumbers(text.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    const [, id, path, format] = match;
    const observation = evidence.find((item) => item.id === id);
    const value = lookup(observation?.result, path);
    const textField = typeof value === "string" && (
      /(?:^|\.)(?:date|period|periodEnd|availableOn|valuationDate|informationCutoff|quoteDate|asOf)$/.test(path) && /^\d{4}-\d{2}-\d{2}$/.test(value)
      || /(?:^|\.)ticker$/.test(path) && /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(value)
      || /(?:^|\.)(?:archetype|sectorLabel|valuationMethod|track|model|state|expectation|direction|unit|industry)$/.test(path) && value.length <= 60 && !/\d/.test(value)
    );
    if (observation && typeof value === "number" && Number.isFinite(value)) {
      if (format === "|pct") {
        if (!decimalPercentField.test(path)) {
          output += unverified;
          continue;
        }
        const formatted = new Intl.NumberFormat("zh-CN", {
          style: "percent",
          maximumFractionDigits: 2,
        }).format(value);
        output += `${formatted}〔${id} · ${observation.name}.${path}〕`;
      } else if (format === "|pp") {
        if (!percentagePointField.test(path)) {
          output += unverified;
          continue;
        }
        const formatted = new Intl.NumberFormat("zh-CN", {
          style: "decimal",
          maximumFractionDigits: 2,
        }).format(value);
        output += `${formatted}%〔${id} · ${observation.name}.${path}〕`;
      } else {
        const formatted = new Intl.NumberFormat("zh-CN", {
          style: "decimal",
          maximumFractionDigits: 4,
        }).format(value);
        output += `${formatted}〔${id} · ${observation.name}.${path}〕`;
      }
    } else if (observation && textField && !format) {
      output += `${value}〔${id} · ${observation.name}.${path}〕`;
    } else {
      output += unverified;
    }
  }
  return output + maskBareNumbers(text.slice(cursor));
}
