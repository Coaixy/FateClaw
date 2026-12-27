import { capacityChanged } from './capacity-signal.js';
import { type ChildProcess, spawn } from 'child_process';
import { randomUUID } from 'node:crypto';
import fs from 'fs';
import { createRequire } from 'module';
import path from 'path';
import { createInterface } from 'readline';

import { agentEnvToRecord, buildAgentEnv } from './agent-env.js';
import { sendOpsAlert } from '#infrastructure/alerts';
import { logger } from '#infrastructure/logger';
import { getRedis } from '#infrastructure/redis';
import { resolveProjectRoot } from '#infrastructure/project-root';
import { getLocalAgentRuntimePolicy } from '#modules/system/runtime-policy';
import { AgentReadyTimeoutError } from '#shared/ipc-errors';

const LOCAL_AGENT_FORCE_KILL_DELAY_MS = 10_000;
const LOCAL_AGENT_HEARTBEAT_STARTUP_GRACE_MS = 30_000;
const LOCAL_AGENT_HEARTBEAT_CHECK_MS = 10_000;
const LOCAL_AGENT_HEARTBEAT_MISS_LIMIT = 2;
const LOCAL_AGENT_SHUTDOWN_FORCE_KILL_DELAY_MS = 35_000;
const LOCAL_AGENT_SHUTDOWN_WAIT_MS = 36_000;
const LOCAL_AGENT_READY_SENTINEL = '__FATECLAW_AGENT_READY__';
const LOCAL_AGENT_READY_TIMEOUT_DIST_MS = 20_000;
const LOCAL_AGENT_READY_TIMEOUT_DEV_MS = 60_000;

interface LocalAgentRecord {
  accountId: string;
  child: ChildProcess;
  busyCount: number;
  lastUsedAt: number;
  idleTimer: ReturnType<typeof setTimeout> | null;
  forceKillTimer: ReturnType<typeof setTimeout> | null;
  heartbeatTimer: ReturnType<typeof setTimeout> | null;
  heartbeatMisses: number;
  stopping: boolean;
}

const localAgentProcesses = new Map<string, LocalAgentRecord>();
const initializingAgents = new Map<string, LocalAgentRecord>();
const retiringAgents = new Set<LocalAgentRecord>();
const localAgentLeases = new Map<string, LocalAgentRecord>();
let shuttingDown = false;
export interface LocalAgentProcessExitInfo {
  reason: 'exit' | 'error';
  code: number | null;
  signal: NodeJS.Signals | null;
  error?: Error;
}

type LocalAgentProcessExitHandler = (
  accountId: string,
  info: LocalAgentProcessExitInfo,
) => void;

let onProcessExitHandler: LocalAgentProcessExitHandler | undefined;

export function onLocalAgentProcessExit(
  handler: LocalAgentProcessExitHandler,
): void {
  onProcessExitHandler = handler;
}

type LocalAgentEntryMode = 'auto' | 'src' | 'dist';

function resolveLocalAgentEntry(args: { agentRunnerBase: string }): {
  daemonEntry: string;
  mode: 'dist' | 'dev';
} {
  const distEntry = path.join(args.agentRunnerBase, 'dist', 'daemon.js');
  const srcEntry = path.join(args.agentRunnerBase, 'src', 'daemon.ts');
  const hasDist = fs.existsSync(distEntry);
  const hasSrc = fs.existsSync(srcEntry);

  const configuredMode = (
    process.env.LOCAL_AGENT_ENTRY_MODE || 'auto'
  ).toLowerCase() as LocalAgentEntryMode;
  const isProduction = process.env.NODE_ENV === 'production';

  if (configuredMode === 'dist') {
    if (!hasDist) {
      throw new Error(`LOCAL_AGENT_ENTRY_MODE=dist 但入口不存在: ${distEntry}`);
    }
    return { daemonEntry: distEntry, mode: 'dist' };
  }

  if (configuredMode === 'src') {
    if (!hasSrc) {
      throw new Error(`LOCAL_AGENT_ENTRY_MODE=src 但入口不存在: ${srcEntry}`);
    }
    return { daemonEntry: srcEntry, mode: 'dev' };
  }

  if (!isProduction && hasSrc) {
    return { daemonEntry: srcEntry, mode: 'dev' };
  }
  if (hasDist) {
    return { daemonEntry: distEntry, mode: 'dist' };
  }
  if (hasSrc) {
    return { daemonEntry: srcEntry, mode: 'dev' };
  }

  throw new Error(`agent-runtime 入口不存在: ${distEntry} 或 ${srcEntry}`);
}

const startingAgents = new Map<string, Promise<void>>();

function isChildAlive(child: ChildProcess): boolean {
  return child.exitCode === null && child.signalCode === null && !child.killed;
}

function clearIdleTimer(record: LocalAgentRecord): void {
  if (record.idleTimer) {
    clearTimeout(record.idleTimer);
    record.idleTimer = null;
  }
}

function clearForceKillTimer(record: LocalAgentRecord): void {
  if (record.forceKillTimer) {
    clearTimeout(record.forceKillTimer);
    record.forceKillTimer = null;
  }
}

function clearRecordTimers(record: LocalAgentRecord): void {
  clearIdleTimer(record);
  clearForceKillTimer(record);
  if (record.heartbeatTimer) clearTimeout(record.heartbeatTimer);
  record.heartbeatTimer = null;
}

function discardRecordLeases(record: LocalAgentRecord): void {
  for (const [leaseId, owner] of localAgentLeases) {
    if (owner === record) localAgentLeases.delete(leaseId);
  }
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  timer.unref?.();
}

function stopLocalAgentRecord(
  record: LocalAgentRecord,
  reason:
    'manual' | 'shutdown' | 'idle_ttl' | 'capacity_limit' | 'heartbeat_missing',
): void {
  const current = localAgentProcesses.get(record.accountId);
  if (current === record) {
    localAgentProcesses.delete(record.accountId);
  }
  clearIdleTimer(record);
  if (record.heartbeatTimer) clearTimeout(record.heartbeatTimer);
  record.heartbeatTimer = null;
  discardRecordLeases(record);
  record.stopping = true;
  retiringAgents.add(record);

  if (
    record.child.pid === undefined ||
    record.child.exitCode !== null ||
    record.child.signalCode !== null
  ) {
    clearForceKillTimer(record);
    retiringAgents.delete(record);
    capacityChanged.notify();
    return;
  }

  if (!record.child.killed) {
    record.child.kill('SIGTERM');
  }
  clearForceKillTimer(record);
  const forceKillDelayMs =
    reason === 'shutdown'
      ? LOCAL_AGENT_SHUTDOWN_FORCE_KILL_DELAY_MS
      : LOCAL_AGENT_FORCE_KILL_DELAY_MS;
  record.forceKillTimer = setTimeout(() => {
    if (record.child.exitCode !== null || record.child.signalCode !== null) {
      return;
    }
    try {
      record.child.kill('SIGKILL');
      logger.warn(
        { accountId: record.accountId, pid: record.child.pid, reason },
        '本地 agent 进程 SIGTERM 后未退出，已强制终止',
      );
    } catch (err) {
      logger.warn(
        { accountId: record.accountId, pid: record.child.pid, err, reason },
        '强制终止本地 agent 进程失败',
      );
    }
  }, forceKillDelayMs);
  unrefTimer(record.forceKillTimer);

  logger.info(
    { accountId: record.accountId, pid: record.child.pid, reason },
    '正在停止本地 agent 进程',
  );
}

function scheduleIdleStop(record: LocalAgentRecord, idleTtlMs: number): void {
  if (
    localAgentProcesses.get(record.accountId) !== record ||
    record.busyCount > 0 ||
    record.stopping
  )
    return;
  clearIdleTimer(record);
  record.idleTimer = setTimeout(() => {
    const current = localAgentProcesses.get(record.accountId);
    if (current !== record || record.busyCount > 0 || record.stopping) {
      return;
    }
    logger.info(
      {
        accountId: record.accountId,
        pid: record.child.pid,
        idleTtlMs,
      },
      '本地 agent 空闲超时，准备回收',
    );
    stopLocalAgentRecord(record, 'idle_ttl');
  }, idleTtlMs);
  unrefTimer(record.idleTimer);
}

function findOldestIdleLocalAgent(): LocalAgentRecord | undefined {
  return [...localAgentProcesses.values()]
    .filter((record) => record.busyCount === 0 && !record.stopping)
    .sort((a, b) => a.lastUsedAt - b.lastUsedAt)[0];
}

function scheduleHeartbeatCheck(
  record: LocalAgentRecord,
  delayMs = LOCAL_AGENT_HEARTBEAT_CHECK_MS,
): void {
  record.heartbeatTimer = setTimeout(async () => {
    record.heartbeatTimer = null;
    if (localAgentProcesses.get(record.accountId) !== record || record.stopping)
      return;
    try {
      const heartbeat = await getRedis().get(
        `agent:heartbeat:${record.accountId}`,
      );
      if (
        localAgentProcesses.get(record.accountId) !== record ||
        record.stopping
      )
        return;
      record.heartbeatMisses =
        heartbeat === null ? record.heartbeatMisses + 1 : 0;
      if (record.heartbeatMisses >= LOCAL_AGENT_HEARTBEAT_MISS_LIMIT) {
        stopLocalAgentRecord(record, 'heartbeat_missing');
        void sendOpsAlert({
          kind: 'agent_heartbeat_missing',
          title: 'agent-runtime 心跳持续缺失，正在回收进程',
          detail: `accountId=${record.accountId}，pid=${record.child.pid}`,
          context: { accountId: record.accountId, pid: record.child.pid },
        });
        return;
      }
    } catch (err) {
      record.heartbeatMisses = 0;
      logger.warn(
        { accountId: record.accountId, err },
        '本地 agent 心跳检查失败',
      );
    }
    if (
      localAgentProcesses.get(record.accountId) === record &&
      !record.stopping
    ) {
      scheduleHeartbeatCheck(record);
    }
  }, delayMs);
  unrefTimer(record.heartbeatTimer);
}

export interface LocalAgentAdmissionOptions {
  deadlineAtMs?: number;
  isCancelled?: () => boolean;
}

function checkAdmission(
  options: LocalAgentAdmissionOptions,
  deadlineAtMs: number,
): void {
  if (shuttingDown) throw new Error('Local agent runtime is shutting down');
  if (options.isCancelled?.()) throw new Error('请求已取消或超时');
  if (Date.now() >= deadlineAtMs)
    throw new Error('等待本地 agent-runtime 容量超时，请稍后重试');
}

async function waitForStartup(
  start: Promise<void>,
  options: LocalAgentAdmissionOptions,
): Promise<void> {
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    await Promise.race([
      start,
      new Promise<never>((_resolve, reject) => {
        timer = setInterval(() => {
          try {
            checkAdmission(options, options.deadlineAtMs ?? Infinity);
          } catch (err) {
            reject(err);
          }
        }, 100);
      }),
    ]);
    checkAdmission(options, options.deadlineAtMs ?? Infinity);
  } finally {
    clearInterval(timer);
  }
}

export async function ensureLocalAgentRunning(
  accountId: string,
  options: LocalAgentAdmissionOptions = {},
): Promise<void> {
  const capacityDeadline = options.deadlineAtMs ?? Date.now() + 30_000;
  while (true) {
    const revision = capacityChanged.revision;
    checkAdmission(options, capacityDeadline);
    const policy = getLocalAgentRuntimePolicy();
    checkAdmission(options, capacityDeadline);
    const existing = localAgentProcesses.get(accountId);
    if (existing && isChildAlive(existing.child) && !existing.stopping) {
      existing.lastUsedAt = Date.now();
      return;
    }
    if (existing) {
      clearRecordTimers(existing);
      localAgentProcesses.delete(accountId);
    }
    const inFlight = startingAgents.get(accountId);
    if (inFlight) return waitForStartup(inFlight, options);
    const accounts = new Set([
      ...localAgentProcesses.keys(),
      ...startingAgents.keys(),
    ]);
    const retiringSameAccount = [...retiringAgents].some(
      (record) => record.accountId === accountId,
    );
    if (
      !retiringSameAccount &&
      accounts.size + retiringAgents.size < policy.maxProcesses
    ) {
      const start = doSpawnLocalAgent(accountId).finally(() =>
        startingAgents.delete(accountId),
      );
      startingAgents.set(accountId, start);
      return waitForStartup(start, options);
    }
    const idle = findOldestIdleLocalAgent();
    if (!retiringSameAccount && idle && retiringAgents.size === 0)
      stopLocalAgentRecord(idle, 'capacity_limit');
    await capacityChanged.wait(
      Math.min(1_000, Math.max(1, capacityDeadline - Date.now())),
      revision,
    );
  }
}

function resolveDevAgentCommand(projectRoot: string): {
  command: string;
  args: string[];
} {
  let entry: string | undefined;
  try {
    const projectRequire = createRequire(
      path.join(projectRoot, 'package.json'),
    );
    const tsxPkgPath = projectRequire.resolve('tsx/package.json');
    const tsxPkg = JSON.parse(fs.readFileSync(tsxPkgPath, 'utf-8'));
    const bin = typeof tsxPkg.bin === 'string' ? tsxPkg.bin : tsxPkg.bin?.tsx;
    if (bin) entry = path.join(path.dirname(tsxPkgPath), bin);
  } catch {
    entry = undefined;
  }

  if (entry) return { command: process.execPath, args: [entry] };
  return process.platform === 'win32'
    ? { command: 'npx.cmd', args: ['tsx'] }
    : { command: 'npx', args: ['tsx'] };
}

function resolveLocalAgentNodeMemoryArgs(): string[] {
  const maxOldSpaceMb = Number.parseInt(
    process.env.LOCAL_AGENT_NODE_MAX_OLD_SPACE_MB || '',
    10,
  );
  if (!Number.isFinite(maxOldSpaceMb) || maxOldSpaceMb <= 0) {
    return [];
  }
  return [`--max-old-space-size=${Math.floor(maxOldSpaceMb)}`];
}

async function doSpawnLocalAgent(accountId: string): Promise<void> {
  const projectRoot = resolveProjectRoot();
  const agentRunnerBase = path.join(projectRoot, 'apps', 'agent-runtime');
  const { daemonEntry, mode } = resolveLocalAgentEntry({ agentRunnerBase });
  const policy = getLocalAgentRuntimePolicy();

  const agentEnv = await buildAgentEnv(accountId);
  const env = agentEnvToRecord(agentEnv);

  logger.info(
    {
      accountId,
      entry: daemonEntry,
      mode,
      envKeys: Object.keys(env),
      hasAccountId: 'FATECLAW_ACCOUNT_ID' in env,
      accountIdValue: env.FATECLAW_ACCOUNT_ID?.slice(0, 8) + '…',
    },
    '启动本地 agent 进程',
  );

  const devAgent = resolveDevAgentCommand(projectRoot);
  const nodeMemoryArgs = resolveLocalAgentNodeMemoryArgs();
  const [command, commandArgs] = (() => {
    if (mode === 'dist') {
      return ['node', [...nodeMemoryArgs, daemonEntry]] as [string, string[]];
    }
    if (devAgent.command === process.execPath) {
      return [
        devAgent.command,
        [
          ...nodeMemoryArgs,
          ...devAgent.args,
          '--conditions=development',
          daemonEntry,
        ],
      ] as [string, string[]];
    }
    return [
      devAgent.command,
      [...devAgent.args, '--conditions=development', daemonEntry],
    ] as [string, string[]];
  })();

  if (shuttingDown) throw new Error('Local agent runtime is shutting down');
  const child = spawn(command, commandArgs, {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: projectRoot,
  });

  let settleReady: ((error?: Error) => void) | null = null;
  const readyPromise = new Promise<void>((resolve, reject) => {
    settleReady = (error) => {
      if (error) reject(error);
      else resolve();
    };
  });
  const readyTimeoutMs =
    mode === 'dev'
      ? LOCAL_AGENT_READY_TIMEOUT_DEV_MS
      : LOCAL_AGENT_READY_TIMEOUT_DIST_MS;
  const readyTimeoutTimer = setTimeout(() => {
    settleReady?.(new AgentReadyTimeoutError(readyTimeoutMs));
    settleReady = null;
  }, readyTimeoutMs);

  if (child.stdout) {
    let stdoutBuf: string[] = [];
    let stdoutTimer: ReturnType<typeof setTimeout> | null = null;
    const flushStdout = () => {
      if (stdoutBuf.length > 0) {
        logger.info({ accountId, source: 'local-agent' }, stdoutBuf.join('\n'));
        stdoutBuf = [];
      }
      stdoutTimer = null;
    };
    const rl = createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      if (!line) return;
      if (line === LOCAL_AGENT_READY_SENTINEL) {
        clearTimeout(readyTimeoutTimer);
        settleReady?.();
        settleReady = null;
        return;
      }
      stdoutBuf.push(line);
      if (stdoutTimer) clearTimeout(stdoutTimer);
      stdoutTimer = setTimeout(flushStdout, 50);
    });
    child.on('exit', flushStdout);
  }

  if (child.stderr) {
    let stderrBuf: string[] = [];
    let traceBuf: string[] = [];
    let stderrTimer: ReturnType<typeof setTimeout> | null = null;
    const flushStderr = () => {
      if (stderrBuf.length > 0) {
        logger.warn(
          { accountId, source: 'local-agent-stderr' },
          stderrBuf.join('\n'),
        );
        stderrBuf = [];
      }
      if (traceBuf.length > 0) {
        logger.debug(
          { accountId, source: 'local-agent-trace' },
          traceBuf.join('\n'),
        );
        traceBuf = [];
      }
      stderrTimer = null;
    };
    const rl = createInterface({ input: child.stderr });
    rl.on('line', (line) => {
      if (!line) return;
      const diagnostic = /^\[trace:(warn|error)\] (.+)$/.exec(line);
      if (diagnostic) {
        try {
          const parsed: unknown = JSON.parse(diagnostic[2]);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            const { level: _level, ...entry } = parsed as Record<
              string,
              unknown
            >;
            const level = diagnostic[1] as 'warn' | 'error';
            const message =
              typeof entry.message === 'string' ? entry.message : entry.type;
            logger[level](
              {
                ...entry,
                traceLevel: level,
                accountId,
                source: 'local-agent-trace',
              },
              `[agent-runtime] ${message ?? '运行诊断'}`,
            );
            return;
          }
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
      }
      if (line.startsWith('[trace:debug] ')) {
        traceBuf.push(line);
      } else {
        stderrBuf.push(line);
      }
      if (stderrTimer) clearTimeout(stderrTimer);
      stderrTimer = setTimeout(flushStderr, 50);
    });
    child.on('exit', flushStderr);
  }

  const record: LocalAgentRecord = {
    accountId,
    child,
    busyCount: 0,
    lastUsedAt: Date.now(),
    idleTimer: null,
    forceKillTimer: null,
    heartbeatTimer: null,
    heartbeatMisses: 0,
    stopping: false,
  };

  initializingAgents.set(accountId, record);
  child.on('exit', (code, signal) => {
    initializingAgents.delete(accountId);
    retiringAgents.delete(record);
    capacityChanged.notify();
    clearTimeout(readyTimeoutTimer);
    settleReady?.(new Error('本地 agent 进程在就绪前已退出'));
    settleReady = null;
    clearRecordTimers(record);
    discardRecordLeases(record);
    if (localAgentProcesses.get(accountId) === record) {
      localAgentProcesses.delete(accountId);
    }
    logger.warn({ accountId, code, signal }, '本地 agent 进程已退出');
    if (!record.stopping && code !== 0) {
      void sendOpsAlert({
        kind: 'agent_process_exited',
        title: 'agent-runtime 子进程异常退出',
        detail: `accountId=${accountId}，code=${code ?? 'null'}，signal=${signal ?? 'null'}（code=137/SIGKILL 通常是 OOM）`,
        context: { accountId, code, signal },
      });
    }
    onProcessExitHandler?.(accountId, { reason: 'exit', code, signal });
  });

  child.on('error', (err) => {
    initializingAgents.delete(accountId);
    retiringAgents.delete(record);
    capacityChanged.notify();
    clearTimeout(readyTimeoutTimer);
    settleReady?.(new Error('本地 agent 进程 error 事件'));
    settleReady = null;
    clearRecordTimers(record);
    discardRecordLeases(record);
    if (localAgentProcesses.get(accountId) === record) {
      localAgentProcesses.delete(accountId);
    }
    logger.error({ accountId, err }, '本地 agent 进程出错');
    onProcessExitHandler?.(accountId, {
      reason: 'error',
      code: null,
      signal: null,
      error: err,
    });
  });

  try {
    await readyPromise;
  } catch (err) {
    initializingAgents.delete(accountId);
    stopLocalAgentRecord(record, 'manual');
    throw err;
  }

  initializingAgents.delete(accountId);
  if (shuttingDown) {
    stopLocalAgentRecord(record, 'shutdown');
    throw new Error('Local agent runtime is shutting down');
  }
  localAgentProcesses.set(accountId, record);
  scheduleIdleStop(record, policy.idleTtlMs);
  scheduleHeartbeatCheck(record, LOCAL_AGENT_HEARTBEAT_STARTUP_GRACE_MS);
  logger.info({ accountId, pid: child.pid }, '本地 agent 进程已就绪');
}

export function retainLocalAgent(accountId: string): string | undefined {
  const record = localAgentProcesses.get(accountId);
  if (!record || record.stopping || !isChildAlive(record.child)) {
    return undefined;
  }
  clearIdleTimer(record);
  record.busyCount += 1;
  record.lastUsedAt = Date.now();
  const leaseId = randomUUID();
  localAgentLeases.set(leaseId, record);
  return leaseId;
}

export async function releaseLocalAgent(leaseId?: string): Promise<void> {
  if (!leaseId) return;
  const record = localAgentLeases.get(leaseId);
  if (!record) return;
  localAgentLeases.delete(leaseId);
  if (localAgentProcesses.get(record.accountId) !== record || record.stopping)
    return;
  record.busyCount = Math.max(0, record.busyCount - 1);
  capacityChanged.notify();
  record.lastUsedAt = Date.now();
  if (record.busyCount > 0) return;
  const policy = getLocalAgentRuntimePolicy();
  scheduleIdleStop(record, policy.idleTtlMs);
}

export function stopLocalAgent(accountId: string): void {
  const record = localAgentProcesses.get(accountId);
  if (record) {
    stopLocalAgentRecord(record, 'manual');
  }
}

export async function stopAllLocalAgents(): Promise<void> {
  shuttingDown = true;
  const records = [
    ...new Set([
      ...localAgentProcesses.values(),
      ...initializingAgents.values(),
      ...retiringAgents,
    ]),
  ];
  const exitPromises = records
    .filter(
      (record) =>
        record.child.exitCode === null && record.child.signalCode === null,
    )
    .map(
      (record) =>
        new Promise<void>((resolve) => {
          record.child.once('exit', () => resolve());
        }),
    );
  for (const record of records) {
    stopLocalAgentRecord(record, 'shutdown');
  }
  if (exitPromises.length > 0) {
    await Promise.race([
      Promise.all(exitPromises),
      new Promise<void>((resolve) => {
        const waitTimer = setTimeout(resolve, LOCAL_AGENT_SHUTDOWN_WAIT_MS);
        unrefTimer(waitTimer);
      }),
    ]);
  }
  logger.info(
    { stopped: records.length },
    '所有本地 agent 进程已停止（或已到等待上限）',
  );
}

function parseProcEnviron(raw: Buffer | string): Record<string, string> {
  const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : raw;
  const env: Record<string, string> = {};
  for (const entry of text.split('\0')) {
    if (!entry) continue;
    const separator = entry.indexOf('=');
    if (separator <= 0) continue;
    env[entry.slice(0, separator)] = entry.slice(separator + 1);
  }
  return env;
}

function isLinuxProcessAlive(pid: number): boolean {
  return fs.existsSync(`/proc/${pid}`);
}

function shouldCleanupLocalAgentProcess(args: {
  env: Record<string, string>;
  projectRoot: string;
  isProcessAlive: (pid: number) => boolean;
}): boolean {
  if (args.env.FATECLAW_LOCAL_AGENT_RUNTIME !== '1') return false;
  const envProjectRoot = args.env.FATECLAW_PROJECT_ROOT;
  if (!envProjectRoot || path.resolve(envProjectRoot) !== args.projectRoot) {
    return false;
  }
  const parentPid = Number.parseInt(
    args.env.FATECLAW_AGENT_PARENT_PID || '',
    10,
  );
  if (!Number.isFinite(parentPid) || parentPid <= 0) {
    return true;
  }
  return !args.isProcessAlive(parentPid);
}

function terminateStaleLocalAgentPid(pid: number): void {
  try {
    process.kill(pid, 'SIGTERM');
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    if (code !== 'ESRCH') {
      logger.warn({ pid, err }, '清理旧本地 agent 进程时发送 SIGTERM 失败');
    }
    return;
  }

  const forceKillTimer = setTimeout(() => {
    if (!isLinuxProcessAlive(pid)) return;
    try {
      process.kill(pid, 'SIGKILL');
      logger.warn({ pid }, '旧本地 agent 进程 SIGTERM 后未退出，已强制终止');
    } catch (err) {
      const code = (err as { code?: unknown }).code;
      if (code !== 'ESRCH') {
        logger.warn({ pid, err }, '强制清理旧本地 agent 进程失败');
      }
    }
  }, LOCAL_AGENT_FORCE_KILL_DELAY_MS);
  unrefTimer(forceKillTimer);
}

export function cleanupStaleLocalAgentsOnStartup(): void {
  if (process.platform !== 'linux') return;

  const projectRoot = resolveProjectRoot();
  let scanned = 0;
  let cleaned = 0;
  for (const entry of fs.readdirSync('/proc', { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\d+$/.test(entry.name)) continue;
    const pid = Number.parseInt(entry.name, 10);
    if (!Number.isFinite(pid) || pid <= 0 || pid === process.pid) continue;
    scanned += 1;

    let env: Record<string, string>;
    try {
      env = parseProcEnviron(fs.readFileSync(`/proc/${pid}/environ`));
    } catch {
      continue;
    }
    if (
      !shouldCleanupLocalAgentProcess({
        env,
        projectRoot,
        isProcessAlive: isLinuxProcessAlive,
      })
    ) {
      continue;
    }
    cleaned += 1;
    terminateStaleLocalAgentPid(pid);
  }

  if (cleaned > 0) {
    logger.warn({ scanned, cleaned }, '已清理旧本地 agent-runtime 孤儿进程');
  } else {
    logger.debug({ scanned }, '未发现需要清理的旧本地 agent-runtime 进程');
  }
}

export interface LocalAgentStatusItem {
  accountId: string;
  busyCount: number;
  lastUsedAt: number;
  pid?: number;
  stopping: boolean;
  alive: boolean;
}

export function getLocalAgentRuntimeStatus(): LocalAgentStatusItem[] {
  return [...localAgentProcesses.values()].map((record) => ({
    accountId: record.accountId,
    busyCount: record.busyCount,
    lastUsedAt: record.lastUsedAt,
    pid: record.child.pid,
    stopping: record.stopping,
    alive: isChildAlive(record.child),
  }));
}

export function __getLocalAgentStateForTests(): Array<{
  accountId: string;
  busyCount: number;
  lastUsedAt: number;
  pid?: number;
  stopping: boolean;
  hasIdleTimer: boolean;
}> {
  return [...localAgentProcesses.values()].map((record) => ({
    accountId: record.accountId,
    busyCount: record.busyCount,
    lastUsedAt: record.lastUsedAt,
    pid: record.child.pid,
    stopping: record.stopping,
    hasIdleTimer: Boolean(record.idleTimer),
  }));
}

export function __resetLocalRunnerForTests(): void {
  for (const record of localAgentProcesses.values()) {
    clearRecordTimers(record);
  }
  localAgentProcesses.clear();
  for (const record of retiringAgents) clearRecordTimers(record);
  retiringAgents.clear();
  for (const record of initializingAgents.values()) clearRecordTimers(record);
  initializingAgents.clear();
  shuttingDown = false;
  startingAgents.clear();
  localAgentLeases.clear();
}

export function __shouldCleanupLocalAgentProcessForTests(
  env: Record<string, string>,
  projectRoot: string,
  aliveParentPids: Set<number>,
): boolean {
  return shouldCleanupLocalAgentProcess({
    env,
    projectRoot: path.resolve(projectRoot),
    isProcessAlive: (pid) => aliveParentPids.has(pid),
  });
}
