import { project, type Forecast } from "./investment";

export function curve(f: Forecast, maximum: number) {
  const max = Math.max(30, maximum, f.hurdle);
  const samples = Array.from({ length: 61 }, (_, i) => (max * i) / 60);
  const rates = [...new Set([...samples, f.hurdle])].sort((a, b) => a - b);
  const points = rates.map((rate) => ({ rate, price: project({ ...f, hurdle: rate }).limit }));
  const top = Math.max(f.price, points[0].price);
  return { max, top, points, active: points.find((p) => p.rate === f.hurdle)! };
}

export function barScale(values: (number | null)[]) {
  const present = values.filter((x): x is number => x !== null && Number.isFinite(x));
  const high = Math.max(0, ...present),
    low = Math.min(0, ...present);
  const y = (v: number) => (100 * (high - v)) / (high - low || 1);
  const zero = high === low ? 50 : y(0);
  return {
    zero,
    bars: values.map((v) =>
      v === null || !Number.isFinite(v)
        ? null
        : {
            value: v,
            top: v === 0 ? zero : Math.min(zero, y(v)),
            height: v === 0 ? 0 : Math.abs(zero - y(v)),
          },
    ),
  };
}

export function allocation(cash: number, items: [string, number][]) {
  const entries = items.filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((n, [, v]) => n + v, cash);
  if (total <= 0) return [];
  const rows: [string, number][] = [["现金", cash], ...entries];
  let amount = 0;
  return rows.map(([name, value], i) => {
    const start = amount / total;
    amount += value;
    return { name, value, start, share: value / total, cash: i === 0 };
  });
}
