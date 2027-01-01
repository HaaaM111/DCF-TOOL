-- Apply to the user database only. Existing valuation and baseline data are untouched.
CREATE TABLE IF NOT EXISTS "InvestmentEvent" (
  "owner" TEXT NOT NULL,
  "sequence" INTEGER NOT NULL,
  "payload" TEXT NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("owner","sequence")
);
