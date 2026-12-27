// Self-contained fallback, independent of the current Next.js build and Redis.
export const recoveryPage = `<!doctype html><html lang="zh-CN"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>只读维护 · LetFate</title><style>
*{box-sizing:border-box}body{font:16px/1.75 system-ui;color:#243f3d;background:#f8f7f1;margin:0}
main{width:min(720px,100%);margin:5vh auto;padding:24px}
h1{font:bold 30px/1.3 serif;margin-bottom:12px}nav{display:flex;gap:12px;padding:12px 0}
button{color:inherit;background:white;font:inherit;border:1px solid #bec9c7;border-radius:10px;padding:8px 16px;cursor:pointer}
button[aria-pressed=true]{background:#225652;color:white}button:hover{border-color:#225652}
article{border-top:1px solid #d6dcda;padding:14px 0;overflow-wrap:anywhere;white-space:pre-wrap}
small{display:block;color:#546460;margin-bottom:6px}article button{width:100%;text-align:left;overflow-wrap:anywhere}
</style></head><body><main><small>LetFate · 守义</small><h1>站点正在维护</h1>
<p>提问和充值暂时关闭。已登录的用户可以查看本人历史问答文字和积分流水。</p>
<nav><button id="sessions">对话记录</button><button id="ledger">积分流水</button></nav>
<p role="status" id="status"></p><section id="rows"></section><button hidden id="older">查看更早记录</button>
</main><script src="/recovery.js"></script></body></html>`;

export const recoveryScript = String.raw`
const el=id=>document.getElementById(id);
const labels={overage_charge:'解读扣费',recharge_topup:'充值到账',bonus_grant:'赠送积分',bonus_expired:'赠送到期'};
let generation=0;
async function read(section,session,before){
 const visit=++generation;
 const status=el('status'),rows=el('rows');
 el('older').hidden=true;
 el('sessions').setAttribute('aria-pressed',String(section!=='ledger'));
 el('ledger').setAttribute('aria-pressed',String(section==='ledger'));
 if(!before)rows.replaceChildren();
 status.textContent='正在读取…';
 try{
  const token=localStorage.getItem('token');
  if(!token){status.textContent='当前没有登录记录，请在维护结束后登录。';return;}
  const search=new URLSearchParams({section});
  if(session)search.set('session',session);
  if(before)search.set('before',before);
  const response=await fetch('/api/recovery?'+search,{cache:'no-store',headers:{Authorization:'Bearer '+token}});
  if(visit!==generation)return;
  if(response.status===401){rows.replaceChildren();status.textContent='登录已过期，请在维护结束后重新登录。';return;}
  if(!response.ok)throw Error();
  const {items,next}=await response.json();
  if(visit!==generation)return;
  status.textContent=items.length?'按时间从新到旧排列':'暂无可查看的记录';
  for(const item of items){
   const article=document.createElement('article');
   const time=document.createElement('small');
   time.textContent=new Date(item.time).toLocaleString('zh-CN',{hour12:false});
   article.append(time);
   if(section==='sessions'){
    const button=document.createElement('button');
    button.textContent=item.title||'未命名对话';
    button.onclick=()=>read('messages',item.id);
    article.append(button);
   }else if(section==='messages'){
    time.textContent+=' · '+(item.assistant?'守义':'我');article.append(document.createTextNode(item.content));
   }else{
    article.append(document.createTextNode((labels[item.kind]||'积分变动')+'  '+item.amount+' 积分'+(item.request?'\n编号 '+item.request:'')));
   }
   rows.append(article);
  }
  el('older').hidden=!next;
  el('older').onclick=()=>read(section,session,next);
 }catch{if(generation===visit)status.textContent='暂时无法读取，请稍后重试。';}
}
el('sessions').onclick=()=>read('sessions');
el('ledger').onclick=()=>read('ledger');
read('sessions');`;
