'use client';
import {useEffect,useState} from 'react';
import {adminRequest} from '@/lib/admin-api';
type Item={kind:string;id:string;title:string;time:string;detail:Record<string,unknown>;followup_status:string;note:string;assignee?:string};
export function OpsExceptionCenter(){
 const [status,setStatus]=useState('open');const [items,update]=useState<Item[]>([]);const [error,fail]=useState('');
 const load=()=>adminRequest<{items:Item[]}>('/api/admin/operations/exceptions?status='+status).then(x=>update(x.items)).catch(e=>fail(e.message));
 useEffect(()=>{void load();},[status]);
 async function patch(item:Item,next:string){await adminRequest('/api/admin/operations/exceptions',{method:'PATCH',body:JSON.stringify({kind:item.kind,id:item.id,status:next,note:item.note||''})});load();}
 return <section className="desk-panel owner-card"><header><h2>异常跟进</h2><select value={status} onChange={e=>setStatus(e.target.value)}><option value="open">待处理</option><option value="investigating">处理中</option><option value="resolved">已解决</option><option value="all">全部</option></select></header>
 {error&&<p role="alert">{error}</p>}{!items.length&&!error&&<p className="desk-muted">当前没有待跟进异常。</p>}
 {items.map(item=><article className="lf-ops-row" key={item.kind+item.id}><div><b>{item.title}</b><small>{item.kind} · {item.id} · {new Date(item.time).toLocaleString('zh-CN')}</small><small>{JSON.stringify(item.detail)}</small></div><div className="lf-ops-actions"><button className="desk-button" onClick={()=>patch(item,'investigating')}>开始跟进</button><button className="desk-button solid" onClick={()=>patch(item,'resolved')}>标记解决</button></div></article>)}</section>;
}