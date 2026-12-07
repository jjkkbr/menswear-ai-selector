import path from 'node:path';
import {mkdir,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {config} from '../config.js';
import {maskKey} from './ai-config.js';

export interface StoredDifyConfig {enabled?:boolean;apiBaseUrl?:string;datasetId?:string;apiKey?:string;documentId?:string|null;lastSyncAt?:string|null;lastSyncStatus?:'ok'|'error'|null;lastSyncMessage?:string|null;updatedAt?:string}
export type DifyConfigSource='saved'|'env'|'none';
export interface DifyRuntimeConfig {enabled:boolean;configured:boolean;source:DifyConfigSource;apiBaseUrl:string;datasetId:string|null;apiKey:string|null;documentId:string|null;lastSyncAt:string|null;lastSyncStatus:'ok'|'error'|null;lastSyncMessage:string|null;updatedAt?:string}
export interface DifyConfigPublic {enabled:boolean;configured:boolean;source:DifyConfigSource;apiBaseUrl:string;datasetId:string|null;keyHint:string|null;documentId:string|null;lastSyncAt:string|null;lastSyncStatus:'ok'|'error'|null;lastSyncMessage:string|null;updatedAt?:string}

export function defaultDifyConfigPath(dbPath=config.dbPath){return path.join(path.dirname(dbPath),'dify-config.json')}
export function difyConfigPathForAiConfig(aiConfigPath:string){return path.join(path.dirname(aiConfigPath),'dify-config.json')}
export function normalizeDifyApiBase(value:string|undefined|null){const raw=value?.trim();return (raw||process.env.DIFY_API_BASE?.trim()||'http://host.docker.internal:8080/v1').replace(/\/+$/,'')}
export function validDifyApiBase(value:string){try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash}catch{return false}}
function envEnabled(){const value=process.env.DIFY_ENABLED?.trim().toLowerCase();return value==='true'||value==='1'}
async function readStored(file:string):Promise<StoredDifyConfig>{try{const value=JSON.parse(await readFile(file,'utf8'));return value&&typeof value==='object'&&!Array.isArray(value)?value:{}}catch{return {}}}
function clean(value:unknown){return typeof value==='string'&&value.trim()?value.trim():null}

function resolveStored(stored:StoredDifyConfig):DifyRuntimeConfig{
  const storedKey=clean(stored.apiKey),envKey=clean(process.env.DIFY_DATASET_API_KEY),datasetId=clean(stored.datasetId)||clean(process.env.DIFY_DATASET_ID),apiKey=storedKey||envKey,apiBaseUrl=normalizeDifyApiBase(clean(stored.apiBaseUrl));
  return {enabled:typeof stored.enabled==='boolean'?stored.enabled:envEnabled(),configured:Boolean(datasetId&&apiKey&&validDifyApiBase(apiBaseUrl)),source:storedKey?'saved':envKey?'env':'none',apiBaseUrl,datasetId,apiKey,documentId:clean(stored.documentId),lastSyncAt:clean(stored.lastSyncAt),lastSyncStatus:stored.lastSyncStatus==='ok'||stored.lastSyncStatus==='error'?stored.lastSyncStatus:null,lastSyncMessage:clean(stored.lastSyncMessage),updatedAt:clean(stored.updatedAt)??undefined};
}
export async function resolveDifyRuntimeConfig(file=defaultDifyConfigPath()){return resolveStored(await readStored(file))}

function publicConfig({apiKey,...rest}:DifyRuntimeConfig):DifyConfigPublic {
  const redact=(value:string|null)=>apiKey?value?.replaceAll(apiKey,'[已脱敏]')??null:value;
  return {...rest,apiBaseUrl:redact(rest.apiBaseUrl)!,datasetId:redact(rest.datasetId),documentId:redact(rest.documentId),lastSyncMessage:redact(rest.lastSyncMessage),lastSyncAt:redact(rest.lastSyncAt),updatedAt:redact(rest.updatedAt??null)??undefined,keyHint:maskKey(apiKey)};
}
export async function getPublicDifyConfig(file=defaultDifyConfigPath()){return publicConfig(await resolveDifyRuntimeConfig(file))}

type ConfigPatch=Omit<StoredDifyConfig,'updatedAt'|'apiBaseUrl'|'datasetId'|'apiKey'>&{apiBaseUrl?:string|null;datasetId?:string|null;apiKey?:string|null;clearSavedKey?:boolean};
type Destination=Pick<DifyRuntimeConfig,'apiBaseUrl'|'datasetId'|'apiKey'>;
const writes=new Map<string,Promise<unknown>>();
export async function saveDifyConfig(file:string,patch:ConfigPatch,expected?:Destination):Promise<DifyConfigPublic>{
  file=path.resolve(file);
  const write=(writes.get(file)??Promise.resolve()).catch(()=>{}).then(async()=>{
  const current=await readStored(file),previous=resolveStored(current);
  if(expected&&(!previous.enabled||previous.datasetId!==expected.datasetId||previous.apiBaseUrl!==expected.apiBaseUrl||previous.apiKey!==expected.apiKey))return publicConfig(previous);
  if(patch.enabled!==undefined)current.enabled=patch.enabled;
  if(patch.apiBaseUrl!==undefined){const value=clean(patch.apiBaseUrl);if(value)current.apiBaseUrl=normalizeDifyApiBase(value);else delete current.apiBaseUrl}
  if(patch.datasetId!==undefined){const value=clean(patch.datasetId);if(value)current.datasetId=value;else delete current.datasetId}
  if(patch.clearSavedKey){delete current.apiKey}
  else if(typeof patch.apiKey==='string'&&patch.apiKey.trim())current.apiKey=patch.apiKey.trim();
  if(patch.documentId!==undefined)current.documentId=patch.documentId;
  if(patch.lastSyncAt!==undefined)current.lastSyncAt=patch.lastSyncAt;
  if(patch.lastSyncStatus!==undefined)current.lastSyncStatus=patch.lastSyncStatus;
  if(patch.lastSyncMessage!==undefined)current.lastSyncMessage=patch.lastSyncMessage;
  const next=resolveStored(current);
  if(patch.apiBaseUrl!==undefined&&!validDifyApiBase(next.apiBaseUrl))throw Error('请输入不含凭据、查询参数或片段的 HTTP(S) 地址');
  if(next.apiKey&&!clean(patch.apiKey)&&next.apiBaseUrl!==previous.apiBaseUrl)throw Error('更改 Dify API 地址时，请重新填写 Dataset API Key');
  if(patch.clearSavedKey&&next.apiKey&&next.apiBaseUrl!==normalizeDifyApiBase(undefined))throw Error('请先将 Dify API 地址改回环境变量配置，再清除本地 Key');
  if(previous.datasetId!==next.datasetId||previous.apiBaseUrl!==next.apiBaseUrl){current.documentId=null;current.lastSyncAt=null;current.lastSyncStatus=null;current.lastSyncMessage=null}
  current.updatedAt=new Date().toISOString();
  const temp=file+'.'+randomUUID()+'.tmp';
  await mkdir(path.dirname(file),{recursive:true});
  try{await writeFile(temp,JSON.stringify(current,null,2),{encoding:'utf8',mode:0o600});await rename(temp,file)}finally{await rm(temp,{force:true}).catch(()=>{})}
  return publicConfig(resolveStored(current));
  });
  writes.set(file,write);
  try{return await write}finally{if(writes.get(file)===write)writes.delete(file)}
}

export async function testDifyConnection(file=defaultDifyConfigPath(),override?:{enabled?:boolean;apiBaseUrl?:string|null;datasetId?:string|null;apiKey?:string|null}){
  const runtime=await resolveDifyRuntimeConfig(file),apiBaseUrl=override?.apiBaseUrl===undefined?runtime.apiBaseUrl:normalizeDifyApiBase(override.apiBaseUrl),datasetId=override?.datasetId===undefined?runtime.datasetId:clean(override.datasetId);
  const apiKey=clean(override?.apiKey)||(apiBaseUrl===runtime.apiBaseUrl?runtime.apiKey:null);
  if(!datasetId||!apiKey||!validDifyApiBase(apiBaseUrl))return {ok:false,status:null,message:'Dify 配置不完整或地址无效'};
  try{
    const response=await fetch(`${apiBaseUrl}/datasets/${encodeURIComponent(datasetId)}/documents?page=1&limit=1`,{method:'GET',headers:{authorization:'Bearer '+apiKey},signal:AbortSignal.timeout(8000),redirect:'error'});
    if(!response.ok)return {ok:false,status:response.status,message:'Dify 连接失败（HTTP '+response.status+'）'};
    const body=await response.json();
    const documentCount=body?.total??body?.data?.total??(Array.isArray(body?.data)?body.data.length:body?.data?.documents?.length)??body?.documents?.length;
    if(typeof documentCount!=='number')return {ok:false,status:response.status,message:'Dify 文档列表响应无效'};
    return {ok:true,status:response.status,message:'Dify 连接成功',documentCount};
  }catch{return {ok:false,status:null,message:'Dify 连接失败或超时'}}
}
