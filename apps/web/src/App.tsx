import { useCallback, useEffect, useState, type FormEvent } from 'react';
import AutoSourcingModal from './components/AutoSourcingModal';
import DeepSeekConfigModal from './components/DeepSeekConfigModal';
import ExtensionGuideModal from './components/ExtensionGuideModal';
import LoginPage from './components/LoginPage';
import HutuoAccountModal from './components/HutuoAccountModal';
import { api, getAuthToken, onUnauthorized, setAuthToken, type AuthUser } from './api/client';
import { sendBridge } from './api/extension-bridge';
import ApprovedQueuePage from './pages/ApprovedQueuePage';
import MonitoredShopsPage from './pages/MonitoredShopsPage';
import RulesConfigPage from './pages/RulesConfigPage';
import SelectionPoolPage from './pages/SelectionPoolPage';
import UsersAdminPage from './pages/UsersAdminPage';
import { Activity, CheckCheck, KeyRound, LayoutDashboard, Link2, LogOut, RefreshCw, Shirt, SlidersHorizontal, Sparkles, Store, Users } from 'lucide-react';

type Tab = 'pool' | 'approved' | 'shops' | 'rules' | 'users';
const baseTabs: Array<{id:Tab;label:string;icon:typeof Shirt}> = [
  {id:'pool',label:'每日 AI 选品池',icon:LayoutDashboard},
  {id:'approved',label:'已采纳·待上品队列',icon:CheckCheck},
  {id:'shops',label:'对标男装店铺库',icon:Store},
  {id:'rules',label:'男装规则 & 偏好记忆',icon:SlidersHorizontal},
];
const syncExtensionAuth = (token:string|null,user:AuthUser|null) => sendBridge('MWEXT_SYNC_AUTH',{token,user}).catch(()=>{});

export default function App(){
  const [user,setUser]=useState<AuthUser|null>(null),[authReady,setAuthReady]=useState(false),[loginNotice,setLoginNotice]=useState('');
  const [tab,setTab]=useState<Tab>('pool'),[health,setHealth]=useState<Awaited<ReturnType<typeof api.health>>|null>(null),[err,setErr]=useState(''),[refresh,setRefresh]=useState(0);
  const [deepseekOpen,setDeepseekOpen]=useState(false),[autoSourcingOpen,setAutoSourcingOpen]=useState(false),[extensionOpen,setExtensionOpen]=useState(false),[passwordOpen,setPasswordOpen]=useState(false),[inspectItemId,setInspectItemId]=useState<string|null>(null),[passwordError,setPasswordError]=useState(''),[passwordBusy,setPasswordBusy]=useState(false);
  const [hutuoAccountOpen, setHutuoAccountOpen] = useState(false);
  const isAdmin=user?.role==='ADMIN';
  const check=useCallback(async()=>{try{setHealth(await api.health());setErr('')}catch(cause){setErr(cause instanceof Error?cause.message:'服务未连接')}},[]);

  useEffect(()=>{
    let live=true;
    const unsubscribe=onUnauthorized(()=>{setAuthToken(null);setUser(null);setHealth(null);setHutuoAccountOpen(false);setLoginNotice('登录已过期，请重新登录');void syncExtensionAuth(null,null)});
    void api.me().then(({user:current})=>{if(!live)return;setUser(current);setAuthReady(true);void syncExtensionAuth(getAuthToken(),current)}).catch(()=>{if(live){setUser(null);setAuthReady(true)}});
    return()=>{live=false;unsubscribe()};
  },[]);

  useEffect(()=>{if(!user)return;void check();const timer=setInterval(()=>void check(),30000);return()=>clearInterval(timer)},[user,check]);
  const saved=()=>{void check();setRefresh(value=>value+1)};
  const login=async(username:string,password:string)=>{const result=await api.login(username,password);setAuthToken(result.token);setUser(result.user);setLoginNotice('');setTab('pool');void syncExtensionAuth(result.token,result.user)};
  const logout=async()=>{try{await api.logout()}catch{}setAuthToken(null);setUser(null);setHealth(null);setErr('');setHutuoAccountOpen(false);setLoginNotice('已退出登录');setPasswordOpen(false);void syncExtensionAuth(null,null)};
  const changePassword=async(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();setPasswordError('');const form=new FormData(event.currentTarget),oldPassword=String(form.get('oldPassword')||''),newPassword=String(form.get('newPassword')||'');if(newPassword.length<6){setPasswordError('新密码至少 6 位');return}setPasswordBusy(true);try{await api.changePassword(oldPassword,newPassword);setAuthToken(null);setUser(null);setHealth(null);setPasswordOpen(false);setLoginNotice('密码已修改，请使用新密码重新登录');void syncExtensionAuth(null,null)}catch(cause){setPasswordError(cause instanceof Error?cause.message:'密码修改失败')}finally{setPasswordBusy(false)}};

  if(!authReady)return <main className="auth-loading">正在验证工作台会话…</main>;
  if(!user)return <LoginPage onLogin={login} notice={loginNotice}/>;
  const tabs=isAdmin?[...baseTabs,{id:'users' as const,label:'账号管理',icon:Users}]:baseTabs;

  return <div className="app-shell">
    <aside className="sidebar"><div className="brand"><div className="brand-mark"><Shirt/></div><div><b>男装选品中枢</b><small>AI MERCHANDISE OPS</small></div></div><div className="nav-caption">工作台</div><nav>{tabs.map(item=><button key={item.id} className={tab===item.id?'nav-item active':'nav-item'} onClick={()=>setTab(item.id)}><item.icon size={18}/><span>{item.label}</span></button>)}</nav><div className="sidebar-bottom"><span className="live-dot"/>Phase 2 · 本地运营工作台</div><div className="sidebar-user"><div className="user-avatar">{user.displayName.slice(0,1)}</div><div className="sidebar-user-copy"><b>{user.displayName}</b><span>{isAdmin?'管理员':'运营'}</span></div><button className="icon-button" title="互拓个人账号" aria-label="绑定互拓账号" onClick={()=>setHutuoAccountOpen(true)}><Link2 size={16}/></button><button className="icon-button" title="修改密码" aria-label="修改密码" onClick={()=>{setPasswordError('');setPasswordOpen(true)}}><KeyRound size={16}/></button><button className="icon-button" title="退出登录" aria-label="退出登录" onClick={()=>void logout()}><LogOut size={16}/></button></div></aside>
    <main className="main-area"><header className="topbar"><div className="crumb">工作台 <span>/</span> {tabs.find(item=>item.id===tab)?.label}</div><div className="top-status"><button className="button primary topbar-action" onClick={()=>setAutoSourcingOpen(true)}><Sparkles size={16}/>AI 自动找品</button>{isAdmin?<button className={'ai-pill status-pill '+(health?.aiConfigured?'online':'offline')} title={health?.keyHint??'配置 DeepSeek'} onClick={()=>setDeepseekOpen(true)}><Activity size={15}/>{health?.aiConfigured?'DeepSeek 已接入':'DeepSeek 未配置'}</button>:<span className={'ai-pill status-pill '+(health?.aiConfigured?'online':'offline')} role="status"><Activity size={15}/>{health?.aiConfigured?'DeepSeek 已接入':'DeepSeek 未配置'}</span>}<span className="model-label">FLASH {health?.flashModel??'…'} · PRO {health?.proModel??'…'}</span>{isAdmin&&<button className="button secondary topbar-action" onClick={()=>setDeepseekOpen(true)}>接入 DeepSeek</button>}<button className="button secondary topbar-action" onClick={()=>setExtensionOpen(true)}>插件批量收品</button><button className="icon-button" title="刷新" onClick={()=>{void check();setRefresh(value=>value+1)}}><RefreshCw size={16}/></button></div></header>{err&&<div className="service-banner">后端暂不可用：{err}<button className="button secondary" onClick={()=>void check()}>重试连接</button></div>}<div className="content">{tab==='pool'&&<SelectionPoolPage currentUser={user} onOpenAutoSourcing={()=>setAutoSourcingOpen(true)} refreshKey={refresh} externalSelectedId={inspectItemId} onClearExternalSelected={()=>setInspectItemId(null)} onOpenExtensionGuide={()=>setExtensionOpen(true)} onOpenDeepSeekConfig={()=>isAdmin&&setDeepseekOpen(true)}/ >}{tab==='approved'&&<ApprovedQueuePage currentUser={user} refreshKey={refresh} onOpenExtensionGuide={() => setExtensionOpen(true)} />}{tab==='shops'&&<MonitoredShopsPage/>}{tab==='rules'&&<RulesConfigPage isAdmin={isAdmin}/ >}{tab==='users'&&isAdmin&&<UsersAdminPage/>}</div></main>
    <AutoSourcingModal open={autoSourcingOpen} currentUser={user} onClose={()=>setAutoSourcingOpen(false)} onPoolUpdated={()=>setRefresh(value=>value+1)} onOpenExtensionGuide={()=>{setAutoSourcingOpen(false);setExtensionOpen(true)}} onOpenItem={itemId=>{setAutoSourcingOpen(false);setTab('pool');setInspectItemId(itemId)}}/><DeepSeekConfigModal open={deepseekOpen&&isAdmin} onClose={()=>setDeepseekOpen(false)} onSaved={saved}/><ExtensionGuideModal open={extensionOpen} onClose={()=>setExtensionOpen(false)}/>
    {hutuoAccountOpen && <HutuoAccountModal onClose={changed => { setHutuoAccountOpen(false); if (changed) void check(); }} />}
    {passwordOpen&&<div className="overlay" onMouseDown={event=>event.target===event.currentTarget&&setPasswordOpen(false)}><section className="modal password-modal" role="dialog" aria-modal="true" aria-labelledby="password-title"><header className="modal-head"><h2 id="password-title">修改密码</h2><button className="icon-button" aria-label="关闭" onClick={()=>setPasswordOpen(false)}>×</button></header><form onSubmit={event=>void changePassword(event)}><label>当前密码<input className="input" name="oldPassword" type="password" autoComplete="current-password" required/></label><label>新密码<input className="input" name="newPassword" type="password" autoComplete="new-password" minLength={6} required/></label>{passwordError&&<p className="error" role="alert">{passwordError}</p>}<div className="modal-actions"><button type="button" className="button secondary" onClick={()=>setPasswordOpen(false)}>取消</button><button className="button primary" disabled={passwordBusy}>{passwordBusy?'正在保存…':'修改密码'}</button></div></form></section></div>}
  </div>;
}
