import {useEffect,useRef,useState} from 'react';
import {api,extensionDownloadUrl,getOperatorName,operatorNameStorageKey,type AuthUser,type SourcingJob,type SourcingJobDetail} from '../api/client';
import {sendBridge} from '../api/extension-bridge';
import {formatTier} from '../utils/labels';

const labels:Record<string,string>={QUEUED:'排队中',COLLECTING:'自动搜品中',PAUSED_AUTH:'等待人工验证',EVALUATING:'DeepSeek 看图初筛中',COMPLETED:'已完成',CANCELLED:'已取消',FAILED:'失败'};
const active=['QUEUED','COLLECTING','PAUSED_AUTH','EVALUATING'];

export default function AutoSourcingModal({open,onClose,onPoolUpdated,onOpenExtensionGuide,onOpenItem,currentUser}:{open:boolean;onClose:()=>void;onPoolUpdated:()=>void;onOpenExtensionGuide?:()=>void;onOpenItem?:(itemId:string)=>void;currentUser?:AuthUser}){
  const [brief,setBrief]=useState('寻找秋冬商务休闲男装夹克与针织外套，偏好基础百搭、高回头率、非大牌款');
  const [targetCount,setTarget]=useState(30),[autoEvaluateLimit,setLimit]=useState(12),[custom,setCustom]=useState('');
  const [version,setVersion]=useState(''),[extClientId,setExtClientId]=useState(''),[operatorName,setOperatorName]=useState(getOperatorName),[mineOnly,setMineOnly]=useState(false);
  const [extensionMeta,setExtensionMeta]=useState<Awaited<ReturnType<typeof api.extensionMeta>>|null>(null);
  const [jobs,setJobs]=useState<SourcingJob[]>([]),[id,setId]=useState(''),[detail,setDetail]=useState<SourcingJobDetail|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const notified=useRef(new Set<string>()),updated=useRef(onPoolUpdated);updated.current=onPoolUpdated;
  useEffect(()=>{if(!currentUser)return;setOperatorName(currentUser.displayName);try{localStorage.setItem(operatorNameStorageKey,currentUser.displayName)}catch{}},[currentUser?.id,currentUser?.displayName]);

  useEffect(()=>{
    if(!open)return;
    let live=true;
    setVersion('');setExtClientId('');setExtensionMeta(null);
    void Promise.allSettled([api.extensionMeta(),sendBridge('MWEXT_PING')]).then(([metaResult,bridgeResult])=>{
      if(!live)return;
      if(metaResult.status==='fulfilled')setExtensionMeta(metaResult.value);
      if(bridgeResult.status==='fulfilled'){
        const info=bridgeResult.value;
        setVersion(typeof info.version==='string'?info.version:'');
        setExtClientId(typeof info.clientId==='string'?info.clientId:'');
      }
    });
    return()=>{live=false};
  },[open]);

  useEffect(()=>{
    if(!open)return;
    let live=true;
    void api.sourcingJobs({clientId:mineOnly&&extClientId?extClientId:undefined,mineOnly:mineOnly&&!!extClientId}).then(response=>{
      if(!live)return;
      setJobs(response.jobs);
      setId(current=>current&&response.jobs.some(job=>job.id===current)?current:response.jobs[0]?.id||'');
    }).catch(cause=>{if(live)setError(cause instanceof Error?cause.message:'任务列表加载失败')});
    return()=>{live=false};
  },[open,mineOnly,extClientId]);

  useEffect(()=>{
    if(!open||!id)return;
    let live=true,timer:ReturnType<typeof setTimeout>;
    setDetail(null);
    const load=async()=>{
      try{
        const current=await api.sourcingJob(id);if(!live)return;
        setDetail(current);setJobs(old=>[current.job,...old.filter(job=>job.id!==id)]);
        if(current.job.status==='COMPLETED'&&!notified.current.has(id)){notified.current.add(id);updated.current()}
        if(active.includes(current.job.status))timer=setTimeout(load,2000);
      }catch(cause){if(live){setError(cause instanceof Error?cause.message:'任务加载失败');timer=setTimeout(load,2000)}}
    };
    void load();return()=>{live=false;clearTimeout(timer)};
  },[open,id]);

  const act=async(fn:()=>Promise<unknown>)=>{
    setBusy(true);setError('');
    try{await fn()}
    catch(cause){setError(cause instanceof Error?cause.message:'操作失败')}
    finally{setBusy(false)}
  };
  if(!open)return null;
  const versionParts=version.match(/^(\d+)\.(\d+)\.(\d+)/),major=versionParts?Number(versionParts[1]):0,minor=versionParts?Number(versionParts[2]):0;
  const isolated=!!versionParts&&!!extClientId&&(major>0||(major===0&&minor>=4)),legacy=version.startsWith('0.3.'),ready=isolated||legacy;
  const extensionOutdated=!!version&&!!extensionMeta?.available&&version!==extensionMeta.version;
  const visibleJobs=mineOnly&&extClientId?jobs.filter(task=>task.clientId===extClientId):jobs;
  const job=detail?.job.id===id&&(!mineOnly||!extClientId||detail.job.clientId===extClientId)?detail.job:undefined;
  const foreign=!!job?.clientId&&job.clientId!==extClientId;
  const ownerLabel=(task:SourcingJob)=>task.operatorName?.trim()|| (task.clientId&&task.clientId===extClientId?'本机':'运营未标注');

  return <div className='overlay' onMouseDown={event=>event.target===event.currentTarget&&onClose()}>
    <section className='modal wide sourcing-modal' role='dialog' aria-modal='true' aria-label='AI 自动找品'>
      <header className='modal-head'><h2>AI 自动找品</h2><button className='icon-button' onClick={onClose} aria-label='关闭'>×</button></header>
      <div className={'ext-status-bar '+(ready&&!extensionOutdated?'ready':'warning')}>
        <span>{!version?'未检测到浏览器插件':extensionMeta?.available&&version!==extensionMeta.version?`插件版本不一致：当前 v${version}，服务端最新版 v${extensionMeta.version}`:isolated?'插件已就绪 v'+version+'（同浏览器联动 · 多人队列已隔离）':legacy?'插件已就绪 v'+version+'（旧版本，建议升级）':'插件已就绪 v'+version}</span>
        {!ready&&<button type='button' className='button secondary' onClick={onOpenExtensionGuide}>查看插件安装说明</button>}
        {extensionMeta?.available&&(!version||version!==extensionMeta.version)&&<a className='button primary' href={extensionDownloadUrl(window.location.origin)} download={extensionMeta.fileName}>下载最新版 v{extensionMeta.version}</a>}
        {extensionOutdated&&<span>更新后覆盖原解压目录，再到扩展管理页点「刷新」即可生效。</span>}
        {extensionMeta&&!extensionMeta.available&&<span>服务器插件包暂不可用</span>}
      </div>
      {error&&<div role='alert' className='inline-banner bad'>{error}</div>}
      <form onSubmit={event=>{
        event.preventDefault();
        if(busy||!ready)return;
        void act(async()=>{
          const {job:created}=await api.createSourcingJob({brief,targetCount,autoEvaluateLimit,autoEvaluateDepth:'FLASH',customKeywords:custom.split('\n').map(value=>value.trim()).filter(Boolean),clientId:extClientId||undefined,operatorName:operatorName.trim()||undefined});
          setJobs(old=>[created,...old.filter(task=>task.id!==created.id)]);setId(created.id);setDetail({job:created,items:[]});
          try{await sendBridge('MWEXT_RUN_SOURCING_JOB',{jobId:created.id})}catch{setError('任务已排队，等待插件定时接单；请检查扩展连接')}
        });
      }}>
        <div className='keyword-chips'>{['秋冬商务休闲男装夹克（防风立领/工装外套，高性价比）','秋冬加绒百搭男装卫衣 / 半拉链连帽衫','秋冬男士羊毛/针织打底毛衣（商务通勤）'].map(value=><button type='button' className='button secondary' key={value} onClick={()=>setBrief(value)}>{value}</button>)}</div>
        <label>找品需求<textarea className='input' required minLength={2} maxLength={500} value={brief} onChange={event=>setBrief(event.target.value)}/></label>
        <div className='sourcing-metrics'>
          <label>运营昵称（可选）<input className='input' maxLength={50} value={operatorName} onChange={event=>{const value=event.target.value;setOperatorName(value);try{localStorage.setItem(operatorNameStorageKey,value)}catch{}}}/></label>
          <label>目标数量<select className='input' value={targetCount} onChange={event=>setTarget(+event.target.value)}>{[15,30,50].map(value=><option key={value}>{value}</option>)}</select></label>
          <label>自动初筛上限<select className='input' value={autoEvaluateLimit} onChange={event=>setLimit(+event.target.value)}>{[8,12,20,0].map(value=><option value={value} key={value}>{value||'仅采集不初筛'}</option>)}</select></label>
        </div>
        <details><summary>指定搜索词（可选）</summary><textarea className='input' value={custom} onChange={event=>setCustom(event.target.value)} placeholder='每行一个；留空则由 DeepSeek 自动策划'/></details>
        <button disabled={busy||!ready} className='button primary'>DeepSeek 出词并自动找品</button>
      </form>
      <div className='keyword-chips sourcing-job-list'>
        {extClientId&&<label className='checkbox-label'><input type='checkbox' checked={mineOnly} onChange={event=>setMineOnly(event.target.checked)}/>仅看本机任务</label>}
        {visibleJobs.map(task=><button className='button secondary' key={task.id} onClick={()=>setId(task.id)}>{task.brief.slice(0,16)} · {labels[task.status]} · {ownerLabel(task)}</button>)}
      </div>
      {job&&<section>
        <h3>{labels[job.status]}</h3>
        <div className='keyword-chips'><span className='badge'>运营：{ownerLabel(job)}</span>{job.clientId&&<span className='badge'>{job.clientId===extClientId?'本机':'其他浏览器'}</span>}</div>
        <span className='badge'>{job.plannerSource==='deepseek'?'DeepSeek 策划':job.plannerSource==='manual'?'人工指定':'规则默认'}</span><p>{job.plannerRationale}</p>
        <div className='keyword-chips'>{job.keywords.map(keyword=><span className='badge' key={keyword.keyword} title={keyword.reason}>{keyword.keyword} · {keyword.reason}</span>)}</div>
        <div className='sourcing-metrics'><b>已采集 {job.capturedCount} / {job.targetCount}</b><b>DeepSeek 初筛 {job.evaluatedCount} / {job.autoEvaluateLimit}</b><b>推荐/观察 {job.recommendedCount}</b></div>
        {job.status==='PAUSED_AUTH'&&<div className='warning'><p>{foreign?'该任务属于其他运营电脑，请由创建该任务的浏览器继续':job.pauseReason}</p><button disabled={busy||foreign} title={foreign?'该任务属于其他运营电脑，请由创建该任务的浏览器继续':undefined} className='button primary' onClick={()=>void act(()=>sendBridge('MWEXT_RESUME_SOURCING_JOB',{jobId:job.id}))}>继续执行</button><button disabled={busy} className='button secondary' onClick={()=>void act(()=>api.finishSourcingCollection(job.id))}>直接对已收商品跑 AI 初筛</button></div>}
        {active.includes(job.status)&&<button disabled={busy} className='button secondary' onClick={()=>void act(async()=>{await api.cancelSourcingJob(job.id);await sendBridge('MWEXT_STOP_SOURCING_JOB',{jobId:job.id}).catch(()=>{})})}>停止并取消</button>}
        {job.error&&<p role='alert'>{job.error}</p>}
        <div className='log-box' aria-live='polite'>{job.logs.slice(-12).map((log,index)=><div key={index}>{new Date(log.at).toLocaleTimeString()} {log.message}</div>)}</div>
        {detail?.items.slice(0,8).map(item=><div className='sourcing-preview-row' key={item.id}><b>{item.overallScore}分</b><span className={'badge tier-'+item.recommendationTier}>{formatTier(item.recommendationTier)}</span><div><b className='sourcing-preview-title' onClick={()=>onOpenItem?.(item.id)}>{item.title}</b><p>{item.aiReport?.recommendationNote}</p></div><span>¥{item.sourcePriceYuan??'—'}</span><div className='sourcing-preview-actions'><a className='button secondary' href={item.productUrl} target='_blank' rel='noreferrer'>原商品</a><button type='button' className='button secondary' onClick={()=>onOpenItem?.(item.id)}>查看详情</button></div></div>)}
        <button className='button primary' onClick={()=>{onPoolUpdated();onClose()}}>刷新选品池查看全部</button>
      </section>}
    </section>
  </div>;
}
