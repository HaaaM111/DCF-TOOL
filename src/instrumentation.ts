export async function register() {
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.INVESTMENT_MONITOR_ENABLED === "true" &&
    process.env.NEXT_PHASE !== "phase-production-build"
  ) {
    const { startMonitor } = await import("./lib/investment-monitor-service");
    startMonitor();
  }
}
