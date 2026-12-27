'use client';
import {useEffect,useState} from 'react';
import {adminRequest} from '@/lib/admin-api';
type Item={id:string;skill:string;fixture:{label:string;engine:string;facts:string;receipt:string};status:string;notes:string;fact_error:boolean|null;repeat_question:boolean|null};
type Stats={total:number;engine_valid:number;reviewed:number;fact_error_rate:number|null;repeat_question_rate:number|null};
export function QualityReview(){
 const [items,set]=useState<Item[]>([]),[stats,setStats]=useState<Stats>(),[error,fail]=useState('');
 const load=()=>adminRequest<{items:Item[];stats:Stats}>('/api/admin/operations/quality').then(x=>{set(x.items);setStats(x.stats)}).catch(e=>fail(e.message));
 useEffect(()=>{void load()},[]);
 const patch=(item:Item,change:Partial<Item>)=>set(items.map(x=>x.id===item.id?{...x,...change}:x));
 async function update(item:Item,status:string){
  await adminRequest('/api/admin/operations/quality',{method:'PATCH',body:JSON.stringify({id:item.id,status,notes:item.notes||'',fact_error:item.fact_error,repeat_question:item.repeat_question})});
  void load();
 }
 return <section className="desk-panel owner-card">
  <h2>七术固定样例人工审核</h2>
  {stats&&<div className="lf-runtime-strip">
   <span>引擎校验<b>{stats.engine_valid} / {stats.total}</b></span>
   <span>已审核<b>{stats.reviewed} / {stats.total}</b></span>
   <span>事实差错率<b>{stats.fact_error_rate===null?'—':(stats.fact_error_rate*100).toFixed(1)+'%'}</b></span>
   <span>重复提问率<b>{stats.repeat_question_rate===null?'—':(stats.repeat_question_rate*100).toFixed(1)+'%'}</b></span>
  </div>}
  {error&&<p role="alert">{error}</p>}
  {items.map(item=><article className="lf-ops-row" key={item.id}>
   <div><b>{item.skill}</b><small>{item.fixture.label} · {item.fixture.facts} · {item.status}</small><small>引擎 {item.fixture.engine} · 回执 {item.fixture.receipt.slice(0,12)}</small></div>
   <div className="grid min-w-[min(100%,360px)] gap-2">
    <textarea className="agent-manuscript min-h-20 h-20" aria-label={item.skill+'备注'} value={item.notes} onChange={e=>patch(item,{notes:e.target.value})} placeholder="人工备注"/>
    <div className="lf-ops-actions">
      <label><input type="checkbox" checked={item.fact_error===true} onChange={e=>patch(item,{fact_error:e.target.checked})}/>事实差错</label>
      <label><input type="checkbox" checked={item.repeat_question===true} onChange={e=>patch(item,{repeat_question:e.target.checked})}/>重复提问</label>
    </div>
    <div className="lf-ops-actions">
      <button className="desk-button" onClick={()=>void update(item,'approved')}>审核通过</button>
      <button className="desk-button" onClick={()=>void update(item,'needs_fix')}>标记需修复</button>
      <button className="desk-button" onClick={()=>void update(item,'not_reviewed')}>保留未审核</button>
    </div>
   </div>
  </article>)}
 </section>;
}