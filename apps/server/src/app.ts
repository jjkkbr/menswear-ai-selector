import path from 'node:path';
import * as pddDraft from './services/pdd-draft-service.js';
import * as sourcing from './services/sourcing-service.js';
import Fastify, { type FastifyRequest, type FastifyReply } from 'fastify';
import cors from '@fastify/cors';
import { randomUUID } from 'node:crypto';
import { changePassword, createUser, ensureDefaultAdmin, getSessionUser, listUsers, loginUser, logoutSession, updateUser, type PublicUser } from './services/auth-service.js';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { itemCreateSchema, itemPatchSchema, listQuerySchema, rulesSchema, shopSchema, sourceSchema } from '@menswear/shared';
import { openDatabase, getRules, setRules, type DB } from './db/sqlite.js';
import { config } from './config.js';
import { SelectionRepo } from './repositories/selection-repo.js';
import { cacheRemoteImage, cachedImagePath } from './services/image-cache.js';
import { evaluateItem } from './services/evaluator.js';
import { exportCsv, normalizeImportItems, parseCsv } from './services/importer.js';
import { defaultAiConfigPath, getPublicAiConfig, saveAiConfig, testDeepseekConnection } from './services/ai-config.js';
import { defaultDifyConfigPath, difyConfigPathForAiConfig, getPublicDifyConfig, saveDifyConfig, testDifyConnection } from './services/dify-config.js';
import { defaultHutuoConfigPath, getPublicHutuoConfig, hutuoConfigPathForAiConfig, resolveHutuoRuntimeConfig, saveHutuoConfig } from './services/hutuo-config.js';
import * as hutuo from './services/hutuo-client.js';
import { deleteUserHutuoBinding, getUserHutuoBindingPublic, HutuoBindingError, resolveEffectiveHutuoRuntimeConfig, resolveEffectiveHutuoTarget, saveUserHutuoBinding } from './services/hutuo-user-binding.js';
import { syncDecisionsToDify, syncDecisionToDify, type DecisionSyncEntry } from './services/dify-client.js';
import { buildExtensionZip, getExtensionMeta, normalizeExtensionOrigin } from './services/extension-packager.js';

declare module 'fastify' {
  interface FastifyRequest {
    user: PublicUser | null;
    sessionToken: string | null;
    hutuoTarget: Exclude<hutuo.HutuoTarget, string> | null;
  }
}

const publicRoutes = new Set([
  'GET /api/health', 'GET /api/extension/meta', 'GET /api/extension/download',
  'GET /api/images/:filename', 'POST /api/auth/login',
]);
const sessionCookie = (token:string, maxAge:number) =>
  'mw_session='+token+'; Path=/; SameSite=Lax; HttpOnly; Max-Age='+maxAge;
const tokenFrom = ({headers}:FastifyRequest) => {
  const bearer = headers.authorization?.match(/^Bearer\s+([^\s]+)$/i)?.[1];
  if (bearer) return bearer;
  return headers.cookie?.split(';').map(part=>part.trim()).find(part=>part.startsWith('mw_session='))?.slice('mw_session='.length) ?? null;
};
const canAccess = (user:PublicUser, ownerUserId:string) => user.role === 'ADMIN' || user.id === ownerUserId;
const itemViewForUser = (user:PublicUser,item:any) => user.role==='ADMIN'||!item?.teamApprovedConflict
  ? item
  : {...item,teamApprovedConflict:{count:item.teamApprovedConflict.count,operators:[]}};
const ownerFilter = (user:PublicUser, requested:unknown) => user.role === 'ADMIN'
  ? (typeof requested === 'string' ? requested.trim() || undefined : undefined) : user.id;
const itemAccessError = {error:'无权查看或操作其他运营的商品'};
const itemsQuery = listQuerySchema.extend({ownerUserId:z.string().trim().max(100).optional()});

const shopView = (r: any) => ({ id: r.id, platform: r.platform, shopName: r.shop_name, shopUrl: r.shop_url, styleTags: JSON.parse(r.style_tags_json), enabled: Boolean(r.enabled), notes: r.notes, lastPatrolledAt: r.last_patrolled_at, createdAt: r.created_at, updatedAt: r.updated_at });
const sourceView = (r: any) => ({ id: r.id, itemId: r.item_id, platform: r.platform, url: r.url, title: r.title, priceYuan: r.price_yuan, shopName: r.shop_name, note: r.note, createdAt: r.created_at });
const decisionWithOperatorSchema=z.object({action:z.enum(['APPROVED','WATCHLIST','REJECTED']),reasonTags:z.array(z.string().trim().min(1).max(100)).max(30),note:z.string().max(10000).default(''),operatorName:z.string().trim().max(50).optional()}).strict().refine(v=>v.action!=='REJECTED'||v.reasonTags.length>0,'拒绝时至少选择一个原因');
const sortItems = (items: any[], sort: string) => items.sort(({ overallScore: a, totalSales: c, pricing: d, discoveredAt: f }, { overallScore: b, totalSales: e, pricing: g, discoveredAt: h }: any) => sort === 'score' ? b-a : sort === 'sales' ? e-c : sort === 'roi' ? (d.breakEvenRoi ?? Infinity)-(g.breakEvenRoi ?? Infinity) : h.localeCompare(f));
function matches(i: any, q: any) { return (!q.platform || i.platform === q.platform) && (!q.status || i.status === q.status) && (!q.tier || i.recommendationTier === q.tier) && (!q.q || [i.title, i.shopName, i.category].join(' ').toLowerCase().includes(q.q.toLowerCase())); }
export function buildApp(options: { db?: DB; imageDir?: string; draftAssetsDir?: string; aiConfigPath?: string; difyConfigPath?: string; hutuoConfigPath?: string; extensionDir?: string; requireAuth?: boolean } = {}) {
 const db=options.db??openDatabase(), imageDir=options.imageDir??config.imageDir, aiConfigPath=options.aiConfigPath??defaultAiConfigPath(), difyConfigPath=options.difyConfigPath??(options.aiConfigPath?difyConfigPathForAiConfig(aiConfigPath):defaultDifyConfigPath(config.dbPath)), repo=new SelectionRepo(db), requireAuth=options.requireAuth??true, app=Fastify({logger:false,bodyLimit:20*1024*1024});
 const hutuoConfigPath=options.hutuoConfigPath??(options.aiConfigPath?hutuoConfigPathForAiConfig(aiConfigPath):defaultHutuoConfigPath(config.dbPath));
 const draftAssetsDir = options.draftAssetsDir ?? path.join(path.dirname(imageDir), 'draft-assets');
 app.decorateRequest('user',null);
 app.decorateRequest('sessionToken',null);
 app.addHook('onRequest',async(req,reply)=>{
   if(req.method==='OPTIONS')return;
   const route=req.routeOptions.url ?? '';
   const isPublic=publicRoutes.has(req.method+' '+route);
   const isHealth=route==='/api/health'&&req.method==='GET';
   if(isPublic&&!isHealth)return;
   reply.header('cache-control','no-store');
   req.sessionToken=tokenFrom(req);
   req.user=getSessionUser(db,req.sessionToken)??(!requireAuth?ensureDefaultAdmin(db):null);
   if(!req.user&&!isPublic)return reply.code(401).send({error:'请先登录工作台账号'});
   if(req.user?.role!=='ADMIN'){
     if(route==='/api/users'||route.startsWith('/api/users/'))return reply.code(403).send({error:'仅管理员可执行此操作'});
     if((route==='/api/rules'&&req.method==='PUT')||/^\/api\/(ai|dify|hutuo)-config(?:\/|$)/.test(route)){
       return reply.code(403).send({error:'仅管理员可修改系统规则与 AI 配置'});
     }
   }
 });
 const itemAccess=(req:FastifyRequest,reply:FastifyReply,id:string)=>{
   const item=repo.get(id);
   if(!item){reply.code(404).send({error:'Not found'});return null}
   if(!canAccess(req.user!,item.ownerUserId)){reply.code(403).send(itemAccessError);return null}
   return item;
 };
 const draftAccess = (req: FastifyRequest, reply: FastifyReply, draftId: string) => {
   const owner = pddDraft.getPddDraftOwner(db, draftId);
   if (!owner) { reply.code(404).send({ error: '拼多多草稿不存在' }); return false; }
   if (!canAccess(req.user!, owner)) { reply.code(403).send({ error: '无权查看或操作其他运营的拼多多草稿' }); return false; }
   return true;
 };
 const withDraftSafety = <T extends object>(draft: T) => ({ ...draft, safetyNotice: pddDraft.PDD_DRAFT_SAFETY_NOTICE });
 const jobAccess=(req:FastifyRequest,reply:FastifyReply,id:string)=>{
   const job=sourcing.getSourcingJob(db,id);
   if(!job){reply.code(404).send({error:'任务不存在'});return null}
   if(!canAccess(req.user!,job.ownerUserId)){reply.code(403).send({error:'无权查看或操作其他运营的找品任务'});return null}
   return job;
 };
 app.register(cors,{credentials:true,origin:(origin,cb)=>{if(!origin)return cb(null,true);const allowed=new Set([config.corsOrigin,'http://127.0.0.1:5173','http://localhost:5173']);if(allowed.has(origin)||/^(chrome|edge)-extension:\/\//.test(origin))return cb(null,true);return cb(null,false);}});
 const err=(reply:any,e:any)=>reply.code(Number((e as any)?.statusCode)||400).send({error:e instanceof z.ZodError?e.issues.map(x=>x.message).join('; '):e instanceof Error?e.message:'Invalid request'});
 app.post('/api/pdd-drafts', async (req, reply) => {
   try {
     const { itemId } = z.object({ itemId: z.string().min(1).max(100) }).parse(req.body);
     const item = itemAccess(req, reply, itemId);
     if (!item) return reply;
     const draft = pddDraft.createPddDraft(db, item, item.ownerUserId, req.body, draftAssetsDir);
     return reply.code(201).send(withDraftSafety(draft));
   } catch (error) { return err(reply, error); }
 });
 app.get<{ Params: { id: string } }>('/api/pdd-drafts/:id', async (req, reply) => {
   if (!draftAccess(req, reply, req.params.id)) return reply;
   return withDraftSafety(pddDraft.getPddDraftDetail(db, req.params.id));
 });
 app.post<{ Params: { id: string } }>('/api/pdd-drafts/:id/assets', async (req, reply) => {
   if (!draftAccess(req, reply, req.params.id)) return reply;
   try {
     return reply.code(201).send(pddDraft.addPddDraftAsset(db, req.params.id, req.body, draftAssetsDir));
   } catch (error) { return err(reply, error); }
 });
 app.get<{ Params: { id: string; assetId: string } }>('/api/pdd-drafts/:id/assets/:assetId', async (req, reply) => {
   const { id, assetId } = req.params;
   if (!draftAccess(req, reply, id)) return reply;
   try {
     const asset = pddDraft.getPddDraftAssetFile(db, id, assetId, draftAssetsDir);
     return reply.header('x-content-type-options', 'nosniff').type(asset.mimeType).send(createReadStream(asset.filePath));
   } catch (error) { return err(reply, error); }
 });
 app.post<{ Params: { id: string } }>('/api/pdd-drafts/:id/complete', async (req, reply) => {
   if (!draftAccess(req, reply, req.params.id)) return reply;
   try {
     return withDraftSafety(await pddDraft.completePddDraft(db, req.params.id, req.body, draftAssetsDir));
   } catch (error) { return err(reply, error); }
 });
 app.post('/api/pdd-drafts/:id/assets-from-urls', async (req: any, reply) => {
   if (!draftAccess(req, reply, req.params.id)) return reply;
   try {
     const body = z.object({ items: z.array(z.object({ role: z.enum(['carousel', 'whiteBg', 'longImg', 'detail', 'sku', 'packLabel']), label: z.string().trim().max(100).optional(), url: z.string().trim().min(1).max(4096), filename: z.string().trim().max(255).optional(), sortOrder: z.number().int().min(0).max(99999).optional() }).strict()).max(80) }).strict().parse(req.body);
     return pddDraft.stagePddDraftAssetsFromUrls(db, req.params.id, body.items, draftAssetsDir);
   } catch (error) { return err(reply, error); }
 });
 app.post<{ Params: { id: string } }>('/api/items/:id/pdd-draft-copy', async (req, reply) => {
   const item = itemAccess(req, reply, req.params.id);
   if (!item) return reply;
   return pddDraft.generatePddDraftCopy(db, item, aiConfigPath);
 });
 app.post('/api/auth/login',async(req:any,reply)=>{try{const input=z.object({username:z.string().min(1),password:z.string().min(1)}).parse(req.body),result=loginUser(db,input.username,input.password);reply.header('cache-control','no-store').header('set-cookie',sessionCookie(result.token,2592000));return result}catch(e){return err(reply,e)}});
 app.post('/api/auth/logout',async(req:any,reply)=>{logoutSession(db,req.sessionToken);reply.header('set-cookie',sessionCookie('',0));return {ok:true}});
 app.get('/api/auth/me',async(req:any)=>({user:req.user}));
 app.post('/api/auth/change-password',async(req:any,reply)=>{try{const body=z.object({oldPassword:z.string(),newPassword:z.string()}).parse(req.body);changePassword(db,req.user!.id,body.oldPassword,body.newPassword);reply.header('set-cookie',sessionCookie('',0));return {ok:true}}catch(e){return err(reply,e)}});
 app.get('/api/users',async()=>({users:listUsers(db)}));
 app.post('/api/users',async(req:any,reply)=>{try{const body=z.object({username:z.string(),displayName:z.string(),password:z.string(),role:z.enum(['ADMIN','OPERATOR']).optional()}).strict().parse(req.body);return reply.code(201).send({user:createUser(db,body)})}catch(e){return err(reply,e)}});
 app.patch('/api/users/:id',async(req:any,reply)=>{try{const body=z.object({displayName:z.string().optional(),role:z.enum(['ADMIN','OPERATOR']).optional(),disabled:z.boolean().optional(),resetPassword:z.string().optional()}).strict().parse(req.body);return {user:updateUser(db,req.params.id,body)}}catch(e){return err(reply,e)}});
app.get('/api/sourcing-jobs',async(req:any)=>{const user=req.user!,clientId=typeof req.query?.clientId==='string'?req.query.clientId:undefined,mineOnly=req.query?.mineOnly==='1'||req.query?.mineOnly==='true',owner=ownerFilter(user,req.query?.ownerUserId);return {jobs:sourcing.listSourcingJobs(db,20,mineOnly&&clientId?.trim()?clientId:undefined,owner)}}); app.get('/api/sourcing-jobs/pending',async(req:any)=>{const user=req.user!,clientId=typeof req.query?.clientId==='string'?req.query.clientId:undefined,owner=ownerFilter(user,req.query?.ownerUserId);return {job:sourcing.getPendingSourcingJob(db,clientId,owner)}});
app.get('/api/sourcing-jobs/:id',async(req:any,reply)=>{const job=jobAccess(req,reply,req.params.id);if(!job)return reply;return {job,items:job.importedItemIds.map(id=>repo.get(id)).filter(x=>x!==null).filter(x=>x.ownerUserId===job.ownerUserId).map(item=>itemViewForUser(req.user!,item)).sort((a,b)=>b.overallScore-a.overallScore||b.totalSales-a.totalSales)}});
app.post('/api/sourcing-jobs',async(req:any,reply)=>{try{const b=z.object({brief:z.string().trim().min(2).max(500),targetCount:z.number().int().min(5).max(80).optional(),maxKeywords:z.number().int().min(1).max(6).optional(),autoEvaluateLimit:z.number().int().min(0).max(30).optional(),autoEvaluateDepth:z.enum(['FLASH','PRO']).optional(),customKeywords:z.array(z.string().max(150)).max(30).optional(),clientId:z.string().trim().max(100).optional(),operatorName:z.string().trim().max(50).optional()}).parse(req.body),user=req.user!;return reply.code(201).send({job:await sourcing.createSourcingJob(db,{...b,ownerUserId:user.id,operatorName:b.operatorName??user.displayName},aiConfigPath,difyConfigPath)})}catch(e){return err(reply,e)}});
for(const action of ['claim','batch','pause','finish-collection','cancel'])app.post('/api/sourcing-jobs/:id/'+action,async(req:any,reply)=>{try{const id=req.params.id;if(!jobAccess(req,reply,id))return reply;switch(action){case 'claim':{const b=z.object({clientId:z.string().trim().max(100).optional()}).parse(req.body??{});return {job:sourcing.claimSourcingJob(db,id,b.clientId)}}case 'cancel':return {job:sourcing.cancelSourcingJob(db,id)};case 'batch':return await sourcing.ingestSourcingBatch(db,id,z.object({keywordIndex:z.number().int().min(0).optional(),keyword:z.string().max(150).optional(),category:z.string().max(100).optional(),items:z.array(z.unknown()).max(100)}).parse(req.body),imageDir);case 'pause':{const b=z.object({reason:z.string().min(1).max(500),keywordIndex:z.number().int().min(0).optional()}).parse(req.body);return {job:sourcing.pauseSourcingJob(db,id,b.reason,b.keywordIndex)}}default:{const b=z.object({awaitEvaluation:z.boolean().optional()}).parse(req.body??{});return await sourcing.finishSourcingCollection(db,id,{...b,imageDir,aiConfigPath,difyConfigPath})}}}catch(e:any){if(action==='claim'&&e?.statusCode===409)return reply.code(409).send({error:e.message});return err(reply,e)}});
 app.get('/api/health',async(req)=>{const [ai,dify,hutuoConfig,extension]=await Promise.all([getPublicAiConfig(aiConfigPath),getPublicDifyConfig(difyConfigPath),req.user?resolveEffectiveHutuoRuntimeConfig(db,req.user.id,hutuoConfigPath):resolveHutuoRuntimeConfig(hutuoConfigPath),getExtensionMeta(options.extensionDir)]);return {ok:true,db:'sqlite',aiConfigured:ai.configured,deepseekConfigured:ai.configured,models:{flash:ai.flashModel,pro:ai.proModel},flashModel:ai.flashModel,proModel:ai.proModel,...(req.user?.role==='ADMIN'?{aiSource:ai.source,keyHint:ai.keyHint}:{}),difyConfigured:dify.configured,difyEnabled:dify.enabled,hutuoConfigured:hutuoConfig.configured,hutuoEnabled:hutuoConfig.enabled,extensionVersion:extension.version,stats:{total:req.user?repo.count(ownerFilter(req.user,undefined)):0}};});
 app.get('/api/extension/meta',async()=>getExtensionMeta(options.extensionDir));
 app.get('/api/extension/download',async(req:any,reply)=>{
  if(!(await getExtensionMeta(options.extensionDir)).available)return reply.code(404).send({error:'插件目录不可用'});
  let origin:string;
  try{
   if(req.query?.origin!==undefined){
    if(typeof req.query.origin!=='string')throw normalizeExtensionOrigin(null);
    origin=normalizeExtensionOrigin(req.query.origin);
   }else{
    const header=(value:unknown)=>Array.isArray(value)?value[0]:typeof value==='string'?value:undefined;
    const proto=header(req.headers['x-forwarded-proto'])||req.protocol,host=header(req.headers['x-forwarded-host'])||header(req.headers.host);
    origin=normalizeExtensionOrigin(proto&&host?`${proto}://${host}`:config.corsOrigin);
   }
  }catch(error){return reply.code(400).send({error:error instanceof Error?error.message:'无效的工作台地址，仅支持 http:// 或 https://'});}
  const result=await buildExtensionZip(origin,options.extensionDir);
  if(!result)return reply.code(404).send({error:'插件目录不可用'});
  return reply.header('Content-Type','application/zip').header('Content-Disposition',`attachment; filename=${JSON.stringify(result.fileName)}`).header('Cache-Control','no-store').send(result.buffer);
 });
 app.get('/api/ai-config',async()=>getPublicAiConfig(aiConfigPath));
 const aiPatch=z.object({apiKey:z.string().nullable().optional(),apiKeyFile:z.string().nullable().optional(),flashModel:z.string().nullable().optional(),proModel:z.string().nullable().optional(),clearSavedKey:z.boolean().optional()});
 app.put('/api/ai-config',async(req:any,reply)=>{try{return await saveAiConfig(aiConfigPath,aiPatch.parse(req.body));}catch(e){return err(reply,e);}});
 app.post('/api/ai-config/test',async(req:any,reply)=>{try{return await testDeepseekConnection(aiConfigPath,aiPatch.omit({clearSavedKey:true}).parse(req.body??{}));}catch(e){return err(reply,e);}});
 app.get('/api/dify-config',async()=>getPublicDifyConfig(difyConfigPath));
 const difyPatch=z.object({enabled:z.boolean().optional(),apiBaseUrl:z.string().trim().max(500).nullable().optional(),datasetId:z.string().trim().max(200).nullable().optional(),apiKey:z.string().max(2000).nullable().optional(),clearSavedKey:z.boolean().optional()}).strict();
 app.put('/api/dify-config',async(req:any,reply)=>{try{return await saveDifyConfig(difyConfigPath,difyPatch.parse(req.body));}catch(e){return err(reply,e);}});
 app.post('/api/dify-config/test',async(req:any,reply)=>{try{const override=difyPatch.omit({clearSavedKey:true}).parse(req.body??{});return await testDifyConnection(difyConfigPath,override);}catch(e){return err(reply,e);}});
 const hutuoPatch=z.object({enabled:z.boolean().optional(),apiBaseUrl:z.string().trim().max(500).nullable().optional(),tenantId:z.string().trim().max(100).nullable().optional(),clientId:z.string().trim().max(200).nullable().optional(),clientSecret:z.string().max(2000).nullable().optional(),username:z.string().trim().max(200).nullable().optional(),password:z.string().max(2000).nullable().optional(),defaultCompany:z.string().trim().max(100).optional(),defaultStoreHouse:z.string().trim().max(200).optional(),defaultPallet:z.string().trim().max(200).optional(),defaultIndustry:z.string().trim().max(100).optional(),clearSavedCredentials:z.boolean().optional()}).strict();
 app.get('/api/hutuo-config',async()=>getPublicHutuoConfig(hutuoConfigPath));
 app.put('/api/hutuo-config',async(req:any,reply)=>{try{return await saveHutuoConfig(hutuoConfigPath,hutuoPatch.parse(req.body));}catch(e){return err(reply,e);}});
 app.post('/api/hutuo-config/test',async(req:any,reply)=>{try{return await hutuo.testHutuoConnection(hutuoConfigPath,hutuoPatch.omit({clearSavedCredentials:true}).parse(req.body??{}));}catch(e){return err(reply,e);}});
 app.register(async hutuoApp => {
   hutuoApp.setErrorHandler((error: { statusCode?: number }, _req, reply) => {
     const status = error.statusCode ?? 500;
     reply.code(status).send({ error: status >= 500 ? '互拓服务暂不可用，请稍后重试' : '互拓请求格式无效' });
   });
   const bindingInput = z.object({ username: z.string().trim().min(1).max(200), password: z.string().max(2000).optional(), testFirst: z.boolean().optional() }).strict();
   hutuoApp.get('/api/hutuo/my-account', req => getUserHutuoBindingPublic(db, req.user!.id, hutuoConfigPath));
   hutuoApp.put('/api/hutuo/my-account', async (req, reply) => {
     const input = bindingInput.safeParse(req.body);
     if (!input.success) return reply.code(400).send({ error: '请输入有效的互拓账号与密码' });
     try { return await saveUserHutuoBinding(db, req.user!.id, hutuoConfigPath, input.data); }
     catch (error) {
       if (error instanceof HutuoBindingError) return err(reply, error);
       throw error;
     }
   });
   hutuoApp.delete('/api/hutuo/my-account', req => deleteUserHutuoBinding(db, req.user!.id, hutuoConfigPath));

   hutuoApp.register(async businessApp => {
     const businessError = (reply: FastifyReply, error: unknown) => {
       if (error instanceof hutuo.HutuoApiError && error.statusCode === 401) {
         return reply.code(400).send({ error: '互拓登录已失效，请检查当前互拓账号或重新绑定' });
       }
       return err(reply, error);
     };
     businessApp.decorateRequest('hutuoTarget', null);
     businessApp.addHook('preHandler', async (req, reply) => {
       try { req.hutuoTarget = await resolveEffectiveHutuoTarget(db, req.user!.id, hutuoConfigPath); }
       catch (error) {
         if (error instanceof HutuoBindingError) return businessError(reply, error);
         throw error;
       }
     });
     businessApp.addHook('preSerialization', async (req, _reply, payload) =>
       req.hutuoTarget ? hutuo.redactHutuoResponse(payload, req.hutuoTarget.runtimeConfig) : payload);
     businessApp.get('/api/hutuo/metadata',async(req,reply)=>{try{return await hutuo.getHutuoMetadata(req.hutuoTarget!);}catch(e){return businessError(reply, e);}});
     businessApp.get('/api/hutuo/suppliers',async(req:any,reply)=>{try{const q=z.object({name:z.string().max(200).default('')}).parse(req.query);return await hutuo.searchHutuoSuppliers(req.hutuoTarget!,q.name);}catch(e){return businessError(reply, e);}});
     businessApp.get('/api/hutuo/colors',async(req:any,reply)=>{try{const q=z.object({colorName:z.string().max(500).default('')}).parse(req.query);return await hutuo.queryHutuoColors(req.hutuoTarget!,q.colorName);}catch(e){return businessError(reply, e);}});
     businessApp.get('/api/hutuo/category-controls',async(req:any,reply)=>{try{const q=z.object({categoryTypeName:z.string().trim().min(1).max(200)}).parse(req.query);return await hutuo.getHutuoCategoryControls(req.hutuoTarget!,q.categoryTypeName);}catch(e){return businessError(reply, e);}});
     businessApp.post('/api/hutuo/crawler/submit',async(req:any,reply)=>{try{const input=z.object({url:z.string().trim().min(1).max(4096),articleNo:z.string().trim().max(100).optional(),supplierName:z.string().trim().max(200).optional(),itemId:z.string().trim().min(1).max(100).optional()}).strict().parse(req.body);if(input.itemId&&!itemAccess(req,reply,input.itemId))return reply;const result=await hutuo.submitHutuoCrawler(req.hutuoTarget!,input);if(input.itemId&&result.externalId)db.prepare('UPDATE selection_items SET hutuo_external_id=?,updated_at=? WHERE id=?').run(result.externalId,new Date().toISOString(),input.itemId);return reply.code(202).send(result);}catch(e){return businessError(reply, e);}});
     businessApp.get('/api/hutuo/crawler/:externalId',async(req:any,reply)=>{try{const p=z.object({externalId:z.string().trim().min(1).max(200)}).parse(req.params);return await hutuo.getHutuoCrawlerDetail(req.hutuoTarget!,p.externalId);}catch(e){return businessError(reply, e);}});
     businessApp.post('/api/hutuo/drafts', async (req, reply) => {
       try {
         const input = z.object({
           itemId: z.string().trim().min(1).max(100).optional(),
           localCachedCoverFilename: z.string().trim().max(255).optional(),
           idempotencyKey: z.string().max(200).optional(),
           submissionTarget: z.enum(['auto', 'draft', 'pool']).optional(),
         }).passthrough().parse(req.body);
         const { itemId, localCachedCoverFilename, idempotencyKey, submissionTarget, ...payload } = input;
         const linkedItem = itemId ? itemAccess(req, reply, itemId) : null;
         if (itemId && !linkedItem) return reply;
         const target = req.hutuoTarget!;
         if (localCachedCoverFilename) {
           if (linkedItem && linkedItem.cachedImageFilename !== localCachedCoverFilename) {
             throw Object.assign(new Error('本地封面不属于当前商品'), { statusCode: 403 });
           }
           const extension = path.extname(localCachedCoverFilename).toLowerCase();
           const mimeType = extension === '.jpg' || extension === '.jpeg' ? 'image/jpeg' : extension === '.png' ? 'image/png' : extension === '.webp' ? 'image/webp' : null;
           if (!mimeType) throw Object.assign(new Error('本地封面仅支持 JPEG、PNG 或 WebP'), { statusCode: 400 });
           const bytes = await readFile(cachedImagePath(localCachedCoverFilename, imageDir));
           const remoteUrl = await hutuo.uploadFileToHutuo(target, bytes, localCachedCoverFilename, mimeType);
           payload.mainPic = remoteUrl;
           payload.suitPic = remoteUrl;
           const suitRows = Array.isArray(payload.suitPicInfo) ? payload.suitPicInfo : [];
           const firstRow = suitRows[0];
           suitRows[0] = { ...(firstRow && typeof firstRow === 'object' ? firstRow : {}), mainPic: remoteUrl, suitPic: remoteUrl };
           payload.suitPicInfo = suitRows;
         }
         const result = await hutuo.createHutuoProductDraft(target, payload, idempotencyKey, submissionTarget ?? 'auto');
         const pushedAt = new Date().toISOString();
         if (itemId && result.target === 'pool') {
           db.prepare('UPDATE selection_items SET hutuo_product_id=?,hutuo_product_no=COALESCE(?,hutuo_product_no),hutuo_pushed_at=?,updated_at=? WHERE id=?')
             .run(result.productId ?? 'SUBMITTED', result.productNo ?? null, pushedAt, pushedAt, itemId);
         } else if (itemId) {
           db.prepare('UPDATE selection_items SET hutuo_draft_id=?,hutuo_pushed_at=?,updated_at=? WHERE id=?')
             .run(result.draftId, pushedAt, pushedAt, itemId);
         }
         return reply.code(201).send({ ...result, ...(itemId ? { itemId, hutuoPushedAt: pushedAt } : {}) });
       } catch (error) { return businessError(reply, error); }
     });
     businessApp.post('/api/hutuo/pool-products/search',async(req:any,reply)=>{try{const input=z.object({productNo:z.string().max(100).optional(),productName:z.string().max(200).optional(),articleNo:z.string().max(100).optional(),categoryName:z.string().max(200).optional(),supplier:z.string().max(200).optional(),productState:z.enum(['all','normal','approve','history']).optional(),pageNo:z.number().int().min(1).optional(),pageSize:z.number().int().min(1).max(50).optional()}).strict().parse(req.body);return await hutuo.searchHutuoPoolProducts(req.hutuoTarget!,input);}catch(e){return businessError(reply, e);}});
     businessApp.get('/api/hutuo/pool-products/:id',async(req:any,reply)=>{try{const p=z.object({id:z.string().trim().min(1).max(200)}).parse(req.params);return await hutuo.getHutuoPoolProductDetail(req.hutuoTarget!,p.id);}catch(e){return businessError(reply, e);}});
   });
 });
 app.post('/api/dify-config/sync-history',async()=>{
   const rows=db.prepare("SELECT * FROM (SELECT d.action,d.reason_tags_json,d.note,d.operator_name,d.created_at,i.title AS item_title,i.category,i.platform,i.product_url,i.source_price_yuan,i.supply_price_yuan FROM operator_decisions d JOIN selection_items i ON i.id=d.item_id WHERE d.action IN ('APPROVED','REJECTED') ORDER BY d.created_at DESC LIMIT 50) ORDER BY created_at ASC").all() as any[];
   const entries:DecisionSyncEntry[]=rows.map(row=>({action:row.action,itemTitle:row.item_title,category:row.category,platform:row.platform,productUrl:row.product_url,sourcePriceYuan:row.source_price_yuan,supplyPriceYuan:row.supply_price_yuan,reasonTags:JSON.parse(row.reason_tags_json||'[]'),note:row.note,operatorName:row.operator_name,createdAt:row.created_at}));
   const result=await syncDecisionsToDify(entries,difyConfigPath);return {ok:result.ok,syncedCount:result.syncedCount,failedCount:result.failedCount,message:result.message};
 });
 app.get('/api/items',async(req:any,reply)=>{try{const q=itemsQuery.parse(req.query),owner=ownerFilter(req.user!,q.ownerUserId),pool=repo.all(owner),all=sortItems(pool.filter((i:any)=>matches(i,q)),q.sort),summaryCounts={total:pool.length,GO:pool.filter((x:any)=>x.recommendationTier==='GO').length,WATCH:pool.filter((x:any)=>x.recommendationTier==='WATCH').length,NEEDS_DATA:pool.filter((x:any)=>x.recommendationTier==='NEEDS_DATA').length,NO_GO:pool.filter((x:any)=>x.recommendationTier==='NO_GO').length,NEW:pool.filter((x:any)=>x.status==='NEW').length,SCORED:pool.filter((x:any)=>x.status==='SCORED').length,APPROVED:pool.filter((x:any)=>x.status==='APPROVED').length,WATCHLIST:pool.filter((x:any)=>x.status==='WATCHLIST').length,REJECTED:pool.filter((x:any)=>x.status==='REJECTED').length};return {items:all.slice((q.page-1)*q.pageSize,q.page*q.pageSize).map(item=>(itemViewForUser(req.user!,item))),total:all.length,page:q.page,pageSize:q.pageSize,summaryCounts};}catch(e){return err(reply,e);}});
 app.post('/api/items',async(req:any,reply)=>{try{const i=itemCreateSchema.parse(req.body),cached=i.imageUrl?(await cacheRemoteImage(i.imageUrl,imageDir)).filename:null,result=repo.create(i,cached,req.user!.id);if(i.autoEvaluate)await evaluateItem(db,result.item!.id,'FLASH',imageDir,aiConfigPath,difyConfigPath);return reply.code(result.updated?200:201).send(itemViewForUser(req.user!,repo.get(result.item!.id)));}catch(e){return err(reply,e);}});
 app.post('/api/items/import',async(req:any,reply)=>{try{const b=req.body as any;if(!['csv','json'].includes(b.format))throw Error('Unsupported format');const items=b.format==='csv'?parseCsv(b.csvText??''):normalizeImportItems(b.items??[]),failedRows:any[]=[],itemIds:string[]=[];let importedCount=0,updatedCount=0;for(const item of items)try{const cached=item.imageUrl?(await cacheRemoteImage(item.imageUrl,imageDir)).filename:null,r=repo.create(item,cached,req.user!.id);r.updated?updatedCount++:importedCount++;itemIds.push(r.item!.id);}catch(e){failedRows.push({row:failedRows.length+1,error:e instanceof Error?e.message:'Import failed'});}return {importedCount,updatedCount,failedRows,itemIds};}catch(e){return err(reply,e);}});
 app.get('/api/items/export',async(req:any,reply)=>{try{const q=itemsQuery.parse(req.query),owner=ownerFilter(req.user!,q.ownerUserId),all=sortItems(repo.all(owner).filter((i:any)=>matches(i,q)),q.sort);if(q.format==='json')return all.map(item=>itemViewForUser(req.user!,item));const columns=['canonicalId','platform','title','category','shopName','productUrl','supplyUrl1688','sourcePriceYuan','supplyPriceYuan','suggestedPddPriceYuan','targetPddPriceYuan','pddCompetitorPriceYuan','netProfitBeforeAdsYuan','maxCpaYuan','netMarginRate','breakEvenRoi','sevenDaySales','thirtyDaySales','overallScore','recommendationTier','status','discoveredAt'];const flat=all.map((i:any)=>Object.fromEntries(columns.map(k=>[k,k==='suggestedPddPriceYuan'||k==='netProfitBeforeAdsYuan'||k==='maxCpaYuan'||k==='netMarginRate'||k==='breakEvenRoi'?i.pricing[k]:i[k]])));reply.header('content-type','text/csv; charset=utf-8').header('content-disposition','attachment; filename="menswear-items.csv"');return exportCsv(flat);}catch(e){return err(reply,e);}});
 app.get('/api/items/:id',async(req:any,reply)=>{const i=itemAccess(req,reply,req.params.id);if(!i)return reply;return {item:itemViewForUser(req.user!,i),snapshots:repo.snapshots(i.id),sources:repo.sources(i.id),decisions:repo.decisions(i.id,req.user!.role==='ADMIN'?undefined:req.user!.id)};});
 app.patch('/api/items/:id',async(req:any,reply)=>{try{if(!itemAccess(req,reply,req.params.id))return reply;const p=itemPatchSchema.parse(req.body),i=repo.patch(req.params.id,p);return i?itemViewForUser(req.user!,i):reply.code(404).send({error:'Not found'});}catch(e){return err(reply,e);}});
 app.delete('/api/items/:id',async(req:any,reply)=>{if(!itemAccess(req,reply,req.params.id))return reply;return repo.remove(req.params.id)?reply.code(204).send():reply.code(404).send({error:'Not found'})});
 app.post('/api/items/batch/evaluate',async(req:any,reply)=>{try{const b=z.object({itemIds:z.array(z.string().min(1)).min(1).max(30),depth:z.enum(['FLASH','PRO']).default('FLASH')}).parse(req.body),ids=[...new Set(b.itemIds)],results:any[]=[];if(ids.some(id=>{const item=repo.get(id);return item&&!canAccess(req.user!,item.ownerUserId)}))return reply.code(403).send(itemAccessError);let succeeded=0,failed=0;for(const id of ids){try{const res=await evaluateItem(db,id,b.depth,imageDir,aiConfigPath,difyConfigPath);results.push({id,ok:true,tier:res.item?.recommendationTier,score:res.item?.overallScore});succeeded++;}catch(e){results.push({id,ok:false,error:e instanceof Error?e.message:'Evaluation failed'});failed++;}}return {succeeded,failed,results};}catch(e){return err(reply,e);}});
 app.post('/api/items/batch/decision',async(req:any,reply)=>{try{const b=z.object({itemIds:z.array(z.string().min(1)).min(1).max(100),action:z.enum(['APPROVED','WATCHLIST','REJECTED']),reasonTags:z.array(z.string().trim().min(1).max(100)).max(30).default([]),note:z.string().max(10000).default(''),operatorName:z.string().trim().max(50).optional()}).strict().refine(v=>v.action!=='REJECTED'||v.reasonTags.length>0,'拒绝时至少选择一个原因').parse(req.body),ids=[...new Set(b.itemIds)],items=ids.map(id=>({id,item:repo.get(id)})),missingIds:string[]=[],entries:DecisionSyncEntry[]=[];if(items.some(({item})=>item&&!canAccess(req.user!,item.ownerUserId)))return reply.code(403).send(itemAccessError);let updatedCount=0;for(const {id,item} of items){if(!item){missingIds.push(id);continue;}const at=new Date().toISOString(),user=req.user!,operatorName=b.operatorName??user.displayName;db.prepare('UPDATE selection_items SET status=?,updated_at=? WHERE id=?').run(b.action,at,id);db.prepare('INSERT INTO operator_decisions(id,item_id,action,reason_tags_json,note,created_at,operator_name,owner_user_id) VALUES(?,?,?,?,?,?,?,?)').run(randomUUID(),id,b.action,JSON.stringify(b.reasonTags),b.note,at,operatorName,user.id);entries.push({action:b.action,itemTitle:item.title,category:item.category,platform:item.platform,productUrl:item.productUrl,sourcePriceYuan:item.sourcePriceYuan,supplyPriceYuan:item.supplyPriceYuan,reasonTags:b.reasonTags,note:b.note,operatorName,createdAt:at});updatedCount++;}if((b.action==='APPROVED'||b.action==='REJECTED')&&entries.length)void syncDecisionsToDify(entries,difyConfigPath).catch(()=>{});return {updatedCount,missingIds};}catch(e){return err(reply,e);}});
 app.post('/api/items/:id/evaluate',async(req:any,reply)=>{try{if(!itemAccess(req,reply,req.params.id))return reply;const depth=z.object({depth:z.enum(['FLASH','PRO'])}).parse(req.body).depth;const result=await evaluateItem(db,req.params.id,depth,imageDir,aiConfigPath,difyConfigPath);return {...result,item:itemViewForUser(req.user!,result.item)};}catch(e){if((e as Error).message==='NOT_FOUND')return reply.code(404).send({error:'Not found'});return err(reply,e);}});
 app.post('/api/items/:id/decision',async(req:any,reply)=>{try{const i=itemAccess(req,reply,req.params.id);if(!i)return reply;const d=decisionWithOperatorSchema.parse(req.body),at=new Date().toISOString(),user=req.user!,operatorName=d.operatorName??user.displayName;db.prepare('UPDATE selection_items SET status=?,updated_at=? WHERE id=?').run(d.action,at,i.id);db.prepare('INSERT INTO operator_decisions(id,item_id,action,reason_tags_json,note,created_at,operator_name,owner_user_id) VALUES(?,?,?,?,?,?,?,?)').run(randomUUID(),i.id,d.action,JSON.stringify(d.reasonTags),d.note,at,operatorName,user.id);if(d.action==='APPROVED'||d.action==='REJECTED')void syncDecisionToDify({action:d.action,itemTitle:i.title,category:i.category,platform:i.platform,productUrl:i.productUrl,sourcePriceYuan:i.sourcePriceYuan,supplyPriceYuan:i.supplyPriceYuan,reasonTags:d.reasonTags,note:d.note,operatorName,createdAt:at},difyConfigPath).catch(()=>{});return itemViewForUser(req.user!,repo.get(i.id));}catch(e){return err(reply,e);}});
 app.post('/api/items/:id/sources',async(req:any,reply)=>{try{if(!itemAccess(req,reply,req.params.id))return reply;const s=sourceSchema.parse(req.body);const id=randomUUID();db.prepare('INSERT INTO item_sources(id,item_id,platform,url,title,price_yuan,shop_name,note,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id,req.params.id,s.platform,s.url,s.title,s.priceYuan??null,s.shopName,s.note,new Date().toISOString());return reply.code(201).send(sourceView(db.prepare('SELECT * FROM item_sources WHERE id=?').get(id)));}catch(e){return err(reply,e);}});
 app.delete('/api/items/:id/sources/:sourceId',async(req:any,reply)=>{if(!itemAccess(req,reply,req.params.id))return reply;const n=db.prepare('DELETE FROM item_sources WHERE item_id=? AND id=?').run(req.params.id,req.params.sourceId).changes;return n?reply.code(204).send():reply.code(404).send({error:'Not found'});});
 app.get<{Querystring:{ownerUserId?:string}}>('/api/decisions/memory',async(req)=>{
   const owner=req.user?.role==='ADMIN'?ownerFilter(req.user,req.query.ownerUserId):req.user?.id;
   const where=owner?' AND owner_user_id=?':'',values=owner?[owner]:[];
   const approved=db.prepare("SELECT * FROM operator_decisions WHERE action='APPROVED'"+where+' ORDER BY created_at DESC LIMIT 10').all(...values) as any[];
   const rejected=db.prepare("SELECT * FROM operator_decisions WHERE action='REJECTED'"+where+' ORDER BY created_at DESC LIMIT 10').all(...values) as any[];
   const count=(rows:any[])=>rows.reduce((total,row)=>total+Number(row.reason_tags_json==='[]'?0:JSON.parse(row.reason_tags_json).length),0);
   const approvedCount=Number((db.prepare("SELECT count(*) AS total FROM operator_decisions WHERE action='APPROVED'"+where).get(...values) as any).total);
   const rejectedCount=Number((db.prepare("SELECT count(*) AS total FROM operator_decisions WHERE action='REJECTED'"+where).get(...values) as any).total);
   const recent=[...approved,...rejected].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(row=>req.user?.role==='ADMIN'?row:{action:row.action,reason_tags_json:row.reason_tags_json,created_at:row.created_at,note:row.owner_user_id===req.user?.id?row.note:''});
   return {approvedCount,rejectedCount,topApprovedTags:approved.flatMap(row=>JSON.parse(row.reason_tags_json)),topRejectedTags:rejected.flatMap(row=>JSON.parse(row.reason_tags_json)),recentDecisions:recent,sampledTagCounts:[count(approved),count(rejected)]};
 });
 app.get('/api/shops',async()=> (db.prepare('SELECT * FROM monitored_shops ORDER BY created_at DESC').all() as any[]).map(shopView));
 app.post('/api/shops',async(req:any,reply)=>{try{const s=shopSchema.parse(req.body),id=randomUUID(),at=new Date().toISOString();db.prepare('INSERT INTO monitored_shops(id,platform,shop_name,shop_url,style_tags_json,enabled,notes,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)').run(id,s.platform,s.shopName,s.shopUrl,JSON.stringify(s.styleTags),Number(s.enabled),s.notes,at,at);return reply.code(201).send(shopView(db.prepare('SELECT * FROM monitored_shops WHERE id=?').get(id)));}catch(e){return err(reply,e);}});
 app.patch('/api/shops/:id',async(req:any,reply)=>{const old=db.prepare('SELECT * FROM monitored_shops WHERE id=?').get(req.params.id) as any;if(!old)return reply.code(404).send({error:'Not found'});try{const p=z.object({...shopSchema.partial().shape,lastPatrolledAt:z.string().nullable().optional()}).parse(req.body),n={platform:old.platform,shopName:old.shop_name,shopUrl:old.shop_url,styleTags:JSON.parse(old.style_tags_json),enabled:Boolean(old.enabled),notes:old.notes,lastPatrolledAt:old.last_patrolled_at,...p};db.prepare('UPDATE monitored_shops SET platform=?,shop_name=?,shop_url=?,style_tags_json=?,enabled=?,notes=?,last_patrolled_at=?,updated_at=? WHERE id=?').run(n.platform,n.shopName,n.shopUrl,JSON.stringify(n.styleTags),Number(n.enabled),n.notes,n.lastPatrolledAt,new Date().toISOString(),req.params.id);return shopView(db.prepare('SELECT * FROM monitored_shops WHERE id=?').get(req.params.id));}catch(e){return err(reply,e);}});
 app.delete('/api/shops/:id',async(req:any,reply)=>db.prepare('DELETE FROM monitored_shops WHERE id=?').run(req.params.id).changes?reply.code(204).send():reply.code(404).send({error:'Not found'}));
 app.get('/api/rules',async()=>getRules(db));app.put('/api/rules',async(req:any,reply)=>{try{return setRules(db,rulesSchema.parse(req.body));}catch(e){return err(reply,e);}});
 app.get('/api/images/:filename',async(req:any,reply)=>{try{const file=cachedImagePath(req.params.filename,imageDir);await import('node:fs/promises').then(x=>x.access(file));const mime=req.params.filename.endsWith('.jpg')?'image/jpeg':'image/'+req.params.filename.split('.').at(-1);reply.header('content-type',mime).header('x-content-type-options','nosniff');return reply.send(createReadStream(file));}catch{return reply.code(404).send({error:'Not found'});}});
 app.addHook('onClose',async()=>{try{db.close();}catch{}});return app;
}
