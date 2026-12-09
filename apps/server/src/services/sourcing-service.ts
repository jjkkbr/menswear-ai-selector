import {randomUUID} from 'node:crypto';
import {type DB} from '../db/sqlite.js';
import {config} from '../config.js';
import {SelectionRepo} from '../repositories/selection-repo.js';
import {normalizeImportItems} from './importer.js';
import {cacheRemoteImage} from './image-cache.js';
import {evaluateItem} from './evaluator.js';
import {defaultAiConfigPath,resolveDeepseekRuntimeConfig} from './ai-config.js';
import {defaultDifyConfigPath} from './dify-config.js';
import {planSourcingKeywords,type SourcingKeywordPlan} from './sourcing-planner.js';

export type SourcingJobStatus='QUEUED'|'COLLECTING'|'PAUSED_AUTH'|'EVALUATING'|'COMPLETED'|'CANCELLED'|'FAILED';
export interface SourcingJobView {id:string;brief:string;platform:string;targetCount:number;autoEvaluateLimit:number;autoEvaluateDepth:'FLASH'|'PRO';status:SourcingJobStatus;plannerSource:string;plannerRationale:string;keywords:SourcingKeywordPlan[];currentKeywordIndex:number;capturedCount:number;importedItemIds:string[];evaluatedCount:number;evaluationFailedCount:number;recommendedCount:number;pauseReason:string|null;error:string|null;logs:{at:string;message:string}[];createdAt:string;updatedAt:string;completedAt:string|null;clientId:string|null;ownerUserId:string;operatorName:string}

function parseJson(value:unknown,fallback:unknown){try{return JSON.parse(String(value??''))}catch{return fallback}}
function view(row:any):SourcingJobView|null{
  if(!row)return null;
  const o:any={};
  for(const [k,v] of Object.entries(row))o[k.replace(/_([a-z])/g,(_,c)=>c.toUpperCase())]=v;
  for(const [key,jsonKey,fallback] of [['keywords','keywordsJson',[]],['logs','logsJson',[]],['importedItemIds','importedItemIdsJson',[]] ] as const){o[key]=parseJson(o[jsonKey],fallback);delete o[jsonKey]}
  o.clientId=o.clientId||null;
  o.operatorName=o.operatorName||'';
  return o;
}

export const getSourcingJob=(db:DB,id:string)=>view(db.prepare('SELECT * FROM sourcing_jobs WHERE id=?').get(id));
export function listSourcingJobs(db:DB,limit=20,clientId?:string,ownerUserId?:string){
  const clauses:string[]=[],values:string[]=[];
  if(clientId?.trim()){clauses.push('client_id=?');values.push(clientId.trim())}
  if(ownerUserId?.trim()){clauses.push('owner_user_id=?');values.push(ownerUserId.trim())}
  const where=clauses.length?' WHERE '+clauses.join(' AND '):'';
  return db.prepare('SELECT * FROM sourcing_jobs'+where+' ORDER BY created_at DESC LIMIT ?').all(...values,limit).map(row=>view(row)!);
}
export function getPendingSourcingJob(db:DB,clientId?:string,ownerUserId?:string){
  const clauses=["status='QUEUED'"],values:string[]=[];
  if(clientId?.trim()){clauses.push('client_id=?');values.push(clientId.trim())}
  else clauses.push("(client_id IS NULL OR client_id='')");
  if(ownerUserId?.trim()){clauses.push('owner_user_id=?');values.push(ownerUserId.trim())}
  return view(db.prepare('SELECT * FROM sourcing_jobs WHERE '+clauses.join(' AND ')+' ORDER BY created_at ASC LIMIT 1').get(...values));
}

function update(db:DB,id:string,fields:Record<string,any>,message:string){
  const job=getSourcingJob(db,id);if(!job)return null;
  fields.logs_json=JSON.stringify([...job.logs,{at:new Date().toISOString(),message}].slice(-60));
  fields.updated_at=new Date().toISOString();
  db.prepare('UPDATE sourcing_jobs SET '+Object.keys(fields).map(k=>k+'=?').join(',')+' WHERE id=?').run(...Object.values(fields),id);
  return getSourcingJob(db,id);
}

export async function createSourcingJob(db:DB,input:{brief:string;targetCount?:number;maxKeywords?:number;autoEvaluateLimit?:number;autoEvaluateDepth?:'FLASH'|'PRO';customKeywords?:string[];clientId?:string;operatorName?:string;ownerUserId?:string},aiConfigPath=defaultAiConfigPath(),difyConfigPath=defaultDifyConfigPath()){
  const p=await planSourcingKeywords(db,input,aiConfigPath,difyConfigPath);
  if(!p.keywords.length)throw Error('没有可用搜索词，请调整黑名单');
  const id=randomUUID(),at=new Date().toISOString(),clientId=input.clientId?.trim()||null,operatorName=input.operatorName?.trim()||'';
  db.prepare('INSERT INTO sourcing_jobs(id,brief,target_count,auto_evaluate_limit,auto_evaluate_depth,planner_source,planner_rationale,keywords_json,logs_json,created_at,updated_at,client_id,operator_name,owner_user_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,input.brief,input.targetCount??30,input.autoEvaluateLimit??12,input.autoEvaluateDepth??'FLASH',p.plannerSource,p.rationale,JSON.stringify(p.keywords),JSON.stringify([{at,message:'AI 搜索策略已生成：'+p.keywords.map(x=>x.keyword).join('、')}]),at,at,clientId,operatorName,input.ownerUserId??'admin-default');
  return getSourcingJob(db,id)!;
}

export function claimSourcingJob(db:DB,id:string,clientId?:string){
  const job=getSourcingJob(db,id);if(!job)return null;
  const owner=clientId?.trim()||'';
  if(job.clientId&&job.clientId!==owner){const error:any=Error('该找品任务属于其他运营浏览器，无法跨端认领');error.statusCode=409;throw error;}
  if(!['QUEUED','PAUSED_AUTH','FAILED'].includes(job.status))throw Error('任务正在执行或已结束，无法继续认领');
  const now=new Date().toISOString(),logs=JSON.stringify([...job.logs,{at:now,message:'浏览器插件已接单，开始自动找品'}].slice(-60));
  const result=db.prepare("UPDATE sourcing_jobs SET status='COLLECTING',pause_reason=NULL,error=NULL,logs_json=?,updated_at=? WHERE id=? AND status IN ('QUEUED','PAUSED_AUTH','FAILED')").run(logs,now,id);
  if(result.changes!==1)throw Error('任务正在执行或已结束，无法继续认领');
  return getSourcingJob(db,id);
}

export async function ingestSourcingBatch(db:DB,id:string,b:{keywordIndex?:number;keyword?:string;category?:string;items:unknown[]},imageDir=config.imageDir){let j=getSourcingJob(db,id);if(!j||j.status!=='COLLECTING')throw Error('任务不在采集状态');const repo=new SelectionRepo(db),itemIds:string[]=[];let importedCount=0,updatedCount=0,skippedCount=0;for(const raw of b.items){let item;try{const x=raw as any;item=normalizeImportItems([{...x,platform:'taobao',category:!x?.category||x.category==='男装'?b.category||'男装':x.category}])[0]!}catch{skippedCount++;continue}const cached=item.imageUrl?(await cacheRemoteImage(item.imageUrl,imageDir)).filename:null;j=getSourcingJob(db,id)!;if(j.status!=='COLLECTING'||new Set([...j.importedItemIds,...itemIds]).size>=j.targetCount)break;const result=repo.create(item,cached,j.ownerUserId);result.updated?updatedCount++:importedCount++;itemIds.push(result.item!.id)}j=getSourcingJob(db,id)!;const ids=[...new Set([...j.importedItemIds,...itemIds])];return {job:update(db,id,{imported_item_ids_json:JSON.stringify(ids),captured_count:ids.length,...(j.status==='COLLECTING'?{current_keyword_index:Math.max(j.currentKeywordIndex,(b.keywordIndex??0)+1)}:{})},'采集 '+(b.keyword||'商品')+'：新增 '+importedCount+'，更新 '+updatedCount+'，跳过 '+skippedCount),importedCount,updatedCount,skippedCount,itemIds}}
export function pauseSourcingJob(db:DB,id:string,reason:string,keywordIndex?:number){const j=getSourcingJob(db,id);if(!j)return null;if(j.status!=='COLLECTING')throw Error('任务不在采集状态');return update(db,id,{status:'PAUSED_AUTH',pause_reason:reason,...(keywordIndex===undefined?{}:{current_keyword_index:keywordIndex})},'遇到验证或登录拦截，已暂停：'+reason)}
export function cancelSourcingJob(db:DB,id:string){const j=getSourcingJob(db,id);if(!j||['COMPLETED','CANCELLED'].includes(j.status))return j;return update(db,id,{status:'CANCELLED',completed_at:new Date().toISOString()},'任务已取消')}

export async function runJobEvaluation(db:DB,id:string,imageDir=config.imageDir,aiConfigPath=defaultAiConfigPath(),difyConfigPath=defaultDifyConfigPath()){
  const j=getSourcingJob(db,id);if(!j||j.status!=='EVALUATING')return;
  const repo=new SelectionRepo(db),items=()=>j.importedItemIds.map(x=>repo.get(x)).filter(x=>x!==null).filter(x=>x.ownerUserId===j.ownerUserId),recommended=()=>items().filter(x=>['GO','WATCH'].includes(x.recommendationTier)).length;
  const targets=items().filter(x=>!x.l1Result?.hardBlocked).sort((a,b)=>b.totalSales-a.totalSales||Number(!!b.cachedImageFilename)-Number(!!a.cachedImageFilename)).slice(0,j.autoEvaluateLimit);
  let evaluated=j.evaluatedCount,failed=j.evaluationFailedCount;const configured=(await resolveDeepseekRuntimeConfig(aiConfigPath)).configured;
  if(configured)for(const t of targets){if(getSourcingJob(db,id)?.status!=='EVALUATING')return;try{const res=await evaluateItem(db,t.id,j.autoEvaluateDepth,imageDir,aiConfigPath,difyConfigPath);if(['FLASH_DONE','PRO_DONE'].includes(res.item?.aiStatus??''))evaluated++;else failed++}catch{failed++}if(getSourcingJob(db,id)?.status!=='EVALUATING')return;update(db,id,{evaluated_count:evaluated,evaluation_failed_count:failed,recommended_count:recommended()},'AI 初筛进度：'+evaluated+' 成功，'+failed+' 失败')}
  if(getSourcingJob(db,id)?.status!=='EVALUATING')return;
  update(db,id,{status:'COMPLETED',completed_at:new Date().toISOString(),recommended_count:recommended()},!configured||!targets.length?'无需或未配置 AI 初筛，已完成基础规则筛选':'AI 初筛完成：已评估 '+evaluated+' 款，推荐 GO/WATCH 共 '+recommended()+' 款');
}

export async function finishSourcingCollection(db:DB,id:string,o:{imageDir?:string;aiConfigPath?:string;difyConfigPath?:string;awaitEvaluation?:boolean}={}){const j=getSourcingJob(db,id);if(!j)return null;if(['EVALUATING','COMPLETED','CANCELLED'].includes(j.status))return {job:j,evaluating:j.status==='EVALUATING'};update(db,id,{status:'EVALUATING',pause_reason:null},'采集阶段结束，开始筛选并执行 DeepSeek 看图初筛');const task=runJobEvaluation(db,id,o.imageDir,o.aiConfigPath,o.difyConfigPath).catch(()=>{if(getSourcingJob(db,id)?.status==='EVALUATING')update(db,id,{status:'FAILED',error:'初筛执行失败'},'初筛执行失败')});if(o.awaitEvaluation)await task;else void task;return {job:getSourcingJob(db,id)!,evaluating:!o.awaitEvaluation}}
