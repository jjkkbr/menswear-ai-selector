(function(root,f){const api=f();if(typeof module!=='undefined'&&module.exports)module.exports=api;root.Supply1688Adapter=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const isOfferPage=url=>{try{const value=new URL(url);return value.hostname==='detail.1688.com'&&value.pathname.includes('/offer/')}catch{return false}};
  const isSearchPage=url=>{try{return new URL(url).hostname==='s.1688.com'}catch{return false}};
  const clean=value=>String(value||'').replace(/\s+/g,' ').trim();
  const readText=(element)=>clean(element?.innerText||element?.textContent||'');
  const findPositivePrice=(value,pattern)=>{
    for(const match of String(value||'').matchAll(pattern)){
      const price=Number(match[1].replace(/,/g,''));
      if(Number.isFinite(price)&&price>0)return price;
    }
  };
  const currencyPrice=value=>findPositivePrice(value,/[¥￥]\s*(-?\d[\d,]*(?:\.\d+)?)/g);
  const priceSelectors=['[class*="price-text"]','[class*="price-num"]','.price-original-sku','.mod-detail-price','[data-testid*="price"]'];
  const findPrice=(element,fallbackText)=>{
    for(const selector of priceSelectors){
      const nodes=Array.from(element?.querySelectorAll?.(selector)||[]);
      for(const node of nodes){
        const text=readText(node)||node?.getAttribute?.('title')||node?.getAttribute?.('content');
        const price=currencyPrice(text)||findPositivePrice(text,/^\s*(-?\d[\d,]*(?:\.\d+)?)(?=\s|元|起|[-~–至]|$)/g);
        if(price)return price;
      }
    }
    return currencyPrice(fallbackText);
  };
  const firstText=(element,selectors)=>{
    for(const selector of selectors){
      const node=element?.querySelector?.(selector);
      const value=readText(node)||clean(node?.getAttribute?.('title'));
      if(value)return value;
    }
    return '';
  };
  const detectCaptchaOrLogin=(documentValue,locationValue)=>{
    const hostname=locationValue?.hostname||'';
    if(/login|passport|punish|captcha|sec/i.test(hostname))return {blocked:true,reason:'1688 登录/安全验证页面'};
    return /滑动验证|扫码登录|请登录/.test(documentValue?.body?.innerText||'')?{blocked:true,reason:'请登录或完成验证'}:{blocked:false,reason:null};
  };
  const extractOfferDetail=()=>{
    const title=firstText(document,['h1','[class*="offer-title"]','[class*="offerTitle"]','[data-testid*="title"]'])||clean(document.title);
    const shopName=firstText(document,['.company-name','.shop-name','[class*="company-name"]','[class*="shop-name"]']);
    const priceYuan=findPrice(document,document.body?.innerText);
    return {platform:'1688',url:location.href,title,priceYuan,shopName:shopName||'1688 工厂供应商',note:''};
  };
  const extractSearchSuppliers=(limit=20)=>{
    const cap=Number.isFinite(limit)?Math.max(0,Math.floor(limit)):20;
    if(!cap)return [];
    const offerLink='a[href*="detail.1688.com/offer/"]';
    const anchors=document.querySelectorAll(offerLink);
    const result=[],seen=new Set();
    for(const anchor of anchors){
      let offer;
      try{offer=new URL(anchor.href||anchor.getAttribute?.('href'),location.href)}catch{continue}
      if(offer.origin!=='https://detail.1688.com'||!offer.pathname.startsWith('/offer/'))continue;
      const url=offer.origin+offer.pathname;
      if(seen.has(url))continue;
      let card=anchor.closest?.('.sm-offer-item,[class*="offer-card"],[class*="offer-item"],[class*="offerCard"],[class*="offerItem"],[data-offer-id]');
      if(!card){
        card=anchor;
        for(let parent=anchor.parentElement,depth=0;parent&&depth<4;parent=parent.parentElement,depth++){
          if(parent.tagName==='BODY'||Array.from(parent.querySelectorAll?.(offerLink)||[]).some(link=>link.pathname&&link.pathname!==offer.pathname))break;
          card=parent;
        }
      }
      const title=firstText(card,['[class*="title"]','h2','h3','[title]'])||clean(anchor.getAttribute?.('title'))||readText(anchor)||readText(card).slice(0,180);
      if(!title)continue;
      const shopName=firstText(card,['.company-name','.shop-name','[class*="company-name"]','[class*="shop-name"]']);
      const priceYuan=findPrice(card,card.innerText||card.textContent);
      seen.add(url);
      result.push({platform:'1688',url,title:title.slice(0,180),priceYuan,shopName:shopName||'1688 工厂供应商',note:''});
      if(result.length>=cap)break;
    }
    return result;
  };
  return {isOfferPage,isSearchPage,detectCaptchaOrLogin,extractOfferDetail,extractSearchSuppliers};
});
