import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import vm from 'node:vm';
const require=createRequire(import.meta.url);
require('../adapters/taobao.js');const taobao=globalThis.TaobaoAdapter;
require('../adapters/1688.js');const a1688=globalThis.Supply1688Adapter;

test('numbers, image and date normalization',()=>{assert.equal(taobao.parseSalesCount('2万+人付款'),20000);assert.equal(taobao.parseSalesCount('1.5千'),1500);assert.equal(taobao.parseSalesCount('已售328'),328);assert.equal(taobao.parseSalesCount('300+'),300);assert.equal(taobao.parsePriceYuan('¥128.50'),128.5);assert.equal(taobao.parsePriceYuan('￥ 89'),89);assert.match(taobao.normalizeImageUrl('//img.alicdn.com/a_200x200.jpg'),/^https:/);assert.ok(taobao.normalizeDateText('昨天',new Date('2026-12-03T12:00:00Z')))});
test('freshness and URL classification',()=>{assert.equal(taobao.classifyReviewFreshness(['昨天'],new Date('2026-12-03')), 'RECENT');assert.equal(taobao.isSearchPage('https://s.taobao.com/search?q=x'),true);assert.equal(taobao.isShopPage('https://shop.taobao.com/search.htm'),true);assert.equal(taobao.isProductPage('https://item.taobao.com/item.htm?id=1'),true);assert.match(taobao.buildShopPatrolUrl('https://shop.taobao.com/'),/search\.htm\?orderType=hotsell_desc/);assert.equal(a1688.isOfferPage('https://detail.1688.com/offer/2.html'),true);assert.equal(a1688.isSearchPage('https://s.1688.com/selloffer/'),true);assert.equal(a1688.detectCaptchaOrLogin({body:{innerText:'请登录'}},{hostname:'detail.1688.com'}).blocked,true);assert.equal(a1688.detectCaptchaOrLogin({body:{innerText:'正常'}},{hostname:'detail.1688.com'}).blocked,false);assert.equal(taobao.detectCaptchaOrLogin({body:{innerText:'请登录'}},{hostname:'item.taobao.com'}).blocked,true);assert.equal(taobao.detectCaptchaOrLogin({body:{innerText:'正常'}},{hostname:'item.taobao.com'}).blocked,false)});
test('review freshness rejects future dates and item snippets are strings',()=>{assert.equal(taobao.classifyReviewFreshness(['2027年1月1日'],new Date('2026-12-03')),'STALE');assert.equal(taobao.classifyReviewFreshness([],new Date('2026-12-03')),'UNKNOWN');assert.equal(typeof taobao.extractProductDetail,'function')});

test('detail uses dedicated sales and string review snippets',()=>{const oldDoc=globalThis.document,oldLoc=globalThis.location;try{globalThis.location={href:'https://item.taobao.com/item.htm?id=1',origin:'https://item.taobao.com',pathname:'/item.htm'};globalThis.document={title:'男装',body:{innerText:'999999 无关数字'},querySelector:s=>s.includes('mainTitle')?{textContent:'商务男装'}:s.includes('priceText')?{textContent:'128.50'}:s.includes('salesDesc')?{textContent:'已售328'}:null,querySelectorAll:()=>[{innerText:'穿着舒适 今天',querySelector:()=>({textContent:'今天'})}]};const item=taobao.extractProductDetail();assert.equal(item.totalSales,328);assert.equal(item.sourcePriceYuan,128.5);assert.deepEqual(item.reviewSnippets,['穿着舒适 今天']);assert.equal(item.reviewFreshness,'RECENT');}finally{globalThis.document=oldDoc;globalThis.location=oldLoc}});
test('Chinese dates and all adapter functions',()=>{const now=new Date('2026-12-03T12:00:00Z');for(const date of ['今天','昨天','前天','2小时前','5分钟前','3天前','2026年12月1日'])assert.ok(taobao.normalizeDateText(date,now));for(const api of [taobao,a1688])for(const value of Object.values(api))assert.equal(typeof value,'function')});

 test('worker imports configuration first',async()=>{const {readFile}=await import('node:fs/promises');assert.match(await readFile(new URL('../background.js',import.meta.url),'utf8'),/^importScripts\('config.js'\)/)});
test('SEM search and advertising links',()=>{assert.equal(taobao.isSearchPage('https://uland.taobao.com/sem/tbsearch?keyword=%E6%B5%81%E8%A1%8C%E7%94%B7%E8%A3%85'),true);assert.equal(taobao.isCandidateProductHref('https://click.simba.taobao.com/cc_im?p=123'),true)});
test('SEM lazy image card extraction',()=>{const old=globalThis.document;try{const link={href:'//click.simba.taobao.com/cc_im?p=123',textContent:'夏季商务休闲男装',getAttribute:()=>null};const card={innerText:'夏季商务休闲男装\n¥99.90\n1万+人付款\n安吉工作室',querySelectorAll:()=>[link],querySelector:s=>s==='img'?{getAttribute:k=>k==='data-src'?'//img.alicdn.com/a.jpg':null}:s==='[title]'?{getAttribute:()=> '夏季商务休闲男装'}:null};globalThis.document={querySelectorAll:s=>s==='a[href]'?[]:[card]};const items=taobao.extractSearchProducts();assert.equal(items.length,1);assert.equal(items[0].sourcePriceYuan,99.9);assert.equal(items[0].totalSales,10000);assert.equal(items[0].shopName,'安吉工作室');assert.equal(items[0].imageUrl,'https://img.alicdn.com/a.jpg');assert.match(items[0].productUrl,/^https:/)}finally{globalThis.document=old}});

test('build Taobao search URL and workbench bridge manifest',async()=>{assert.equal(taobao.buildSearchUrl('秋冬男装 夹克','sale-desc'),'https://s.taobao.com/search?q=%E7%A7%8B%E5%86%AC%E7%94%B7%E8%A3%85%20%E5%A4%B9%E5%85%8B&sort=sale-desc');const manifest=JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../manifest.json',import.meta.url),'utf8'));assert.ok(manifest.permissions.includes('alarms'));for(const origin of ['http://127.0.0.1:5173/*','http://localhost:5173/*'])assert.ok(manifest.content_scripts.some(x=>x.js?.includes('workbench-bridge.js')&&x.matches.includes(origin)));});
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
  assert.equal((await worker.MenswearExtConfig.getConfig()).apiBaseUrl,'http://192.168.1.10:3100');
  assert.equal((await worker.MenswearExtConfig.getConfig()).authToken,'session-token');
  assert.equal((await worker.MenswearExtConfig.getConfig()).operatorName,'小林');
  const restarted={chrome:{storage},importScripts(){},URL,crypto:worker.crypto};
  vm.runInNewContext(source,restarted);
  assert.equal((await restarted.MenswearExtConfig.getConfig()).clientId,first.clientId);
  assert.equal((await restarted.MenswearExtConfig.getConfig()).authToken,'session-token');
  assert.deepEqual({...((await restarted.MenswearExtConfig.getConfig()).authUser)},authUser);
  assert.equal(generated,1);
  const manifest=JSON.parse(await readFile(new URL('../manifest.json',import.meta.url),'utf8'));
  assert.equal(manifest.version,'0.5.0');
});


test('workbench auth sync is origin-checked and updates extension client info',async()=>{
  const {readFile}=await import('node:fs/promises');
  const configSource=await readFile(new URL('../config.js',import.meta.url),'utf8');
  const backgroundSource=await readFile(new URL('../background.js',import.meta.url),'utf8');
  const saved={},listeners=[];
  const storage={local:{get:async defaults=>Object.fromEntries(Object.entries(defaults).map(([key,value])=>[key,saved[key]??value])),set:async value=>Object.assign(saved,value)}};
  const chrome={storage,runtime:{onMessage:{addListener:fn=>listeners.push(fn)},getManifest:()=>({version:'0.5.0'}),sendMessage:async()=>({ok:true})},alarms:{create(){},onAlarm:{addListener(){}}}};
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
  assert.equal(info.data.version,'0.5.0');
});
