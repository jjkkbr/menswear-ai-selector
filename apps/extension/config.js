(()=>{
  const defaults={apiBaseUrl:'http://127.0.0.1:3100',webBaseUrl:'http://127.0.0.1:5173',clientId:'',operatorName:'',authToken:'',authUser:null,active1688Target:null,activePddDraft:null};
  const norm=(value,fallback)=>{try{return new URL(value).origin}catch{return fallback}};
  const clientId=()=>`ext-${crypto.randomUUID()}`;
  const normalizeTarget=value=>{
    if(!value||typeof value!=='object')return null;
    const itemId=typeof value.itemId==='string'?value.itemId.trim():'';
    const title=typeof value.title==='string'?value.title.trim():'';
    if(!itemId||!title)return null;
    return {
      itemId,
      title:title.slice(0,1000),
      imageUrl:typeof value.imageUrl==='string'?value.imageUrl:'',
      sourcePriceYuan:typeof value.sourcePriceYuan==='number'&&Number.isFinite(value.sourcePriceYuan)?value.sourcePriceYuan:null,
      fallbackSearchUrl:typeof value.fallbackSearchUrl==='string'?value.fallbackSearchUrl:'',
      savedAt:typeof value.savedAt==='number'&&Number.isFinite(value.savedAt)?value.savedAt:Date.now()
    };
  };
  const normalizePddDraft=value=>{
    if(!value||typeof value!=='object'||Array.isArray(value)||typeof value.draftId!=='string'||!value.draftId.trim())return null;
    return {draftId:value.draftId.trim(),itemId:typeof value.itemId==='string'?value.itemId:'',title:typeof value.title==='string'?value.title.slice(0,200):'',savedAt:typeof value.savedAt==='number'&&Number.isFinite(value.savedAt)?value.savedAt:Date.now(),paused:Boolean(value.paused),stepNote:typeof value.stepNote==='string'?value.stepNote:''};
  };
  let pending;
  let writeQueue=Promise.resolve();
  globalThis.MenswearExtConfig={
    async getConfig(){
      if(!pending)pending=(async()=>{
        const saved=await chrome.storage.local.get(defaults);
        if(typeof saved.clientId!=='string'||!saved.clientId.trim()){
          if(typeof importScripts==='function'){
            saved.clientId=clientId();
            await chrome.storage.local.set({clientId:saved.clientId});
          }else{
            const response=await chrome.runtime.sendMessage({type:'EXT_GET_CLIENT_INFO'});
            if(!response?.ok||!response.data?.clientId)throw Error('扩展身份初始化失败，请重新加载扩展');
            saved.clientId=response.data.clientId;
          }
        }
        return {
          ...defaults,
          ...saved,
          apiBaseUrl:norm(saved.apiBaseUrl,defaults.apiBaseUrl),
          webBaseUrl:norm(saved.webBaseUrl,defaults.webBaseUrl),
          operatorName:typeof saved.operatorName==='string'?saved.operatorName.slice(0,50):'',
          authToken:typeof saved.authToken==='string'?saved.authToken:'',
          authUser:saved.authUser&&typeof saved.authUser==='object'?saved.authUser:null,
          active1688Target:normalizeTarget(saved.active1688Target),
          activePddDraft:normalizePddDraft(saved.activePddDraft)
        };
      })().finally(()=>{pending=null});
      return pending;
    },
    async saveConfig(patch={},expectedTarget,expectedPddDraft){
      const operation=writeQueue.then(async()=>{
        const current=await this.getConfig();
        const active=current.active1688Target;
        if(expectedTarget&&(active?.itemId!==expectedTarget.itemId||active.savedAt!==expectedTarget.savedAt))return current;
        const currentPddDraft=current.activePddDraft;
        if(expectedPddDraft&&(currentPddDraft?.draftId!==expectedPddDraft.draftId||currentPddDraft.savedAt!==expectedPddDraft.savedAt))return current;
        const saved={};
        if('apiBaseUrl' in patch)saved.apiBaseUrl=norm(patch.apiBaseUrl,current.apiBaseUrl);
        if('webBaseUrl' in patch)saved.webBaseUrl=norm(patch.webBaseUrl,current.webBaseUrl);
        if(typeof patch.operatorName==='string')saved.operatorName=patch.operatorName.trim().slice(0,50);
        if(typeof patch.authToken==='string')saved.authToken=patch.authToken;
        if(patch.authUser===null||patch.authUser&&typeof patch.authUser==='object')saved.authUser=patch.authUser;
        if('active1688Target' in patch)saved.active1688Target=normalizeTarget(patch.active1688Target);
        if('activePddDraft' in patch)saved.activePddDraft=normalizePddDraft(patch.activePddDraft);
        await chrome.storage.local.set(saved);
        return {...current,...saved};
      });
      writeQueue=operation.catch(()=>{});
      return operation;
    }
  };
})();
