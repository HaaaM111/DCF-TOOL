import type { calculatePeerValuation } from "@/lib/peer-valuation-service";
import type { PrimaryValuation } from "@/lib/primary-valuation";

export interface CompanyData {
  id: string;
  name: string;
  ticker: string;
  currentPrice: number;
  shares: number;
  marketCap: number;
  cash: number;
  debt: number;
  netCashAdj: number;
  netCash: number;
  e0: number;
  cfo: number;
  capex: number;
  da: number;
  fxRate: number;
  kd: number;
  taxRate: number;
  targetPrice: number | null;
  upside: number | null;
  primaryValuation: PrimaryValuation;
  originalUpside: number;
  impliedKe: number;
  forwardKe: number;
  wacc: number;
  terminalProfitY20: number;
  terminalFcfE3: number;
  impliedL: number;
  impliedLE3: number;
  impliedCagr: number;
  terminalProfitEst: number;
  transitionG: number;
  quadrant: string;
  diagnosis: string;
  assumption?: {
    baseFcf: number;
    g1: number;
    g2: number;
    g3: number;
    perpetualG: number;
    ke: number;
    payoutRate1: number;
    payoutRate2: number;
    e1: number;
    e2: number;
    e3: number;
    reverseR: number;
    exitPe: number;
    transitionG: number;
    terminalProfitEst: number;
    crpName: string;
    crpBps: number;
  };
  timeline: { id: string; date: string; content: string; tags: string }[];
}

export interface ValidationResponse {
  validation: {
    absoluteValue: number | null;
    relativeValue: number | null;
    currentPe: number;
    currentPb: number;
    currentPs: number;
    industryPeMean: number;
    industryPeMedian: number;
    industryPbMean: number;
    industryPsMean: number;
    pePercentile: number;
    pbPercentile: number;
    psPercentile: number;
    premiumDiscount: number;
    diffRate: number | null;
    conclusion: string;
    multiples: Awaited<ReturnType<typeof calculatePeerValuation>>["multiples"];
    peerSelection: Awaited<ReturnType<typeof calculatePeerValuation>>["evidence"];
  };
  peers: { ticker: string; name: string; pe: number; pb: number; ps: number }[];
  hasHistory: boolean;
}

export interface CompanyProfileSummary {
  positioning: string;
  body: string;
  marketBet: string;
  modelSays: string;
  check: string;
}
