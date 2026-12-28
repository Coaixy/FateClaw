#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
root="$PWD/.fateclaw/letfate-v2"
if [ "${LETFATE_DISPOSABLE:-}" != yes ];then
  exec env -i PATH="$PATH" HOME="$HOME" LETFATE_DISPOSABLE=yes bash scripts/v2-verify.sh "$@"
fi
mode="${1:-test}"
case "$mode" in test|verify) ;; *) exit 2 ;; esac
for port in 55484 56484 3654;do
  if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null;then
    echo "验证端口 $port 正在使用，保留已有进程" >&2
    exit 1
  fi
done
export PATH="$root/pg/bin:$root:$PATH"
export NODE_ENV=test TZ=UTC DATABASE_URL=postgresql://127.0.0.1:1/unused REDIS_URL=redis://127.0.0.1:1
tmp=$(mktemp -d /tmp/letfate-check.XXXXXX)
server=''
redis_pid=''
stop_disposable(){
  if [ -n "$server" ];then
    kill -TERM "$server" 2>/dev/null || true
    wait "$server" || true
  fi
  if [ -n "$redis_pid" ];then
    kill -TERM "$redis_pid" 2>/dev/null || true
    wait "$redis_pid" || true
  fi
  if [ -f "$tmp/db/postmaster.pid" ];then pg_ctl -D "$tmp/db" -m fast -w stop;fi
  if [ ! -f "$tmp/db/postmaster.pid" ];then rm -rf -- "$tmp";fi
  echo 'Isolated test services stopped'
}
trap stop_disposable EXIT
trap 'exit 130' INT TERM
if [ "$mode" = verify ];then
  bash scripts/pack.sh backend-runtime "$tmp/runtime.tar.gz"
else
  pnpm run build:contracts
fi
node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))" > "$tmp/db.pass"
initdb -U letfatetest -D "$tmp/db" --pwfile="$tmp/db.pass" --auth-host=scram-sha-256 --auth-local=trust -E UTF8 --no-locale >/dev/null
pg_ctl -D "$tmp/db" -l "$tmp/pg.log" -o "-c timezone=UTC -p 55484 -h 127.0.0.1 -k $tmp" -w start
redis-server --bind 127.0.0.1 --port 56484 --dir "$tmp" --save '' --appendonly no >"$tmp/redis.log" 2>&1 &
redis_pid=$!
createdb -h "$tmp" -p 55484 -U letfatetest letfate_v2
kill -0 "$redis_pid"
postgres_url="postgresql://letfatetest:$(cat "$tmp/db.pass")@127.0.0.1:55484"
redis_url=redis://127.0.0.1:56484
if [ "$mode" = test ];then
  export FATECLAW_TEST_DATABASE_URL="$postgres_url/letfate_v2"
  export FATECLAW_TEST_REDIS_URL="$redis_url/2"
  if [ "$#" -gt 0 ];then shift;fi
  if [ "$#" -eq 0 ];then
    set -- apps/api/tests apps/agent-runtime/tests apps/admin/tests apps/web/tests packages/contracts/tests packages/chat-ui/tests tests
  fi
  pnpm exec vitest run --maxWorkers=1 "$@"
  exit 0
fi
site="$tmp/installed"
mkdir -p "$site"
tar xzf "$tmp/runtime.tar.gz" --strip-components=1 -C "$site"
test -f "$site/apps/api/dist/app/index.js"
test ! -f "$site/.env"
test ! -f "$site/apps/agent-runtime/dist/daemon.js"
test ! -f "$site/apps/api/dist/runtime/ipc-worker.js"
test ! -d "$site/apps/api/dist/legacy"
test -s "$site/apps/api/dist/infrastructure/schema/0001/execution.sql"
test ! -d "$site/apps/api/dist/infrastructure/migrations"
test ! -f "$site/.npmrc"
test ! -f "$site/apps/api/dist/modules/chat/pi-session-files.js"
test ! -f "$site/apps/agent-runtime/dist/pi-runtime/provider.js"
# Verify the exact dependency graph that an operator will install from the archive.
(cd "$site" && pnpm install --prod --frozen-lockfile --prefer-offline)
export NODE_ENV=production DATABASE_URL="$postgres_url/letfate_v2" REDIS_URL="$redis_url/6" API_PORT=3654 API_HOST=127.0.0.1
export PUBLIC_API_BASE_URL="http://127.0.0.1:3654" PUBLIC_WEB_BASE_URL="http://127.0.0.1:3654"
export JWT_SECRET="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
export MANAGER_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
if lsof -nP -iTCP:3654 -sTCP:LISTEN >/dev/null; then exit 1;fi
cd "$site"
node apps/api/dist/app/index.js > "$tmp/api.log" 2>&1 &
server=$!
for attempt in {1..100};do
 if curl --silent --fail --max-time 2 http://127.0.0.1:3654/api/ready > /dev/null;then break;fi
 if ! kill -0 "$server" 2>/dev/null;then break;fi
 sleep .2
done
if ! curl --silent --fail --max-time 2 http://127.0.0.1:3654/api/ready >/dev/null;then
  tail -n 16 "$tmp/api.log" >&2
  echo "发布包启动失败" >&2
  exit 1
fi
echo 'Packaged API ready'
function db_statement(){
 psql -h "$tmp" -p 55484 -U letfatetest -d letfate_v2 -X -v ON_ERROR_STOP=1 -Atc "$1"
}
test "$(db_statement "SELECT id FROM letfate_schema")" = 'letfate_v2_0001'
test "$(db_statement "SELECT count(*) FROM skill_global_config WHERE globally_enabled")" = 7
test "$(db_statement "SELECT count(*) FROM users")" = 0
node -e "import('./apps/agent-runtime/dist/model-preflight.js').then(m=>{if(typeof m.checkModelWindows!=='function')process.exit(1)})"
node -e "import('./apps/agent-runtime/dist/shared-turn.js').then(module=>console.log('Engine loaded',typeof module.runSharedTurn))"
node -e "import('./apps/api/dist/modules/chat/chart-pool.js').then(async module=>{const pool=module.chartPool(2);try{const r=await pool.compute('iching-paipan',{method:'three',numbers:[38,72,19],datetime:'2026-12-23 10:30'});console.log('Chart thread',r.benGua.guaName,r.zhiGua.guaName);if(r.benGua.guaName!=='比'||r.zhiGua.guaName!=='屯')process.exitCode=1;}finally{await pool.close()}})"
child="$(pgrep -P "$server" -f 'app/executor.js'|head -1)"
test -n "$child"
db_statement "INSERT INTO users(id,created_at)VALUES('new-owner',now());
INSERT INTO chat_sessions(id,user_id,title) VALUES('session-a','new-owner','TEST');
INSERT INTO messages(id,session_id,user_id,role,content) VALUES('u','session-a','new-owner','user','testing');
INSERT INTO turns(request_id,execution_id,owner_user_id,session_id,user_message_id,state,input,runtime,memory_scope,deadline_at,first_attempt_at,lease_until,execution_epoch)
VALUES('aichat-restart','first','new-owner','session-a','u','running','{}','{}','{}',now()+interval '1 minute',now(),now()+interval '60 seconds',1);
INSERT INTO model_calls(id,request_id,execution_epoch,model_id,purpose,input_tokens,output_tokens,usage_known,attempt_status) VALUES('t','aichat-restart',1,'in-test','chat',0,0,false,'dispatching');
INSERT INTO turn_charges(request_id,wallet_id,model_config_id,input_rate,output_rate,held) SELECT 'aichat-restart',id,'in-test',10,20,1 FROM wallets WHERE user_id='new-owner';"
kill -KILL "$child"
db_statement "UPDATE turns SET lease_until=now()-interval '1 second' WHERE request_id='aichat-restart';"
for attempt in {1..45};do
 state="$(db_statement "SELECT a.state||':'||a.outcome||':'||execution_epoch||':'||b.charge_state FROM turns a JOIN turn_charges b USING(request_id) WHERE request_id='aichat-restart'")"
 if [ "$state" = 'completed:interrupted:2:charged' ];then break;fi
 sleep .25
done
echo "after process kill $state"
test "$state" = "completed:interrupted:2:charged"
test "$(db_statement "SELECT count(*) FROM model_calls WHERE attempt_status='unknown'")" = 1
test "$(db_statement "SELECT count(*) FROM wallet_transactions")" = 0
test "$(db_statement "SELECT count(*) FROM turn_charges WHERE held<>0 OR received_at IS NULL")" = 0
test "$(db_statement "SELECT count(*) FROM turns WHERE delivered_at IS NOT NULL")" = 1
test "$(db_statement "SELECT count(*) FROM messages WHERE role='assistant'")" = 1
curl -sf --max-time 2 http://127.0.0.1:3654/api/ready >/dev/null
echo 'Single interruption, no external retry or duplicate charge'
