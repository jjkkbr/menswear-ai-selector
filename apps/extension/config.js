(()=>{
  const defaults={apiBaseUrl:'http://127.0.0.1:3100',webBaseUrl:'http://127.0.0.1:5173',clientId:'',operatorName:'',authToken:'',authUser:null};
  const norm=(value,fallback)=>{try{return new URL(value).origin}catch{return fallback}};
  const clientId=()=>`ext-${crypto.randomUUID()}`;
  let pending;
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
        return {...defaults,...saved,apiBaseUrl:norm(saved.apiBaseUrl,defaults.apiBaseUrl),webBaseUrl:norm(saved.webBaseUrl,defaults.webBaseUrl),operatorName:typeof saved.operatorName==='string'?saved.operatorName.slice(0,50):'',authToken:typeof saved.authToken==='string'?saved.authToken:'',authUser:saved.authUser&&typeof saved.authUser==='object'?saved.authUser:null};
      })().finally(()=>{pending=null});
      return pending;
    },
    async saveConfig(patch){
      const current=await this.getConfig();
      const saved={apiBaseUrl:norm(patch.apiBaseUrl,current.apiBaseUrl),webBaseUrl:norm(patch.webBaseUrl,current.webBaseUrl),clientId:current.clientId,operatorName:typeof patch.operatorName==='string'?patch.operatorName.trim().slice(0,50):current.operatorName,authToken:typeof patch.authToken==='string'?patch.authToken:current.authToken,authUser:patch.authUser===null?null:patch.authUser&&typeof patch.authUser==='object'?patch.authUser:current.authUser};
      await chrome.storage.local.set(saved);
      return saved;
    }
  };
})();
