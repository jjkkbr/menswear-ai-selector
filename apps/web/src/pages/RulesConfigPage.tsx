import {useEffect,useState} from 'react';
import {calculatePricing,defaultRules} from '@menswear/shared';
import {api,type DecisionMemory,type DifyConfigPublic} from '../api/client';
import type {SelectionRulesConfig} from '@menswear/shared';

const difyDefaults={apiBaseUrl:'http://host.docker.internal:8080/v1',datasetId:''};
const sourceLabels={saved:'本地配置文件',env:'环境变量',none:'未配置'};

export default function RulesConfigPage(){
  const [rules,setRules]=useState<SelectionRulesConfig>(defaultRules),[supply,setSupply]=useState(30),[memory,setMemory]=useState<DecisionMemory|null>(null);
  const [error,setError]=useState(''),[saved,setSaved]=useState(false),[dify,setDify]=useState<DifyConfigPublic|null>(null);
  const [difyEnabled,setDifyEnabled]=useState(false),[apiBaseUrl,setApiBaseUrl]=useState(difyDefaults.apiBaseUrl),[datasetId,setDatasetId]=useState(''),[apiKey,setApiKey]=useState('');
  const [showKey,setShowKey]=useState(false),[difyBusy,setDifyBusy]=useState(false),[difyMessage,setDifyMessage]=useState('');

  const applyDify=(config:DifyConfigPublic)=>{setDify(config);setDifyEnabled(config.enabled);setApiBaseUrl(config.apiBaseUrl||difyDefaults.apiBaseUrl);setDatasetId(config.datasetId||'')};
  useEffect(()=>{
    void Promise.allSettled([api.rules(),api.memory(),api.difyConfig()]).then(([r,m,d])=>{
      if(r.status==='fulfilled')setRules(r.value);else setError('规则加载失败');
      if(m.status==='fulfilled')setMemory(m.value);
      if(d.status==='fulfilled')applyDify(d.value);
    });
  },[]);

  const pricing=calculatePricing({supplyPriceYuan:supply,rules});
  const patch=(key:keyof SelectionRulesConfig,value:unknown)=>setRules(current=>({...current,[key]:value}));
  const withDifyAction=async(action:()=>Promise<string|void>)=>{
    setDifyBusy(true);setDifyMessage('');
    try{const message=await action();if(message)setDifyMessage(message)}
    catch(cause){setDifyMessage(cause instanceof Error?cause.message:'Dify 操作失败')}
    finally{setDifyBusy(false)}
  };

  return <>
    <div className="page-head"><div><span className="eyebrow">策略配置</span><h1>男装规则 & 偏好记忆</h1></div><button className="button primary" onClick={async()=>{try{await api.saveRules(rules);setSaved(true);setTimeout(()=>setSaved(false),2000)}catch(cause){setError(String(cause))}}}>保存规则</button></div>
    {error&&<p className="error">{error}</p>}{saved&&<p className="success">规则已保存</p>}
    <div className="two-col">
      <section className="panel">
        <h3>选品规则</h3>
        <label>目标季节<select className="input" value={rules.targetSeason} onChange={event=>patch('targetSeason',event.target.value)}><option value="AUTUMN_WINTER">秋冬</option><option value="SPRING_SUMMER">春夏</option><option value="ALL">全年</option></select></label>
        <p>目标风格</p><div className="chips">{['休闲百搭','商务男装'].map(value=><button type="button" key={value} className={`chip ${rules.targetStyles.includes(value)?'selected':''}`} onClick={()=>patch('targetStyles',rules.targetStyles.includes(value)?rules.targetStyles.filter(style=>style!==value):[...rules.targetStyles,value])}>{value}</button>)}</div>
        <div className="form-grid">{[['pricingFixedCostYuan','定价固定成本'],['pricingMultiplier','定价倍率'],['platformFeeRate','平台费率'],['estimatedReturnRate','预估退货率'],['returnLossPerOrderYuan','退货损失/单'],['maxAcceptableBreakEvenRoi','可接受保本 ROI'],['minSevenDaySales','最低 7 日销量'],['minThirtyDaySales','最低 30 日销量']].map(([key,label])=><label key={key}>{label}<input className="input" type="number" step="0.01" value={rules[key as keyof SelectionRulesConfig] as number} onChange={event=>patch(key as keyof SelectionRulesConfig,Number(event.target.value))}/></label>)}</div>
        <label>黑名单关键词（每行一项）<textarea className="input" rows={5} value={rules.blacklistKeywords.join('\n')} onChange={event=>patch('blacklistKeywords',event.target.value.split('\n').map(value=>value.trim()).filter(Boolean))}/></label>
      </section>
      <section className="panel">
        <h3>定价公式实时计算器</h3>
        <label>1688 供货价<input className="input" type="number" value={supply} onChange={event=>setSupply(Number(event.target.value))}/></label>
        <div className="pricing-preview"><span>建议拼多多售价</span><b>¥{pricing.suggestedPddPriceYuan}</b><div>净利 / Max CPA：¥{pricing.netProfitBeforeAdsYuan}</div><div>净利率：{((pricing.netMarginRate??0)*100).toFixed(1)}%</div><div>盈亏平衡 ROI：{pricing.breakEvenRoi}</div></div>
        <h3>运营偏好记忆库</h3>
        {memory?<><div className="row"><div className="stat-box">采纳 {memory.approvedCount}</div><div className="stat-box">驳回 {memory.rejectedCount}</div></div><p>常见采纳标签：{memory.topApprovedTags.join('、')||'暂无'}</p><p>常见驳回标签：{memory.topRejectedTags.join('、')||'暂无'}</p><p className="muted">最近决策由后端记录，并作为后续 DeepSeek 评估的运营偏好上下文。</p></>:<p className="muted">读取运营记忆…</p>}
        <section className="dify-config-panel">
          <header className="panel-heading"><h3>Dify 团队知识库同步</h3><span className={'badge '+(dify?.configured?'ready':'')}>{dify?.configured?'已配置':'未配置'}</span></header>
          <label className="checkbox-label"><input type="checkbox" checked={difyEnabled} onChange={event=>setDifyEnabled(event.target.checked)}/>启用 Dify 知识库自动同步与检索增强</label>
          <label>Dify API 地址<input className="input" value={apiBaseUrl} placeholder={difyDefaults.apiBaseUrl} onChange={event=>setApiBaseUrl(event.target.value)}/></label>
          <label>知识库 Dataset ID<input className="input" value={datasetId} onChange={event=>setDatasetId(event.target.value)}/></label>
          <label>Dataset API Key<div className="dify-key-field"><input className="input" type={showKey?'text':'password'} value={apiKey} placeholder={dify?.keyHint?`已保存 ${dify.keyHint}；留空表示不修改`:'输入 Dataset API Key'} onChange={event=>setApiKey(event.target.value)}/><button type="button" className="button secondary" onClick={()=>setShowKey(value=>!value)}>{showKey?'隐藏':'显示'}</button></div></label>
          <div className="dify-status"><span>配置来源：{sourceLabels[dify?.source??'none']}</span><span>自动同步：{dify?.enabled?'已启用':'已关闭'}</span><span>最近同步：{dify?.lastSyncAt?new Date(dify.lastSyncAt).toLocaleString():'暂无'}</span><span>同步状态：{dify?.lastSyncStatus==='ok'?'成功':dify?.lastSyncStatus==='error'?'失败':'暂无'}</span>{dify?.lastSyncMessage&&<span>{dify.lastSyncMessage}</span>}</div>
          {difyMessage&&<p className={difyMessage.includes('失败')?'error':'success'} role="status">{difyMessage}</p>}
          <div className="row dify-actions">
            <button type="button" className="button secondary" disabled={difyBusy} onClick={()=>void withDifyAction(async()=>{const result=await api.testDifyConfig({enabled:difyEnabled,apiBaseUrl,datasetId,apiKey:apiKey||undefined});return result.message+(typeof result.documentCount==='number'?`（文档 ${result.documentCount}）`:'')})}>测试连通性</button>
            <button type="button" className="button primary" disabled={difyBusy} onClick={()=>void withDifyAction(async()=>{const result=await api.saveDifyConfig({enabled:difyEnabled,apiBaseUrl,datasetId,apiKey:apiKey||undefined});setApiKey('');applyDify(result);return 'Dify 配置已保存'})}>保存 Dify 配置</button>
            <button type="button" className="button secondary" disabled={difyBusy||!dify?.enabled||!dify.configured} onClick={()=>void withDifyAction(async()=>{const result=await api.syncDifyHistory();setDify(await api.difyConfig());return result.message})}>同步历史偏好到 Dify</button>
            {dify?.source==='saved'&&<button type="button" className="button secondary" disabled={difyBusy} onClick={()=>void withDifyAction(async()=>{const result=await api.saveDifyConfig({clearSavedKey:true});setApiKey('');applyDify(result);return '已清除本地保存的 Dataset API Key'})}>清除已保存 Key</button>}
          </div>
        </section>
      </section>
    </div>
  </>;
}
