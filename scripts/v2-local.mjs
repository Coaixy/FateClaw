import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import {
  audit,
  estimate,
  backup,
  env,
  home,
  postgresRunning,
  project,
  rehearse,
  run,
  runtime,
  startPostgres,
  status,
  stopPostgres,
} from './v2-local-db.mjs';

process.umask(0o077);
const web = 'http://127.0.0.1:3620';
const admin = 'http://127.0.0.1:3621';
const settings = join(runtime, '.env');
const passfile = join(home, 'db.pass');
const firstRun = join(home, 'initialize');
const launcher = [
  '--env-file=.env',
  join(project, 'scripts/start-local-v2.mjs'),
];
const secret = () => randomBytes(24).toString('hex');
const read = (path) => readFileSync(path, 'utf8').trim();
const dirs = {
  api: runtime,
  dashboard: join(runtime, 'apps/admin/out'),
  redis: join(home, 'cache'),
};
const ports = { api: 3620, dashboard: 3621, redis: 56482 };
const log = (name) => join(home, 'logs', name + '.log');

function configure() {
  for (const dir of [home, runtime, join(home, 'logs'), dirs.redis])
    mkdirSync(dir, { recursive: true });
  if (realpathSync(runtime) !== runtime)
    throw new Error('本机运行目录不能是软链接');
  if (!existsSync(settings)) {
    if (
      [passfile, join(home, 'db'), join(home, 'local-login.txt')].some(
        existsSync,
      )
    )
      throw new Error('本地配置不完整，已保留原有数据。请恢复 runtime/.env');
    const pass = secret(),
      owner = secret();
    writeFileSync(passfile, pass + '\n', { flag: 'wx' });
    writeFileSync(
      join(home, 'local-login.txt'),
      `用户 13900003620\n测试 13900003621\n登录密码 ${secret()}\n管理站所有者密钥 ${owner}\n`,
      { flag: 'wx' },
    );
    writeFileSync(firstRun, '', { flag: 'wx' });
    writeFileSync(
      settings,
      `TZ=Asia/Shanghai
DATABASE_URL=postgresql://letfate:${pass}@127.0.0.1:55482/postgres
REDIS_URL=redis://127.0.0.1:56482/0
JWT_SECRET=${secret()}
MANAGER_KEY=${owner}
SETTINGS_MASTER_KEY=${secret()}
API_PORT=3620
API_HOST=127.0.0.1
NODE_ENV=production
AGENT_RUNTIME=local
LOCAL_AGENT_ENTRY_MODE=dist
PUBLIC_API_BASE_URL=${web}
PUBLIC_WEB_BASE_URL=${web}
ALLOWED_ORIGINS=${web},http://localhost:3620,${admin}
LOG_PRETTY=false
`,
      { flag: 'wx' },
    );
  }
  const local = parseEnv(read(settings));
  if (
    local.DATABASE_URL !==
      `postgresql://letfate:${read(passfile)}@127.0.0.1:55482/postgres` ||
    local.REDIS_URL !== 'redis://127.0.0.1:56482/0' ||
    local.API_HOST !== '127.0.0.1' ||
    local.API_PORT !== '3620' ||
    local.PUBLIC_API_BASE_URL !== web ||
    local.PUBLIC_WEB_BASE_URL !== web
  )
    throw new Error('只允许本机 V2 专用配置');
  if (!existsSync(firstRun) && !existsSync(join(home, 'db/PG_VERSION')))
    throw new Error('原数据库缺失，已停止以免误建空库');
}

function build(part) {
  const api = part === 'api' || part === 'all';
  console.log('正在构建', part);
  run('pnpm', ['run', api ? 'build:backend' : 'build:contracts']);
  if (api) run(process.execPath, ['scripts/v2-runtime-files.mjs']);
  for (const app of ['web', 'admin']) {
    if (part !== 'all' && part !== app) continue;
    run('pnpm', ['--filter', 'fateclaw-' + app, 'run', 'build'], {
      env: {
        ...env,
        NEXT_TELEMETRY_DISABLED: '1',
        PUBLIC_API_BASE_URL: web,
        NEXT_PUBLIC_API_BASE: app === 'admin' ? web : '',
      },
    });
  }
}

function sync(part) {
  if (part === 'all' || part === 'api') {
    for (const file of ['package.json', 'pnpm-workspace.yaml'])
      copyFileSync(join(project, file), join(runtime, file));
    const stage = mkdtempSync(join(home, 'server-'));
    try {
      run(process.execPath, ['scripts/v2-runtime-files.mjs', stage]);
      for (const folder of ['', 'apps/api', 'apps/agent-runtime']) {
        const dest = join(runtime, folder);
        mkdirSync(dest, { recursive: true });
        if (!existsSync(join(dest, 'node_modules')))
          symlinkSync(
            join(project, folder, 'node_modules'),
            join(dest, 'node_modules'),
            'dir',
          );
        if (!folder) continue;
        copyFileSync(
          join(project, folder, 'package.json'),
          join(dest, 'package.json'),
        );
        run('rsync', [
          '-a',
          '--delete',
          join(stage, folder, 'dist/'),
          join(dest, 'dist/'),
        ]);
      }
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
  }
  for (const app of ['web', 'admin']) {
    if (part !== 'all' && part !== app) continue;
    const dest = join(runtime, 'apps', app, 'out/');
    mkdirSync(dest, { recursive: true });
    // Open tabs can still request chunks from the previous build.
    run('rsync', ['-a', join(project, 'apps', app, 'out/'), dest]);
  }
}

const pidfile = (name) => join(home, name + '.pid');
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err.code === 'ESRCH') return false;
    throw err;
  }
}

function owned(name) {
  if (!existsSync(pidfile(name))) return;
  const pid = Number(read(pidfile(name)));
  if (!Number.isSafeInteger(pid) || pid < 2 || !alive(pid)) return;
  const cwd = run('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'], {
    stdio: 'pipe',
  });
  if (!cwd.split('\n').includes('n' + dirs[name]))
    throw new Error(`${name} 进程目录不符，拒绝操作`);
  return pid;
}

function listener(port) {
  const p = spawnSync('lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-t'], {
    env,
    encoding: 'utf8',
  });
  if (p.error) throw p.error;
  return p.stdout.trim();
}

async function launch(name, command, args) {
  const existing = owned(name);
  const active = listener(ports[name]);
  if (existing && active === String(existing)) return;
  if (existing || active)
    throw new Error(`${name} 进程或端口 ${ports[name]} 冲突`);
  const out = openSync(log(name), 'a');
  const child = spawn(command, args, {
    cwd: dirs[name],
    detached: true,
    env: { ...env, TZ: 'Asia/Shanghai' },
    stdio: ['ignore', out, out],
  });
  closeSync(out);
  await new Promise((resolve, reject) =>
    child.once('error', reject).once('spawn', resolve),
  );
  child.unref();
  writeFileSync(pidfile(name), String(child.pid));
  for (let i = 0; i < 100; i++) {
    await delay(300);
    if (!alive(child.pid)) break;
    if (listener(ports[name]) === String(child.pid)) return;
  }
  throw new Error(`${name} 未能启动，请查看 ${log(name)}`);
}

async function stop(name) {
  const pid = owned(name);
  if (!pid) return;
  if (listener(ports[name]) !== String(pid))
    throw new Error(`${name} 监听进程不符`);
  process.kill(pid, 'SIGTERM');
  for (let i = 0; i < 180; i++) {
    await delay(250);
    if (!alive(pid)) {
      rmSync(pidfile(name), { force: true });
      return;
    }
  }
  throw new Error(`${name} 尚未退出`);
}

async function check() {
  const pg = postgresRunning() ? await status() : null;
  const api = owned('api');
  console.log('PostgreSQL 55482', pg ?? '已关闭');
  const missing = [];
  for (const name of ['redis', 'api', 'dashboard']) {
    const pid = owned(name);
    if (!pid || listener(ports[name]) !== String(pid)) missing.push(name);
  }
  if (missing.length || !pg?.version)
    throw new Error('未就绪 ' + missing.join(' '));
  for (const url of [web + '/api/ready', web + '/ai-chat/', admin + '/']) {
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`${url} HTTP ${response.status}`);
  }
  console.log(
    `用户站与 API ${web} (PID ${api})\n管理站 ${admin}\nRedis 56482 已就绪`,
  );
}

async function idle() {
  if ((await status()).busy)
    throw new Error('仍有对话在生成或排队，本次保留运行中的服务');
}

async function up() {
  const hadPostgres = postgresRunning();
  const hadRedis = owned('redis');
  try {
    await startServices();
  } catch (error) {
    // Leave a previously running stack alone. If provider configuration was
    // unavailable on a cold start, don't strand extra services in the background.
    if (!owned('api')) {
      if (!hadRedis) await stop('redis');
      if (!hadPostgres && postgresRunning()) stopPostgres();
    }
    throw error;
  }
}

async function startServices() {
  configure();
  const fresh = existsSync(firstRun);
  if (
    !existsSync(join(runtime, 'apps/api/dist/app/index.js')) ||
    !existsSync(join(runtime, 'apps/web/out/index.html')) ||
    !existsSync(join(dirs.dashboard, 'index.html'))
  ) {
    if (owned('api')) throw new Error('请使用 refresh all 更新运行中的服务');
    build('all');
    sync('all');
  }
  if (!postgresRunning() && listener(55482))
    throw new Error('55482 端口已占用');
  startPostgres();
  const pg = await status();
  if (fresh) {
    run(process.execPath, [...launcher, '--initialize'], { cwd: runtime });
    rmSync(firstRun);
  } else if (!pg.version) throw new Error('原数据库缺少迁移记录，已中止');
  const redis = join(home, 'redis-server');
  await launch('redis', existsSync(redis) ? redis : 'redis-server', [
    '--bind',
    '127.0.0.1',
    '--port',
    '56482',
    '--dir',
    dirs.redis,
  ]);
  if (!fresh && !owned('api')) await backup();
  await launch('api', process.execPath, [...launcher, '--official-pool']);
  await launch('dashboard', 'python3', [
    '-m',
    'http.server',
    '3621',
    '--bind',
    '127.0.0.1',
  ]);
  await check();
  console.log('登录资料', join(home, 'local-login.txt'));
}

async function refresh(part) {
  if (!['all', 'api', 'web', 'admin'].includes(part))
    throw new Error('请选择 web、admin、api 或 all');
  configure();
  await check();
  build(part);
  const api = part === 'all' || part === 'api';
  if (api) {
    await idle();
    await backup();
    await idle();
    await stop('api');
  }
  sync(part);
  if (api)
    await launch('api', process.execPath, [...launcher, '--official-pool']);
  await check();
}

async function main([cmd, part]) {
  if (!['up', 'down', 'refresh', 'import-skills'].includes(cmd))
    return execute(cmd, part);
  mkdirSync(home, { recursive: true });
  const lock = join(home, 'control.pid');
  if (existsSync(lock)) {
    const previous = Number(read(lock));
    if (!Number.isSafeInteger(previous) || previous < 2 || alive(previous))
      throw new Error('另一条本机 V2 启停或更新命令正在执行');
    rmSync(lock);
  }
  writeFileSync(lock, String(process.pid), { flag: 'wx' });
  try {
    return await execute(cmd, part);
  } finally {
    rmSync(lock, { force: true });
  }
}

async function execute(cmd, part) {
  switch (cmd) {
    case 'up':
      return up();
    case 'status':
      return check();
    case 'import-skills':
      configure();
      if (part && part !== 'public') throw new Error('请选择 public');
      await backup();
      return run(
        process.execPath,
        [...launcher, '--import-skills', part ?? 'public'],
        { cwd: runtime },
      );
    case 'test':
    case 'verify':
      return run('bash', [
        'scripts/v2-verify.sh',
        cmd,
        ...process.argv.slice(3),
      ]);
    case 'estimate':
      return estimate(part);
    case 'audit':
      return audit();
    case 'backup':
      return backup();
    case 'rollback-check':
      if (!part)
        throw new Error('请指定 --demo 或脱敏的 PostgreSQL 自定义格式备份');
      run('pnpm', ['run', 'build:backend']);
      return run(process.execPath, ['scripts/v2-rollback.mjs', part]);
    case 'migrate-check':
      if (!part)
        throw new Error('请指定 --demo 或脱敏的 PostgreSQL 自定义格式备份');
      run('pnpm', ['run', 'build:backend']);
      return run(process.execPath, ['scripts/v2-rehearsal.mjs', part]);
    case 'rehearse':
      return rehearse();
    case 'refresh':
      return refresh(part ?? 'all');
    case 'down': {
      if (postgresRunning() || owned('api')) await idle();
      for (const name of ['api', 'dashboard', 'redis']) await stop(name);
      if (postgresRunning()) stopPostgres();
      return;
    }
    default:
      throw new Error(
        'pnpm v2 up | status | import-skills | refresh [web|admin|api|all] | backup | audit | estimate [days] | test | verify | rehearse | migrate-check <--demo|copy.dump> | rollback-check <--demo|copy.dump> | down',
      );
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
