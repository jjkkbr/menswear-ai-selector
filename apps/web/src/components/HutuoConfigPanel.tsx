import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { api, type HutuoConfigPayload } from "../api/client";
import type { HutuoConfigPublic, HutuoTestResult } from "@menswear/shared";

const defaults = {
  apiBaseUrl: "",
  tenantId: "1",
  clientId: "default",
  defaultCompany: "厦门",
  defaultIndustry: "男装",
};
const sourceLabels: Record<HutuoConfigPublic["source"], string> = { saved: "本地配置文件", env: "环境变量", none: "未配置" };

export default function HutuoConfigPanel() {
  const [config, setConfig] = useState<HutuoConfigPublic | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState(defaults.apiBaseUrl);
  const [tenantId, setTenantId] = useState(defaults.tenantId);
  const [clientId, setClientId] = useState(defaults.clientId);
  const [clientSecret, setClientSecret] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [defaultCompany, setDefaultCompany] = useState(defaults.defaultCompany);
  const [defaultStoreHouse, setDefaultStoreHouse] = useState("");
  const [defaultPallet, setDefaultPallet] = useState("");
  const [defaultIndustry, setDefaultIndustry] = useState(defaults.defaultIndustry);
  const [showSecret, setShowSecret] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [testResult, setTestResult] = useState<HutuoTestResult | null>(null);

  function apply(value: HutuoConfigPublic) {
    setConfig(value);
    setEnabled(value.enabled);
    setApiBaseUrl(value.apiBaseUrl || defaults.apiBaseUrl);
    setTenantId(value.tenantId || defaults.tenantId);
    setClientId(value.clientId || defaults.clientId);
    setUsername(value.username || "");
    setDefaultCompany(value.defaultCompany || defaults.defaultCompany);
    setDefaultStoreHouse(value.defaultStoreHouse || "");
    setDefaultPallet(value.defaultPallet || "");
    setDefaultIndustry(value.defaultIndustry || defaults.defaultIndustry);
  }

  useEffect(() => { void api.hutuoConfig().then(apply).catch(cause => setMessage(cause instanceof Error ? cause.message : "互拓配置加载失败")); }, []);

  const payload = (): HutuoConfigPayload => ({
    enabled, apiBaseUrl, tenantId, clientId, username,
    ...(clientSecret ? { clientSecret } : {}), ...(password ? { password } : {}),
    defaultCompany, defaultStoreHouse, defaultPallet, defaultIndustry,
  });

  async function testConnection() {
    setBusy(true); setMessage(""); setTestResult(null);
    try {
      const result = await api.testHutuoConfig(payload());
      setTestResult(result);
      setMessage(result.message);
      apply(await api.hutuoConfig());
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "互拓连通测试失败"); }
    finally { setBusy(false); }
  }

  async function save() {
    setBusy(true); setMessage("");
    try {
      const result = await api.saveHutuoConfig(payload());
      apply(result); setClientSecret(""); setPassword("");
      setMessage("互拓配置已保存");
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "互拓配置保存失败"); }
    finally { setBusy(false); }
  }

  async function clearCredentials() {
    setBusy(true); setMessage(""); setTestResult(null);
    try {
      const result = await api.saveHutuoConfig({ clearSavedCredentials: true });
      apply(result); setClientSecret(""); setPassword(""); setMessage("已清除已保存的互拓凭据");
    } catch (cause) { setMessage(cause instanceof Error ? cause.message : "凭据清除失败"); }
    finally { setBusy(false); }
  }

  const permissionBadges = testResult?.permissions ? [
    [testResult.draftBoxSupported === false ? "产品池写入" : "草稿箱写入", testResult.permissions.draftCreate],
    ["产品池查询", testResult.permissions.poolQuery],
    ["商品爬虫", testResult.permissions.crawlerQuery],
  ] as const : [];

  return <section className="panel hutuo-config-panel">
    <header className="panel-heading">
      <h3>互拓 ERP 系统对接</h3>
      <span className={"badge " + (config?.gatewayConfigured ? "ready" : "")}>{config?.gatewayConfigured ? "网关已配置" : "网关未配置"}</span>
    </header>
    <p className="muted">API 地址、租户 ID、Client ID 与 Secret 仅管理员可见。运营只需填写个人互拓账号密码即可联通。下方公共账号密码仅供未绑定的运营兜底，可留空。</p>
    <label className="checkbox-label"><input type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />启用互拓 ERP 对接（爬虫、草稿箱/产品池）</label>
    <div className="hutuo-config-grid">
      <label>API 根地址<input className="input" placeholder="正式环境 http://8.148.144.131/prod-api/admin-api 或测试环境" value={apiBaseUrl} onChange={event => setApiBaseUrl(event.target.value)} /></label>
      <label>租户 ID<input className="input" value={tenantId} onChange={event => setTenantId(event.target.value)} /></label>
      <label>OAuth 客户端 ID<input className="input" value={clientId} onChange={event => setClientId(event.target.value)} /></label>
      <label>OAuth 客户端密钥<span className="secret-field"><input className="input" type={showSecret ? "text" : "password"} value={clientSecret} placeholder={config?.clientSecretHint || "输入客户端密钥"} onChange={event => setClientSecret(event.target.value)} /><button className="icon-button" type="button" aria-label={showSecret ? "隐藏客户端密钥" : "显示客户端密钥"} title={showSecret ? "隐藏" : "显示"} onClick={() => setShowSecret(value => !value)}>{showSecret ? <EyeOff size={16} /> : <Eye size={16} />}</button></span></label>
      <label>公共兜底账号<input className="input" autoComplete="off" value={username} onChange={event => setUsername(event.target.value)} /></label>
      <label>公共兜底密码<span className="secret-field"><input className="input" type={showPassword ? "text" : "password"} autoComplete="new-password" value={password} placeholder={config?.passwordSet && username.trim() === config.username ? "已保存，留空表示不修改" : "输入互拓账号密码"} onChange={event => setPassword(event.target.value)} /><button className="icon-button" type="button" aria-label={showPassword ? "隐藏互拓密码" : "显示互拓密码"} title={showPassword ? "隐藏" : "显示"} onClick={() => setShowPassword(value => !value)}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></span></label>
      <label>默认公司<select className="input" value={defaultCompany} onChange={event => setDefaultCompany(event.target.value)}>{["厦门", "杭州", "杭州厦门", "广州", "广州厦门"].map(value => <option key={value}>{value}</option>)}</select></label>
      <label>默认仓库代码<input className="input" value={defaultStoreHouse} onChange={event => setDefaultStoreHouse(event.target.value)} /></label>
      <label>默认货盘<input className="input" value={defaultPallet} onChange={event => setDefaultPallet(event.target.value)} /></label>
      <label>默认行业<input className="input" value={defaultIndustry} onChange={event => setDefaultIndustry(event.target.value)} /></label>
    </div>
    <div className="hutuo-config-status">
      <span>公共兜底账号：{config?.configured ? "已配置" : "未配置"}</span>
      <span>配置来源：{config ? sourceLabels[config.source] : "加载中"}</span>
      <span>上次测试：{config?.lastTestAt ? new Date(config.lastTestAt).toLocaleString() : "暂无"}</span>
      {config?.lastTestMessage && !message && <span>上次测试结果：{config.lastTestMessage}</span>}
      {message && <p className={message.includes("失败") || testResult?.ok === false ? "error" : "success"} role="status">{message}</p>}
      {(permissionBadges.length > 0 || testResult?.draftBoxSupported === false) && <div className="hutuo-permissions" aria-label="互拓权限检查">{permissionBadges.map(([label, allowed]) => <span className={"badge " + (allowed ? "ready" : "failed")} key={label}>{label}：{allowed ? "已授权" : "未授权"}</span>)}{testResult?.draftBoxSupported === false && <span className="badge ready">草稿箱：未部署（自动直推产品池待审核）</span>}</div>}
      {testResult?.permissions?.crawlerQuery === false && <p className="warning">需在互拓后台为该账号开通爬虫菜单权限</p>}
    </div>
    <div className="row hutuo-config-actions">
      <button className="button secondary" type="button" disabled={busy} onClick={() => void testConnection()}>{busy ? "处理中…" : "测试连通性"}</button>
      <button className="button primary" type="button" disabled={busy} onClick={() => void save()}>保存互拓配置</button>
      <button className="button danger" type="button" disabled={busy || !config?.gatewayConfigured} onClick={() => void clearCredentials()}>清除已保存凭据</button>
    </div>
  </section>;
}
