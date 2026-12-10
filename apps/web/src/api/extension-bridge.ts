import { build1688ImageSearchPageUrl, build1688SearchUrl } from '../utils/sourcingLinks';

export interface InstalledExtensionInfo {version:string;clientId:string;operatorName:string}
export interface ImageSearchItem {id:string;title:string;imageUrl?:string|null;cachedImageFilename?:string|null;sourcePriceYuan?:number|null}
export interface ImageSearchResult {mode:'extension'|'fallback';version:string}
export interface ImageSearchDependencies {bridge?:typeof sendBridge;openWindow?:typeof window.open}

function supportsExtensionMinor(version: string, minimumMinor: number): boolean {
  const match=version.match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  if(!match)return false;
  const [,majorText,minorText]=match;
  const major=Number(majorText),minor=Number(minorText);
  return major>0||(major===0&&minor>=minimumMinor);
}

export function supports1688ImageSearch(version: string): boolean {
  return supportsExtensionMinor(version, 6);
}

export function supportsPddDraftFill(version: string): boolean {
  return supportsExtensionMinor(version, 7);
}

export async function startPddDraftFill(draftId: string, dependencies: { bridge?: typeof sendBridge } = {}):
  Promise<{ mode: 'not-installed' | 'needs-upgrade' | 'extension'; version: string }> {
  const bridge = dependencies.bridge ?? sendBridge;
  let version = '';
  try {
    const info = await bridge('MWEXT_PING');
    if (typeof info?.version === 'string') version = info.version;
  } catch {
    return { mode: 'not-installed', version };
  }
  if (!supportsPddDraftFill(version)) return { mode: 'needs-upgrade', version };
  await bridge('MWEXT_START_PDD_DRAFT', { draftId }, 15000);
  return { mode: 'extension', version };
}

export async function start1688ImageSearch(item:ImageSearchItem,dependencies:ImageSearchDependencies={}):Promise<ImageSearchResult>{
  const bridge=dependencies.bridge??sendBridge;
  const openWindow=dependencies.openWindow??window.open.bind(window);
  const fallbackWindow=openWindow('about:blank','_blank');
  if(fallbackWindow){try{fallbackWindow.opener=null}catch{}}
  let version='';
  try{
    const info=await bridge('MWEXT_PING');
    version=typeof info?.version==='string'?info.version:'';
    if(supports1688ImageSearch(version)){
      const cachedFilename=typeof item.cachedImageFilename==='string'&&/^[A-Za-z0-9._-]+$/.test(item.cachedImageFilename)?item.cachedImageFilename:'';
      const imageUrl=cachedFilename?'/api/images/'+cachedFilename:(item.imageUrl||'');
      await bridge('MWEXT_START_1688_IMAGE_SEARCH',{
        itemId:item.id,
        title:item.title,
        imageUrl,
        sourcePriceYuan:item.sourcePriceYuan??null,
        fallbackSearchUrl:build1688SearchUrl(item.title)
      },45000);
      fallbackWindow?.close();
      return {mode:'extension',version};
    }
  }catch{}
  const url=build1688ImageSearchPageUrl();
  if(fallbackWindow)fallbackWindow.location.href=url;
  else openWindow(url,'_blank','noopener,noreferrer');
  return {mode:'fallback',version};
}

export function sendBridge(type:string,payload?:unknown,timeoutMs=1500):Promise<any>{
  return new Promise((resolve,reject)=>{
    const requestId=Array.from(crypto.getRandomValues(new Uint32Array(4)),value=>value.toString(16).padStart(8,'0')).join('');
    const listener=(event:MessageEvent)=>{
      if(event.source!==window||event.origin!==location.origin||event.data?.source!=='menswear-extension'||event.data.requestId!==requestId)return;
      clearTimeout(timer);window.removeEventListener('message',listener);
      event.data.ok?resolve(event.data):reject(Error(event.data.error||'插件请求失败'));
    };
    const timer=setTimeout(()=>{window.removeEventListener('message',listener);reject(Error('扩展请求超时'))},timeoutMs);
    window.addEventListener('message',listener);window.postMessage({source:'menswear-workbench',type,requestId,payload},location.origin);
  });
}
