import {mkdtempSync,rmSync,mkdirSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {openDatabase,type DB} from '../src/db/sqlite.js';
import {buildApp} from '../src/app.js';
import {SelectionRepo} from '../src/repositories/selection-repo.js';
import {getPublicDifyConfig,saveDifyConfig,testDifyConnection} from '../src/services/dify-config.js';
import {formatDecisionSegmentText,retrieveDifyKnowledge,syncDecisionsToDify} from '../src/services/dify-client.js';
import {planSourcingKeywords} from '../src/services/sourcing-planner.js';

let root:string,db:DB,app:ReturnType<typeof buildApp>,aiPath:string,difyPath:string,imageDir:string;
const item={platform:'taobao',productUrl:'https://item.taobao.com/item.htm?id=123456',title:'商务男装外套',shopName:'店铺',category:'外套',supplyPriceYuan:30,sevenDaySales:100,thirtyDaySales:500,totalSales:900,reviewCount:50,reviewFreshness:'RECENT'};
const report={summary:'商务通勤款，面料与版型适合目标客群。',visionUsed:false,menswearTags:{subCategory:'外套',style:'商务',seasonFit:'秋冬',fabricOrCraft:'针织',targetAudience:'成年男性',visualAppealScore:82,ipRiskDetected:false},dimensions:['demand','competition','profitAndRoi','visualAndStyle','afterSalesRisk','seasonFit'].map(key=>({key,label:key,score:80,reason:'符合基础评估条件'})),painPoints:[],pddListingAngles:['商务通勤'],overallScore:80,recommendationNote:'建议进入人工复核'};
const waitFor=async(predicate:()=>boolean|Promise<boolean>)=>{for(let i=0;i<100;i++){if(await predicate())return;await new Promise(resolve=>setTimeout(resolve,10))}throw Error('Timed out waiting for Dify sync')};

beforeEach(async()=>{
  root=mkdtempSync(path.join(tmpdir(),'menswear-dify-'));imageDir=path.join(root,'images');mkdirSync(imageDir);
  aiPath=path.join(root,'ai-config.json');difyPath=path.join(root,'dify-config.json');
  db=openDatabase(path.join(root,'db.sqlite'));app=buildApp({requireAuth:false,db,imageDir,aiConfigPath:aiPath,difyConfigPath:difyPath});await app.ready();
  delete process.env.DIFY_ENABLED;delete process.env.DIFY_API_BASE;delete process.env.DIFY_DATASET_ID;delete process.env.DIFY_DATASET_API_KEY;
});
afterEach(async()=>{vi.unstubAllGlobals();await app.close();rmSync(root,{recursive:true,force:true})});

it('saves Dify settings without exposing the key and resets document identity on dataset changes',async()=>{
  const secret='dify-test-secret-123456';
  await saveDifyConfig(difyPath,{enabled:true,apiBaseUrl:'https://dify.test/v1///',datasetId:'dataset-a',apiKey:secret});
  const saved=await saveDifyConfig(difyPath,{documentId:'old-document'});
  expect(saved).toMatchObject({enabled:true,configured:true,apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',documentId:'old-document',keyHint:'dify****3456'});
  expect(JSON.stringify(saved)).not.toContain(secret);
  const changed=await saveDifyConfig(difyPath,{datasetId:'dataset-b'});
  expect(changed.documentId).toBeNull();
  expect(changed.keyHint).toBe('dify****3456');
  expect(readFileSync(difyPath,'utf8')).toContain(secret);
});

it('tests Dify connectivity with unsaved values and safe failure messages',async()=>{
  const secret='dify-override-secret';let authorization='';
  vi.stubGlobal('fetch',vi.fn(async(_url:string,init:RequestInit)=>{authorization=(init.headers as Record<string,string>).authorization;return new Response(JSON.stringify({data:[{id:'doc-a'}],total:1}),{status:200})}));
  const success=await testDifyConnection(difyPath,{apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',apiKey:secret});
  expect(authorization).toBe('Bearer '+secret);expect(success).toMatchObject({ok:true,status:200,documentCount:1});expect(JSON.stringify(success)).not.toContain(secret);
  vi.stubGlobal('fetch',vi.fn(async()=>new Response('denied',{status:403})));
  const failure=await testDifyConnection(difyPath,{apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',apiKey:secret});
  expect(failure).toMatchObject({ok:false,status:403});expect(JSON.stringify(failure)).not.toContain(secret);
});

it('does not forward a saved credential to a replacement API address',async()=>{
  await saveDifyConfig(difyPath,{enabled:true,apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',apiKey:'dify-test-secret'});
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  const tested=await app.inject({method:'POST',url:'/api/dify-config/test',payload:{apiBaseUrl:'https://other.test/v1'}});
  expect(tested.json().ok).toBe(false);
  const saved=await app.inject({method:'PUT',url:'/api/dify-config',payload:{apiBaseUrl:'https://other.test/v1'}});
  expect(saved.statusCode).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});

it('recreates a deleted Dify document and sends the remaining records in batches',async()=>{
  await saveDifyConfig(difyPath,{enabled:true,apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',apiKey:'dify-rebuild-secret'});
  await saveDifyConfig(difyPath,{documentId:'deleted-doc'});
  const calls:Array<{url:string;count:number}>=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    const data=JSON.parse(String(init.body));
    calls.push({url,count:data.segments?.length??data.text.split('\n\n---\n\n').length});
    if(url.includes('deleted-doc'))return new Response(null,{status:404});
    return new Response(JSON.stringify({document:{id:'replacement-doc'}}),{status:200});
  }));
  const entries=Array.from({length:43},(_,index)=>({action:'APPROVED',itemTitle:'外套 '+index,reasonTags:[],note:''}));
  expect(await syncDecisionsToDify(entries,difyPath)).toMatchObject({ok:true,syncedCount:43,failedCount:0});
  expect(calls.map(call=>call.count)).toEqual([20,20,20,3]);
  expect(calls[2]?.url).toContain('/documents/replacement-doc/segments');
  expect((await getPublicDifyConfig(difyPath)).documentId).toBe('replacement-doc');
});

it('creates a Dify document for approval and appends the next rejection as a segment',async()=>{
  const secret='dify-write-secret-abcdef';await saveDifyConfig(difyPath,{enabled:true,apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',apiKey:secret});
  const calls:Array<{url:string;body:any;authorization:string}>=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    calls.push({url,body:init.body?JSON.parse(String(init.body)):null,authorization:(init.headers as Record<string,string>).authorization});
    return url.includes('create-by-text')?new Response(JSON.stringify({document:{id:'doc-1'}}),{status:201}):new Response(JSON.stringify({data:[]}),{status:200});
  }));
  const created=(await app.inject({method:'POST',url:'/api/items',payload:item})).json();
  const first=await app.inject({method:'POST',url:`/api/items/${created.id}/decision`,payload:{action:'APPROVED',reasonTags:['版型好','易搭配'],note:'主推基础色',operatorName:'小林'}});
  expect(first.statusCode).toBe(200);await waitFor(()=>calls.some(call=>call.url.includes('create-by-text')));
  expect(calls[0]?.body.text).toContain('决策类型：采纳');expect(calls[0]?.body.text).toContain('运营：小林');expect(calls[0]?.body.text).toContain('决策标签：版型好、易搭配');
  expect(calls[0]?.authorization).toBe('Bearer '+secret);expect(JSON.stringify(await apiConfig())).not.toContain(secret);
  await waitFor(async()=>(await getPublicDifyConfig(difyPath)).documentId==='doc-1');
  await app.inject({method:'POST',url:`/api/items/${created.id}/decision`,payload:{action:'REJECTED',reasonTags:['售后风险'],note:'尺码偏小',operatorName:'小林'}});
  await waitFor(()=>calls.some(call=>call.url.includes('/documents/doc-1/segments')));
  const segmentCall=calls.find(call=>call.url.includes('/documents/doc-1/segments'))!;
  expect(segmentCall.body.segments[0].content).toContain('决策类型：驳回');
  expect(segmentCall.body.segments[0].keywords).toContain('驳回');
  await waitFor(async()=>(await getPublicDifyConfig(difyPath)).lastSyncAt!==null);
  expect((await app.inject('/api/dify-config')).body).not.toContain(secret);
  async function apiConfig(){return app.inject('/api/dify-config').then(response=>response.json())}
});

it('does not send WATCHLIST decisions to Dify',async()=>{
  await saveDifyConfig(difyPath,{enabled:true,apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',apiKey:'dify-watch-secret'});
  const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
  const created=(await app.inject({method:'POST',url:'/api/items',payload:item})).json();
  const response=await app.inject({method:'POST',url:`/api/items/${created.id}/decision`,payload:{action:'WATCHLIST',reasonTags:[],operatorName:'小林'}});
  await new Promise(resolve=>setTimeout(resolve,20));
  expect(response.statusCode).toBe(200);expect(fetch).not.toHaveBeenCalled();
});

it('syncs successful batch decisions as a single knowledge document',async()=>{
  await saveDifyConfig(difyPath,{enabled:true,apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',apiKey:'dify-batch-secret'});
  const repo=new SelectionRepo(db),first=repo.create(item as any).item!,second=repo.create({...item,productUrl:'https://item.taobao.com/item.htm?id=654321',title:'针织男装外套'} as any).item!;
  let text='';
  vi.stubGlobal('fetch',vi.fn(async(_url:string,init:RequestInit)=>{text=JSON.parse(String(init.body)).text;return new Response(JSON.stringify({document:{id:'batch-doc'}}),{status:201})}));
  const response=await app.inject({method:'POST',url:'/api/items/batch/decision',payload:{itemIds:[first.id,second.id],action:'APPROVED',reasonTags:['高复购'],operatorName:'运营甲'}});
  expect(response.json()).toMatchObject({updatedCount:2,missingIds:[]});
  await waitFor(()=>text.includes('商务男装外套')&&text.includes('针织男装外套'));
  await waitFor(async()=>(await getPublicDifyConfig(difyPath)).lastSyncStatus==='ok');
  expect(text).toContain('运营：运营甲');
});

it('syncs recent decision history in chronological order',async()=>{
  await saveDifyConfig(difyPath,{enabled:true,apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',apiKey:'dify-history-secret'});
  const repo=new SelectionRepo(db),first=repo.create(item as any).item!,second=repo.create({...item,productUrl:'https://item.taobao.com/item.htm?id=654321',title:'针织外套'} as any).item!;
  db.prepare('INSERT INTO operator_decisions(id,item_id,action,reason_tags_json,note,created_at,operator_name) VALUES(?,?,?,?,?,?,?)').run('d1',first.id,'APPROVED','["高复购"]','历史采纳','2026-01-01T00:00:00.000Z','运营甲');
  db.prepare('INSERT INTO operator_decisions(id,item_id,action,reason_tags_json,note,created_at,operator_name) VALUES(?,?,?,?,?,?,?)').run('d2',second.id,'REJECTED','["面料一般"]','历史驳回','2026-01-02T00:00:00.000Z','运营乙');
  let payload:any;
  vi.stubGlobal('fetch',vi.fn(async(_url:string,init:RequestInit)=>{payload=JSON.parse(String(init.body));return new Response(JSON.stringify({document:{id:'history-doc'}}),{status:201})}));
  const result=await app.inject({method:'POST',url:'/api/dify-config/sync-history',payload:{}});
  expect(result.json()).toMatchObject({ok:true,syncedCount:2,failedCount:0});
  expect(payload.text.indexOf('历史采纳')).toBeLessThan(payload.text.indexOf('历史驳回'));
});

it('retrieves bounded knowledge, retries semantic search, and degrades on failures',async()=>{
  await saveDifyConfig(difyPath,{enabled:true,apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',apiKey:'dify-retrieve-secret'});
  const requests:any[]=[];
  vi.stubGlobal('fetch',vi.fn(async(_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body));requests.push(body);
    if(requests.length===1)return new Response('{}',{status:400});
    return new Response(JSON.stringify({records:[{segment:{content:' 团队偏好片段 '}},{segment:{content:'团队偏好片段'}},{segment:{content:'b'.repeat(500)}}]}),{status:200});
  }));
  const result=await retrieveDifyKnowledge('商务外套',difyPath,4);
  expect(requests.map(request=>request.retrieval_model.search_method)).toEqual(['hybrid_search','semantic_search']);
  expect(result).toHaveLength(2);expect(result[0]).toBe('团队偏好片段');expect(result[1]).toHaveLength(400);
  vi.stubGlobal('fetch',vi.fn(async()=>new Response('unavailable',{status:500})));
  expect(await retrieveDifyKnowledge('外套',difyPath)).toEqual([]);
  vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('network down')}));
  expect(await retrieveDifyKnowledge('外套',difyPath)).toEqual([]);
});

it('keeps DeepSeek evaluation and planning available when Dify retrieval fails',async()=>{
  await saveDifyConfig(difyPath,{enabled:true,apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',apiKey:'dify-failing-secret'});
  writeFileSync(aiPath,JSON.stringify({apiKey:'deepseek-test-key'}));
  let deepseekCalls=0;
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    if(url.includes('/retrieve'))return new Response('failed',{status:500});
    deepseekCalls++;
    const content=url.includes('deepseek')&&deepseekCalls===2?JSON.stringify({rationale:'按团队偏好调整',keywords:[{keyword:'秋冬商务外套',category:'男装',reason:'符合历史采纳偏好',sort:'sale-desc'}]}):JSON.stringify(report);
    return new Response(JSON.stringify({choices:[{message:{content}}]}),{status:200});
  }));
  const created=(await app.inject({method:'POST',url:'/api/items',payload:item})).json();
  const evaluated=await app.inject({method:'POST',url:`/api/items/${created.id}/evaluate`,payload:{depth:'FLASH'}});
  expect(evaluated.statusCode).toBe(200);expect(evaluated.json().report.overallScore).toBe(80);
  const planned=await planSourcingKeywords(db,{brief:'秋冬男装外套'},aiPath,difyPath);
  expect(planned.plannerSource).toBe('deepseek');expect(planned.keywords[0]?.keyword).toBe('秋冬商务外套');expect(deepseekCalls).toBe(2);
});

it('injects retrieved team preferences into both DeepSeek prompts',async()=>{
  const key='dify-test-knowledge-key';
  await saveDifyConfig(difyPath,{enabled:true,apiBaseUrl:'https://dify.test/v1',datasetId:'dataset-a',apiKey:key});
  writeFileSync(aiPath,JSON.stringify({apiKey:'deepseek-test-key'}));
  const queries:string[]=[],prompts:Array<{difyKnowledge:string[]}>=[];
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body));
    if(url.includes('/retrieve')){
      queries.push(body.query);
      return Response.json({records:[{segment:{content:'团队偏好：基础色 '+key}}]});
    }
    const content=body.messages[1].content;
    prompts.push(JSON.parse(typeof content==='string'?content:content[0].text));
    const answer=typeof content==='string'?{rationale:'团队偏好基础色',keywords:[{keyword:'秋冬商务外套',category:'男装',reason:'基础款',sort:'sale-desc'}]}:report;
    return Response.json({choices:[{message:{content:JSON.stringify(answer)}}]});
  }));
  const job=await app.inject({method:'POST',url:'/api/sourcing-jobs',payload:{brief:'寻找秋冬外套'}});
  const created=(await app.inject({method:'POST',url:'/api/items',payload:item})).json();
  const evaluated=await app.inject({method:'POST',url:'/api/items/'+created.id+'/evaluate',payload:{depth:'FLASH'}});
  expect(job.json().job.plannerSource).toBe('deepseek');
  expect(evaluated.json().item.aiStatus).toBe('FLASH_DONE');
  expect(queries).toEqual(['寻找秋冬外套','外套 商务男装外套']);
  expect(prompts.map(prompt=>prompt.difyKnowledge)).toEqual([['团队偏好：基础色 [已脱敏]'],['团队偏好：基础色 [已脱敏]']]);
});

it('formats decisions as searchable Chinese segments',()=>{
  const text=formatDecisionSegmentText({action:'APPROVED',itemTitle:'商务男装外套',category:'外套',platform:'taobao',sourcePriceYuan:99,supplyPriceYuan:30,reasonTags:['版型好'],note:'基础款',operatorName:'运营甲',createdAt:'2026-01-01'});
  expect(text).toContain('原价：¥99');expect(text).toContain('拿货价：¥30');expect(text).toContain('备注：基础款');
});
