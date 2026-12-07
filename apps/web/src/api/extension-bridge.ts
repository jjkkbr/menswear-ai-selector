export interface InstalledExtensionInfo {version:string;clientId:string;operatorName:string}

export function sendBridge(type:string,payload?:unknown):Promise<any>{
  return new Promise((resolve,reject)=>{
    const requestId=Array.from(crypto.getRandomValues(new Uint32Array(4)),value=>value.toString(16).padStart(8,'0')).join('');
    const listener=(event:MessageEvent)=>{
      if(event.source!==window||event.origin!==location.origin||event.data?.source!=='menswear-extension'||event.data.requestId!==requestId)return;
      clearTimeout(timer);window.removeEventListener('message',listener);
      event.data.ok?resolve(event.data):reject(Error(event.data.error||'插件请求失败'));
    };
    const timer=setTimeout(()=>{window.removeEventListener('message',listener);reject(Error('未检测到扩展桥接'))},1500);
    window.addEventListener('message',listener);window.postMessage({source:'menswear-workbench',type,requestId,payload},location.origin);
  });
}
