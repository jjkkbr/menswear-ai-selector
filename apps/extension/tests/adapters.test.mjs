import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import vm from 'node:vm';
const require=createRequire(import.meta.url);
require('../adapters/taobao.js');const taobao=globalThis.TaobaoAdapter;
require('../adapters/1688.js');const a1688=globalThis.Supply1688Adapter;
require('../adapters/pdd.js');const pdd=globalThis.MenswearPddAdapter;

test('numbers, image and date normalization',()=>{assert.equal(taobao.parseSalesCount('2万+人付款'),20000);assert.equal(taobao.parseSalesCount('1.5千'),1500);assert.equal(taobao.parseSalesCount('已售328'),328);assert.equal(taobao.parseSalesCount('300+'),300);assert.equal(taobao.parsePriceYuan('¥128.50'),128.5);assert.equal(taobao.parsePriceYuan('￥ 89'),89);assert.match(taobao.normalizeImageUrl('//img.alicdn.com/a_200x200.jpg'),/^https:/);assert.ok(taobao.normalizeDateText('昨天',new Date('2026-12-03T12:00:00Z')))});
test('freshness and URL classification',()=>{assert.equal(taobao.classifyReviewFreshness(['昨天'],new Date('2026-12-03')), 'RECENT');assert.equal(taobao.isSearchPage('https://s.taobao.com/search?q=x'),true);assert.equal(taobao.isShopPage('https://shop.taobao.com/search.htm'),true);assert.equal(taobao.isProductPage('https://item.taobao.com/item.htm?id=1'),true);assert.match(taobao.buildShopPatrolUrl('https://shop.taobao.com/'),/search\.htm\?orderType=hotsell_desc/);assert.equal(a1688.isOfferPage('https://detail.1688.com/offer/2.html'),true);assert.equal(a1688.isSearchPage('https://s.1688.com/selloffer/'),true);assert.equal(a1688.detectCaptchaOrLogin({body:{innerText:'请登录'}},{hostname:'detail.1688.com'}).blocked,true);assert.equal(a1688.detectCaptchaOrLogin({body:{innerText:'正常'}},{hostname:'detail.1688.com'}).blocked,false);assert.equal(taobao.detectCaptchaOrLogin({body:{innerText:'请登录'}},{hostname:'item.taobao.com'}).blocked,true);assert.equal(taobao.detectCaptchaOrLogin({body:{innerText:'正常'}},{hostname:'item.taobao.com'}).blocked,false)});
test('review freshness rejects future dates and item snippets are strings',()=>{assert.equal(taobao.classifyReviewFreshness(['2027年1月1日'],new Date('2026-12-03')),'STALE');assert.equal(taobao.classifyReviewFreshness([],new Date('2026-12-03')),'UNKNOWN');assert.equal(typeof taobao.extractProductDetail,'function')});

test('detail uses dedicated sales and string review snippets',()=>{const oldDoc=globalThis.document,oldLoc=globalThis.location;try{globalThis.location={href:'https://item.taobao.com/item.htm?id=1',origin:'https://item.taobao.com',pathname:'/item.htm'};globalThis.document={title:'男装',body:{innerText:'999999 无关数字'},querySelector:s=>s.includes('mainTitle')?{textContent:'商务男装'}:s.includes('priceText')?{textContent:'128.50'}:s.includes('salesDesc')?{textContent:'已售328'}:null,querySelectorAll:()=>[{innerText:'穿着舒适 今天',querySelector:()=>({textContent:'今天'})}]};const item=taobao.extractProductDetail();assert.equal(item.totalSales,328);assert.equal(item.sourcePriceYuan,128.5);assert.deepEqual(item.reviewSnippets,['穿着舒适 今天']);assert.equal(item.reviewFreshness,'RECENT');}finally{globalThis.document=oldDoc;globalThis.location=oldLoc}});
test('Chinese dates and all adapter functions',()=>{const now=new Date('2026-12-03T12:00:00Z');for(const date of ['今天','昨天','前天','2小时前','5分钟前','3天前','2026年12月1日'])assert.ok(taobao.normalizeDateText(date,now));for(const api of [taobao,a1688])for(const value of Object.values(api))assert.equal(typeof value,'function')});

 test('worker imports configuration first',async()=>{const {readFile}=await import('node:fs/promises');assert.match(await readFile(new URL('../background.js',import.meta.url),'utf8'),/^importScripts\('config.js'\)/)});
test('SEM search and advertising links',()=>{assert.equal(taobao.isSearchPage('https://uland.taobao.com/sem/tbsearch?keyword=%E6%B5%81%E8%A1%8C%E7%94%B7%E8%A3%85'),true);assert.equal(taobao.isCandidateProductHref('https://click.simba.taobao.com/cc_im?p=123'),true)});
test('SEM lazy image card extraction',()=>{const old=globalThis.document;try{const link={href:'//click.simba.taobao.com/cc_im?p=123',textContent:'夏季商务休闲男装',getAttribute:()=>null};const card={innerText:'夏季商务休闲男装\n¥99.90\n1万+人付款\n安吉工作室',querySelectorAll:()=>[link],querySelector:s=>s==='img'?{getAttribute:k=>k==='data-src'?'//img.alicdn.com/a.jpg':null}:s==='[title]'?{getAttribute:()=> '夏季商务休闲男装'}:null};globalThis.document={querySelectorAll:s=>s==='a[href]'?[]:[card]};const items=taobao.extractSearchProducts();assert.equal(items.length,1);assert.equal(items[0].sourcePriceYuan,99.9);assert.equal(items[0].totalSales,10000);assert.equal(items[0].shopName,'安吉工作室');assert.equal(items[0].imageUrl,'https://img.alicdn.com/a.jpg');assert.match(items[0].productUrl,/^https:/)}finally{globalThis.document=old}});

test('build Taobao search URL and workbench bridge manifest',async()=>{assert.equal(taobao.buildSearchUrl('秋冬男装 夹克','sale-desc'),'https://s.taobao.com/search?q=%E7%A7%8B%E5%86%AC%E7%94%B7%E8%A3%85%20%E5%A4%B9%E5%85%8B&sort=sale-desc');const manifest=JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../manifest.json',import.meta.url),'utf8'));assert.ok(manifest.permissions.includes('alarms'));assert.ok(manifest.host_permissions.includes('https://*.alicdn.com/*'));assert.ok(manifest.host_permissions.includes('https://*.tbcdn.cn/*'));for(const origin of ['http://127.0.0.1:5173/*','http://localhost:5173/*'])assert.ok(manifest.content_scripts.some(x=>x.js?.includes('workbench-bridge.js')&&x.matches.includes(origin)));});
test('background imports shared Taobao URL builder',async()=>{const {readFile}=await import('node:fs/promises');assert.match(await readFile(new URL('../background.js',import.meta.url),'utf8'),/importScripts\('adapters\/taobao.js'\)/)});
test('extension assigns and preserves a stable client id',async()=>{
  const {readFile}=await import('node:fs/promises');
  const source=await readFile(new URL('../config.js',import.meta.url),'utf8');
  const saved={},storage={local:{get:async defaults=>Object.fromEntries(Object.entries(defaults).map(([key,value])=>[key,saved[key]??value])),set:async value=>Object.assign(saved,value)}};
  let generated=0;
  const worker={chrome:{storage},importScripts(){},URL,crypto:{randomUUID:()=>{generated++;return '12345678-abcd-ef01-2345-6789abcdef01'}}};
  const popup={chrome:{storage,runtime:{sendMessage:async()=>({ok:true,data:await worker.MenswearExtConfig.getConfig()})}},URL};
  vm.runInNewContext(source,worker);
  vm.runInNewContext(source,popup);
  const [first,again]=await Promise.all([popup.MenswearExtConfig.getConfig(),worker.MenswearExtConfig.getConfig()]);
  assert.equal(first.clientId,'ext-12345678-abcd-ef01-2345-6789abcdef01');
  assert.equal(again.clientId,first.clientId);
  assert.equal(first.operatorName,'');
  assert.equal(first.authToken,'');
  assert.equal(first.authUser,null);
  const authUser={id:'operator-1',username:'operator1',displayName:'小林',role:'OPERATOR'};
  const updated=await popup.MenswearExtConfig.saveConfig({operatorName:' 小林 ',apiBaseUrl:'http://192.168.1.10:3100',authToken:'session-token',authUser});
  assert.equal(updated.clientId,first.clientId);
  assert.equal(updated.authToken,'session-token');
  assert.deepEqual({...updated.authUser},authUser);
  const activeTarget={itemId:'item-1',title:'秋冬男装夹克',imageUrl:'/api/images/item-1.jpg',sourcePriceYuan:99,fallbackSearchUrl:'https://s.1688.com/selloffer/offer_search.htm?keywords=x',savedAt:123};
  await popup.MenswearExtConfig.saveConfig({active1688Target:activeTarget});
  assert.deepEqual({...((await worker.MenswearExtConfig.getConfig()).active1688Target)},activeTarget);
  assert.equal((await worker.MenswearExtConfig.getConfig()).apiBaseUrl,'http://192.168.1.10:3100');
  assert.equal((await worker.MenswearExtConfig.getConfig()).authToken,'session-token');
  assert.equal((await worker.MenswearExtConfig.getConfig()).operatorName,'小林');
  const restarted={chrome:{storage},importScripts(){},URL,crypto:worker.crypto};
  vm.runInNewContext(source,restarted);
  assert.equal((await restarted.MenswearExtConfig.getConfig()).clientId,first.clientId);
  assert.equal((await restarted.MenswearExtConfig.getConfig()).authToken,'session-token');
  assert.deepEqual({...((await restarted.MenswearExtConfig.getConfig()).authUser)},authUser);
  assert.deepEqual({...((await restarted.MenswearExtConfig.getConfig()).active1688Target)},activeTarget);
  assert.equal(generated,1);
  const manifest=JSON.parse(await readFile(new URL('../manifest.json',import.meta.url),'utf8'));
  assert.equal(manifest.version,'0.7.0');
});


test('workbench auth sync is origin-checked and updates extension client info',async()=>{
  const {readFile}=await import('node:fs/promises');
  const configSource=await readFile(new URL('../config.js',import.meta.url),'utf8');
  const backgroundSource=await readFile(new URL('../background.js',import.meta.url),'utf8');
  const saved={},listeners=[];
  const storage={local:{get:async defaults=>Object.fromEntries(Object.entries(defaults).map(([key,value])=>[key,saved[key]??value])),set:async value=>Object.assign(saved,value)}};
  const chrome={storage,runtime:{onMessage:{addListener:fn=>listeners.push(fn)},getManifest:()=>({version:'0.7.0'}),sendMessage:async()=>({ok:true})},alarms:{create(){},onAlarm:{addListener(){}}}};
  const worker={chrome,URL,crypto:{randomUUID:()=> '12345678-abcd-ef01-2345-6789abcdef01'},fetch:async()=>({ok:true,status:200,json:async()=>({})}),importScripts(){}};
  vm.runInNewContext(configSource,worker);
  vm.runInNewContext(backgroundSource,worker);
  const send=(message,sender={tab:{id:1},url:'http://127.0.0.1:5173/'})=>new Promise(resolve=>listeners[0](message,sender,resolve));
  const user={id:'operator-1',username:'operator1',displayName:'运营小李',role:'OPERATOR'};
  const synced=await send({type:'EXT_SYNC_AUTH',data:{token:'signed-token',user}});
  assert.equal(synced.ok,true);
  assert.equal(saved.authToken,'signed-token');
  assert.deepEqual({...saved.authUser},user);
  assert.equal(saved.operatorName,'运营小李');
  const info=await send({type:'EXT_GET_CLIENT_INFO'},{});
  assert.equal(info.ok,true);
  assert.equal(info.data.hasAuth,true);
  assert.deepEqual({...info.data.authUser},user);
  assert.equal(info.data.version,'0.7.0');
});


test('1688 detail prefers valid price nodes and rejects blank titles or invalid prices',()=>{
  const oldDocument=globalThis.document,oldLocation=globalThis.location;
  try{
    const title={textContent:'  秋冬商务男装夹克  '},shop={textContent:'优质工厂'},price={textContent:'¥ 128.50'};
    globalThis.location={href:'https://detail.1688.com/offer/1.html',hostname:'detail.1688.com'};
    globalThis.document={title:'详情页',body:{innerText:'活动价 ￥999'},querySelector:selector=>selector==='h1'?title:selector.includes('company-name')?shop:null,querySelectorAll:selector=>selector.includes('price-text')?[price]:[]};
    const detail=a1688.extractOfferDetail();
    assert.equal(detail.title,'秋冬商务男装夹克');
    assert.equal(detail.shopName,'优质工厂');
    assert.equal(detail.priceYuan,128.5);
    globalThis.document={title:' ',body:{innerText:'¥0'},querySelector:()=>null,querySelectorAll:()=>[]};
    assert.equal(a1688.extractOfferDetail().title,'');
    assert.equal(a1688.extractOfferDetail().priceYuan,undefined);
  }finally{globalThis.document=oldDocument;globalThis.location=oldLocation}
});

test('1688 image-search supplier cards are extracted once per offer URL',()=>{
  const oldDocument=globalThis.document,oldLocation=globalThis.location;
  try{
    const makeCard=(title,price,shop)=>({innerText:title+' '+price+' '+shop,querySelector:selector=>selector.includes('title')?{textContent:title}:selector.includes('company-name')||selector.includes('shop-name')?{textContent:shop}:null,querySelectorAll:selector=>selector.includes('price-text')?[{textContent:price}]:[]});
    const first=makeCard('男士秋冬夹克','¥ 68.80','杭州工厂');
    const second=makeCard('商务针织外套','￥0','宁波工厂');
    const anchor=(href,card)=>({href,getAttribute:()=>href,closest:selector=>selector==='.sm-offer-item'?card:null,parentElement:card,textContent:card.innerText});
    const anchors=[anchor('https://detail.1688.com/offer/11.html',first),anchor('https://detail.1688.com/offer/11.html?tracking=duplicate',first),anchor('https://detail.1688.com/offer/12.html',second)];
    globalThis.location={href:'https://s.1688.com/youyuan/index.htm'};
    globalThis.document={querySelectorAll:()=>anchors};
    const suppliers=a1688.extractSearchSuppliers(20);
    assert.equal(suppliers.length,2);
    assert.equal(suppliers[0].priceYuan,68.8);
    assert.equal(suppliers[0].shopName,'杭州工厂');
    assert.equal(suppliers[1].priceYuan,undefined);
    assert.match(suppliers[1].url,/offer\/12/);
    assert.deepEqual(a1688.extractSearchSuppliers(1).map(item=>item.title),['男士秋冬夹克']);
  }finally{globalThis.document=oldDocument;globalThis.location=oldLocation}
});


test('1688 image search persists its active target and enforces the workbench origin',async()=>{
  const {readFile}=await import('node:fs/promises');
  const configSource=await readFile(new URL('../config.js',import.meta.url),'utf8');
  const backgroundSource=await readFile(new URL('../background.js',import.meta.url),'utf8');
  const saved={},listeners=[],created=[],tabMessages=[],fetchCalls=[];
  const storage={local:{get:async defaults=>Object.fromEntries(Object.entries(defaults).map(([key,value])=>[key,saved[key]??value])),set:async value=>Object.assign(saved,value)}};
  const chrome={storage,runtime:{onMessage:{addListener:listener=>listeners.push(listener)},getManifest:()=>({version:'0.7.0'}),sendMessage:async()=>({ok:true})},alarms:{create(){},onAlarm:{addListener(){}}},tabs:{create:async options=>{created.push(options);return {id:77,status:'complete'}},onUpdated:{addListener(){},removeListener(){}},get:async()=>({id:77,status:'complete',url:'https://s.1688.com/youyuan/index.htm'}),sendMessage:async(id,message)=>{tabMessages.push({id,message});return {ok:true}},update:async()=>{}},scripting:{insertCSS:async()=>{},executeScript:async()=>{}}};
  const worker={chrome,URL,Date,AbortSignal,Uint8Array,btoa,crypto:{randomUUID:()=> '12345678-abcd-ef01-2345-6789abcdef01'},fetch:async(url,options={})=>{fetchCalls.push({url,options});return {ok:true,status:200,headers:{get:name=>name==='content-type'?'image/jpeg':null},arrayBuffer:async()=>Uint8Array.from([1,2,3]).buffer,json:async()=>({})}},setTimeout:(callback,delay)=>globalThis.setTimeout(callback,delay>=20000?delay:0),clearTimeout:globalThis.clearTimeout,importScripts(){}};
  vm.runInNewContext(configSource,worker);vm.runInNewContext(backgroundSource,worker);
  const send=(message,sender={tab:{id:1},url:'http://127.0.0.1:5173/'})=>new Promise(resolve=>listeners[0](message,sender,resolve));
  await worker.MenswearExtConfig.saveConfig({authToken:'test-token'});
  const started=await send({type:'EXT_START_1688_IMAGE_SEARCH',data:{itemId:'item-1',title:'秋冬男装夹克',imageUrl:'/api/images/item-1.jpg',sourcePriceYuan:99,fallbackSearchUrl:'https://s.1688.com/selloffer/offer_search.htm?keywords=x'}});
  assert.equal(started.ok,true);assert.equal(created.length,1);assert.equal(created[0].url,'https://s.1688.com/youyuan/index.htm');assert.equal(created[0].active,true);
  assert.equal(saved.active1688Target.itemId,'item-1');assert.equal(typeof saved.active1688Target.savedAt,'number');
  assert.equal(fetchCalls[0].url,'http://127.0.0.1:3100/api/images/item-1.jpg');
  assert.equal(fetchCalls[0].options.headers.Authorization,'Bearer test-token');
  assert.equal(tabMessages[0].message.type,'CONTENT_RUN_1688_IMAGE_SEARCH');
  assert.match(tabMessages[0].message.data.imageDataUrl,/^data:image\/jpeg;base64,/);
  const current=await send({type:'EXT_GET_1688_TARGET'},{ });assert.equal(current.data.itemId,'item-1');
  const forbidden=await send({type:'EXT_START_1688_IMAGE_SEARCH',data:{itemId:'bad',title:'x'}},{tab:{id:2},url:'https://attacker.example/'});
  assert.equal(forbidden.ok,false);assert.equal(created.length,1);
  const imageData=await send({type:'EXT_GET_1688_IMAGE_DATA',data:{itemId:current.data.itemId,savedAt:current.data.savedAt}},{tab:{id:77},url:'https://s.1688.com/youyuan/index.htm'});
  assert.equal(imageData.ok,true);assert.match(imageData.data.imageDataUrl,/^data:image\/jpeg;base64,/);
  const cleared=await send({type:'EXT_CLEAR_1688_TARGET'},{tab:{id:77},url:'https://s.1688.com/youyuan/index.htm'});
  assert.equal(cleared.ok,true);assert.equal(saved.active1688Target,null);
  assert.equal((await send({type:'EXT_GET_1688_TARGET'},{})).data,null);
});

test('1688 link returns updated pricing and clears the target unless retained',async()=>{
  const {readFile}=await import('node:fs/promises');
  const configSource=await readFile(new URL('../config.js',import.meta.url),'utf8');
  const backgroundSource=await readFile(new URL('../background.js',import.meta.url),'utf8');
  const saved={},listeners=[],calls=[];
  const storage={local:{get:async defaults=>Object.fromEntries(Object.entries(defaults).map(([key,value])=>[key,saved[key]??value])),set:async value=>Object.assign(saved,value)}};
  const item={id:'item-2',pricing:{suggestedPddPriceYuan:118.4,netProfitBeforeAdsYuan:59.56,breakEvenRoi:1.99}};
  const chrome={storage,runtime:{onMessage:{addListener:listener=>listeners.push(listener)},getManifest:()=>({version:'0.7.0'}),sendMessage:async()=>({ok:true})},alarms:{create(){},onAlarm:{addListener(){}}}};
  const worker={chrome,URL,Date,Uint8Array,crypto:{randomUUID:()=> '12345678-abcd-ef01-2345-6789abcdef01'},fetch:async(url,options)=>{calls.push({url,options});return {ok:true,status:201,json:async()=>item}},setTimeout,clearTimeout,importScripts(){}};
  vm.runInNewContext(configSource,worker);vm.runInNewContext(backgroundSource,worker);
  const send=message=>new Promise(resolve=>listeners[0](message,{},resolve));
  const target={itemId:'item-2',title:'男装',savedAt:123};
  await worker.MenswearExtConfig.saveConfig({active1688Target:target});
  const payload={id:'item-2',targetSavedAt:123,url:'https://detail.1688.com/offer/2.html',priceYuan:30,source:{title:'男装',shopName:'工厂'}};
  const stale=await send({type:'EXT_LINK_1688',data:{...payload,targetSavedAt:122}});
  assert.equal(stale.ok,false);assert.equal(calls.length,0);
  const linked=await send({type:'EXT_LINK_1688',data:payload});
  assert.equal(linked.ok,true);assert.deepEqual(linked.data.pricing,item.pricing);assert.equal(saved.active1688Target,null);
  assert.equal(calls.length,2);assert.equal(calls[1].options.method,'PATCH');
  assert.deepEqual(JSON.parse(calls[1].options.body),{supplyPriceYuan:30,supplyUrl1688:'https://detail.1688.com/offer/2.html'});
  await worker.MenswearExtConfig.saveConfig({active1688Target:target});
  const retained=await send({type:'EXT_LINK_1688',data:{...payload,clearTarget:false}});
  assert.equal(retained.ok,true);assert.equal(saved.active1688Target.itemId,'item-2');
  const newer={itemId:'item-3',title:'另一款',savedAt:124};
  await Promise.all([worker.MenswearExtConfig.saveConfig({active1688Target:newer}),worker.MenswearExtConfig.saveConfig({active1688Target:null},target)]);
  assert.equal(saved.active1688Target.itemId,'item-3');
});


test('PDD manifest and workbench bridge expose draft filling on supported pages', async () => {
  const { readFile } = await import('node:fs/promises');
  const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.version, '0.7.0');
  assert.ok(manifest.host_permissions.includes('https://mms.pinduoduo.com/*'));
  const script = manifest.content_scripts.find(entry => entry.matches.includes('https://mms.pinduoduo.com/goods/category*'));
  assert.deepEqual(script.matches, ['https://mms.pinduoduo.com/goods/category*', 'https://mms.pinduoduo.com/goods/goods_add/*']);
  assert.deepEqual(script.js, ['config.js', 'adapters/pdd.js', 'pdd-draft.js']);
  const bridge = await readFile(new URL('../workbench-bridge.js', import.meta.url), 'utf8');
  assert.ok(bridge.includes("MWEXT_START_PDD_DRAFT:'EXT_START_PDD_DRAFT'"));
});

test('PDD adapter classifies pages and explicit login or security interstitials', () => {
  assert.equal(pdd.isStep1Page('https://mms.pinduoduo.com/goods/category?source=workbench'), true);
  assert.equal(pdd.isStep2Page('https://mms.pinduoduo.com/goods/goods_add/index'), true);
  assert.equal(pdd.isStep1Page('https://mms.pinduoduo.com/goods/goods_add/index'), false);
  assert.equal(pdd.detectPddBlocked({ body: { innerText: '男士夹克 提交并上架' } }, { hostname: 'mms.pinduoduo.com', pathname: '/goods/goods_add/index' }).blocked, false);
  assert.equal(pdd.detectPddBlocked({ body: { innerText: '账号密码登录' } }, { hostname: 'mms.pinduoduo.com', pathname: '/login' }).blocked, true);
  assert.equal(pdd.detectPddBlocked({ body: { innerText: '安全验证' } }, { hostname: 'mms.pinduoduo.com', pathname: '/goods/category' }).blocked, true);
});

test('PDD save-draft guard rejects every submission or publish control', async () => {
  const next = { tagName: 'BUTTON', id: 'bottomSubmitBtnId', disabled: false, textContent: '下一步', getAttribute: name => name === 'data-tracking-impr-viewid' ? 'confirm_publish_this_type_product' : null };
  assert.equal(pdd.isSafeStep1NextButton(next), true);
  assert.equal(pdd.isSafeStep1NextButton({ ...next, textContent: '提交并上架' }), false);
  const button = ({ id = '', tracking = '', text = '', disabled = false } = {}) => ({ id, disabled, textContent: text, getAttribute: name => name === 'data-tracking-viewid' ? tracking : null });
  assert.equal(pdd.isSafeSaveDraftButton(button({ tracking: 'save_draft', text: '保存草稿' })), true);
  assert.equal(pdd.isSafeSaveDraftButton(null), false);
  assert.equal(pdd.isSafeSaveDraftButton({ tagName: 'DIV', textContent: '保存草稿', getAttribute: () => 'save_draft' }), false);
  assert.equal(pdd.isSafeSaveDraftButton(button({ text: '保存草稿' })), true);
  for (const unsafe of [
    button({ id: 'submit_button', tracking: 'save_draft', text: '保存草稿' }),
    button({ tracking: 'submit_goods', text: '保存草稿' }),
    button({ tracking: 'save_draft', text: '提交' }),
    button({ tracking: 'save_draft', text: '立即上架' }),
    button({ tracking: 'save_draft', text: '发布商品' }),
    button({ tracking: 'save_draft', text: '确认发布' }),
    button({ tracking: 'save_draft', text: '保存草稿', disabled: true }),
    button({ text: '提交并上架' }),
  ]) assert.equal(pdd.isSafeSaveDraftButton(unsafe), false);
  const { readFile } = await import('node:fs/promises');
  const engine = await readFile(new URL('../pdd-draft.js', import.meta.url), 'utf8');
  assert.match(engine, /if\(!adapter\.isSafeSaveDraftButton\(button\)\)throw Error/);
  assert.match(engine, /waitFor\(\(\)=>previewCount\(container\)>0,12000\)/);
  assert.match(engine, /isSafeStep1NextButton\(next\)/);
  assert.match(engine, /controls\.some\(control=>control\.id==='submit_button'/);
  assert.match(engine, /data-tracking-viewid/);
  assert.match(engine, /\[role=\"button\"\],input\[type=\"submit\"\]/);
  assert.match(engine, /\[role=\"button\"\],input\[type=\"submit\"\]/);
  assert.match(engine, /queryAll\(root\.document,'button'\)\.find\(candidate=>adapter\.isSafeSaveDraftButton\(candidate\)\)/);
  assert.doesNotMatch(engine, /querySelector\(adapter\.SELECTORS\.step2\.submitButton\)/);
  assert.doesNotMatch(engine, /submit_button[^;]*\.click\(/);
});

test('PDD price formatting and size match candidates are normalized', () => {
  assert.equal(pdd.formatPriceYuan(12), '12.00');
  assert.equal(pdd.formatPriceYuan('12.3'), '12.30');
  assert.equal(pdd.formatPriceYuan(0.105), '0.11');
  assert.ok(pdd.buildSizeMatchCandidates('M(90斤-115斤)').includes('M'));
  assert.ok(pdd.buildSizeMatchCandidates('M(90斤-115斤)').includes('170/88A'));
  assert.ok(pdd.buildSizeMatchCandidates('165/84A').includes('165/84A'));
});

test('PDD config normalizes, persists and clears active drafts on account change', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../config.js', import.meta.url), 'utf8');
  const saved = {}, listeners = [];
  const storage = { local: { get: async defaults => Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, saved[key] ?? value])), set: async value => Object.assign(saved, value) } };
  const chrome = { storage, runtime: { onMessage: { addListener: fn => listeners.push(fn) }, getManifest: () => ({ version: '0.7.0' }), sendMessage: async () => ({ ok: true }) }, alarms: { create() {}, onAlarm: { addListener() {} } } };
  const worker = { chrome, URL, Date, crypto: { randomUUID: () => '12345678-abcd-ef01-2345-6789abcdef01' }, fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }), importScripts() {} };
  vm.runInNewContext(source, worker);
  const active = { draftId: 'draft-1', itemId: 'item-1', title: '秋冬夹克', savedAt: 123, paused: false, stepNote: '开始' };
  await worker.MenswearExtConfig.saveConfig({ activePddDraft: active });
  assert.deepEqual({ ...(await worker.MenswearExtConfig.getConfig()).activePddDraft }, active);
  const background = await readFile(new URL('../background.js', import.meta.url), 'utf8');
  vm.runInNewContext(background, worker);
  const send = (message, sender = { tab: { id: 1 }, url: 'http://127.0.0.1:5173/' }) => new Promise(resolve => listeners[0](message, sender, resolve));
  await worker.MenswearExtConfig.saveConfig({ authToken: 'token', authUser: { id: 'operator-1' } });
  const switched = await send({ type: 'EXT_SYNC_AUTH', data: { token: 'new-token', user: { id: 'operator-2' } } });
  assert.equal(switched.ok, true);
  assert.equal(saved.activePddDraft, null);
});

test('PDD background limits draft start and page messages to their trusted origins', async () => {
  const { readFile } = await import('node:fs/promises');
  const configSource = await readFile(new URL('../config.js', import.meta.url), 'utf8');
  const backgroundSource = await readFile(new URL('../background.js', import.meta.url), 'utf8');
  const saved = {}, listeners = [], created = [], calls = [];
  const storage = { local: { get: async defaults => Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, saved[key] ?? value])), set: async value => Object.assign(saved, value) } };
  const draft = { id: 'draft-1', itemId: 'item-1', title: '秋冬夹克', status: 'IN_PROGRESS', assets: [], colors: [], sizes: [], attributes: {}, autoSaveDraft: false };
  const chrome = { storage, runtime: { onMessage: { addListener: fn => listeners.push(fn) }, getManifest: () => ({ version: '0.7.0' }), sendMessage: async () => ({ ok: true }) }, alarms: { create() {}, onAlarm: { addListener() {} } }, tabs: { create: async options => { created.push(options); return { id: 55 }; } } };
  const worker = { chrome, URL, Date, Uint8Array, btoa, AbortSignal, crypto: { randomUUID: () => '12345678-abcd-ef01-2345-6789abcdef01' }, fetch: async (url, options = {}) => { calls.push({ url, options }); if (url.endsWith('/assets/asset-1')) return { ok: true, status: 200, headers: { get: key => key === 'content-type' ? 'image/png' : null }, arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer }; if (options.method === 'POST') return { ok: true, status: 200, json: async () => ({ ...draft, status: 'SAVED_DRAFT' }) }; return { ok: true, status: 200, headers: { get: () => null }, json: async () => draft }; }, importScripts() {} };
  vm.runInNewContext(configSource, worker);
  vm.runInNewContext(backgroundSource, worker);
  const send = (message, sender = { tab: { id: 1 }, url: 'http://127.0.0.1:5173/' }) => new Promise(resolve => listeners[0](message, sender, resolve));
  const started = await send({ type: 'EXT_START_PDD_DRAFT', data: { draftId: 'draft-1' } });
  assert.equal(started.ok, true);
  assert.equal(created[0].url, 'https://mms.pinduoduo.com/goods/category');
  assert.equal(created[0].active, true);
  assert.equal(saved.activePddDraft.draftId, 'draft-1');
  const staleClear = await send({ type: 'EXT_CLEAR_PDD_DRAFT', data: { draftId: 'draft-old' } }, { tab: { id: 56 }, url: 'https://mms.pinduoduo.com/goods/goods_add/index' });
  assert.equal(staleClear.ok, false);
  assert.equal(saved.activePddDraft.draftId, 'draft-1');
  assert.equal((await send({ type: 'EXT_GET_PDD_DRAFT' }, { tab: { id: 55 }, url: 'https://mms.pinduoduo.com/goods/category' })).data.draft.id, 'draft-1');
  assert.equal((await send({ type: 'EXT_GET_PDD_DRAFT' }, { tab: { id: 2 }, url: 'https://evil.example/' })).ok, false);
  assert.equal((await send({ type: 'EXT_FETCH_PDD_ASSET', data: { imageUrl: 'https://example.com/a.jpg' } }, { tab: { id: 2 }, url: 'https://evil.example/' })).ok, false);
  assert.equal((await send({ type: 'EXT_COMPLETE_PDD_DRAFT', data: { draftId: 'draft-1', status: 'SAVED_DRAFT' } }, { tab: { id: 2 }, url: 'https://evil.example/' })).ok, false);
  assert.equal((await send({ type: 'EXT_START_PDD_DRAFT', data: { draftId: '../bad' } })).ok, false);
  const asset = await send({ type: 'EXT_FETCH_PDD_ASSET', data: { draftId: 'draft-1', assetId: 'asset-1' } }, { tab: { id: 55 }, url: 'https://mms.pinduoduo.com/goods/goods_add/index' });
  assert.equal(asset.ok, true);
  assert.equal(asset.data.base64, 'AQID');
  const completed = await send({ type: 'EXT_COMPLETE_PDD_DRAFT', data: { draftId: 'draft-1', status: 'SAVED_DRAFT', pddDraftUrl: 'https://mms.pinduoduo.com/goods/goods_add/index' } }, { tab: { id: 55 }, url: 'https://mms.pinduoduo.com/goods/goods_add/index' });
  assert.equal(completed.ok, true);
  assert.equal(saved.activePddDraft, null);
  const startFromPdd = await send({ type: 'EXT_START_PDD_DRAFT', data: { draftId: 'draft-1' } }, { tab: { id: 55 }, url: 'https://mms.pinduoduo.com/goods/category' });
  assert.equal(startFromPdd.ok, false);
  const pddFromWorkbench = await send({ type: 'EXT_UPDATE_PDD_DRAFT_STATE', data: { paused: true } });
  assert.equal(pddFromWorkbench.ok, false);
  assert.ok(calls.length >= 3);
});

test('PDD completion preserves a newer active task and tab-open failure clears only its own task', async () => {
  const { readFile } = await import('node:fs/promises');
  const configSource = await readFile(new URL('../config.js', import.meta.url), 'utf8');
  const backgroundSource = await readFile(new URL('../background.js', import.meta.url), 'utf8');
  const saved = {}, listeners = [];
  const storage = { local: { get: async defaults => Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, saved[key] ?? value])), set: async value => Object.assign(saved, value) } };
  const draft = { id: 'draft-1', itemId: 'item-1', title: '旧草稿', status: 'IN_PROGRESS' };
  const chrome = { storage, runtime: { onMessage: { addListener: fn => listeners.push(fn) }, getManifest: () => ({ version: '0.7.0' }), sendMessage: async () => ({ ok: true }) }, alarms: { create() {}, onAlarm: { addListener() {} } }, tabs: { create: async () => { saved.activePddDraft = { draftId: 'draft-new', itemId: 'item-new', title: '新草稿', savedAt: 456, paused: false, stepNote: '' }; throw Error('tab creation failed'); } } };
  let replaceOnComplete = false;
  const worker = { chrome, URL, Date, Uint8Array, btoa, AbortSignal, crypto: { randomUUID: () => '12345678-abcd-ef01-2345-6789abcdef01' }, fetch: async (url, options = {}) => { if (options.method === 'POST' && replaceOnComplete) saved.activePddDraft = { draftId: 'draft-new', itemId: 'item-new', title: '新草稿', savedAt: 456, paused: false, stepNote: '' }; return { ok: true, status: 200, json: async () => ({ ...draft, status: options.method === 'POST' ? 'SAVED_DRAFT' : 'IN_PROGRESS' }) }; }, importScripts() {} };
  vm.runInNewContext(configSource, worker);
  vm.runInNewContext(backgroundSource, worker);
  const send = (message, sender = { tab: { id: 1 }, url: 'http://127.0.0.1:5173/' }) => new Promise(resolve => listeners[0](message, sender, resolve));
  await worker.MenswearExtConfig.saveConfig({ activePddDraft: { draftId: 'draft-1', itemId: 'item-1', title: '旧草稿', savedAt: 123, paused: false, stepNote: '' } });
  replaceOnComplete = true;
  const completed = await send({ type: 'EXT_COMPLETE_PDD_DRAFT', data: { draftId: 'draft-1', status: 'SAVED_DRAFT' } }, { tab: { id: 7 }, url: 'https://mms.pinduoduo.com/goods/goods_add/index' });
  assert.equal(completed.ok, true);
  assert.equal(saved.activePddDraft.draftId, 'draft-new');
  replaceOnComplete = false;
  const failedStart = await send({ type: 'EXT_START_PDD_DRAFT', data: { draftId: 'draft-1' } });
  assert.equal(failedStart.ok, false);
  assert.equal(saved.activePddDraft.draftId, 'draft-new');
});
