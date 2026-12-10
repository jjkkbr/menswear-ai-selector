(()=>{
  if(globalThis.__MWEXT_LOADED__)return;
  globalThis.__MWEXT_LOADED__=true;
  const T=globalThis.TaobaoAdapter,S=globalThis.Supply1688Adapter;
  let panel=null,imageSearchNotice='',lastPricingResult=null,showTargetPicker=false,pendingSupplier=null,render1688Sequence=0;
  const send=(type,data={})=>chrome.runtime.sendMessage({type,data});
  const el=(tag,text='',className='')=>{const node=document.createElement(tag);if(text)node.textContent=text;if(className)node.className=className;return node};
  let host=document.getElementById('mwext-root');
  if(!host){host=el('div');host.id='mwext-root';const pill=el('button','男装选品助手');pill.id='mwext-pill';host.append(pill);document.documentElement.append(host)}
  host.querySelector('button').onclick=()=>openPanel();

  function openPanel(){
    if(panel){render();return}
    panel=el('section');panel.id='mwext-panel';
    const header=el('header');header.append(el('b','男装选品助手'));
    const close=el('button','关闭');close.id='mwclose';header.append(close);
    const body=el('main','正在读取页面');body.id='mwbody';
    panel.append(header,body);document.body.append(panel);
    close.onclick=()=>{panel.remove();panel=null};
    render();
  }

  async function render(){
    const body=panel?.querySelector('#mwbody');
    if(!body)return;
    if(/(^|\.)1688\.com$/.test(location.hostname))return render1688(body);
    if(T?.isProductPage(location.href)){
      body.replaceChildren();
      const label=el('label');const checkbox=el('input');checkbox.type='checkbox';checkbox.id='auto';label.append(checkbox,document.createTextNode('同时跑 V4.1 看图快评'));
      const save=el('button','收入选品池（含评价）');save.id='save';save.onclick=async()=>{const result=await send('EXT_CREATE_ITEM',{item:T.extractProductDetail(),autoEvaluate:checkbox.checked});alert(result.ok?'已收入选品池':result.error)};
      body.append(label,save);return;
    }
    showItems(T?.isShopPage(location.href)?T.extractShopProducts(40):T.extractSearchProducts(40),T?.isShopPage(location.href)?'shop':'search');
  }

  function notice(text,kind='info'){
    const node=el('p',text,'mw1688-notice mw1688-notice-'+kind);
    return node;
  }

  function textButton(label,onClick,className='mw1688-action'){
    const button=el('button',label,className);button.type='button';button.onclick=onClick;return button;
  }

  function targetSearchUrl(target){
    return target?.fallbackSearchUrl||('https://s.1688.com/selloffer/offer_search.htm?keywords='+encodeURIComponent(target?.title||''));
  }

  function formatYuan(value){return typeof value==='number'&&Number.isFinite(value)?value.toFixed(2):'—'}

  function appendPricingResult(parent,result){
    const pricing=result?.pricing;
    if(!pricing)return;
    const box=el('section','','mw1688-pricing-result');
    box.append(el('h4','回填成功 · 定价结果'));
    const grid=el('div','','mw1688-pricing-grid');
    for(const [label,value] of [
      ['建议拼多多售价',pricing.suggestedPddPriceYuan],
      ['单件净利',pricing.netProfitBeforeAdsYuan],
      ['保本 ROI',pricing.breakEvenRoi]
    ]){
      const metric=el('div');metric.append(el('span',label),el('b',value==null?'—':(label==='保本 ROI'?String(value):'¥'+formatYuan(value))));grid.append(metric);
    }
    box.append(grid);parent.append(box);
  }

  async function downloadTargetImage(target){
    const response=await send('EXT_GET_1688_IMAGE_DATA',{itemId:target.itemId,savedAt:target.savedAt});
    const image=response?.data?.imageDataUrl;
    if(!response?.ok||!image)throw Error(response?.error||'主图暂不可下载');
    const mime=response.data.mimeType||'image/jpeg';
    const extension=mime.includes('png')?'png':mime.includes('webp')?'webp':mime.includes('gif')?'gif':'jpg';
    const link=el('a');link.href=image;link.download='1688-search-source.'+extension;link.click();
  }

  function renderTargetCard(parent,target,refresh){
    const card=el('section','','mw1688-target-card');
    const heading=el('div','','mw1688-target-heading');heading.append(el('b','当前核价商品'));
    heading.append(textButton('更换商品',()=>{showTargetPicker=!showTargetPicker;refresh()},'mw1688-action secondary'));
    const title=el('div',target.title,'mw1688-target-title');
    card.append(heading,title,el('p','淘宝价：¥'+formatYuan(target.sourcePriceYuan),'mw1688-target-price'));
    const actions=el('div','','mw1688-actions');
    if(target.imageUrl)actions.append(textButton('下载主图手动上传',()=>void downloadTargetImage(target).catch(error=>{imageSearchNotice=error.message;refresh()})));
    actions.append(textButton('改用标题搜',()=>window.open(targetSearchUrl(target),'_blank','noopener,noreferrer'),'mw1688-action secondary'));
    actions.append(textButton('清空目标',async()=>{
      try{
        const response=await send('EXT_CLEAR_1688_TARGET',{itemId:target.itemId,savedAt:target.savedAt});
        if(!response?.ok)throw Error(response?.error||'清空目标失败');
        imageSearchNotice='';showTargetPicker=false;
      }catch(error){imageSearchNotice=error.message}
      refresh();
    },'mw1688-clear-target'));
    card.append(actions);
    parent.append(card);
  }

  async function chooseTarget(item,refresh){
    const imageUrl=item.cachedImageFilename?'/api/images/'+item.cachedImageFilename:(item.imageUrl||'');
    const target={itemId:item.id,title:item.title,imageUrl,sourcePriceYuan:item.sourcePriceYuan,fallbackSearchUrl:'https://s.1688.com/selloffer/offer_search.htm?keywords='+encodeURIComponent(item.title||'')};
    const response=await send('EXT_SET_1688_TARGET',target).catch(error=>({ok:false,error:error.message}));
    if(!response?.ok){imageSearchNotice=response?.error||'设置核价商品失败';return refresh()}
    showTargetPicker=false;imageSearchNotice='';refresh();
  }

  async function renderTargetPicker(parent,refresh){
    const section=el('section','','mw1688-target-picker');
    section.append(el('h3','选择当前核价商品'));
    const searchRow=el('div','','mw1688-search-row');
    const input=el('input');input.type='search';input.placeholder='搜索选品池商品';input.setAttribute('aria-label','搜索选品池商品');
    const search=textButton('搜索',()=>void loadItems(input.value),'mw1688-action secondary');
    searchRow.append(input,search);section.append(searchRow);
    const list=el('div','','mw1688-item-list');section.append(list);parent.append(section);
    async function loadItems(query=''){
      list.replaceChildren(el('p','正在加载商品…','mw1688-muted'));
      const response=await send('EXT_LIST_ITEMS',{q:query.trim().slice(0,500)}).catch(error=>({ok:false,error:error.message}));
      list.replaceChildren();
      const items=response?.data?.items||[];
      if(!response?.ok||!items.length){list.append(el('p',response?.error||'没有找到商品','mw1688-muted'));return}
      for(const item of items){
        const row=el('div','','mw1688-item-option');row.append(el('span',item.title));
        row.append(textButton('设为核价商品',()=>void chooseTarget(item,refresh),'mw1688-action secondary'));list.append(row);
      }
    }
    input.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();void loadItems(input.value)}};
    await loadItems();
  }

  async function linkSupplier(target,supplier,priceValue,refresh){
    const priceYuan=Number(priceValue);
    if(!Number.isFinite(priceYuan)||priceYuan<=0)throw Error('请输入大于 0 的有效供货价');
    if(!supplier?.url)throw Error('未识别到有效的 1688 货源链接');
    const source={platform:'1688',url:supplier.url,title:supplier.title,priceYuan,shopName:supplier.shopName,note:''};
    const response=await send('EXT_LINK_1688',{id:target.itemId,targetSavedAt:target.savedAt,url:supplier.url,priceYuan,source,clearTarget:true});
    if(!response?.ok)throw Error(response?.error||'请求失败');
    lastPricingResult=response.data;imageSearchNotice='供货价已回填，利润数据已更新';
    showTargetPicker=false;pendingSupplier=null;refresh();
  }

  async function render1688(body){
    const sequence=++render1688Sequence;
    const refresh=()=>{if(panel?.contains(body))void render1688(body)};
    body.replaceChildren();
    if(imageSearchNotice)body.append(notice(imageSearchNotice,imageSearchNotice.includes('失败')?'error':'info'));
    if(lastPricingResult)appendPricingResult(body,lastPricingResult);
    body.classList.add('mw1688-body');
    const targetResponse=await send('EXT_GET_1688_TARGET').catch(error=>({ok:false,error:error.message}));
    if(sequence!==render1688Sequence||!panel?.contains(body))return;
    const target=targetResponse?.ok?targetResponse.data:null;
    if(!targetResponse?.ok)body.append(notice(targetResponse?.error||'无法读取当前核价商品','error'));
    if(target)renderTargetCard(body,target,refresh);
    if(showTargetPicker||!target)void renderTargetPicker(body,refresh);
    if(sequence!==render1688Sequence||!panel?.contains(body))return;
    const detailMode=S?.isOfferPage(location.href);
    let suppliers=detailMode?[S.extractOfferDetail()]:S.extractSearchSuppliers(20);
    if(pendingSupplier&&!suppliers.some(value=>value.url===pendingSupplier.url))suppliers=[pendingSupplier,...suppliers];
    const list=el('section','','mw1688-supplier-list');
    const heading=el('div','','mw1688-list-heading');
    heading.append(el('h3',detailMode?'1688 商品详情':'识别到的 1688 货源'));
    if(!detailMode)heading.append(textButton('刷新货源列表',refresh,'mw1688-action secondary'));
    list.append(heading);
    if(!suppliers.length)list.append(el('p','暂未识别到货源，请滚动页面加载商品后点“刷新货源列表”。','mw1688-muted'));
    for(const supplier of suppliers){
      if(!supplier.title)continue;
      const row=el('article','','mw1688-supplier-row');
      const heading=el('div','','mw1688-supplier-copy');heading.append(el('b',supplier.title),el('span',(supplier.shopName||'1688 工厂供应商')+' · 页面识别价 ¥'+formatYuan(supplier.priceYuan)));
      const controls=el('div','','mw1688-supplier-controls');
      const price=el('input');price.type='number';price.min='0.01';price.step='0.01';price.inputMode='decimal';price.setAttribute('aria-label','供货价（元）');price.placeholder='供货价（元）';price.value=supplier.priceYuan?String(supplier.priceYuan):'';
      const preview=el('p',price.value&&Number(price.value)>0?'建议拼多多售价：¥'+((Number(price.value)+7)*3.2).toFixed(2):'输入供货价，实时预览建议售价','mw1688-live-preview');
      price.addEventListener('input',()=>{const value=Number(price.value);preview.textContent=Number.isFinite(value)&&value>0?'建议拼多多售价：¥'+((value+7)*3.2).toFixed(2):'输入供货价，实时预览建议售价'});
      const action=detailMode?'一键回填供货价并算利润':'选此货源回填';
      const pick=textButton(action,async()=>{
        if(!target){pendingSupplier=supplier;showTargetPicker=true;imageSearchNotice='请先选择当前核价商品';return refresh()}
        pick.disabled=true;price.disabled=true;
        status.textContent='正在回填供货价…';
        try{await linkSupplier(target,supplier,price.value,refresh)}
        catch(error){status.textContent='回填失败：'+error.message}
        finally{pick.disabled=false;price.disabled=false}
      },'mw1688-action primary');
      const status=el('div','','mw1688-inline-status');status.setAttribute('role','status');
      controls.append(price,pick);row.append(heading,controls,preview,status);list.append(row);
    }
    body.append(list);
  }

  function showItems(items,mode='search'){
    const body=panel?.querySelector('#mwbody');if(!body)return;
    body.innerHTML='<div class="mwactions"><button id="rescan">重新扫描</button><button id="toggle">全选/取消全选</button><span>识别到 '+items.length+' 个商品</span></div><div id="mwlist"></div><button id="push">推送选中到选品池</button><div id="msg"></div>';
    body.querySelector('#rescan').textContent=mode==='shop'?'重新扫描本店':'重新扫描本页';
    body.querySelector('#rescan').onclick=()=>showItems(mode==='shop'?T.extractShopProducts(40):T.extractSearchProducts(40),mode);
    body.querySelector('#toggle').onclick=()=>{const boxes=[...body.querySelectorAll('#mwlist input[type="checkbox"]')];const checked=boxes.some(input=>!input.checked);boxes.forEach(input=>{input.checked=checked})};
    if(mode==='shop'){const button=el('button','收藏为对标店');button.onclick=async()=>{const result=await send('EXT_ADD_SHOP',{shop:{...T.extractShopInfo(),styleTags:[],enabled:true,notes:''}});body.querySelector('#msg').textContent=result.ok?'已收藏对标店':result.error};body.prepend(button)}
    const list=body.querySelector('#mwlist');
    if(!items.length)list.textContent='当前页未识别到商品卡片（请先向下滚动让商品图片加载，再点“重新扫描本页”）。';
    items.forEach((item,index)=>{const row=el('label');row.className='mwrow';row.innerHTML='<input type="checkbox" checked><img><span></span><input value="男装">';const image=row.querySelector('img');if(item.imageUrl)image.src=item.imageUrl;else image.alt='暂无图片';row.querySelector('span').textContent=item.title+' · ¥'+(item.sourcePriceYuan||'?')+' · '+item.totalSales+' 销量';row.dataset.i=index;list.append(row)});
    body.querySelector('#push').onclick=async()=>{const chosen=[...list.children].filter(row=>row.querySelector('input[type="checkbox"]').checked).map(row=>({...items[+row.dataset.i],category:row.querySelector('input:not([type])').value}));body.querySelector('#msg').textContent='正在推送到选品池...';let result;try{result=await send('EXT_IMPORT_ITEMS',{items:chosen})}catch(error){result={ok:false,error:error.message}}body.querySelector('#msg').textContent=result.ok?'已导入 '+result.data.importedCount+' 条，更新 '+result.data.updatedCount+' 条（可到工作台刷新查看）':'推送失败：'+result.error};
  }

  async function runImageSearch(data){
    let uploaded=false;
    try{
      const findInput=()=>{
        const inputs=[...document.querySelectorAll('input[type="file"]:not(:disabled)')];
        return inputs.find(input=>/image|\.(png|jpe?g|webp|gif)/i.test(input.accept))||inputs.find(input=>input.getClientRects().length)||inputs[0];
      };
      let input=findInput();
      if(!input&&data.imageDataUrl){
        const entries=Array.from(document.querySelectorAll('[class*="upload"] input,[class*="camera"],[class*="upload-btn"],[class*="search-img"]'));
        for(const entry of entries){if(entry.getClientRects().length){entry.click();break}}
        await new Promise(resolve=>setTimeout(resolve,500));input=findInput();
      }
      if(input&&data.imageDataUrl){
        const match=data.imageDataUrl.match(/^data:([^;,]+);base64,(.+)$/s);
        if(match){
          const raw=atob(match[2]),bytes=new Uint8Array(raw.length);
          for(let index=0;index<raw.length;index++)bytes[index]=raw.charCodeAt(index);
          const file=new File([bytes],(data.target?.itemId||'product')+'.'+(match[1].includes('png')?'png':match[1].includes('webp')?'webp':'jpg'),{type:data.mimeType||match[1]});
          const transfer=new DataTransfer();transfer.items.add(file);input.files=transfer.files;
          input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));uploaded=true;
        }
      }
    }catch{uploaded=false}
    imageSearchNotice=uploaded?'已自动提交主图到 1688 搜同款，请在页面查看结果并在面板选款回填供货价':'若未自动出结果，请点下方“下载主图手动上传”后拖入 1688，或点“改用标题搜”。';
    openPanel();return {uploaded};
  }

  chrome.runtime.onMessage.addListener((message,sender,reply)=>{
    if(message.type==='CONTENT_RUN_1688_IMAGE_SEARCH'){
      void runImageSearch(message.data||{}).then(result=>reply({ok:true,...result}),error=>reply({ok:false,error:error.message}));return true;
    }
    if(message.type==='CONTENT_EXTRACT_SEARCH_AUTO'){
      (async()=>{try{const visible=[...document.querySelectorAll('#nc_1_wrapper,.baxia-dialog,[class*=nc-container],[id*=captcha]')].some(element=>element.getClientRects().length);if(/login[.]|sec[.]|punish|baxia|passport[.]/.test(location.hostname)||visible)return reply({blocked:true,reason:'请登录或完成安全验证'});try{for(let index=0;index<2;index++){window.scrollBy(0,700);await new Promise(resolve=>setTimeout(resolve,800))}}catch{}const items=T.extractSearchProducts(message.limit||20);reply(items.length?{blocked:false,items}:{...T.detectCaptchaOrLogin(document,location),items:[]})}catch{reply({blocked:false,items:[],error:'页面提取失败'})}})();return true;
    }
    if(message.type==='CONTENT_OPEN_PANEL'){openPanel();reply({ok:true});return true}
    if(message.type==='CONTENT_EXTRACT_SHOP_PATROL'){const result=T.detectCaptchaOrLogin(document,location);reply(result.blocked?result:{blocked:false,items:T.extractShopProducts(30)});return true}
  });
})();
