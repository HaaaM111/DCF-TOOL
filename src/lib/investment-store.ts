import {ownerScope} from "./investment-auth";
import "server-only";
import { z } from "zod";
import { auditSchema, checkBuy } from "./investment-risk";
import { loadMarketQuotes } from "./market-quote-service";
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { activeOperatingKey, parseOperatingPublication } from "./operating-model-store";
import { industryForIssuer } from "./industry-catalog";
import { chinaMarketDate } from "./financial-data-quality";
import {
  commandSchema,
  symbolSchema,
  LedgerError,
  replay,
  type Entry,
  type Stock,
  type Command,
} from "./investment";

type Database = Pick<Prisma.TransactionClient, "company" | "announcement" | "investmentEvent" | "appSetting">;
async function stocks(db: Database, owner:string, ticker?: string): Promise<Stock[]> {
  const companies = await db.company.findMany({
    where: { ...ownerScope(owner), ...(ticker ? { ticker } : {}) },
    select: {
      id: true,
      ticker: true,
      name: true,
      industry: true,
      e0: true,
      revenue: true,
      bookValue: true,
      cfo: true,
      capex: true,
      debt: true,
      shares: true,
      currentPrice: true,
      financialUpdatedAt: true,
    },
    orderBy: { updatedAt: "desc" },
  });
  const ids = companies.map((c) => c.id);
  const [publications, announcements] = await Promise.all([
    db.appSetting.findMany({ where: { key: { in: ids.map(activeOperatingKey) } } }),
    db.announcement.findMany({
      where: { companyId: { in: ids }, publishAt: { lte: new Date() } },
      orderBy: [{ publishAt: "desc" }, { createdAt: "desc" }],
      distinct: ["companyId"],
      select: { companyId: true, id: true, title: true, publishAt: true },
    }),
  ]);
  const models = new Map(publications.map((p) => [p.key, parseOperatingPublication(p.value)]));
  const latest = new Map(announcements.map((a) => [a.companyId, a]));
  return companies
    .filter((c) => symbolSchema.safeParse(c.ticker).success)
    .map((c) => {
      const model = models.get(activeOperatingKey(c.id)),
        event = latest.get(c.id);
      return {
        id: c.id,
        ticker: c.ticker,
        name: c.name,
        industry: industryForIssuer(c) ?? c.industry,
        financialUpdatedAt: c.financialUpdatedAt ? chinaMarketDate(c.financialUpdatedAt) : null,
        financials: {
          profit: c.e0,
          sales: c.revenue,
          book: c.bookValue,
          cfo: c.cfo,
          capex: c.capex,
          debt: c.debt,
          shares: c.shares,
        },
        eps: c.shares > 0 ? c.e0 / c.shares : null,
        price: c.currentPrice > 0 ? c.currentPrice : null,
        valuation:
          model && model.ticker === c.ticker && model.currency === "CNY"
            ? {
                revision: model.revision,
                value: model.price,
                asOf: model.valuationDate,
                cutoff: model.informationCutoff,
                retrospective: model.retrospective,
              }
            : null,
        announcement: event
          ? { id: event.id, title: event.title, date: chinaMarketDate(event.publishAt) }
          : null,
      };
    });
}

const payloadSchema = z.object({
  audit: auditSchema.optional(),
  command: commandSchema,
  snapshot: z.custom<Stock | null>(
    (v) =>
      v === null ||
      (typeof v === "object" && !!v && "ticker" in v && symbolSchema.safeParse(v.ticker).success),
  ),
});
async function entries(db: Database, owner: string): Promise<Entry[]> {
  const rows = await db.investmentEvent.findMany({ where: { owner }, orderBy: { sequence: "asc" } });
  return rows.map((row) => ({
    seq: row.sequence,
    date: row.createdAt.toISOString(),
    ...payloadSchema.parse(JSON.parse(row.payload)),
  }));
}
export async function readBook(owner: string) {
  const [events, companies] = await Promise.all([entries(prisma, owner), stocks(prisma, owner)]);
  return { events, companies, today: chinaMarketDate(new Date()) };
}

export class VersionConflict extends Error {}
export async function appendEntry(owner: string, version: number, command: Command) {
  // Fetch before taking the SQLite transaction lock. Recheck the version inside.
  const getMarks = async () => {
    if (command.type !== "buy") return {};
    const current = await entries(prisma, owner);
    if ((current.at(-1)?.seq ?? 0) !== version) throw new VersionConflict();
    const held = Object.values(replay(current).positions)
      .filter((p) => p.shares > 0)
      .map((p) => p.ticker);
    return loadMarketQuotes([...new Set([...held, command.ticker])]);
  };
  const marks = await getMarks();
  return prisma.$transaction(async (tx) => {
    const history = await entries(tx, owner);
    if ((history.at(-1)?.seq ?? 0) !== version) throw new VersionConflict();
    const now = new Date();
    const companies =
      "ticker" in command ? await stocks(tx, owner, command.type === "buy" ? undefined : command.ticker) : [];
    const snapshot =
      "ticker" in command ? (companies.find((c) => c.ticker === command.ticker) ?? null) : null;
    if (command.type === "plan") {
      if (!snapshot) throw new LedgerError("请先建立公司档案");
      if ((snapshot.valuation?.revision ?? null) !== command.revision) throw new VersionConflict();
    }
    if ((command.type === "review" || command.type === "plan") && command.reviewDate < chinaMarketDate(now))
      throw new LedgerError("下次复核日不能早于今天");
    if (command.type === "buy" && !snapshot) throw new LedgerError("请先恢复公司档案");
    const entry: Entry = { seq: version + 1, date: now.toISOString(), snapshot, command };
    if (command.type === "buy") {
      const result = checkBuy(replay(history), companies, marks, command, chinaMarketDate(now));
      if (result.blocked.length || !result.audit)
        throw new LedgerError(result.blocked.join(" · ") || "报价不足，无法复核");
      entry.audit = result.audit;
    }
    replay([...history, entry]);
    await tx.investmentEvent.create({
      data: {
        owner,
        sequence: entry.seq,
        createdAt: now,
        payload: JSON.stringify({ snapshot, command, audit: entry.audit }),
      },
    });
    return entry;
  });
}
