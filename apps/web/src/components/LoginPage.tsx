import { useState, type FormEvent } from 'react';

type LoginPageProps = { onLogin:(username:string,password:string)=>Promise<void>; notice?:string };

export default function LoginPage({onLogin,notice}:LoginPageProps){
  const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const submit=async(event:FormEvent)=>{event.preventDefault();setError('');setBusy(true);try{await onLogin(username.trim(),password)}catch(cause){setError(cause instanceof Error?cause.message:'登录失败，请检查账号和密码')}finally{setBusy(false)}};
  return <main className="login-wrap"><section className="login-card"><div className="brand-mark">AI</div><h1>男装 AI 选品中枢</h1><p>请登录你的运营账号（选品池数据按账号独立隔离）</p>{notice&&<div className="success" role="status">{notice}</div>}<form onSubmit={submit}><label>账号<input className="input" autoComplete="username" required value={username} onChange={event=>setUsername(event.target.value)}/></label><label>密码<input className="input" type="password" autoComplete="current-password" required value={password} onChange={event=>setPassword(event.target.value)}/></label>{error&&<p className="error" role="alert">{error}</p>}<button className="button primary" disabled={busy}>{busy?'正在登录…':'登录工作台'}</button></form><small>如需开通账号或重置密码，请联系管理员</small></section></main>;
}
