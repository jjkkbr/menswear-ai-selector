import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { config } from '../config.js';
import { maskKey } from './ai-config.js';

export interface StoredHutuoConfig {
  enabled?: boolean; apiBaseUrl?: string; tenantId?: string; clientId?: string; clientSecret?: string;
  username?: string; password?: string; defaultCompany?: string; defaultStoreHouse?: string; defaultPallet?: string;
  defaultIndustry?: string; lastTestAt?: string | null; lastTestStatus?: 'ok' | 'error' | null;
  lastTestMessage?: string | null; updatedAt?: string;
}
export interface HutuoRuntimeConfig {
  enabled: boolean; configured: boolean; gatewayConfigured: boolean; accountUserId?: string; sharedPasswordForRedaction?: string | null; source: 'saved' | 'env' | 'none'; apiBaseUrl: string; tenantId: string; clientId: string;
  clientSecret: string | null; username: string | null; password: string | null; defaultCompany: string;
  defaultStoreHouse: string; defaultPallet: string; defaultIndustry: string; lastTestAt: string | null;
  lastTestStatus: 'ok' | 'error' | null; lastTestMessage: string | null; updatedAt?: string;
}

export function defaultHutuoConfigPath(dbPath = config.dbPath) { return path.join(path.dirname(dbPath), 'hutuo-config.json'); }
export function hutuoConfigPathForAiConfig(aiConfigPath: string) { return path.join(path.dirname(aiConfigPath), 'hutuo-config.json'); }
export function normalizeHutuoApiBase(value?: string | null) {
  return (value?.trim() || process.env.HUTUO_API_BASE?.trim() || 'http://121.37.6.118:88/prod-api/admin-api').replace(/\/+$/, '');
}
export function validHutuoApiBase(value: string) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}
export function hasHutuoGateway(config: Pick<HutuoRuntimeConfig, 'apiBaseUrl' | 'tenantId' | 'clientId' | 'clientSecret'>) {
  return Boolean(validHutuoApiBase(config.apiBaseUrl) && config.tenantId && config.clientId && config.clientSecret);
}
function clean(value: unknown) { return typeof value === 'string' && value.trim() ? value.trim() : null; }
function envEnabled() { return ['true', '1'].includes(process.env.HUTUO_ENABLED?.trim().toLowerCase() ?? ''); }
async function readStored(file: string): Promise<StoredHutuoConfig> {
  try {
    const value = JSON.parse(await readFile(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
function redact(value: string | null, secrets: Array<string | null>) {
  if (!value) return value;
  return secrets.filter((secret): secret is string => Boolean(secret)).reduce((result, secret) => result.replaceAll(secret, '[已脱敏]'), value);
}
function resolveStored(stored: StoredHutuoConfig): HutuoRuntimeConfig {
  const savedSecret = clean(stored.clientSecret), savedPassword = clean(stored.password);
  const apiBaseUrl = normalizeHutuoApiBase(clean(stored.apiBaseUrl));
  const envBaseUrl = normalizeHutuoApiBase(undefined);
  const envMatches = (() => { try { return new URL(apiBaseUrl).origin === new URL(envBaseUrl).origin; } catch { return false; } })();
  const envSecret = envMatches ? clean(process.env.HUTUO_CLIENT_SECRET) : null;
  const envPassword = envMatches ? clean(process.env.HUTUO_PASSWORD) : null;
  const clientSecret = savedSecret || envSecret, password = savedPassword || envPassword;
  const username = clean(stored.username) || (envMatches ? clean(process.env.HUTUO_USERNAME) : null);
  const tenantId = clean(stored.tenantId) || clean(process.env.HUTUO_TENANT_ID) || '1';
  const clientId = clean(stored.clientId) || clean(process.env.HUTUO_CLIENT_ID) || 'default';
  const gatewayConfigured = hasHutuoGateway({ apiBaseUrl, tenantId, clientId, clientSecret });
  return {
    enabled: typeof stored.enabled === 'boolean' ? stored.enabled : envEnabled(),
    configured: Boolean(gatewayConfigured && username && password), gatewayConfigured,
    source: savedSecret || savedPassword ? 'saved' : envSecret || envPassword ? 'env' : 'none',
    apiBaseUrl, tenantId, clientId, clientSecret, username, password,
    defaultCompany: clean(stored.defaultCompany) || '厦门', defaultStoreHouse: clean(stored.defaultStoreHouse) || '',
    defaultPallet: clean(stored.defaultPallet) || '', defaultIndustry: clean(stored.defaultIndustry) || '男装',
    lastTestAt: clean(stored.lastTestAt), lastTestStatus: stored.lastTestStatus === 'ok' || stored.lastTestStatus === 'error' ? stored.lastTestStatus : null,
    lastTestMessage: redact(clean(stored.lastTestMessage), [savedSecret, savedPassword, envSecret, envPassword]),
    updatedAt: clean(stored.updatedAt) ?? undefined,
  };
}
export async function resolveHutuoRuntimeConfig(file = defaultHutuoConfigPath()) { return resolveStored(await readStored(file)); }

function publicConfig(runtime: HutuoRuntimeConfig) {
  const { clientSecret, password, accountUserId, sharedPasswordForRedaction, ...rest } = runtime;
  const apiBaseUrl = validHutuoApiBase(rest.apiBaseUrl) ? rest.apiBaseUrl : '';
  return {
    ...rest, apiBaseUrl,
    lastTestMessage: redact(rest.lastTestMessage, [clientSecret, password]),
    clientSecretHint: maskKey(clientSecret), passwordSet: Boolean(password),
  };
}
export async function getPublicHutuoConfig(file = defaultHutuoConfigPath()) { return publicConfig(await resolveHutuoRuntimeConfig(file)); }

type HutuoConfigPatch = Omit<Partial<StoredHutuoConfig>, 'updatedAt' | 'apiBaseUrl' | 'tenantId' | 'clientId' | 'clientSecret' | 'username' | 'password'> & {
  apiBaseUrl?: string | null; tenantId?: string | null; clientId?: string | null; clientSecret?: string | null;
  username?: string | null; password?: string | null; clearSavedCredentials?: boolean;
};
const writes = new Map<string, Promise<unknown>>();
export async function saveHutuoConfig(file: string, patch: HutuoConfigPatch) {
  file = path.resolve(file);
  const write = (writes.get(file) ?? Promise.resolve()).catch(() => {}).then(async () => {
    const current = await readStored(file), previous = resolveStored(current);
    const nextBase = patch.apiBaseUrl === undefined ? previous.apiBaseUrl : normalizeHutuoApiBase(patch.apiBaseUrl);
    if (!validHutuoApiBase(nextBase)) throw Object.assign(new Error('互拓 API 地址仅支持不含凭据、查询参数或片段的 HTTP(S) URL'), { statusCode: 400 });
    const clearingAccount = patch.username !== undefined && !clean(patch.username);
    const sameOrigin = (() => { try { return new URL(nextBase).origin === new URL(previous.apiBaseUrl).origin; } catch { return false; } })();
    if (!sameOrigin && !patch.clearSavedCredentials &&
        ((clean(current.clientSecret) && !clean(patch.clientSecret)) || (clean(current.password) && !clearingAccount && !clean(patch.password)))) {
      throw Object.assign(new Error('更换互拓服务来源时，请重新填写已保存的凭据，或留空公共账号以取消兜底'), { statusCode: 400 });
    }
    if (patch.enabled !== undefined) current.enabled = patch.enabled;
    if (patch.apiBaseUrl !== undefined) current.apiBaseUrl = nextBase;
    if (patch.tenantId !== undefined) { const value = clean(patch.tenantId); if (value) current.tenantId = value; else delete current.tenantId; }
    if (patch.clientId !== undefined) { const value = clean(patch.clientId); if (value) current.clientId = value; else delete current.clientId; }
    if (patch.defaultCompany !== undefined) current.defaultCompany = clean(patch.defaultCompany) || '';
    if (patch.defaultStoreHouse !== undefined) current.defaultStoreHouse = clean(patch.defaultStoreHouse) || '';
    if (patch.defaultPallet !== undefined) current.defaultPallet = clean(patch.defaultPallet) || '';
    if (patch.defaultIndustry !== undefined) current.defaultIndustry = clean(patch.defaultIndustry) || '';
    if (patch.clearSavedCredentials) {
      delete current.clientSecret;
      delete current.password;
    } else {
      const clientSecret = clean(patch.clientSecret), username = clean(patch.username), password = clean(patch.password);
      if (clientSecret) current.clientSecret = clientSecret;
      if (clearingAccount) {
        delete current.username;
        delete current.password;
      } else {
        if (username) {
          if (username !== previous.username) delete current.password;
          current.username = username;
        }
        if (password) current.password = password;
      }
    }
    if (patch.lastTestAt !== undefined) current.lastTestAt = patch.lastTestAt;
    if (patch.lastTestStatus !== undefined) current.lastTestStatus = patch.lastTestStatus;
    if (patch.lastTestMessage !== undefined) current.lastTestMessage = redact(patch.lastTestMessage ?? null, [current.clientSecret ?? null, current.password ?? null]);
    current.updatedAt = new Date().toISOString();
    const temp = file + '.' + randomUUID() + '.tmp';
    await mkdir(path.dirname(file), { recursive: true });
    try {
      await writeFile(temp, JSON.stringify(current, null, 2), { encoding: 'utf8', mode: 0o600 });
      await rename(temp, file);
    } finally { await rm(temp, { force: true }).catch(() => {}); }
    return publicConfig(resolveStored(current));
  });
  writes.set(file, write);
  try { return await write; } finally { if (writes.get(file) === write) writes.delete(file); }
}

export function hutuoCredentialCacheKey(config: HutuoRuntimeConfig, configFile: string) {
  const identity = JSON.stringify([path.resolve(configFile), config.accountUserId, config.apiBaseUrl, config.tenantId, config.clientId, config.username, config.clientSecret, config.password]);
  return createHash('sha256').update(identity).digest('hex');
}
