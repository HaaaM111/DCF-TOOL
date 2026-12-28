import "server-only";
import { prisma } from "@/lib/prisma";
import type { HistoryBar } from "@/lib/data-source";

const BATCH_SIZE = 100;

/**
 * 批量写入股价历史快照（按 ticker + date 去重，单事务分批提交，避免逐条 fsync 锁库）。
 */
export async function persistPriceSnapshots(
  ticker: string,
  bars: Pick<HistoryBar, "date" | "close" | "volume">[],
  companyId?: string | null,
): Promise<void> {
  const valid = bars.filter(
    (bar) => /^\d{4}-\d{2}-\d{2}$/.test(bar.date) && Number.isFinite(bar.close) && bar.close > 0,
  );
  if (!valid.length) return;

  for (let i = 0; i < valid.length; i += BATCH_SIZE) {
    const chunk = valid.slice(i, i + BATCH_SIZE);
    await prisma.$transaction(
      chunk.map((bar) =>
        prisma.priceSnapshot.upsert({
          where: { ticker_date: { ticker, date: new Date(bar.date) } },
          update: { close: bar.close, volume: bar.volume ?? 0 },
          create: {
            ticker,
            date: new Date(bar.date),
            close: bar.close,
            volume: bar.volume ?? 0,
            ...(companyId ? { companyId } : {}),
          },
        }),
      ),
    );
  }
}
