window.addEventListener('message',async event=>{
  if(event.source!==window||event.origin!==location.origin||event.data?.source!=='menswear-workbench')return;
  const {type,requestId,payload}=event.data;
  const post=data=>window.postMessage({source:'menswear-extension',requestId,...data},location.origin);
  try{
    if(type==='MWEXT_PING'){
      let info;
      try{const response=await chrome.runtime.sendMessage({type:'EXT_GET_CLIENT_INFO'});info=response?.ok?response.data:null}catch{}
      post({type:'MWEXT_PONG',ok:true,version:info?.version||chrome.runtime.getManifest().version,clientId:info?.clientId||'',operatorName:info?.operatorName||''});
      return;
    }
    const types={
      MWEXT_SYNC_AUTH:'EXT_SYNC_AUTH',
      MWEXT_RUN_SOURCING_JOB:'EXT_RUN_SOURCING_JOB',
      MWEXT_RESUME_SOURCING_JOB:'EXT_RESUME_SOURCING_JOB',
      MWEXT_STOP_SOURCING_JOB:'EXT_STOP_SOURCING_JOB',
      MWEXT_GET_SOURCING_STATUS:'EXT_GET_SOURCING_STATUS',
      MWEXT_START_1688_IMAGE_SEARCH:'EXT_START_1688_IMAGE_SEARCH',
      MWEXT_START_PDD_DRAFT:'EXT_START_PDD_DRAFT'
    };
    if(!types[type])return;
    const res=await chrome.runtime.sendMessage({type:types[type],data:payload});
    post({type:'MWEXT_ACK',...(res||{ok:false})});
  }catch{post({type:'MWEXT_ACK',ok:false,error:'扩展已重载，请刷新当前工作台页面'})}
});
