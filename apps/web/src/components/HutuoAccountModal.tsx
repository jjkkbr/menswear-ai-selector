import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff, Link2, X } from 'lucide-react';
import { api, type HutuoUserBindingPublic, type HutuoTestResult } from '../api/client';

type Props = {
  initialBinding?: HutuoUserBindingPublic;
  onClose: (changedBinding?: HutuoUserBindingPublic) => void;
};

export default function HutuoAccountModal({ initialBinding, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const changed = useRef<HutuoUserBindingPublic | undefined>(undefined);
  const [binding, setBinding] = useState(initialBinding);
  const [username, setUsername] = useState(initialBinding?.username ?? '');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [test, setTest] = useState<HutuoTestResult | null>(null);
  const reusePassword = Boolean(binding?.passwordSet && binding.username === username.trim());

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (initialBinding) return;
    let active = true;
    void api.myHutuoAccount().then(value => {
      if (!active) return;
      setBinding(value);
      setUsername(value.username ?? '');
    }).catch(cause => {
      if (active) setError(cause instanceof Error ? cause.message : '互拓账号状态加载失败');
    });
    return () => { active = false; };
  }, [initialBinding]);

  function apply(value: HutuoUserBindingPublic) {
    changed.current = value;
    setBinding(value);
    setUsername(value.username ?? '');
    setPassword('');
    setVisible(false);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !binding?.gatewayConfigured || !username.trim() || (!password.trim() && !reusePassword)) return;
    setBusy('save'); setError(''); setMessage(''); setTest(null); setVisible(false);
    try {
      const result = await api.saveMyHutuoAccount({ username, ...(password.trim() ? { password } : {}) });
      apply(result.binding);
      setTest(result.testResult);
      setMessage(result.testResult?.message ?? '个人互拓账号已绑定');
    } catch (cause) { setError(cause instanceof Error ? cause.message : '测试并绑定失败'); }
    finally { setBusy(null); }
  }

  async function unbind() {
    if (busy || !binding?.bound) return;
    setBusy('delete'); setError(''); setMessage(''); setTest(null);
    try {
      apply((await api.deleteMyHutuoAccount()).binding);
      setMessage('已解除个人绑定');
    } catch (cause) { setError(cause instanceof Error ? cause.message : '解除个人绑定失败'); }
    finally { setBusy(null); }
  }

  function close() { if (!busy) onClose(changed.current); }
  const permissions = test?.permissions ? [
    [test.draftBoxSupported === false ? '产品池写入' : '草稿箱写入', test.permissions.draftCreate], ['产品池查询', test.permissions.poolQuery], ['商品爬虫', test.permissions.crawlerQuery],
  ] as const : [];

  return <dialog ref={dialog} className="hutuo-account-dialog hutuo-draft-dialog" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header className="hutuo-draft-header"><h2 id={title}>互拓账号</h2><button className="icon-button" type="button" aria-label="关闭" disabled={Boolean(busy)} onClick={close}><X size={20} /></button></header>
    <form className="hutuo-account-form" onSubmit={save}>
      <div className="inline-banner" role="status">{!binding ? (error ? '互拓账号状态不可用' : '正在读取互拓账号状态…') :
        !binding.gatewayConfigured ? '管理员尚未启用/配置互拓系统连接，请联系管理员' :
        binding.bound ? <>已绑定个人互拓账号：<strong>{binding.username}</strong>{binding.nickname && '（' + binding.nickname + '）'}</> :
        binding.usingSharedFallback ? '未绑定个人互拓账号，当前自动使用团队公共账号兜底（建议绑定自己的互拓账号以便区分创建人）' :
        '尚未绑定互拓账号，输入您的互拓账号与密码即可联通'}
        {binding?.gatewayConfigured && !binding.enabled && <div>管理员已关闭互拓业务，可先测试并绑定账号。</div>}
      </div>
      <label>互拓账号<input className="input" autoComplete="username" maxLength={200} value={username} required
        disabled={Boolean(busy) || !binding?.gatewayConfigured} onChange={event => setUsername(event.target.value)} /></label>
      <label>互拓密码<span className="secret-field"><input className="input" type={visible ? 'text' : 'password'} autoComplete="current-password" maxLength={2000} value={password}
        placeholder={reusePassword ? '留空表示沿用已保存密码' : '输入互拓登录密码'} required={!reusePassword}
        disabled={Boolean(busy) || !binding?.gatewayConfigured} onChange={event => setPassword(event.target.value)} /><button className="icon-button" type="button"
        aria-label={visible ? '隐藏密码' : '显示密码'} title={visible ? '隐藏密码' : '显示密码'} disabled={Boolean(busy) || !binding?.gatewayConfigured}
        onClick={() => setVisible(value => !value)}>{visible ? <EyeOff size={16} /> : <Eye size={16} />}</button></span></label>
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p className="success" role="status">{message}</p>}
      {(permissions.length > 0 || test?.draftBoxSupported === false) && <div className="hutuo-permissions" aria-label="互拓权限检查">{permissions.map(([label, allowed]) =>
        <span className={'badge ' + (allowed ? 'ready' : 'failed')} key={label}>{label}：{allowed ? '已授权' : '未授权'}</span>)}{test?.draftBoxSupported === false && <span className="badge ready">草稿箱：未部署（直推产品池待审核）</span>}</div>}
      <footer className="hutuo-account-actions">
        <button className="button danger" type="button" disabled={Boolean(busy) || !binding?.bound} onClick={() => void unbind()}>{busy === 'delete' ? '正在解除…' : '解除个人绑定'}</button>
        <button className="button secondary" type="button" disabled={Boolean(busy)} onClick={close}>关闭</button>
        <button className="button primary" type="submit" disabled={Boolean(busy) || !binding?.gatewayConfigured || !username.trim() || (!password.trim() && !reusePassword)}>{busy === 'save' ? '正在测试…' : '测试并绑定'}</button>
      </footer>
    </form>
  </dialog>;
}

export function HutuoAccountStatus({ binding, unavailable, disabled, onOpen }: {
  binding: HutuoUserBindingPublic | null; unavailable: boolean; disabled?: boolean; onOpen: () => void;
}) {
  return <div className="hutuo-account-status">
    <span role="status">当前互拓身份：{binding?.bound ? <>个人账号 <strong>{binding.username}</strong></> :
      binding?.usingSharedFallback ? '团队公共账号兜底' : binding ? '未绑定' : unavailable ? '状态不可用' : '正在读取…'}</span>
    <button className="button secondary" type="button" disabled={disabled} onClick={onOpen}><Link2 size={14} />{binding?.bound ? '切换互拓账号' : '绑定我的互拓账号'}</button>
  </div>;
}

export function useHutuoAccountStatus(active = true) {
  const [binding, setBinding] = useState<HutuoUserBindingPublic | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (!active) return;
    let current = true;
    void api.myHutuoAccount().then(value => {
      if (current) { setBinding(value); setUnavailable(false); }
    }).catch(() => { if (current) setUnavailable(true); });
    return () => { current = false; };
  }, [active]);
  return { binding, setBinding, unavailable };
}
