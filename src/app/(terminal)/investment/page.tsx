import { z } from "zod";
import { symbolSchema } from "@/lib/investment";
import { modules } from "./navigation";
import InvestmentDesk from "./desk";

export default async function InvestmentPage({
  searchParams,
}: {
  searchParams: Promise<{ ticker?: string; view?: string }>;
}) {
  const query = symbolSchema.safeParse((await searchParams).ticker);
  const view = z.enum(modules.map(([id]) => id)).safeParse((await searchParams).view);
  const tab = view.success ? modules.findIndex(([id]) => id === view.data) : query.success ? 0 : 14;
  return <InvestmentDesk initialTab={tab} initialTicker={query.success ? query.data : ""} />;
}
