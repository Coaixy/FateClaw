// V2 operational defaults. These must not depend on an admin page or a DB read.
export const GLOBAL_AGENT_CONCURRENCY = 10;
const processes = Object.freeze({ maxProcesses: 4, idleTtlMs: 600_000 });
const maintenance = Object.freeze({
  inactiveCleanupDays: 30,
  orphanGraceDays: 30,
});
export const SKILL_LIMITS = Object.freeze({
  maxFiles: 50,
  maxFileChars: 100_000,
  maxTotalChars: 500_000,
});
export const getLocalAgentRuntimePolicy = () => processes;
export const getPiSessionHealthPolicy = () => maintenance;
