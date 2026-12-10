importScripts('config.js');
importScripts('adapters/taobao.js');

const state={running:false,paused:false,index:0,total:0,message:'待命',tabId:null};
const cfg=()=>MenswearExtConfig.getConfig();
let sourcingState={running:false,jobId:null,paused:false,message:'待命',tabId:null};
let sourcingTaskActive=false;
let sourcingAuthRejected=false;

async function api(endpoint,options={},requestConfig){
  const c=requestConfig??await cfg();
  const headers={'content-type':'application/json',...(options.headers||{})};
  if(c.authToken)headers.Authorization='Bearer '+c.authToken;
  const response=await fetch(c.apiBaseUrl+endpoint,{...options,credentials:'include',headers});
  if(response.status===401){sourcingAuthRejected=true;const error=Error('登录已过期或未登录，请先在工作台登录账号');error.statusCode=401;throw error}
  if(!response.ok){const error=Error('请求失败 '+response.status);error.statusCode=response.status;throw error}
  return response.status===204?null:response.json();
}

const IMAGE_SEARCH_1688_URL='https://s.1688.com/youyuan/index.htm';

function bytesToBase64(bytes){
  let binary='';
  const chunkSize=0x8000;
  for(let offset=0;offset<bytes.length;offset+=chunkSize)binary+=String.fromCharCode(...bytes.subarray(offset,offset+chunkSize));
  return btoa(binary);
}

async function fetchImageDataUrl(imageUrl){
  if(typeof imageUrl!=='string'||!imageUrl.trim())return {imageDataUrl:'',mimeType:''};
  const c=await cfg();
  const headers={};
  let url=imageUrl.trim();
  if(url.startsWith('/api/')){
    if(!/^\/api\/images\/[A-Za-z0-9._-]+$/.test(url))throw Error('商品主图地址无效');
    url=c.apiBaseUrl.replace(/\/$/,'')+url;
    if(c.authToken)headers.Authorization='Bearer '+c.authToken;
  }else{
    let image;
    try{image=new URL(url)}catch{throw Error('商品主图地址无效')}
    const allowedImageHost=/(^|\.)(alicdn\.com|1688\.com|tbcdn\.cn)$/.test(image.hostname);
    if(image.protocol!=='https:'||!allowedImageHost)throw Error('商品主图来源不受支持');
  }
  const response=await fetch(url,{headers,credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error('商品主图下载失败');
  const declaredLength=Number(response.headers?.get?.('content-length')||0);
  if(declaredLength>8*1024*1024)throw Error('商品主图超过 8 MB，无法自动上传');
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(bytes.length>8*1024*1024)throw Error('商品主图超过 8 MB，无法自动上传');
  const mimeType=(response.headers?.get?.('content-type')||'image/jpeg').split(';')[0].trim().toLowerCase();
  if(!/^image\/(jpeg|png|webp|gif)$/.test(mimeType))throw Error('商品主图格式不受支持');
  return {imageDataUrl:'data:'+mimeType+';base64,'+bytesToBase64(bytes),mimeType};
}

const PDD_CATEGORY_URL='https://mms.pinduoduo.com/goods/category';
const PDD_DRAFT_ID=/^[A-Za-z0-9-]+$/;
const PDD_ASSET_ID=/^[A-Za-z0-9_-]+$/;
const PDD_IMAGE_LIMIT=12*1024*1024;
const PDD_IMAGE_HOST=/(^|\.)(alicdn\.com|1688\.com|tbcdn\.cn)$/;
const PDD_MESSAGE_TYPES=['EXT_GET_PDD_DRAFT','EXT_FETCH_PDD_ASSET','EXT_COMPLETE_PDD_DRAFT','EXT_CLEAR_PDD_DRAFT','EXT_UPDATE_PDD_DRAFT_STATE'];
function isValidPddDraftUrl(value){try{const url=new URL(value);return url.protocol==='https:'&&url.hostname==='mms.pinduoduo.com'&&!url.username&&!url.password}catch{return false}}
async function fetchPddAssetData(data){
  const current=await cfg(),active=current.activePddDraft;
  if(!active)throw Error('当前没有待执行的拼多多草稿');
  const headers={};let url,filename='image.jpg';
  if(typeof data.draftId==='string'&&data.draftId&&typeof data.assetId==='string'&&data.assetId){
    if(!PDD_DRAFT_ID.test(data.draftId)||!PDD_ASSET_ID.test(data.assetId))throw Error('拼多多素材标识无效');
    if(active.draftId!==data.draftId)throw Error('拼多多草稿任务已更换');
    url=current.apiBaseUrl.replace(/\/$/,'')+'/api/pdd-drafts/'+encodeURIComponent(data.draftId)+'/assets/'+encodeURIComponent(data.assetId);
    if(current.authToken)headers.Authorization='Bearer '+current.authToken;
  }else if(typeof data.imageUrl==='string'&&data.imageUrl.trim()){
    const imageUrl=data.imageUrl.trim();
    if(imageUrl.startsWith('/api/')){
      if(!/^\/api\/images\/[A-Za-z0-9._-]+$/.test(imageUrl))throw Error('商品图片地址无效');
      url=current.apiBaseUrl.replace(/\/$/,'')+imageUrl;if(current.authToken)headers.Authorization='Bearer '+current.authToken;
    }else{
      let image;try{image=new URL(imageUrl)}catch{throw Error('商品图片地址无效')}
      if(image.protocol!=='https:'||image.username||image.password||image.port||!PDD_IMAGE_HOST.test(image.hostname))throw Error('商品图片来源不受支持');
      url=image.href;filename=decodeURIComponent(image.pathname.split('/').pop()||'image.jpg');
    }
  }else throw Error('缺少拼多多素材地址');
  const response=await fetch(url,{headers,credentials:headers.Authorization?'include':'omit',redirect:'error',signal:AbortSignal.timeout(12000)});
  if(!response.ok){const error=Error('拼多多素材下载失败');error.statusCode=response.status;throw error}
  const declaredLength=Number(response.headers?.get?.('content-length')||0);if(declaredLength>PDD_IMAGE_LIMIT)throw Error('拼多多素材超过 12 MB，无法自动上传');
  const bytes=new Uint8Array(await response.arrayBuffer());if(bytes.length>PDD_IMAGE_LIMIT)throw Error('拼多多素材超过 12 MB，无法自动上传');
  const mimeType=(response.headers?.get?.('content-type')||'image/jpeg').split(';')[0].trim().toLowerCase();if(!/^image\/(jpeg|png|webp|gif)$/.test(mimeType))throw Error('拼多多素材格式不受支持');
  const disposition=response.headers?.get?.('content-disposition')||'';const encodedName=disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];const plainName=disposition.match(/filename="?([^";]+)"?/i)?.[1];
  if(encodedName){try{filename=decodeURIComponent(encodedName)}catch{filename='image.jpg'}}else if(plainName)filename=plainName;
  filename=String(filename).split(/[\\/]/).pop().replace(/[\r\n"\\]/g,'').slice(0,255)||'image.jpg';
  return {ok:true,base64:bytesToBase64(bytes),mimeType,filename};
}
async function clearPddDraft(expected){
  if(expected){const current=(await cfg()).activePddDraft;if(current?.draftId!==expected.draftId||current.savedAt!==expected.savedAt)return current}
  await MenswearExtConfig.saveConfig({activePddDraft:null},undefined,expected);return null;
}

async function send1688ImageSearch(tabId,message){
  const tab=await chrome.tabs.get(tabId);
  if(!is1688SearchTab(tab))return;
  try{return await chrome.tabs.sendMessage(tabId,message,{frameId:0})}
  catch{
    const current=await chrome.tabs.get(tabId);
    if(!is1688SearchTab(current))return;
    await chrome.scripting.insertCSS({target:{tabId},files:['content.css']}).catch(()=>{});
    await chrome.scripting.executeScript({target:{tabId},files:['config.js','adapters/taobao.js','adapters/1688.js','content.js']});
    return chrome.tabs.sendMessage(tabId,message,{frameId:0});
  }
}

function is1688SearchTab(tab){
  try{return new URL(tab.url).origin==='https://s.1688.com'}catch{return false}
}

function normalize1688Target(data){
  const itemId=typeof data.itemId==='string'?data.itemId.trim():'';
  const title=typeof data.title==='string'?data.title.trim():'';
  if(!itemId||!title)throw Error('缺少正在核价的商品信息');
  let imageUrl=typeof data.imageUrl==='string'?data.imageUrl:'';
  if(imageUrl&&!imageUrl.startsWith('/api/')){
    try{const image=new URL(imageUrl);if(image.protocol!=='https:'||!/(^|\.)(alicdn\.com|1688\.com|tbcdn\.cn)$/.test(image.hostname))imageUrl=''}catch{imageUrl=''}
  }
  if(imageUrl.startsWith('/api/')&&!/^\/api\/images\/[A-Za-z0-9._-]+$/.test(imageUrl))imageUrl='';
  let fallbackSearchUrl='';
  try{const fallback=new URL(data.fallbackSearchUrl);if(fallback.protocol==='https:'&&fallback.hostname==='s.1688.com')fallbackSearchUrl=fallback.href}catch{}
  return {itemId,title,imageUrl,sourcePriceYuan:typeof data.sourcePriceYuan==='number'&&Number.isFinite(data.sourcePriceYuan)?data.sourcePriceYuan:null,fallbackSearchUrl,savedAt:Date.now()};
}

chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  (async()=>{
    try{
      const data=message.data||{};
      if(message.type==='EXT_START_PDD_DRAFT'){
        if(!sender.tab)throw Error('请从工作台发起拼多多草稿任务');
        const {webBaseUrl}=await cfg();const origin=sender.url?new URL(sender.url).origin:'';
        const localWorkbench=['http://127.0.0.1:5173','http://localhost:5173'];
        if(origin!==webBaseUrl&&!(localWorkbench.includes(origin)&&localWorkbench.includes(webBaseUrl)))throw Error('请从扩展中配置的工作台地址操作');
      }
      if(PDD_MESSAGE_TYPES.includes(message.type)){
        let url;try{url=new URL(sender.url||'')}catch{}
        if(!sender.tab||url?.protocol!=='https:'||url?.hostname!=='mms.pinduoduo.com')throw Error('该操作只能从拼多多商家后台发起');
      }
      if(sender.tab&&['EXT_GET_CLIENT_INFO','EXT_SYNC_AUTH','EXT_RUN_SOURCING_JOB','EXT_RESUME_SOURCING_JOB','EXT_STOP_SOURCING_JOB','EXT_START_1688_IMAGE_SEARCH'].includes(message.type)){
        const {webBaseUrl}=await cfg();
        const origin=sender.url?new URL(sender.url).origin:'';
        const localWorkbench=['http://127.0.0.1:5173','http://localhost:5173'];
        if(origin!==webBaseUrl&&!(localWorkbench.includes(origin)&&localWorkbench.includes(webBaseUrl)))throw Error('请从扩展中配置的工作台地址操作');
      }
      if(sender.tab&&['EXT_GET_1688_TARGET','EXT_GET_1688_IMAGE_DATA','EXT_LINK_1688','EXT_SET_1688_TARGET','EXT_CLEAR_1688_TARGET'].includes(message.type)){
        let url;try{url=new URL(sender.url||'')}catch{}
        if(url?.protocol!=='https:'||!/(^|\.)1688\.com$/.test(url.hostname))throw Error('该操作只能从 1688 页面发起');
      }
      let result;
      switch(message.type){
        case'EXT_GET_CLIENT_INFO':{const c=await cfg();result={version:chrome.runtime.getManifest().version,clientId:c.clientId,operatorName:c.operatorName,authUser:c.authUser||null,hasAuth:Boolean(c.authToken)};break}
        case'EXT_GET_PDD_DRAFT':{
          const active=(await cfg()).activePddDraft;if(!active){result=null;break}
          let draft;try{draft=await api('/api/pdd-drafts/'+encodeURIComponent(active.draftId))}catch(error){if(error?.statusCode===404){await clearPddDraft(active);result=null;break}throw error}
          if(draft?.status!=='IN_PROGRESS'||draft.id!==active.draftId){await clearPddDraft(active);result=null;break}
          result={state:active,draft};break;
        }
        case'EXT_UPDATE_PDD_DRAFT_STATE':{
          const active=(await cfg()).activePddDraft;if(!active)throw Error('当前没有待执行的拼多多草稿');
          if(data.draftId&&data.draftId!==active.draftId)throw Error('拼多多草稿任务已更换');
          const updated={...active,paused:typeof data.paused==='boolean'?data.paused:active.paused,stepNote:typeof data.stepNote==='string'?data.stepNote.slice(0,500):active.stepNote};
          await MenswearExtConfig.saveConfig({activePddDraft:updated},undefined,active);result=(await cfg()).activePddDraft;break;
        }
        case'EXT_FETCH_PDD_ASSET':result=await fetchPddAssetData(data);break;
        case'EXT_COMPLETE_PDD_DRAFT':{
          const active=(await cfg()).activePddDraft;if(!active||data.draftId!==active.draftId)throw Error('拼多多草稿任务已更换或不存在');
          if(data.pddDraftUrl&&!isValidPddDraftUrl(data.pddDraftUrl))throw Error('草稿链接必须指向 https://mms.pinduoduo.com');
          const body={status:data.status,pddDraftUrl:data.pddDraftUrl||undefined,error:data.error||undefined};
          result=await api('/api/pdd-drafts/'+encodeURIComponent(active.draftId)+'/complete',{method:'POST',body:JSON.stringify(body)});await clearPddDraft(active);break;
        }
        case'EXT_CLEAR_PDD_DRAFT':{
          const active=(await cfg()).activePddDraft;
          if(!active){result=null;break}
          if(data.draftId!==active.draftId)throw Error('拼多多草稿任务已更换或不存在');
          if(data.cancelRemote===true){if(!PDD_DRAFT_ID.test(data.draftId))throw Error('拼多多草稿编号无效');result=await api('/api/pdd-drafts/'+encodeURIComponent(data.draftId)+'/complete',{method:'POST',body:JSON.stringify({status:'CANCELLED'})})}else result=null;
          await clearPddDraft(active);break;
        }
        case'EXT_START_PDD_DRAFT':{
          const draftId=typeof data.draftId==='string'?data.draftId.trim():'';if(!draftId||!PDD_DRAFT_ID.test(draftId))throw Error('拼多多草稿编号无效');
          const draft=await api('/api/pdd-drafts/'+encodeURIComponent(draftId));if(draft?.id!==draftId||draft.status!=='IN_PROGRESS')throw Error('拼多多草稿不存在或已结束');
          const active={draftId,itemId:draft.itemId,title:draft.title,savedAt:Date.now(),paused:false,stepNote:'已创建拼多多草稿任务'};await MenswearExtConfig.saveConfig({activePddDraft:active});
          let tab;try{tab=await chrome.tabs.create({url:PDD_CATEGORY_URL,active:true})}catch(error){await clearPddDraft(active);throw error}
          result={started:true,draftId,tabId:tab?.id??null};break;
        }
        case'EXT_GET_1688_TARGET':{const c=await cfg();result=c.active1688Target||null;break}
        case'EXT_GET_1688_IMAGE_DATA':{
          if(!sender.tab)throw Error('该操作只能从 1688 页面发起');
          const {active1688Target}=await cfg();
          if(!active1688Target?.imageUrl)throw Error('当前商品没有可下载的主图');
          if(active1688Target.itemId!==data.itemId||active1688Target.savedAt!==data.savedAt)throw Error('核价商品已更换，请刷新面板后重试');
          result=await fetchImageDataUrl(active1688Target.imageUrl);
          break;
        }
        case'EXT_CLEAR_1688_TARGET':
          await MenswearExtConfig.saveConfig({active1688Target:null},data.itemId?data:undefined);result=null;break;
        case'EXT_SET_1688_TARGET':{const target=normalize1688Target(data);await MenswearExtConfig.saveConfig({active1688Target:target});result=target;break}
        case'EXT_START_1688_IMAGE_SEARCH':{
          const target=normalize1688Target(data);
          await MenswearExtConfig.saveConfig({active1688Target:target});
          const image=await fetchImageDataUrl(target.imageUrl).catch(()=>({imageDataUrl:'',mimeType:''}));
          const tab=await chrome.tabs.create({url:IMAGE_SEARCH_1688_URL,active:true});
          if(!tab?.id)throw Error('无法打开 1688 图搜页面');
          await waitForTab(tab.id,0).catch(()=>{});
          const current=(await cfg()).active1688Target;
          if(current?.itemId===target.itemId&&current.savedAt===target.savedAt){
            await send1688ImageSearch(tab.id,{type:'CONTENT_RUN_1688_IMAGE_SEARCH',data:{target,imageDataUrl:image.imageDataUrl,mimeType:image.mimeType,fallbackSearchUrl:target.fallbackSearchUrl}}).catch(()=>{});
          }
          result={started:true};
          break;
        }
        case'EXT_SYNC_AUTH':{
          const user=data.user||null,token=data.token||'',current=await cfg();
          const accountChanged=!token||current.authUser?.id!==user?.id;
          await MenswearExtConfig.saveConfig({authToken:token,authUser:user,...(user?.displayName?{operatorName:user.displayName}:{}),...(accountChanged?{active1688Target:null,activePddDraft:null}:{})});
          sourcingAuthRejected=!token;result={ok:true};break;
        }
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
        case'EXT_LINK_1688':{
          const requestConfig=await cfg();
          const target=requestConfig.active1688Target;
          const matchesTarget=target?.itemId===data.id;
          if(data.targetSavedAt!=null&&(!matchesTarget||target.savedAt!==data.targetSavedAt))throw Error('核价商品已更换，请刷新面板后重试');
          const route='/api/items/'+encodeURIComponent(data.id);
          const offer=new URL(data.url);
          if(offer.origin!=='https://detail.1688.com'||!offer.pathname.startsWith('/offer/'))throw Error('请输入有效的 1688 货源链接');
          if(!Number.isFinite(data.priceYuan)||data.priceYuan<=0)throw Error('请输入大于 0 的有效供货价');
          const source=await api(route+'/sources',{method:'POST',body:JSON.stringify({...data.source,platform:'1688',url:offer.href,priceYuan:data.priceYuan})},requestConfig);
          try{
            result=await api(route,{method:'PATCH',body:JSON.stringify({supplyPriceYuan:data.priceYuan,supplyUrl1688:offer.href})},requestConfig);
          }catch(error){
            if(source?.id)await api(route+'/sources/'+encodeURIComponent(source.id),{method:'DELETE'},requestConfig).catch(()=>{});
            throw error;
          }
          if(data.clearTarget!==false&&matchesTarget)await MenswearExtConfig.saveConfig({active1688Target:null},target);
          break;
        }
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

function waitForTab(tabId,settleMs=3500){
  return new Promise((resolve,reject)=>{
    let done=false;
    const finish=error=>{if(done)return;done=true;clearTimeout(timer);chrome.tabs.onUpdated.removeListener(listener);error?reject(error):resolve()};
    const listener=(id,info)=>{if(id===tabId&&info.status==='complete')finish()};
    const timer=setTimeout(()=>finish(Error('店铺页面加载超时，请检查登录状态后重试')),25000);
    chrome.tabs.onUpdated.addListener(listener);chrome.tabs.get(tabId).then(tab=>{if(tab.status==='complete')finish()},finish);
  }).then(()=>settleMs?new Promise(resolve=>setTimeout(resolve,settleMs)):undefined);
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
