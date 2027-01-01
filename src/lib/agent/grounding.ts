export type ToolEvidence = { id: string; name: string; result: unknown };

const reference = /\[\[(E\d+):([a-zA-Z0-9_.]{1,160})(\|pct)?\]\]/g;
const numeric = /-?\d+(?:\.\d+)?/g;
const unverified = "［数值待核验］";

function lookup(result: unknown, path: string) {
  return path.split(".").reduce<unknown>((value, key) => {
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    return (value as Record<string, unknown>)[key];
  }, result);
}

/** Render the cited field from the tool observation, never from model-generated digits. */
export function groundedText(text: string, evidence: ToolEvidence[]) {
  let cursor = 0;
  let output = "";
  const mask = (value: string) => value.replace(numeric, unverified);
  for (const match of text.matchAll(reference)) {
    output += mask(text.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    const [, id, path, percent] = match;
    const observation = evidence.find((item) => item.id === id);
    const value = lookup(observation?.result, path);
    const percentField = /(?:^|\.)(?:wacc|ke|kd|growth|terminalGrowth|impliedGrowth|impliedMarginShift|taxRate|reinvestmentRate|impliedRoic|operatingValueShare|perpetualG|g|g[123]|afterTaxOperatingMargin)$/.test(path);
    const textField = typeof value === "string" && (
      /(?:^|\.)(?:date|periodEnd|availableOn|valuationDate|informationCutoff|quoteDate)$/.test(path) && /^\d{4}-\d{2}-\d{2}$/.test(value)
      || /(?:^|\.)ticker$/.test(path) && /^[A-Z0-9][A-Z0-9.-]{0,19}$/.test(value)
    );
    if (observation && typeof value === "number" && Number.isFinite(value) && (!percent || percentField)) {
      const formatted = new Intl.NumberFormat("zh-CN", {
        style: percent ? "percent" : "decimal", maximumFractionDigits: percent ? 2 : 4,
      }).format(value);
      output += `${formatted}〔${id} · ${observation.name}.${path}〕`;
    } else if (observation && textField && !percent) {
      output += `${value}〔${id} · ${observation.name}.${path}〕`;
    } else {
      output += unverified;
    }
  }
  return output + mask(text.slice(cursor));
}
