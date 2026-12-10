import {useEffect,useState} from 'react';
import {api,extensionDownloadUrl,type ExtensionMeta} from '../api/client';
import {sendBridge,supportsPddDraftFill} from '../api/extension-bridge';
export default function ExtensionGuideModal({open,onClose}:{open:boolean;onClose:()=>void}){
 const [meta,setMeta]=useState<ExtensionMeta|null>(null),[installedVersion,setInstalledVersion]=useState('');
 const origin=window.location.origin;
 useEffect(()=>{if(!open)return;let live=true;setMeta(null);setInstalledVersion('');void Promise.allSettled([api.extensionMeta(),sendBridge('MWEXT_PING')]).then(([m,b])=>{if(!live)return;if(m.status==='fulfilled')setMeta(m.value);if(b.status==='fulfilled'&&typeof b.value.version==='string')setInstalledVersion(b.value.version)});return()=>{live=false}},[open]);
 if(!open)return null;
 const isOutdated=!!installedVersion&&!!meta?.available&&installedVersion!==meta.version;
 return <div className='overlay' onMouseDown={event=>event.target===event.currentTarget&&onClose()}>
  <section className='modal wide' role='dialog' aria-modal='true' aria-label='插件批量收品安装说明'>
   <header className='modal-head'><div><span className='eyebrow'>浏览器扩展</span><h2>插件批量收品</h2></div><button className='icon-button' onClick={onClose}>×</button></header>
   <p>插件会在淘宝、天猫、1688 搜索页、商品详情页与店铺页提供收品入口。工作台地址：<code>{origin}</code></p>
   <p>v0.7.0+ 支持拼多多商家后台（mms.pinduoduo.com）自动填表并保存草稿；不会自动提交或上架。</p>
   {installedVersion&&meta?.available&&installedVersion===meta.version&&<div className='inline-banner ok'>当前浏览器已安装最新版插件 v{meta.version}</div>}
   {isOutdated&&<div className='inline-banner bad'>检测到插件新版本 v{meta?.version}（当前浏览器为 v{installedVersion}）：请重新下载覆盖原解压目录，再到扩展管理页点「刷新」按钮即可同步更新！</div>}
   {meta?.available&&!supportsPddDraftFill(meta.version)&&<div className='inline-banner'>拼多多草稿自动填表需要 v0.7.0 或更高版本。当前工作台提供 v{meta.version} 下载。</div>}
   {!installedVersion&&<div className='inline-banner'>未检测到当前浏览器已安装插件。</div>}
   {meta?.available?<a className='button primary' href={extensionDownloadUrl(origin)} download={meta.fileName}>一键下载最新版插件（v{meta.version} .zip）</a>:<div className='inline-banner bad'>服务器插件包暂不可用</div>}
   <p>下载包已自动内置当前网址 {origin}，解压后直接加载即可，无需手填地址。</p>
   <ol className='guide-steps'>
    <li><b>下载并解压</b><p>将 ZIP 解压到固定文件夹，后续更新继续使用此文件夹。</p></li>
    <li><b>打开扩展管理</b><p>Chrome：<code>chrome://extensions</code>；Edge：<code>edge://extensions</code>，开启开发者模式。</p></li>
    <li><b>加载已解压扩展</b><p>点击「加载已解压的扩展程序」，选择刚解压的文件夹。</p></li>
    <li><b>刷新工作台</b><p>回到当前页面刷新，即可连接插件。</p></li>
   </ol>
   <section className='onboarding-card'><b>后续版本升级方法</b><p>1. 下载新版压缩包；2. 解压覆盖到之前的插件文件夹；3. 在扩展管理页点「刷新」图标即可生效，无需重新设置。</p></section>
   <div className='inline-banner'>填写「供货参考价」可自动估算建议售价；也可稍后在商品详情补充。</div>
   <footer className='modal-actions'><button className='button primary' onClick={onClose}>完成</button></footer>
  </section>
 </div>;
}
