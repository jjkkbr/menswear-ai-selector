importScripts('config.js');
importScripts('adapters/taobao.js');

const state={running:false,paused:false,index:0,total:0,message:'待命',tabId:null};
const cfg=()=>MenswearExtConfig.getConfig();
let sourcingState={running:false,jobId:null,paused:false,message:'待命',tabId:null};
let sourcingTaskActive=false;
let sourcingAuthRejected=false;

async function api(endpoint,options={}){
  const c=await cfg();
  const headers={'content-type':'application/json',...(options.headers||{})};
  if(c.authToken)headers.Authorization='Bearer '+c.authToken;
  const response=await fetch(c.apiBaseUrl+endpoint,{...options,credentials:'include',headers});
  if(response.status===401){sourcingAuthRejected=true;const error=Error('登录已过期或未登录，请先在工作台登录账号');error.statusCode=401;throw error}
  if(!response.ok){const error=Error('请求失败 '+response.status);error.statusCode=response.status;throw error}
  return response.status===204?null:response.json();
}

chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  (async()=>{
    try{
      const data=message.data||{};
      if(sender.tab&&['EXT_GET_CLIENT_INFO','EXT_SYNC_AUTH','EXT_RUN_SOURCING_JOB','EXT_RESUME_SOURCING_JOB','EXT_STOP_SOURCING_JOB'].includes(message.type)){
        const {webBaseUrl}=await cfg();
        const origin=sender.url?new URL(sender.url).origin:'';
        const localWorkbench=['http://127.0.0.1:5173','http://localhost:5173'];
        if(origin!==webBaseUrl&&!(localWorkbench.includes(origin)&&localWorkbench.includes(webBaseUrl)))throw Error('请从扩展中配置的工作台地址操作');
      }
      let result;
      switch(message.type){
        case'EXT_GET_CLIENT_INFO':{const c=await cfg();result={version:chrome.runtime.getManifest().version,clientId:c.clientId,operatorName:c.operatorName,authUser:c.authUser||null,hasAuth:Boolean(c.authToken)};break}
        case'EXT_SYNC_AUTH':{const user=data.user||null,token=data.token||'';await MenswearExtConfig.saveConfig({authToken:token,authUser:user,...(user?.displayName?{operatorName:user.displayName}:{})});sourcingAuthRejected=!token;result={ok:true};break}
        case'EXT_GET_SOURCING_STATUS':result={...sourcingState};break;
        case'EXT_RUN_SOURCING_JOB':case'EXT_RESUME_SOURCING_JOB':
          if(!data.jobId)throw Error('缺少任务ID');
          void runSourcingJob(data.jobId);
          result={...sourcingState};break;
        case'EXT_STOP_SOURCING_JOB':
          if(!data.jobId||sourcingState.jobId===data.jobId){sourcingState.running=false;sourcingState.message='已停止自动找品';broadcastSourcingState()}
          if(data.jobId)await api('/api/sourcing-jobs/'+encodeURIComponent(data.jobId)+'/cancel',{method:'POST',body:'{}'});
          result={...sourcingState};break;
        case'EXT_OPEN_PANEL_ACTIVE_TAB':result=await openActivePanel();break;
        case'EXT_HEALTH':result=await api('/api/health');break;
        case'EXT_LIST_ITEMS':result=await api('/api/items?pageSize=30&sort=newest'+(data.q?'&q='+encodeURIComponent(data.q):''));break;
        case'EXT_CREATE_ITEM':
          result=await api('/api/items',{method:'POST',body:JSON.stringify(data.item)});
          if(data.autoEvaluate)result=await api('/api/items/'+result.id+'/evaluate',{method:'POST',body:JSON.stringify({depth:'FLASH'})});
          break;
        case'EXT_IMPORT_ITEMS':result=await api('/api/items/import',{method:'POST',body:JSON.stringify({format:'json',items:data.items})});break;
        case'EXT_LINK_1688':
          await api('/api/items/'+data.id+'/sources',{method:'POST',body:JSON.stringify(data.source)});
          result=data.priceYuan!=null?await api('/api/items/'+data.id,{method:'PATCH',body:JSON.stringify({supplyPriceYuan:data.priceYuan,supplyUrl1688:data.url})}):await api('/api/items/'+data.id);
          break;
        case'EXT_LIST_SHOPS':result=await api('/api/shops');break;
        case'EXT_ADD_SHOP':result=await api('/api/shops',{method:'POST',body:JSON.stringify(data.shop)});break;
        case'EXT_GET_PATROL_STATE':result=state;break;
        case'EXT_STOP_PATROL':state.running=false;state.message='巡检已停止';broadcastPatrolState();result={...state};break;
        case'EXT_START_PATROL':if(!state.running)void patrol();result={...state};break;
        default:result=null;
      }
      sendResponse({ok:true,data:result});
    }catch(error){sendResponse({ok:false,error:error instanceof Error?error.message:'请求失败'})}
  })();
  return true;
});

async function patrol(){
  state.running=true;state.paused=false;state.index=0;state.total=0;state.message='正在读取对标店铺...';broadcastPatrolState();
  try{
    const shops=(await api('/api/shops')).filter(shop=>shop.platform==='taobao'&&shop.enabled);
    state.total=shops.length;broadcastPatrolState();
    if(!shops.length){state.message='对标男装店铺库暂无已启用的淘宝店铺，请先在工作台添加或到淘宝店铺页点击「收藏为对标店」';broadcastPatrolState();return}
    for(state.index=0;state.index<shops.length&&state.running;state.index++){
      const shop=shops[state.index];state.message='正在巡检 '+shop.shopName;broadcastPatrolState();
      const url=shop.shopUrl.replace(/\/$/,'')+'/search.htm?orderType=hotsell_desc';
      if(!state.tabId)state.tabId=(await chrome.tabs.create({url,active:false})).id;
      else await chrome.tabs.update(state.tabId,{url,active:false});
      await waitForTab(state.tabId);
      if(!state.running)break;
      let result;
      try{result=await chrome.tabs.sendMessage(state.tabId,{type:'CONTENT_EXTRACT_SHOP_PATROL'})}
      catch{state.running=false;state.paused=true;state.message='页面发生跳转或触发安全验证，请先在打开的标签页登录/验证后再试';broadcastPatrolState();await chrome.tabs.update(state.tabId,{active:true});break}
      if(result.blocked){state.running=false;state.paused=true;state.message='登录或验证码拦截，巡检已暂停'+(result.reason?'：'+result.reason:'');await chrome.tabs.update(state.tabId,{active:true});break}
      const imported=await api('/api/items/import',{method:'POST',body:JSON.stringify({format:'json',items:result.items||[]})});
      await api('/api/shops/'+shop.id,{method:'PATCH',body:JSON.stringify({lastPatrolledAt:new Date().toISOString()})});
      state.message='已巡检 '+shop.shopName+'：'+(imported.importedCount||0)+' 条商品';broadcastPatrolState();
      await new Promise(resolve=>setTimeout(resolve,3000));
    }
    if(!state.paused)state.message=state.running?'巡检完成':'巡检已停止';
  }catch(error){state.message='巡检失败：'+(error instanceof Error?error.message:'请求失败')}
  finally{state.running=false;broadcastPatrolState()}
}

function broadcastPatrolState(){chrome.runtime.sendMessage({type:'EXT_PATROL_STATE',data:{...state}}).catch(()=>{})}
function broadcastSourcingState(){chrome.runtime.sendMessage({type:'EXT_SOURCING_STATE',data:{...sourcingState}}).catch(()=>{})}
function isSupportedPageUrl(rawUrl){try{const url=new URL(rawUrl);return /^https?:$/.test(url.protocol)&&/(^|\.)(taobao\.com|tmall\.com|tmall\.hk|1688\.com)$/.test(url.hostname)}catch{return false}}

async function openActivePanel(){
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if(!tab?.id||!isSupportedPageUrl(tab.url))throw Error('当前标签页不是淘宝、天猫或 1688 页面，请先打开对应页面再提取');
  try{await chrome.tabs.sendMessage(tab.id,{type:'CONTENT_OPEN_PANEL'})}
  catch{await chrome.scripting.insertCSS({target:{tabId:tab.id},files:['content.css']}).catch(()=>{});await chrome.scripting.executeScript({target:{tabId:tab.id},files:['config.js','adapters/taobao.js','adapters/1688.js','content.js']});await chrome.tabs.sendMessage(tab.id,{type:'CONTENT_OPEN_PANEL'})}
  return {opened:true};
}

function waitForTab(tabId){
  return new Promise((resolve,reject)=>{
    let done=false;
    const finish=error=>{if(done)return;done=true;clearTimeout(timer);chrome.tabs.onUpdated.removeListener(listener);error?reject(error):resolve()};
    const listener=(id,info)=>{if(id===tabId&&info.status==='complete')finish()};
    const timer=setTimeout(()=>finish(Error('店铺页面加载超时，请检查登录状态后重试')),25000);
    chrome.tabs.onUpdated.addListener(listener);chrome.tabs.get(tabId).then(tab=>{if(tab.status==='complete')finish()},finish);
  }).then(()=>new Promise(resolve=>setTimeout(resolve,3500)));
}

async function runSourcingJob(jobId){
  if(sourcingTaskActive)return sourcingState;
  sourcingTaskActive=true;sourcingState={...sourcingState,running:true,jobId,paused:false,message:'正在认领 AI 找品任务...'};broadcastSourcingState();
  const route='/api/sourcing-jobs/'+encodeURIComponent(jobId),post=(suffix,data={})=>api(route+suffix,{method:'POST',body:JSON.stringify(data)});
  let claimed=false;
  try{
    const client=await cfg();
    let job;
    try{({job}=await post('/claim',{clientId:client.clientId}));claimed=true}
    catch(error){
      sourcingState.running=false;sourcingState.paused=false;
      sourcingState.message=error?.statusCode===409?'该找品任务属于其他运营浏览器，请切换到任务创建浏览器继续':'任务未能认领，请检查任务状态后重试';
      broadcastSourcingState();return sourcingState;
    }
    const perKeyword=Math.max(8,Math.ceil(job.targetCount/Math.max(1,job.keywords.length))+2);
    for(let index=job.currentKeywordIndex||0;index<job.keywords.length;index++){
      const {job:latest}=await api(route);
      if(!sourcingState.running||latest.status!=='COLLECTING'||latest.capturedCount>=latest.targetCount)break;
      const plan=job.keywords[index];sourcingState.message='正在搜索「'+plan.keyword+'」（'+(index+1)+'/'+job.keywords.length+'）';broadcastSourcingState();
      const url=TaobaoAdapter.buildSearchUrl(plan.keyword,plan.sort);
      try{if(!sourcingState.tabId)throw Error('新建标签页');await chrome.tabs.update(sourcingState.tabId,{url,active:false})}
      catch{sourcingState.tabId=(await chrome.tabs.create({url,active:false})).id}
      await waitForTab(sourcingState.tabId);if(!sourcingState.running)break;
      let result;
      try{result=await chrome.tabs.sendMessage(sourcingState.tabId,{type:'CONTENT_EXTRACT_SEARCH_AUTO',limit:perKeyword})}
      catch{await chrome.scripting.insertCSS({target:{tabId:sourcingState.tabId},files:['content.css']}).catch(()=>{});await chrome.scripting.executeScript({target:{tabId:sourcingState.tabId},files:['config.js','adapters/taobao.js','adapters/1688.js','content.js']});result=await chrome.tabs.sendMessage(sourcingState.tabId,{type:'CONTENT_EXTRACT_SEARCH_AUTO',limit:perKeyword})}
      if(!sourcingState.running)break;
      if(result?.blocked){await post('/pause',{reason:result.reason||'遇到登录或验证码拦截',keywordIndex:index});sourcingState.running=false;sourcingState.paused=true;sourcingState.message='遇到登录或验证码，请在淘宝标签页完成验证后点「继续执行」';broadcastSourcingState();await chrome.tabs.update(sourcingState.tabId,{active:true}).catch(()=>{});return sourcingState}
      if(!result||result.error)throw Error('页面提取失败，请刷新淘宝页面后继续');
      const batch=await post('/batch',{keywordIndex:index,keyword:plan.keyword,category:plan.category,items:result.items||[]});
      sourcingState.message='已采集「'+plan.keyword+'」，累计 '+batch.job.capturedCount+' 款';broadcastSourcingState();
      if(batch.job.capturedCount>=job.targetCount)break;
      await new Promise(resolve=>setTimeout(resolve,5000));
    }
    const {job:latest}=await api(route);
    if(sourcingState.running&&!sourcingState.paused&&latest.status==='COLLECTING'){await post('/finish-collection',{awaitEvaluation:false});sourcingState.message='采集完成，后端正在运行 DeepSeek 看图初筛'}
  }catch{
    const latest=claimed?await api(route).catch(()=>null):null;
    if(latest?.job?.status==='COLLECTING')await post('/pause',{reason:'页面加载或采集失败，请检查淘宝标签页后继续'}).catch(()=>{});
    sourcingState.paused=latest?.job?.status==='COLLECTING';sourcingState.message='自动找品中断，请检查任务状态后继续';
  }finally{sourcingState.running=false;sourcingTaskActive=false;broadcastSourcingState()}
  return sourcingState;
}

chrome.alarms.create('mwext_sourcing_poll',{periodInMinutes:0.5});
chrome.alarms.onAlarm.addListener(async alarm=>{
  if(alarm.name!=='mwext_sourcing_poll'||sourcingTaskActive||sourcingAuthRejected)return;
  try{const client=await cfg();if(!client.authToken)return;const result=await api('/api/sourcing-jobs/pending?clientId='+encodeURIComponent(client.clientId));if(result?.job?.status==='QUEUED')void runSourcingJob(result.job.id)}catch{}
});
