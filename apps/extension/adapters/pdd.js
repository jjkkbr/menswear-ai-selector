(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;root.MenswearPddAdapter=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const SELECTORS={
    step1:{carouselContainer:'#goodsCarouselId, #carouselList',uploadEnter:'.goodsCarousel_uploadImgEnter__9UMu8',uploadButtonsBox:'.goodsCarousel_btns__22KMn',titleInput:'#goods_name input[data-testid="beast-core-input-htmlInput"]',nextButton:'button#bottomSubmitBtnId[data-testid="beast-core-button"][data-tracking-impr-viewid="confirm_publish_this_type_product"]'},
    step2:{basicSection:'#goods-basic',specSection:'#goods-spec-sku',serviceSection:'#goods-service',titleInput:'[id="basic.goods_name"] input[data-testid="beast-core-input-htmlInput"]',carouselBox:'[id="basic.carousel_gallery"]',whiteBgBox:'[data-tracking-impr-viewid="upload_white_bg_img"]',longImgBox:'[data-tracking-impr-viewid="upload_long_img"]',packLabelBox:'[id="basic.pack_label_image"]',detailBox:'.quick_decoration_v2_operateContainer__CzMej',propertyBoxPrefix:'basic.propertys.',portalOptions:'body > div[data-testid="beast-core-portal"] ul[role="listbox"] li[role="option"]',colorModule:'#newSpec, [data-tracking-impr-viewid="el_color_specification_module"]',colorMainInput:'input[placeholder="选择或输入主色"]',colorNoteInput:'input[placeholder="备注（偏深/浅等）"]',colorSkuImageBox:'.new-spec-single-color .MaterialModalButton_materialContainer__1r9sU',sizeWrapper:'.sizeStandardWrapper_sizeStandardWrapper__nC6eR',customSizeInput:'input[placeholder="自定义尺码"]',skuTable:'#sku table',skuNumberInput:'input[data-testid="beast-core-inputNumber-htmlInput"]',skuTextInput:'input[data-testid="beast-core-input-htmlInput"]',marketPriceInput:'[id="sku.market_price"] input[data-testid="beast-core-inputNumber-htmlInput"]',saveDraftButton:'button[data-testid="beast-core-button"][data-tracking-viewid="save_draft"]',submitButton:'button#submit_button'}
  };
  const isStep1Page=url=>{try{return new URL(url).pathname.includes('/goods/category')}catch{return false}};
  const isStep2Page=url=>{try{return new URL(url).pathname.includes('/goods/goods_add')}catch{return false}};
  const cleanText=value=>String(value||'').replace(/\s+/g,' ').trim();
  const detectPddBlocked=(doc,loc)=>{
    const hostname=String(loc?.hostname||'').toLowerCase();
    const pathname=String(loc?.pathname||'');
    if(/(^|\.)(login|passport|sso)\.pinduoduo\.com$/.test(hostname)||/\/(?:login|sso)(?:\/|$)/i.test(pathname))return {blocked:true,reason:'请先在当前页面完成拼多多登录'};
    const overlays=Array.from(doc?.querySelectorAll?.('[role="dialog"], [aria-modal="true"], [class*="captcha"], [class*="verify"], [class*="login"], [data-testid*="login"]')||[]);
    const text=overlays.map(node=>cleanText(node.innerText||node.textContent)).join(' ');
    const explicit=/请先登录|账号密码登录|扫码登录|拖动下方滑块|安全验证|人脸验证|滑动验证/.test(text);
    if(explicit)return {blocked:true,reason:'请先在当前页面完成拼多多登录或安全验证'};
    if(!overlays.length&&/(?:^|\s)(?:请先登录|账号密码登录|扫码登录|拖动下方滑块|安全验证|人脸验证)(?:\s|$)/.test(cleanText(doc?.body?.innerText)))return {blocked:true,reason:'请先在当前页面完成拼多多登录或安全验证'};
    return {blocked:false,reason:null};
  };
  const isSafeStep1NextButton=element=>Boolean(element&&String(element.tagName||'').toLowerCase()==='button'&&!element.disabled&&element.id==='bottomSubmitBtnId'&&element.getAttribute?.('data-tracking-impr-viewid')==='confirm_publish_this_type_product'&&!/(提交|上架|发布)/.test(cleanText(element.textContent)));
  const isSafeSaveDraftButton=element=>{
    if(!element||element.disabled||element.getAttribute?.('aria-disabled')==='true')return false;
    const tagName=String(element.tagName||'').toLowerCase();
    if(tagName&&tagName!=='button')return false;
    const id=element.id||'';
    const tracking=element.getAttribute?.('data-tracking-viewid')||'';
    const text=cleanText(element.textContent);
    if(id==='submit_button'||tracking==='submit_goods'||/(提交|上架|发布)/.test(text))return false;
    return tracking==='save_draft'||text.includes('保存草稿');
  };
  const setReactInputValue=(input,value)=>{
    if(!input)return false;
    const view=input.ownerDocument?.defaultView||root.window;
    input.focus?.();
    const setter=view?.HTMLInputElement?.prototype&&Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype,'value')?.set;
    if(setter)setter.call(input,String(value??''));else input.value=String(value??'');
    const EventCtor=view?.Event||root.Event;
    if(EventCtor){input.dispatchEvent(new EventCtor('input',{bubbles:true}));input.dispatchEvent(new EventCtor('change',{bubbles:true}))}
    input.blur?.();
    return true;
  };
  const base64ToFile=(base64,filename,mimeType)=>{
    const binary=root.atob(String(base64||''));
    const bytes=new Uint8Array(binary.length);
    for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
    return new root.File([bytes],String(filename||'image.jpg'),{type:String(mimeType||'image/jpeg')});
  };
  const injectFilesToInput=(fileInput,files)=>{
    if(!fileInput||!files?.length)return false;
    const view=fileInput.ownerDocument?.defaultView||root.window;
    if(!view?.DataTransfer)return false;
    const transfer=new view.DataTransfer();
    for(const file of files)transfer.items.add(file);
    fileInput.files=transfer.files;
    const EventCtor=view.Event||root.Event;
    if(EventCtor){fileInput.dispatchEvent(new EventCtor('change',{bubbles:true}));fileInput.dispatchEvent(new EventCtor('input',{bubbles:true}))}
    return true;
  };
  const formatPriceYuan=value=>{
    const number=typeof value==='number'?value:Number(String(value??'').replace(/[¥￥,\s]/g,''));
    if(!Number.isFinite(number))return '0.00';
    return (Math.round((number+Number.EPSILON)*100)/100).toFixed(2);
  };
  const buildSizeMatchCandidates=sizeLabel=>{
    const original=cleanText(sizeLabel);
    if(!original)return [];
    const values=[original];
    const base=cleanText(original.split(/[（(]/,1)[0].split(/[\s,，]/,1)[0]);
    if(base&&!values.includes(base))values.push(base);
    const match=base.toUpperCase().match(/(?:^|\b)(3XL|XXXL|2XL|XXL|XL|L|M|S)(?:\b|$)/);
    const standard={S:'165/84A',M:'170/88A',L:'175/92A',XL:'180/96A', '2XL':'185/100A','XXL':'185/100A','3XL':'190/104A','XXXL':'190/104A'};
    if(match){const code=match[1];if(!values.includes(code))values.push(code);if(standard[code]&&!values.includes(standard[code]))values.push(standard[code])}
    const height=base.match(/\b\d{3}\s*\/\s*\d{2,3}[A-Z]?\b/i)?.[0]?.replace(/\s+/g,'');
    if(height&&!values.includes(height))values.push(height);
    return values;
  };
  const findPropertyField=(container,label)=>{
    const wanted=cleanText(label);
    for(const item of Array.from(container?.querySelectorAll?.('[id^="basic.propertys."]')||[])){
      const text=cleanText(item.innerText||item.textContent);
      if(text===wanted||text.startsWith(wanted+' '))return item.querySelector('input,textarea,[role="combobox"]')||null;
    }
    for(const input of Array.from(container?.querySelectorAll?.('input')||[])){
      const item=input.closest?.('[id^="basic.propertys."]');
      const text=cleanText(item?.innerText||item?.textContent);
      if(text===wanted||text.startsWith(wanted+' '))return input;
    }
    return null;
  };
  const findLocalUploadFileInput=container=>{
    const inputs=Array.from(container?.querySelectorAll?.('input[type="file"]')||[]);
    return inputs.find(input=>!input.disabled)||null;
  };
  const waitForElement=(doc,selector,{timeout=10000,interval=150}={})=>new Promise((resolve,reject)=>{
    const started=Date.now();
    const poll=()=>{const element=doc?.querySelector?.(selector);if(element)return resolve(element);if(Date.now()-started>=timeout)return reject(Error('等待页面控件超时：'+selector));setTimeout(poll,interval)};
    poll();
  });
  return {SELECTORS,isStep1Page,isStep2Page,detectPddBlocked,isSafeStep1NextButton,isSafeSaveDraftButton,setReactInputValue,base64ToFile,injectFilesToInput,formatPriceYuan,buildSizeMatchCandidates,findPropertyField,findLocalUploadFileInput,waitForElement,cleanText};
});
