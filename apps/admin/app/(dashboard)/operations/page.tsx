'use client';
import {OpsExceptionCenter} from '@/components/ops-exception-center';
export default function Operations(){return <main className="desk-stack"><h1>异常处理中心</h1><p className="desk-muted">汇总交付、计费、供应商用量和记忆任务异常。这里记录跟进状态，不修改原始回执。</p><OpsExceptionCenter/></main>;}