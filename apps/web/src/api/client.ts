export interface SourcingKeywordPlan {keyword:string;category:string;reason:string;sort:'sale-desc'|'default'}
export type SourcingJobStatus='QUEUED'|'COLLECTING'|'PAUSED_AUTH'|'EVALUATING'|'COMPLETED'|'CANCELLED'|'FAILED';
export interface SourcingJob {id:string;brief:string;platform:string;targetCount:number;autoEvaluateLimit:number;autoEvaluateDepth:'FLASH'|'PRO';status:SourcingJobStatus;plannerSource:string;plannerRationale:string;keywords:SourcingKeywordPlan[];currentKeywordIndex:number;capturedCount:number;importedItemIds:string[];evaluatedCount:number;evaluationFailedCount:number;recommendedCount:number;pauseReason:string|null;error:string|null;logs:{at:string;message:string}[];createdAt:string;updatedAt:string;completedAt:string|null;clientId?:string|null;operatorName?:string}
export interface SourcingJobDetail {job:SourcingJob;items:SelectionItem[]}
import type { AiReport, ItemInput, ItemPatch, SelectionItem as SharedSelectionItem, SelectionRulesConfig } from '@menswear/shared';
export type { AiReport, SelectionRulesConfig };
import type { HutuoConfigPublic, HutuoPoolProductDetail, HutuoPoolProductSummary, HutuoTestResult, HutuoUserBindingPublic, PddDraftAssetMeta, PddDraftAssetRole, PddDraftColor, PddDraftRecord } from '@menswear/shared';
export type { HutuoConfigPublic, HutuoPoolProductDetail, HutuoPoolProductSummary, HutuoTestResult, HutuoUserBindingPublic } from '@menswear/shared';
export type { PddDraftAssetMeta, PddDraftAssetRole, PddDraftColor, PddDraftRecord, PddDraftStatus } from '@menswear/shared';

export interface PddDraftPayload {
  itemId: string;
  title: string;
  productCode?: string;
  groupPriceYuan: number;
  singlePriceYuan?: number;
  marketPriceYuan?: number;
  stock?: number;
  colors?: PddDraftColor[];
  sizes?: string[];
  attributes?: Record<string, string>;
  autoSaveDraft?: boolean;
}
export type PddDraftAssetPayload = Pick<PddDraftAssetMeta, 'role' | 'filename' | 'mimeType'>
  & Partial<Pick<PddDraftAssetMeta, 'label' | 'sortOrder'>> & { base64: string };
export type UserRole = 'ADMIN' | 'OPERATOR';
export interface AuthUser { id:string; username:string; displayName:string; role:UserRole; disabled:boolean; createdAt:string; updatedAt:string; itemCount?:number }
export interface SelectionItem extends SharedSelectionItem { ownerUserId?:string; ownerName?:string; teamApprovedConflict?:{count:number;operators:string[]}|null }
export interface AiConfigPublic { configured:boolean; source:'runtime_key'|'runtime_file'|'env_key'|'env_file'|'none'; keyHint:string|null; apiKeyFile:string|null; flashModel:string; proModel:string; updatedAt?:string }
export interface AiConfigTestResult { ok:boolean; status:number|null; message:string; availableModels?:string[]; testedSource:string; keyHint:string|null }
export interface Health { ok:boolean; db?:string; aiConfigured:boolean; deepseekConfigured?:boolean; difyConfigured?:boolean; difyEnabled?:boolean; hutuoConfigured?:boolean; hutuoEnabled?:boolean; extensionVersion?:string; flashModel:string; proModel:string; models?:{flash:string;pro:string}; stats:{total:number}; aiSource?:AiConfigPublic['source']; keyHint?:string|null }
export interface ExtensionMeta { available:boolean; version:string; fileName:string; downloadUrl:string }
export interface DifyConfigPublic {enabled:boolean;configured:boolean;source:'saved'|'env'|'none';apiBaseUrl:string;datasetId:string|null;keyHint:string|null;documentId:string|null;lastSyncAt:string|null;lastSyncStatus:'ok'|'error'|null;lastSyncMessage:string|null;updatedAt?:string}
export interface DifyTestResult {ok:boolean;status:number|null;message:string;documentCount?:number}
export interface DifySyncResult {ok:boolean;syncedCount:number;failedCount:number;message:string}
export interface HutuoConfigPayload {enabled?:boolean;apiBaseUrl?:string|null;tenantId?:string|null;clientId?:string|null;clientSecret?:string|null;username?:string|null;password?:string|null;defaultCompany?:string|null;defaultStoreHouse?:string|null;defaultPallet?:string|null;defaultIndustry?:string|null;clearSavedCredentials?:boolean}
export interface HutuoDictionaryEntry {dictType?:string;type?:string;value?:string|number;label?:string;name?:string;[key:string]:unknown}
export interface HutuoMetadata {dictionaries:Record<string,HutuoDictionaryEntry[]>;categories:Array<{id?:string|number;name?:string;categoryName?:string;categoryAb?:string;categoryCode?:string;[key:string]:unknown}>;defaults:{company:string;storeHouse:string;pallet:string;industry:string}}
export interface HutuoSupplier {id?:string|number;name?:string;supplierName?:string;supplierAb?:string;supplierAbbr?:string;[key:string]:unknown}
export interface HutuoColor {colorName:string;colorId?:string|number;colorNo?:string;[key:string]:unknown}
export interface HutuoCategoryControls {category?:Record<string,unknown>;categoryGroups:Array<Record<string,unknown>>;dynamicControls:Array<{field:string;type:string;required:boolean;option:unknown;area:string|null;[key:string]:unknown}>}
export interface HutuoCrawlerDetail {externalId:string;status:'READY'|'PROCESSING'|'FAILED'|'NOT_FOUND';title?:string;parsedProductData?:Record<string,unknown>|null;originalImages:string[];[key:string]:unknown}
export interface HutuoPoolSearchQuery {productNo?:string;productName?:string;articleNo?:string;categoryName?:string;supplier?:string;productState?:'all'|'normal'|'approve'|'history';pageNo?:number;pageSize?:number}
export interface ItemDetail { item: SelectionItem; snapshots: Array<{id:string;sourcePriceYuan:number|null;sevenDaySales:number;thirtyDaySales:number;totalSales:number;reviewCount:number;capturedAt:string}>; sources: Array<{id:string;platform:string;url:string;title:string;priceYuan:number|null;shopName:string;note:string;createdAt:string}>; decisions: Array<{id:string;action:string;reasonTags:string[];note:string;createdAt:string}> }
export interface ItemList { items: SelectionItem[]; total:number; page:number; pageSize:number; summaryCounts:Record<string,number> }
export interface Shop { id:string; platform:'taobao'|'pdd'|'douyin'; shopName:string; shopUrl:string; styleTags:string[]; enabled:boolean; notes:string }
export interface DecisionMemory { approvedCount:number; rejectedCount:number; topApprovedTags:string[]; topRejectedTags:string[]; recentDecisions:Array<{action:string;reason_tags_json:string;note:string;created_at:string}> }
export interface ItemQuery {platform?:string;status?:string;tier?:string;q?:string;sort?:string;page?:number;pageSize?:number;ownerUserId?:string}
export const authTokenStorageKey='mw_auth_token';
export function getAuthToken(){try{return localStorage.getItem(authTokenStorageKey)}catch{return null}}
export function setAuthToken(token:string|null){try{if(token)localStorage.setItem(authTokenStorageKey,token);else localStorage.removeItem(authTokenStorageKey)}catch{}}
const unauthorizedListeners=new Set<()=>void>();
export function onUnauthorized(listener:()=>void){unauthorizedListeners.add(listener);return()=>unauthorizedListeners.delete(listener)}
export function setUnauthorizedHandler(listener:(()=>void)|null){unauthorizedListeners.clear();if(listener)unauthorizedListeners.add(listener)}
const queryString=(params:object)=>{const search=new URLSearchParams();for(const [key,value] of Object.entries(params))if(value!==undefined&&value!==null&&value!=='')search.set(key,String(value));return search.toString()};
async function request<T>(path:string,init?:RequestInit):Promise<T>{let res:Response;const headers=new Headers(init?.headers);if(init?.body&&!headers.has('content-type'))headers.set('content-type','application/json');const token=getAuthToken();if(token)headers.set('Authorization','Bearer '+token);try{res=await fetch(path,{...init,credentials:'same-origin',headers})}catch(e){throw new Error(`无法连接选品服务：${e instanceof Error?e.message:'网络错误'}`)}if(res.status===401&&!path.startsWith('/api/auth/login')){setAuthToken(null);for(const listener of unauthorizedListeners)listener()}if(!res.ok){let detail=`HTTP ${res.status}`;try{const body=await res.json() as {error?:string};detail=body.error||detail}catch{}throw new Error(`请求失败：${detail}`)}if(res.status===204)return undefined as T;return res.json() as Promise<T>}
const json=(body:unknown):RequestInit=>({method:'POST',body:JSON.stringify(body)});
export const operatorNameStorageKey='menswear_operator_name';
export function getOperatorName(){try{return localStorage.getItem(operatorNameStorageKey)?.trim().slice(0,50)||''}catch{return ''}}
type DecisionPayload={action:'APPROVED'|'WATCHLIST'|'REJECTED';reasonTags:string[];note?:string;operatorName?:string};
const withOperator=(body:DecisionPayload)=>({...body,operatorName:body.operatorName??(getOperatorName()||undefined)});
export const exportItemsUrl=(params:ItemQuery & {format:'csv'|'json'})=>`/api/items/export?${queryString(params)}`;
export const extensionDownloadUrl=(origin?:string)=>`/api/extension/download${origin?`?origin=${encodeURIComponent(origin)}`:''}`;
export const api={
 generatePddDraftCopy:(itemId:string)=>request<{title:string;attributes:Record<string,string>;source:'deepseek'|'fallback'}>(
   '/api/items/'+encodeURIComponent(itemId)+'/pdd-draft-copy',json({})),
 pddDraft:(id:string)=>request<PddDraftRecord>('/api/pdd-drafts/'+encodeURIComponent(id)),
 createPddDraft:(payload:PddDraftPayload)=>request<PddDraftRecord>('/api/pdd-drafts',json(payload)),
 uploadPddDraftAsset:(draftId:string,payload:PddDraftAssetPayload)=>request<PddDraftAssetMeta>(
   '/api/pdd-drafts/'+encodeURIComponent(draftId)+'/assets',json(payload)),
 completePddDraft:(draftId:string,payload:{status:'FAILED'|'CANCELLED';error?:string})=>request<PddDraftRecord>(
   '/api/pdd-drafts/'+encodeURIComponent(draftId)+'/complete',json(payload)),
 login:(username:string,password:string)=>request<{token:string;user:AuthUser}>('/api/auth/login',json({username,password})),
 logout:()=>request<{ok:boolean}>('/api/auth/logout',json({})),
 me:()=>request<{user:AuthUser}>('/api/auth/me'),
 changePassword:(oldPassword:string,newPassword:string)=>request<{ok:boolean}>('/api/auth/change-password',json({oldPassword,newPassword})),
 users:()=>request<{users:AuthUser[]}>('/api/users'),
 createUser:(body:{username:string;displayName:string;password:string;role:UserRole})=>request<{user:AuthUser}>('/api/users',json(body)),
 updateUser:(id:string,body:{displayName?:string;role?:UserRole;disabled?:boolean;resetPassword?:string})=>request<{user:AuthUser}>('/api/users/'+encodeURIComponent(id),{method:'PATCH',body:JSON.stringify(body)}),
 sourcingJobs:(params:{clientId?:string;mineOnly?:boolean}={})=>request<{jobs:SourcingJob[]}>('/api/sourcing-jobs?'+queryString(params)), sourcingJob:(id:string)=>request<SourcingJobDetail>('/api/sourcing-jobs/'+encodeURIComponent(id)), createSourcingJob:(payload:{brief:string;targetCount?:number;maxKeywords?:number;autoEvaluateLimit?:number;autoEvaluateDepth?:'FLASH'|'PRO';customKeywords?:string[];clientId?:string;operatorName?:string})=>request<{job:SourcingJob}>('/api/sourcing-jobs',json(payload)), cancelSourcingJob:(id:string)=>request<{job:SourcingJob}>('/api/sourcing-jobs/'+encodeURIComponent(id)+'/cancel',json({})), finishSourcingCollection:(id:string)=>request<{job:SourcingJob;evaluating:boolean}>('/api/sourcing-jobs/'+encodeURIComponent(id)+'/finish-collection',json({})),

 health:()=>request<Health>('/api/health'),
 extensionMeta:()=>request<ExtensionMeta>('/api/extension/meta'),
 aiConfig:()=>request<AiConfigPublic>('/api/ai-config'),
 saveAiConfig:(payload:{apiKey?:string|null;apiKeyFile?:string|null;flashModel?:string|null;proModel?:string|null;clearSavedKey?:boolean})=>request<AiConfigPublic>('/api/ai-config',{method:'PUT',body:JSON.stringify(payload)}),
 testAiConfig:(payload?:{apiKey?:string|null;apiKeyFile?:string|null;flashModel?:string|null;proModel?:string|null})=>request<AiConfigTestResult>('/api/ai-config/test',{method:'POST',body:JSON.stringify(payload??{})}),
 difyConfig:()=>request<DifyConfigPublic>('/api/dify-config'),
 saveDifyConfig:(payload:{enabled?:boolean;apiBaseUrl?:string|null;datasetId?:string|null;apiKey?:string|null;clearSavedKey?:boolean})=>request<DifyConfigPublic>('/api/dify-config',{method:'PUT',body:JSON.stringify(payload)}),
 testDifyConfig:(payload?:{enabled?:boolean;apiBaseUrl?:string|null;datasetId?:string|null;apiKey?:string|null})=>request<DifyTestResult>('/api/dify-config/test',json(payload??{})),
 syncDifyHistory:()=>request<DifySyncResult>('/api/dify-config/sync-history',json({})),
 items:(params:ItemQuery={})=>request<ItemList>(`/api/items?${queryString(params)}`),
 createItem:(body:ItemInput)=>request<SelectionItem>('/api/items',json(body)),
 importItems:(body:{format:'csv'|'json';csvText?:string;items?:Partial<ItemInput>[]})=>request<{importedCount:number;updatedCount:number;failedRows:Array<{row:number;error:string}>;itemIds:string[]}>('/api/items/import',json(body)),
 detail:(id:string)=>request<ItemDetail>(`/api/items/${encodeURIComponent(id)}`),
 patchItem:(id:string,body:ItemPatch)=>request<SelectionItem>(`/api/items/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify(body),headers:{'content-type':'application/json'}}),
 deleteItem:(id:string)=>request<void>(`/api/items/${encodeURIComponent(id)}`,{method:'DELETE'}),
 batchEvaluate:(itemIds:string[],depth:'FLASH'|'PRO'='FLASH')=>request<{succeeded:number;failed:number;results:Array<{id:string;ok:boolean;tier?:string;score?:number;error?:string}>}>('/api/items/batch/evaluate',json({itemIds,depth})),
 batchDecide:(itemIds:string[],body:DecisionPayload)=>request<{updatedCount:number;missingIds:string[]}>('/api/items/batch/decision',json({itemIds,...withOperator(body)})),
 evaluate:(id:string,depth:'FLASH'|'PRO')=>request<{item:SelectionItem;report:AiReport|null}>(`/api/items/${encodeURIComponent(id)}/evaluate`,json({depth})),
 decide:(id:string,body:DecisionPayload)=>request<SelectionItem>(`/api/items/${encodeURIComponent(id)}/decision`,json(withOperator(body))),
 addSource:(id:string,body:{platform:'taobao'|'pdd'|'douyin'|'1688';url:string;title?:string;priceYuan?:number|null;shopName?:string;note?:string})=>request<ItemDetail['sources'][number]>(`/api/items/${encodeURIComponent(id)}/sources`,json(body)),
 deleteSource:(id:string,sourceId:string)=>request<void>(`/api/items/${encodeURIComponent(id)}/sources/${encodeURIComponent(sourceId)}`,{method:'DELETE'}),
 memory:(ownerUserId?:string)=>request<DecisionMemory>('/api/decisions/memory?'+queryString({ownerUserId})),
 shops:()=>request<Shop[]>('/api/shops'),createShop:(body:Omit<Shop,'id'>)=>request<Shop>('/api/shops',json(body)),patchShop:(id:string,body:Partial<Shop>)=>request<Shop>(`/api/shops/${encodeURIComponent(id)}`,{method:'PATCH',body:JSON.stringify(body),headers:{'content-type':'application/json'}}),deleteShop:(id:string)=>request<void>(`/api/shops/${encodeURIComponent(id)}`,{method:'DELETE'}),
 hutuoConfig:()=>request<HutuoConfigPublic>('/api/hutuo-config'),
 saveHutuoConfig:(payload:HutuoConfigPayload)=>request<HutuoConfigPublic>('/api/hutuo-config',{method:'PUT',body:JSON.stringify(payload)}),
 testHutuoConfig:(payload?:HutuoConfigPayload)=>request<HutuoTestResult>('/api/hutuo-config/test',json(payload??{})),
 myHutuoAccount:()=>request<HutuoUserBindingPublic>('/api/hutuo/my-account'),
 saveMyHutuoAccount:(payload:{username:string;password?:string;testFirst?:boolean})=>request<{binding:HutuoUserBindingPublic;testResult:HutuoTestResult|null}>('/api/hutuo/my-account',{method:'PUT',body:JSON.stringify(payload)}),
 deleteMyHutuoAccount:()=>request<{binding:HutuoUserBindingPublic}>('/api/hutuo/my-account',{method:'DELETE'}),
 hutuoMetadata:()=>request<HutuoMetadata>('/api/hutuo/metadata'),
 hutuoSuppliers:(name:string)=>request<HutuoSupplier[]>('/api/hutuo/suppliers?'+queryString({name})),
 hutuoColors:(colorName:string)=>request<HutuoColor[]>('/api/hutuo/colors?'+queryString({colorName})),
 hutuoCategoryControls:(categoryTypeName:string)=>request<HutuoCategoryControls>('/api/hutuo/category-controls?'+queryString({categoryTypeName})),
 submitHutuoCrawler:(payload:{url:string;articleNo?:string;supplierName?:string;itemId?:string})=>request<{externalId:string}>('/api/hutuo/crawler/submit',json(payload)),
 getHutuoCrawlerDetail:(externalId:string)=>request<HutuoCrawlerDetail>('/api/hutuo/crawler/'+encodeURIComponent(externalId)),
 createHutuoDraft:(payload:Record<string,unknown>)=>request<{target?:'draft'|'pool';draftId:string|null;productId?:string|null;productNo?:string|null;itemId?:string;hutuoPushedAt?:string}>('/api/hutuo/drafts',json(payload)),
 searchHutuoPoolProducts:(query:HutuoPoolSearchQuery)=>request<{list:HutuoPoolProductSummary[];total:number}>('/api/hutuo/pool-products/search',json(query)),
 getHutuoPoolProductDetail:(id:string)=>request<HutuoPoolProductDetail>('/api/hutuo/pool-products/'+encodeURIComponent(id)),
 stagePddDraftAssetsFromUrls:(draftId:string,items:Array<{role:PddDraftAssetRole;label?:string;url:string;filename?:string;sortOrder?:number}>)=>request<{uploadedCount:number;assets:PddDraftAssetMeta[];failed:Array<{url:string;error:string}>}>(`/api/pdd-drafts/${encodeURIComponent(draftId)}/assets-from-urls`,json({items})),
 rules:()=>request<SelectionRulesConfig>('/api/rules'),saveRules:(body:SelectionRulesConfig)=>request<SelectionRulesConfig>('/api/rules',{method:'PUT',body:JSON.stringify(body),headers:{'content-type':'application/json'}}),
};


