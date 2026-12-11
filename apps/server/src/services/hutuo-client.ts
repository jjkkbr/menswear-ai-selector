import { randomUUID } from 'node:crypto';
import type { HutuoPoolImageSet, HutuoPoolProductDetail, HutuoPoolProductSummary, HutuoTestResult } from '@menswear/shared';
import {
  defaultHutuoConfigPath, hasHutuoGateway, hutuoCredentialCacheKey, resolveHutuoRuntimeConfig, saveHutuoConfig,
  validHutuoApiBase, type HutuoRuntimeConfig,
} from './hutuo-config.js';

export type HutuoTarget = string | { configPath: string; runtimeConfig: HutuoRuntimeConfig };

async function resolveTarget(target: HutuoTarget) {
  return typeof target === 'string'
    ? { configPath: target, config: await resolveHutuoRuntimeConfig(target) }
    : { configPath: target.configPath, config: target.runtimeConfig };
}

interface TokenState { accessToken: string; refreshToken: string | null; expiresAtMs: number; }
interface HutuoEnvelope { code?: number; msg?: string; message?: string; data?: any; [key: string]: any; }
interface HttpResult { status: number; body: HutuoEnvelope; }
export class HutuoApiError extends Error {
  statusCode: number | null;
  hutuoCode: number | null;
  constructor(message: string, statusCode: number | null, hutuoCode: number | null) {
    super(message); this.name = 'HutuoApiError'; this.statusCode = statusCode; this.hutuoCode = hutuoCode;
  }
}
function isDraftBoxUnsupported(error: unknown) {
  return error instanceof HutuoApiError && [501, 404].some(code => error.hutuoCode === code || error.statusCode === code);
}
const tokens = new Map<string, TokenState>();
const renewals = new Map<string, Promise<TokenState>>();
const TIMEOUT_MS = 15000;
const text = (value: unknown, fallback = '') => value == null ? fallback : String(value).trim();
const first = (...values: unknown[]) => values.find(value => value !== undefined && value !== null);
const privateField = /^(?:api[_-]?base(?:[_-]?url)?|tenant[_-]?id|client[_-]?(?:id|secret)|password(?:[_-]?enc)?|passwd|(?:access|refresh)[_-]?token|authorization)$/i;
const privateLabel = /\b(?:api[_-]?base(?:[_-]?url)?|tenant[_-]?id|client[_-]?(?:id|secret)|password(?:[_-]?enc)?|passwd|(?:(?:access|refresh)[_-]?)?token|authorization)\b/gi;
const redacted = '[已脱敏]';

function redactor(config: HutuoRuntimeConfig, additionalSecrets: Array<string | null> = [], redactShortIds = false) {
  const { apiBaseUrl, tenantId, clientId, clientSecret, password } = config;
  const basic = clientSecret ? Buffer.from(clientId + ':' + clientSecret).toString('base64') : null;
  const secrets = [...new Set([apiBaseUrl, clientSecret, password, config.sharedPasswordForRedaction, basic, ...additionalSecrets].flatMap(secret => {
    if (!secret) return [];
    return [secret, new URLSearchParams({ value: secret }).toString().slice('value='.length), JSON.stringify(secret).slice(1, -1)];
  }))].sort((a, b) => b.length - a.length);
  const idPatterns = [tenantId, clientId].filter(id => id && (redactShortIds || id.length >= 4)).map(id => {
    const escaped = id.replace(/[.*+?^${}|()[\]\\]/g, '\\$&');
    return new RegExp('(^|[^a-zA-Z0-9])' + escaped + '(?=$|[^a-zA-Z0-9])', 'g');
  });
  return (value: string) => {
    for (const secret of secrets) value = value.replaceAll(secret, redacted);
    for (const pattern of idPatterns) value = value.replace(pattern, '$1' + redacted);
    return value;
  };
}

export function redactHutuoResponse(value: unknown, config: HutuoRuntimeConfig) {
  const redact = redactor(config);
  function scrub(entry: unknown): unknown {
    if (typeof entry === 'string') return redact(entry).replace(privateLabel, redacted);
    if (Array.isArray(entry)) return entry.map(scrub);
    if (entry && typeof entry === 'object') {
      return Object.fromEntries(Object.entries(entry)
        .filter(([key]) => !privateField.test(key))
        .map(([key, item]) => [redact(key), scrub(item)]));
    }
    return entry;
  }
  return scrub(value);
}

function safeMessage(value: unknown, config: HutuoRuntimeConfig) {
  const tokenValues = [...tokens.values()].flatMap(token => [token.accessToken, token.refreshToken]);
  return redactor(config, tokenValues, true)(typeof value === 'string' ? value : '')
    .replace(privateLabel, redacted)
    .replace(/\b(?:Bearer\s+)?[A-Za-z0-9._~-]{20,}\b/gi, redacted)
    .slice(0, 500);
}
function apiError(config: HutuoRuntimeConfig, status: number | null, code: number | null, detail?: unknown) {
  const message = safeMessage(detail, config);
  if (code === 403 || status === 403) return new HutuoApiError('互拓账号暂未开通该接口权限' + (message ? '：' + message : ''), status === 403 ? status : 403, code);
  if (code === 401 || status === 401) return new HutuoApiError('互拓登录已失效，请检查账号配置或重新授权', status === 401 ? status : 401, code);
  const statusText = status === null ? '' : '（HTTP ' + status + (code === null ? '' : '，业务码 ' + code) + '）';
  const mappedStatus = status !== null && status >= 400 ? status : code !== null && code >= 400 && code <= 599 ? code : 502;
  return new HutuoApiError('互拓接口请求失败' + statusText + (message ? '：' + message : ''), mappedStatus, code);
}
function requestUrl(config: HutuoRuntimeConfig, endpoint: string, query?: Record<string, unknown>) {
  const url = new URL(config.apiBaseUrl.replace(/\/+$/, '') + '/' + endpoint.replace(/^\/+/, ''));
  for (const [key, value] of Object.entries(query ?? {})) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
  return url;
}
function extractToken(body: HutuoEnvelope, config: HutuoRuntimeConfig, previous?: TokenState): TokenState {
  if (body.code !== 0) throw apiError(config, null, typeof body.code === 'number' ? body.code : null, body.msg ?? body.message);
  const data = body.data && typeof body.data === 'object' ? body.data : body;
  const accessToken = text(first(data.access_token, data.accessToken, data.token));
  if (!accessToken) throw apiError(config, null, null, '令牌响应缺少 access_token');
  const expiresIn = Number(first(data.expires_in, data.expiresIn, 3600));
  return {
    accessToken,
    refreshToken: text(first(data.refresh_token, data.refreshToken, previous?.refreshToken)) || null,
    expiresAtMs: Date.now() + Math.max(1, Number.isFinite(expiresIn) ? expiresIn : 3600) * 1000,
  };
}
async function tokenRequest(config: HutuoRuntimeConfig, grant: 'password' | 'refresh_token', refreshToken?: string, previous?: TokenState) {
  const url = requestUrl(config, '/system/oauth2/token');
  const body = new URLSearchParams(grant === 'password'
    ? { grant_type: 'password', username: config.username!, password: config.password! }
    : { grant_type: 'refresh_token', refresh_token: refreshToken! });
  try {
    const response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Authorization: 'Basic ' + Buffer.from(config.clientId + ':' + config.clientSecret).toString('base64'),
        'tenant-id': config.tenantId, 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json',
      }, body,
    });
    let parsed: HutuoEnvelope;
    try { parsed = await response.json() as HutuoEnvelope; } catch { throw apiError(config, response.status, null, '令牌服务返回了无效响应'); }
    if (!response.ok) throw apiError(config, response.status, typeof parsed.code === 'number' ? parsed.code : null, parsed.msg ?? parsed.message);
    return extractToken(parsed, config, previous);
  } catch (error) {
    if (error instanceof HutuoApiError) throw error;
    throw apiError(config, null, null, '互拓登录请求失败或超时');
  }
}
async function renewToken(config: HutuoRuntimeConfig, file: string, current?: TokenState): Promise<TokenState> {
  const key = hutuoCredentialCacheKey(config, file), active = renewals.get(key);
  if (active) return active;
  const renewal = (async () => {
    if (current?.refreshToken) {
      try {
        const refreshed = await tokenRequest(config, 'refresh_token', current.refreshToken, current);
        tokens.set(key, refreshed); return refreshed;
      } catch { /* A rejected refresh token falls back to password login. */ }
    }
    try {
      const loggedIn = await tokenRequest(config, 'password');
      tokens.set(key, loggedIn); return loggedIn;
    } catch (error) {
      tokens.delete(key);
      if (error instanceof HutuoApiError) throw error;
      throw apiError(config, null, null, '互拓登录失败，请检查账号、密码和 Client Secret');
    }
  })();
  renewals.set(key, renewal);
  try { return await renewal; } finally { if (renewals.get(key) === renewal) renewals.delete(key); }
}
async function activeToken(config: HutuoRuntimeConfig, file: string) {
  if (!config.configured || !validHutuoApiBase(config.apiBaseUrl)) throw apiError(config, null, null, '互拓配置不完整或 API 地址无效');
  const key = hutuoCredentialCacheKey(config, file), current = tokens.get(key);
  return current && current.expiresAtMs - Date.now() >= 60000 ? current : renewToken(config, file, current);
}
async function requestWithConfig(config: HutuoRuntimeConfig, file: string, method: 'GET' | 'POST', endpoint: string,
  options: { query?: Record<string, unknown>; body?: unknown; idempotencyKey?: string } = {}, retry = true, testToken?: TokenState): Promise<HttpResult> {
  const token = testToken ?? await activeToken(config, file), url = requestUrl(config, endpoint, options.query);
  const headers: Record<string, string> = { Authorization: 'Bearer ' + token.accessToken, 'tenant-id': config.tenantId, Accept: 'application/json' };
  if (options.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  let response: Response, parsed: HutuoEnvelope;
  try {
    response = await fetch(url, {
      method, headers, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(method === 'POST' ? { body: JSON.stringify(options.body ?? {}) } : {}),
    });
    try { parsed = await response.json() as HutuoEnvelope; } catch { throw apiError(config, response.status, null, '互拓接口返回了无效响应'); }
  } catch (error) {
    if (error instanceof HutuoApiError) throw error;
    throw apiError(config, null, null, '互拓接口连接失败或超时');
  }
  const unauthorized = response.status === 401 || parsed.code === 401;
  if (unauthorized && retry) {
    const key = hutuoCredentialCacheKey(config, file);
    const latest = tokens.get(key);
    const renewed = latest && latest !== token && latest.expiresAtMs - Date.now() >= 60000 ? latest : await renewToken(config, file, token);
    if (renewed.accessToken !== token.accessToken) return requestWithConfig(config, file, method, endpoint, options, false);
  }
  if (!response.ok || parsed.code !== 0) {
    throw apiError(config, response.status, typeof parsed.code === 'number' ? parsed.code : null, testToken ? redactor(config, [testToken.accessToken, testToken.refreshToken])(text(parsed.msg ?? parsed.message)) : parsed.msg ?? parsed.message);
  }
  return { status: response.status, body: parsed };
}
async function request(target: HutuoTarget, method: 'GET' | 'POST', endpoint: string, options: { query?: Record<string, unknown>; body?: unknown; idempotencyKey?: string } = {}) {
  const { config, configPath } = await resolveTarget(target);
  return requestWithConfig(config, configPath, method, endpoint, options);
}
function dataOf(result: HttpResult) { return Object.hasOwn(result.body, 'data') ? result.body.data : result.body; }
function listOf(value: any): any[] {
  const data = value?.data ?? value;
  const list = first(data?.list, data?.rows, data?.records, data?.items, Array.isArray(data) ? data : undefined);
  return Array.isArray(list) ? list : [];
}
function totalOf(value: any, list: any[]) {
  const number = Number(first(value?.data?.total, value?.total, value?.data?.totalCount, value?.totalCount, list.length));
  return Number.isFinite(number) ? number : list.length;
}
function parseObject(value: unknown): any {
  if (typeof value === 'string') { try { const parsed = JSON.parse(value); return parsed && typeof parsed === 'object' ? parsed : {}; } catch { return {}; } }
  return value && typeof value === 'object' ? value : {};
}
function strings(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(entry => typeof entry === 'object' && entry ? text(first((entry as any).name, (entry as any).value, (entry as any).label, (entry as any).colorName, (entry as any).size, (entry as any).color)) : text(entry)).filter(Boolean);
  if (typeof value === 'string') {
    const parsed = parseObject(value);
    if (Array.isArray(parsed)) return strings(parsed);
    return value.split(/[,，;；\n]/).map(entry => entry.trim()).filter(Boolean);
  }
  return [];
}
function urls(value: unknown): string[] {
  const candidates: string[] = [];
  const visit = (entry: unknown) => {
    if (typeof entry === 'string') {
      const parsed = parseObject(entry);
      if (Array.isArray(parsed)) { for (const item of parsed) visit(item); return; }
      const matches = entry.match(/https?:\/\/[^\s,，;；"'<>]+/gi);
      if (matches) candidates.push(...matches.map(match => match.replace(/[)\]}，。]+$/g, '')));
      return;
    }
    if (Array.isArray(entry)) { for (const item of entry) visit(item); return; }
    if (entry && typeof entry === 'object') for (const [key, item] of Object.entries(entry)) if (/url|pic|image|link|src/i.test(key)) visit(item);
  };
  visit(value);
  return [...new Set(candidates.filter(value => { try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol); } catch { return false; } }))];
}
function normalizeSummary(raw: any): HutuoPoolProductSummary {
  const colors = strings(first(raw.colors, raw.colorNames, raw.colorNameList));
  const sizes = strings(first(raw.sizeCategory, raw.sizes, raw.sizeList, raw.sizeNames));
  const mainPic = urls(first(raw.mainPic, raw.mainPicUrl, raw.picUrl))[0] ?? null;
  const numeric = (value: unknown) => { const n = Number(value); return value == null || value === '' || !Number.isFinite(n) ? null : n; };
  return {
    id: text(first(raw.id, raw.productId)), productNo: text(raw.productNo), productName: text(raw.productName), articleNo: text(raw.articleNo),
    productType: text(first(raw.productType, raw.categoryType)), productTypeName: text(first(raw.productTypeName, raw.categoryTypeName)),
    supplierName: text(first(raw.supplierName, raw.supplier)), storeHouse: text(first(raw.storeHouse, raw.storeHouseName)),
    productState: Number(first(raw.productState, raw.status, 0)) || 0, talkCost: numeric(first(raw.talkCost, raw.cost)),
    payment: numeric(first(raw.payment, raw.payPrice)), platformPrice: numeric(first(raw.platformPrice, raw.salePrice)),
    colors, sizes, mainPic, publicPic: Number(first(raw.publicPic, 0)) || 0, brand: text(first(raw.brand, raw.brandName)),
  };
}
function normalizeSizeList(value: unknown) {
  const parsed = parseObject(value), source = Array.isArray(parsed) ? parsed : Array.isArray((parsed as any).list) ? (parsed as any).list : [];
  return source.map((item: any) => ({ size: text(first(item.size, item.sizeName)), height: text(item.height), weight: text(item.weight), remark: text(first(item.remark, item.note)) }));
}
function imageSet(raw: any, extended: any): HutuoPoolImageSet {
  const main = urls(first(raw.mainPic11, extended.mainPic11));
  const long = urls(first(raw.mainPic34, extended.mainPic34));
  const white = urls(first(raw.background, extended.background))[0] ?? null;
  const detail = urls(first(raw.detailPic, extended.detailPic));
  const colorNames = strings(first(raw.colors, raw.colorNames));
  const skuSource = parseObject(first(raw.colorPicInfo, raw.colorPic, extended.colorPicInfo, extended.colorPic));
  const skuRows = Array.isArray(skuSource) ? skuSource : skuSource && typeof skuSource === 'object' ? Object.entries(skuSource).map(([colorName, value]) => ({ colorName, url: value })) : [];
  const sku: HutuoPoolImageSet['sku'] = [];
  for (const [index, item] of skuRows.entries()) {
    const links = urls(typeof item === 'object' && item ? first(item.url, item.pic, item.colorPic, item.image, item.value) : item);
    const colorName = text(typeof item === 'object' && item ? first(item.colorName, item.name, item.color) : colorNames[index]);
    for (const url of links) sku.push({ colorName: colorName || colorNames[index] || '', url });
  }
  if (!sku.length) for (const [index, url] of urls(skuSource).entries()) sku.push({ colorName: colorNames[index] ?? '', url });
  const jacket = parseObject(first(raw.downJacketInfo, extended.downJacketInfo));
  const suitPic = parseObject(first(raw.suitPicInfo, extended.suitPicInfo));
  const suitRows = Array.isArray(suitPic) ? suitPic : [];
  const fallback = [...urls(first(raw.mainPic, extended.mainPic)), ...suitRows.flatMap((item: any) => urls(item?.mainPic))][0] ?? null;
  return {
    carousel: main, longImg: long, whiteBg: white, detail, sku: sku.filter(item => item.url),
    packLabel: [...new Set([...urls(first(raw.sizePic, extended.sizePic)), ...urls(jacket.careLabelUrl)])], fallbackMainPic: fallback,
  };
}
function permissionFlag(source: unknown, aliases: string[], pattern: RegExp, fallback: boolean): boolean {
  const aliasSet = new Set(aliases.map(value => value.toLowerCase().replace(/[^a-z0-9]/g, '')));
  const visit = (value: unknown): boolean | undefined => {
    if (Array.isArray(value)) {
      for (const item of value) { const result = visit(item); if (result !== undefined) return result; }
      return undefined;
    }
    if (typeof value === 'string') return pattern.test(value) ? true : undefined;
    if (!value || typeof value !== 'object') return undefined;
    for (const [key, child] of Object.entries(value)) {
      const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (aliasSet.has(normalized)) {
        if (typeof child === 'boolean') return child;
        if (typeof child === 'number') return child !== 0;
        if (typeof child === 'string' && /^(true|false|0|1)$/i.test(child)) return child === '1' || child.toLowerCase() === 'true';
      }
      const nested = visit(child);
      if (nested !== undefined) return nested;
    }
    return undefined;
  };
  return visit(source) ?? fallback;
}
function companyName(value: unknown, fallback: string) {
  const names: Record<string, string> = { '0': '厦门', '1': '杭州', '2': '杭州厦门', '3': '广州', '4': '广州厦门' };
  return names[String(value)] ?? (text(value) || fallback);
}

type HutuoTestOverride = Omit<Partial<Pick<HutuoRuntimeConfig, 'enabled' | 'apiBaseUrl' | 'tenantId' | 'clientId' | 'clientSecret' | 'username' | 'password'>>, 'apiBaseUrl' | 'tenantId' | 'clientId' | 'clientSecret' | 'username' | 'password'> & {
  apiBaseUrl?: string | null; tenantId?: string | null; clientId?: string | null; clientSecret?: string | null; username?: string | null; password?: string | null;
};
export async function testHutuoConnection(configPath = defaultHutuoConfigPath(), override?: HutuoTestOverride) {
  const stored = await resolveHutuoRuntimeConfig(configPath);
  const apiBaseUrl = override?.apiBaseUrl === undefined ? stored.apiBaseUrl : (override.apiBaseUrl ?? '').trim().replace(/\/+$/, '');
  const sameOrigin = (() => { try { return new URL(apiBaseUrl).origin === new URL(stored.apiBaseUrl).origin; } catch { return false; } })();
  const envBase = (process.env.HUTUO_API_BASE ?? '').trim().replace(/\/+$/, '');
  const envMatches = (() => { try { return Boolean(envBase) && new URL(envBase).origin === new URL(apiBaseUrl).origin; } catch { return false; } })();
  const chosen: HutuoRuntimeConfig = {
    ...stored, ...override, apiBaseUrl,
    tenantId: override?.tenantId?.trim() || stored.tenantId,
    clientId: override?.clientId?.trim() || stored.clientId,
    clientSecret: override?.clientSecret?.trim() || (sameOrigin ? stored.clientSecret : envMatches ? process.env.HUTUO_CLIENT_SECRET?.trim() || null : null),
    username: override?.username?.trim() || (sameOrigin ? stored.username : envMatches ? process.env.HUTUO_USERNAME?.trim() || null : null),
    password: override?.password?.trim() || (sameOrigin ? stored.password : envMatches ? process.env.HUTUO_PASSWORD?.trim() || null : null),
  };
  chosen.gatewayConfigured = hasHutuoGateway(chosen);
  chosen.configured = Boolean(chosen.gatewayConfigured && chosen.username && chosen.password);
  const result = await testHutuoConnectionWithConfig(chosen, configPath);
  await saveHutuoConfig(configPath, {
    lastTestAt: new Date().toISOString(), lastTestStatus: result.ok ? 'ok' : 'error', lastTestMessage: result.message,
  });
  return result;
}

export async function testHutuoConnectionWithConfig(chosen: HutuoRuntimeConfig, configPath = defaultHutuoConfigPath()): Promise<HutuoTestResult> {
  let result: HutuoTestResult;
  try {
    if (!chosen.configured || !hasHutuoGateway(chosen) || !chosen.username || !chosen.password) {
      return { ok: false, status: 400, message: '互拓配置不完整，请检查网关和账号' };
    }
    // A test always verifies the supplied password, even when a cached token is still valid.
    const token = await tokenRequest(chosen, 'password');
    const [permission, pool] = await Promise.all([
      requestWithConfig(chosen, configPath, 'GET', '/system/auth/get-permission-info', {}, false, token),
      requestWithConfig(chosen, configPath, 'POST', '/erp/pool-product/page', { body: { pageNo: 1, pageSize: 1, productState: 'all' } }, false, token),
    ]);
    let draftBoxSupported = true, draftTotal: number | null, draftMessage = '';
    try {
      const drafts = await requestWithConfig(chosen, configPath, 'POST', '/erp/product-draft/page', { body: { pageNo: 1, pageSize: 1 } }, false, token);
      draftTotal = totalOf(drafts.body, listOf(drafts.body));
    } catch (error) {
      if (!isDraftBoxUnsupported(error)) throw error;
      draftBoxSupported = false;
      draftTotal = null;
      draftMessage = '；当前环境未部署草稿箱，推品将自动直推产品池（待审核）';
    }
    let crawlerQuery = true, crawlerMessage = '';
    try { await requestWithConfig(chosen, configPath, 'POST', '/taobao/product-crawler/page', { body: { pageNo: 1, pageSize: 1 } }, false, token); }
    catch (error) {
      if (!(error instanceof HutuoApiError) || (error.statusCode !== 403 && error.hutuoCode !== 403)) throw error;
      crawlerQuery = false; crawlerMessage = '；当前账号未开通商品爬虫查询权限';
    }
    const permissionData = dataOf(permission), poolTotal = totalOf(pool.body, listOf(pool.body));
    const permissionSource = first(permissionData?.permissions, permissionData?.permissionList, permissionData?.authorities, permissionData);
    const permissions = {
      draftCreate: permissionFlag(permissionSource, ['draftCreate', 'productDraftAdd', 'draftAdd'], /erp:pool-product:create|product[-_. /]?draft.*(add|create)|draft.*(add|create)/i, false),
      poolQuery: permissionFlag(permissionSource, ['poolQuery', 'poolProductQuery', 'productPoolQuery'], /pool[-_. /]?product.*(page|query|list)/i, true),
      crawlerQuery: crawlerQuery && permissionFlag(permissionSource, ['crawlerQuery', 'productCrawlerQuery'], /product[-_. /]?crawler.*(page|query|list)/i, true),
    };
    result = {
      ok: true, status: pool.status, message: '互拓连接成功' + draftMessage + crawlerMessage,
      nickname: redactor(chosen, [token.accessToken, token.refreshToken])(text(first(permissionData?.nickname, permission.body.nickname))) || null,
      poolTotal, draftTotal, draftBoxSupported, permissions,
    };
  } catch (error) {
    const status = error instanceof HutuoApiError ? error.statusCode : null;
    result = { ok: false, status, message: error instanceof HutuoApiError ? error.message : '互拓连接失败' };
  }
  return result;
}

export async function getHutuoMetadata(target: HutuoTarget = defaultHutuoConfigPath()) {
  const [dictResponse, categoryResponse, config] = await Promise.all([
    request(target, 'GET', '/system/dict-data/list-all-simple'),
    request(target, 'GET', '/erp/category/list'),
    resolveTarget(target).then(resolved => resolved.config),
  ]);
  const dictRows = Array.isArray(dataOf(dictResponse)) ? dataOf(dictResponse) : listOf(dictResponse.body);
  const dictionaries: Record<string, any[]> = {};
  for (const row of dictRows) {
    const key = text(first(row.dictType, row.type));
    if (key) (dictionaries[key] ??= []).push(row);
  }
  const categoriesRaw = dataOf(categoryResponse), categories = (Array.isArray(categoriesRaw) ? categoriesRaw : listOf(categoryResponse.body)).filter(row => Number(row.status) === 1);
  return { dictionaries, categories, defaults: { company: config.defaultCompany, storeHouse: config.defaultStoreHouse, pallet: config.defaultPallet, industry: config.defaultIndustry } };
}
export async function searchHutuoSuppliers(target: HutuoTarget, name: string) {
  if (!name.trim()) return [];
  const response = await request(target, 'GET', '/erp/supplier-infos/sample-list', { query: { name: name.trim() } });
  return listOf(response.body);
}
export async function queryHutuoColors(target: HutuoTarget, colorName: string) {
  const names = colorName.split(/[,，]/).map(name => name.trim()).filter(Boolean);
  if (!names.length) return [];
  const response = await request(target, 'GET', '/erp/colors/query', { query: { colorName: names.join(',') } });
  return listOf(response.body);
}
export async function getHutuoCategoryControls(target: HutuoTarget, categoryTypeName: string) {
  const [category, controls] = await Promise.all([
    request(target, 'GET', '/erp/category/info', { query: { categoryTypeName } }),
    request(target, 'GET', '/erp/attributes-extend/extend-category', { query: { categoryTypeName, productNo: '' } }),
  ]);
  const categoryData = dataOf(category), controlData = dataOf(controls);
  const rows = Array.isArray(controlData) ? controlData : listOf(controls.body);
  const dynamicControls = rows.map((row: any) => ({
    ...row, field: text(first(row.field, row.fieldName, row.attrCode)), type: text(first(row.type, row.controlType, row.attrType)),
    required: row.required === true || row.required === 1 || row.required === '1' || String(row.required).toLowerCase() === 'true', option: first(row.option, row.options, []), area: row.area ?? null,
  }));
  const categoryGroups = Array.isArray(categoryData) ? categoryData : categoryData?.children ?? categoryData?.groups ?? [];
  return { category: categoryData, categoryGroups, dynamicControls };
}
export function normalizeHutuoCrawlerUrl(rawUrl: string) {
  if (/[\r\n]/.test(rawUrl)) throw Object.assign(new Error('商品链接不能包含换行符'), { statusCode: 400 });
  let url: URL;
  try { url = new URL(rawUrl); } catch { throw Object.assign(new Error('商品链接格式无效'), { statusCode: 400 }); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Object.assign(new Error('仅支持有效的 HTTP(S) 商品链接'), { statusCode: 400 });
  const isTaobaoOrTmall = /(?:^|\.)(?:taobao|tmall)\.com$/i.test(url.hostname);
  let itemId = url.searchParams.get('id')?.trim() ?? '';
  if (!itemId) {
    for (const parameter of ['url', 'target_url']) {
      const nestedUrl = url.searchParams.get(parameter);
      if (!nestedUrl) continue;
      try {
        itemId = new URL(nestedUrl).searchParams.get('id')?.trim() ?? '';
        if (itemId) break;
      } catch {}
    }
  }
  if (isTaobaoOrTmall && /^\d+$/.test(itemId)) {
    const isTmall = /(?:^|\.)tmall\.com$/i.test(url.hostname);
    const normalizedUrl = isTmall
      ? 'https://detail.tmall.com/item.htm?id=' + itemId
      : 'https://item.taobao.com/item.htm?id=' + itemId;
    return { normalizedUrl, externalId: itemId };
  }
  return { normalizedUrl: rawUrl, externalId: url.searchParams.get('id')?.trim() || '' };
}

export async function submitHutuoCrawler(target: HutuoTarget, input: { url: string; articleNo?: string; supplierName?: string }) {
  const { normalizedUrl, externalId: parsedId } = normalizeHutuoCrawlerUrl(input.url);
  const response = await request(target, 'POST', '/taobao/product-crawler/taobao_product_crawler_add', {
    body: { url: normalizedUrl, article_no: input.articleNo ?? '', supplier_name: input.supplierName ?? '' },
  });
  const data = dataOf(response);
  if (data && typeof data === 'object' && text((data as any).err_url)) {
    throw Object.assign(new Error('互拓爬虫无法解析该商品链接：' + text((data as any).err_url)), { statusCode: 400 });
  }
  const externalId = parsedId || text(first(data?.externalId, data?.id, response.body.externalId));
  return { ...data, externalId, normalizedUrl };
}
export async function getHutuoCrawlerDetail(target: HutuoTarget, externalId: string) {
  const [detail, images] = await Promise.all([
    request(target, 'GET', '/taobao/product-crawler/get', { query: { id: externalId } }),
    request(target, 'GET', '/taobao/product-crawler/get-original-images', { query: { externalId } }),
  ]);
  const crawler = dataOf(detail), title = text(crawler?.title);
  const parsedProductData = parseObject(crawler?.productData);
  const hasProductData = Object.keys(parsedProductData).length > 0;
  const status = !crawler ? 'NOT_FOUND' : title.includes('信息获取中') ? 'PROCESSING' : title.includes('数据获取失败') ? 'FAILED' : hasProductData ? 'READY' : 'PROCESSING';
  const imageData = dataOf(images);
  return { ...crawler, externalId, status, parsedProductData: hasProductData ? parsedProductData : null, originalImages: urls(first(imageData, crawler?.originalImages)) };
}
export async function uploadFileToHutuo(target: HutuoTarget, bytes: Uint8Array, filename: string, mimeType: string, directory = 'pool', retry = true) {
  if (directory.includes('..') || directory.startsWith('/') || directory.startsWith('\\') || directory.includes('\0')) {
    throw Object.assign(new Error('上传目录无效'), { statusCode: 400 });
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType)) throw Object.assign(new Error('仅支持 JPEG、PNG 或 WebP 图片'), { statusCode: 400 });
  const { config, configPath } = await resolveTarget(target);
  const token = await activeToken(config, configPath), body = new FormData();
  const binary = Uint8Array.from(bytes);
  body.append('file', new Blob([binary.buffer], { type: mimeType }), pathSafeFilename(filename));
  body.append('directory', directory);
  const url = requestUrl(config, '/infra/file/upload');
  let response: Response, parsed: HutuoEnvelope;
  try {
    response = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token.accessToken, 'tenant-id': config.tenantId, Accept: 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    try { parsed = await response.json() as HutuoEnvelope; } catch { throw apiError(config, response.status, null, '互拓上传接口返回了无效响应'); }
  } catch (error) {
    if (error instanceof HutuoApiError) throw error;
    throw apiError(config, null, null, '互拓图片上传失败或超时');
  }
  if ((response.status === 401 || parsed.code === 401) && retry) {
    await renewToken(config, configPath, token);
    return uploadFileToHutuo({ configPath, runtimeConfig: config }, bytes, filename, mimeType, directory, false);
  }
  if (!response.ok || parsed.code !== 0) throw apiError(config, response.status, typeof parsed.code === 'number' ? parsed.code : null, parsed.msg ?? parsed.message);
  const data = dataOf({ status: response.status, body: parsed }), remoteUrl = typeof data === 'string' ? data : text(first(data?.url, data?.fileUrl, data?.path, data?.data));
  if (!remoteUrl) throw apiError(config, response.status, null, '互拓上传响应缺少文件 URL');
  return remoteUrl;
}
function pathSafeFilename(value: string) {
  const filename = value.replace(/[\\/\x00-\x1f\x7f]/g, '_').slice(0, 200);
  return filename && filename !== '.' && filename !== '..' ? filename : randomUUID() + '.bin';
}
export async function createHutuoProductDraft(target: HutuoTarget, payload: Record<string, unknown>, idempotencyKey?: string, submissionTarget: 'auto' | 'draft' | 'pool' = 'auto') {
  const required = ['articleNo', 'productType', 'productTypeName', 'storeHouse', 'supplierName', 'supplierAb', 'pallet', 'company', 'sizeType', 'sizeCategory'];
  const missing = required.filter(key => payload[key] === undefined || payload[key] === null || payload[key] === '');
  if (!Array.isArray(payload.suitPicInfo) || payload.suitPicInfo.length === 0) missing.push('suitPicInfo');
  const colorKeys = ['colors', 'colorNo', 'colorPic', 'colorRemark'] as const;
  if (colorKeys.some(key => !Array.isArray(payload[key]))) missing.push('colors/colorNo/colorPic/colorRemark');
  else {
    const lengths = colorKeys.map(key => (payload[key] as unknown[]).length);
    if (lengths[0] === 0 || lengths.some(length => length !== lengths[0])) missing.push('颜色数组长度');
  }
  if (missing.length) throw Object.assign(new Error('互拓提交缺少必填字段或颜色数组不匹配：' + [...new Set(missing)].join(', ')), { statusCode: 400 });
  if (idempotencyKey && (idempotencyKey.length > 200 || /[\r\n]/.test(idempotencyKey))) throw Object.assign(new Error('Idempotency-Key 无效'), { statusCode: 400 });
  if (submissionTarget !== 'pool') {
    try {
      const response = await request(target, 'POST', '/erp/product-draft/add', { body: payload, idempotencyKey });
      const data = dataOf(response);
      const id = first(data, (data as any)?.id, (data as any)?.draftId);
      if (id === undefined || id === null || id === '') throw apiError(await resolveTarget(target).then(resolved => resolved.config), response.status, null, '互拓未返回草稿编号');
      return { target: 'draft' as const, draftId: String(id), productId: null as string | null, productNo: null as string | null };
    } catch (error) {
      if (submissionTarget !== 'auto' || !isDraftBoxUnsupported(error)) throw error;
    }
  }
  const response = await request(target, 'POST', '/erp/product-addition/add', { body: payload });
  const rawData = dataOf(response);
  let productId: string | null = null, productNo: string | null = null;
  if ((typeof rawData === 'string' && rawData.trim()) || (typeof rawData === 'number' && Number.isFinite(rawData))) {
    productId = String(rawData).trim();
  } else if (rawData && typeof rawData === 'object') {
    productId = text(first((rawData as any).id, (rawData as any).productId, (rawData as any).productNo)) || null;
    productNo = text((rawData as any).productNo) || null;
  } else if (rawData === false) {
    throw apiError((await resolveTarget(target)).config, response.status, null, '互拓产品池提交未成功');
  }
  return { target: 'pool' as const, draftId: null as string | null, productId, productNo };
}
export async function searchHutuoPoolProducts(target: HutuoTarget, query: {
  productNo?: string; productName?: string; articleNo?: string; categoryName?: string; supplier?: string;
  productState?: 'all' | 'normal' | 'approve' | 'history'; pageNo?: number; pageSize?: number;
}) {
  const pageNo = query.pageNo ?? 1, pageSize = query.pageSize ?? 20;
  if (!Number.isInteger(pageNo) || pageNo < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
    throw Object.assign(new Error('页码必须大于等于 1，pageSize 必须在 1 到 50 之间'), { statusCode: 400 });
  }
  const body = Object.fromEntries(Object.entries({ ...query, pageNo, pageSize, productState: query.productState ?? 'normal' }).filter(([, value]) => value !== undefined));
  const response = await request(target, 'POST', '/erp/pool-product/page', { body });
  const rows = listOf(response.body), list = rows.map(normalizeSummary);
  return { list, total: totalOf(response.body, rows) };
}
export async function getHutuoPoolProductDetail(target: HutuoTarget, id: string): Promise<HutuoPoolProductDetail> {
  const baseResponse = await request(target, 'GET', '/erp/pool-product/getProductInfosDetailById', { query: { id } });
  const raw = dataOf(baseResponse);
  if (!raw || typeof raw !== 'object' || (!raw.id && !raw.productNo)) throw Object.assign(new Error('互拓产品不存在'), { statusCode: 404 });
  const company = companyName(raw.company, (await resolveTarget(target).then(resolved => resolved.config)).defaultCompany);
  const [extendedResponse, publicResponse] = await Promise.all([
    request(target, 'GET', '/erp/attributes-extend/extend-attributes', { query: { productNo: text(raw.productNo), company, categoryTypeName: text(first(raw.productTypeName, raw.categoryTypeName)) } }),
    request(target, 'GET', '/pool/public-pic/public-pic', { query: { productName: text(raw.productName) } }),
  ]);
  const extended = parseObject(dataOf(extendedResponse));
  const publicValue = dataOf(publicResponse);
  const publicData = Array.isArray(publicValue) ? publicValue.reduce((merged: Record<string, unknown>, item: unknown) => {
    const row = parseObject(item);
    return { ...merged, ...row,
      mainPic11: [...urls(merged.mainPic11), ...urls(row.mainPic11)],
      mainPic34: [...urls(merged.mainPic34), ...urls(row.mainPic34)],
      detailPic: [...urls(merged.detailPic), ...urls(row.detailPic)],
      background: first(merged.background, row.background),
      publicPic: first(merged.publicPic, row.publicPic),
      publicPicStatus: first(merged.publicPicStatus, row.publicPicStatus),
    };
  }, {}) : parseObject(publicValue);
  const images = imageSet(raw, { ...extended, ...publicData });
  const summary = normalizeSummary({ ...raw, publicPic: first(raw.publicPic, publicData.publicPic, publicData.publicPicStatus) });
  const extendedAttributes = parseObject(first(extended.extendedAttributes, extended.attributes, extended.attributeMap, extended));
  const suitPicInfo = parseObject(raw.suitPicInfo), suitPicRows = Array.isArray(suitPicInfo) ? suitPicInfo : [];
  return {
    ...summary, industry: text(raw.industry), season: text(raw.season), style: text(raw.style), technology: text(raw.technology),
    sizeType: text(raw.sizeType), sizePic: urls(first(raw.sizePic, extended.sizePic))[0] ?? null,
    sizeList: normalizeSizeList(first(extended.sizeList, raw.sizeList, raw.sizeCategoryList)), extendedAttributes,
    colorRemarks: strings(first(raw.colorRemark, raw.colorRemarks, extended.colorRemark, extended.colorRemarks)),
    suitPicLinks: [...new Set(suitPicRows.flatMap((item: any) => urls(first(item.suitPic, item.detailPic, item.mainPic))))], images,
  };
}
