import path from 'node:path';
import {defaultDifyConfigPath,resolveDifyRuntimeConfig,saveDifyConfig,type DifyRuntimeConfig} from './dify-config.js';

export interface DecisionSyncEntry {action:'APPROVED'|'REJECTED'|string;itemTitle:string;category?:string;platform?:string;productUrl?:string;sourcePriceYuan?:number|null;supplyPriceYuan?:number|null;reasonTags:string[];note:string;operatorName?:string;createdAt?:string}
type DifySegment={content:string;keywords:string[]};
type SyncResult={ok:boolean;skipped?:boolean;syncedCount:number;failedCount:number;message:string};

const actionLabel=(action:string)=>action==='APPROVED'?'采纳':'驳回';
function safeText(value:unknown){return typeof value==='string'?value.trim().replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,1000):''}
function price(value:number|null|undefined){return typeof value==='number'&&Number.isFinite(value)?`¥${value}`:'未填写'}
export function formatDecisionSegmentText(entry:DecisionSyncEntry){
  return [
    `决策类型：${actionLabel(entry.action)}`,
    `时间：${safeText(entry.createdAt)||new Date().toISOString()}`,
    `运营：${safeText(entry.operatorName)||'未填写'}`,
    `商品标题：${safeText(entry.itemTitle)||'未命名商品'}`,
    `类目：${safeText(entry.category)||'未填写'}`,
    `平台：${safeText(entry.platform)||'未填写'}`,
    `商品链接：${safeText(entry.productUrl)||'未填写'}`,
    `原价：${price(entry.sourcePriceYuan)}`,
    `拿货价：${price(entry.supplyPriceYuan)}`,
    `决策标签：${entry.reasonTags.map(safeText).filter(Boolean).slice(0,30).join('、')||'无'}`,
    `备注：${safeText(entry.note)||'无'}`
  ].join('\n');
}

function request(runtime:DifyRuntimeConfig,route:string,body:unknown,signal=AbortSignal.timeout(8000)){
  return fetch(runtime.apiBaseUrl+route,{method:'POST',headers:{authorization:`Bearer ${runtime.apiKey}`,'content-type':'application/json'},body:JSON.stringify(body),signal,redirect:'error'});
}
const syncError='Dify 同步失败，请检查连接、知识库权限或文档状态';

const syncQueue=new Map<string,Promise<SyncResult>>();
export function syncDecisionsToDify(entries:DecisionSyncEntry[],difyConfigPath=defaultDifyConfigPath()):Promise<SyncResult>{
  difyConfigPath=path.resolve(difyConfigPath);
  const previous=syncQueue.get(difyConfigPath)??Promise.resolve();
  const next=previous.then(()=>performSync(entries,difyConfigPath)).catch(()=>({ok:false,syncedCount:0,failedCount:entries.length,message:syncError}));
  syncQueue.set(difyConfigPath,next);
  void next.finally(()=>{if(syncQueue.get(difyConfigPath)===next)syncQueue.delete(difyConfigPath)}).catch(()=>{});
  return next;
}

async function performSync(entries:DecisionSyncEntry[],difyConfigPath:string):Promise<SyncResult>{
  const selected=entries.filter(entry=>entry.action==='APPROVED'||entry.action==='REJECTED');
  if(!selected.length)return {ok:false,skipped:true,syncedCount:0,failedCount:0,message:'没有可同步的决策'};
  const runtime=await resolveDifyRuntimeConfig(difyConfigPath);
  if(!runtime.enabled||!runtime.configured||!runtime.datasetId||!runtime.apiKey)return {ok:false,skipped:true,syncedCount:0,failedCount:0,message:'Dify 未启用或配置不完整'};
  const dataset='/datasets/'+encodeURIComponent(runtime.datasetId);
  const redact=(text:string)=>text.replaceAll(runtime.apiKey!,'[已脱敏]');
  const segments:DifySegment[]=selected.map(entry=>({content:redact(formatDecisionSegmentText(entry)),keywords:[actionLabel(entry.action),...entry.reasonTags.slice(0,6).map(tag=>redact(safeText(tag)))]}));
  let documentId=runtime.documentId,syncedCount=0,rebuilt=false;
  const saveStatus=(status:'ok'|'error',message:string)=>saveDifyConfig(difyConfigPath,{lastSyncAt:new Date().toISOString(),lastSyncStatus:status,lastSyncMessage:message},runtime).catch(()=>null);
  try{
    while(syncedCount<segments.length){
      const group=segments.slice(syncedCount,syncedCount+20);
      if(!documentId){
        const text=group.map(segment=>segment.content).join('\n\n---\n\n');
        const response=await request(runtime,dataset+'/document/create-by-text',{name:'团队选品采纳与驳回偏好记录',text,indexing_technique:'high_quality',process_rule:{mode:'automatic'}});
        if(!response.ok)throw Error('DIFY_CREATE_FAILED');
        const data=await response.json(),id=data?.data?.document?.id??data?.document?.id;
        if(typeof id!=='string'||!id.trim()||id.includes(runtime.apiKey))throw Error('DIFY_CREATE_RESPONSE_INVALID');
        documentId=id.trim();
        await saveDifyConfig(difyConfigPath,{documentId},runtime);
      }else{
        const response=await request(runtime,`${dataset}/documents/${encodeURIComponent(documentId)}/segments`,{segments:group});
        if(response.status===404){
          await saveDifyConfig(difyConfigPath,{documentId:null},runtime);
          documentId=null;syncedCount=0;
          if(rebuilt)throw Error('DIFY_DOCUMENT_UNAVAILABLE');
          rebuilt=true;continue;
        }
        if(!response.ok)throw Error('DIFY_SEGMENTS_FAILED');
      }
      syncedCount+=group.length;
    }
    const message=`已同步 ${syncedCount} 条决策记录`;
    await saveStatus('ok',message);
    return {ok:true,syncedCount,failedCount:0,message};
  }catch{
    await saveStatus('error',syncError);
    return {ok:false,syncedCount,failedCount:selected.length-syncedCount,message:syncError};
  }
}

export async function syncDecisionToDify(entry:DecisionSyncEntry,difyConfigPath=defaultDifyConfigPath()){return syncDecisionsToDify([entry],difyConfigPath)}

export async function retrieveDifyKnowledge(query:string,difyConfigPath=defaultDifyConfigPath(),topK=4):Promise<string[]>{
  if(!query.trim())return [];
  try{
    const runtime=await resolveDifyRuntimeConfig(difyConfigPath);
    if(!runtime.enabled||!runtime.configured||!runtime.datasetId||!runtime.apiKey)return [];
    const k=Math.max(1,Math.min(10,Math.trunc(topK)||4)), signal=AbortSignal.timeout(6000);
    const body=(searchMethod:'hybrid_search'|'semantic_search')=>({query:query.trim().replaceAll(runtime.apiKey!,'[已脱敏]').slice(0,1000),retrieval_model:{search_method:searchMethod,reranking_enable:false,top_k:k,score_threshold_enabled:false}});
    const route=`/datasets/${encodeURIComponent(runtime.datasetId)}/retrieve`;
    let response=await request(runtime,route,body('hybrid_search'),signal);
    if(response.status===400)response=await request(runtime,route,body('semantic_search'),signal);
    if(!response.ok)return [];
    const result:any=await response.json(),records=Array.isArray(result?.records)?result.records:Array.isArray(result?.data?.records)?result.data.records:[];
    const unique=new Set<string>(),texts:string[]=[];let total=0;
    for(const record of records){const raw=record?.segment?.content;if(typeof raw!=='string')continue;const content=raw.trim().replaceAll(runtime.apiKey,'[已脱敏]').slice(0,400);if(!content||unique.has(content))continue;unique.add(content);const bounded=content.slice(0,1600-total);texts.push(bounded);total+=bounded.length;if(total>=1600||texts.length>=k)break}
    return texts;
  }catch{return []}
}
