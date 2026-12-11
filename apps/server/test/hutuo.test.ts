import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { itemCreateSchema } from '@menswear/shared';
import { buildApp } from '../src/app.js';
import { openDatabase, type DB } from '../src/db/sqlite.js';
import { SelectionRepo } from '../src/repositories/selection-repo.js';
import { createUser, loginUser } from '../src/services/auth-service.js';
import { getPublicHutuoConfig, resolveHutuoRuntimeConfig, saveHutuoConfig } from '../src/services/hutuo-config.js';
import { searchHutuoPoolProducts, testHutuoConnection } from '../src/services/hutuo-client.js';

let root: string;
let imageDir: string;
let assetDir: string;
let configPath: string;
let db: DB;
let app: ReturnType<typeof buildApp>;
let itemId: string;
let ownerId: string;
let ownerHeaders: { authorization: string };
let adminHeaders: { authorization: string };
const apiBase = 'https://hutuo.test/prod-api/admin-api';
const testClientSecret = 'unit-test-client-secret';
const testPassword = 'unit-test-password';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=', 'base64');
const productPayload = {
  articleNo: 'ART-100', productType: 'outerwear', productTypeName: '夹克', storeHouse: '仓库 A', supplierName: '测试供应商',
  supplierAb: '测试供应商', pallet: '货盘 A', company: '厦门', colors: ['黑色', '灰色'], colorNo: ['C1', 'C2'],
  colorPic: ['https://cdn.test/black.png', 'https://cdn.test/gray.png'], colorRemark: ['', ''], sizeType: '常规码',
  sizeCategory: '男装', suitPicInfo: [{ mainPic: 'https://cdn.test/main.png' }], extendedAttributes: { fabric: 'cotton' },
};
const pngFilename = () => createHash('sha256').update(png).digest('hex') + '.png';
const headers = (token: string) => ({ authorization: 'Bearer ' + token });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function saveTestConfig(overrides: Record<string, unknown> = {}) {
  return saveHutuoConfig(configPath, {
    enabled: true, apiBaseUrl: apiBase, tenantId: '1', clientId: 'test-client', clientSecret: testClientSecret,
    username: 'operator-test', password: testPassword, defaultCompany: '厦门', defaultStoreHouse: '仓库 A',
    defaultPallet: '货盘 A', defaultIndustry: '男装', ...overrides,
  });
}
function installHutuoMock(handler: (url: URL, init: RequestInit) => Response | Promise<Response>) {
  const calls: Array<{ url: URL; init: RequestInit }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input)); calls.push({ url, init });
    if (url.pathname.endsWith('/system/oauth2/token')) {
      const form = new URLSearchParams(String(init.body ?? ''));
      if (form.get('grant_type') === 'refresh_token') return json({ code: 0, data: { access_token: 'test-access-refreshed', refresh_token: 'test-refresh-2', expires_in: 3600 } });
      return json({ code: 0, data: { access_token: 'test-access-1', refresh_token: 'test-refresh-1', expires_in: 3600 } });
    }
    return handler(url, init);
  }));
  return calls;
}

beforeEach(async () => {
  vi.stubEnv('ADMIN_USERNAME', '');
  vi.stubEnv('ADMIN_PASSWORD', '');
  for (const name of ['HUTUO_ENABLED', 'HUTUO_API_BASE', 'HUTUO_TENANT_ID', 'HUTUO_CLIENT_ID', 'HUTUO_CLIENT_SECRET', 'HUTUO_USERNAME', 'HUTUO_PASSWORD', 'HUTUO_BINDING_SECRET']) vi.stubEnv(name, '');
  root = mkdtempSync(path.join(tmpdir(), 'menswear-hutuo-'));
  imageDir = path.join(root, 'images'); assetDir = path.join(root, 'draft-assets'); configPath = path.join(root, 'hutuo-config.json');
  mkdirSync(imageDir, { recursive: true });
  const cover = pngFilename(); writeFileSync(path.join(imageDir, cover), png);
  db = openDatabase(path.join(root, 'test.sqlite'));
  app = buildApp({ db, imageDir, draftAssetsDir: assetDir, aiConfigPath: path.join(root, 'ai-config.json'), hutuoConfigPath: configPath });
  await app.ready();
  adminHeaders = headers(loginUser(db, 'admin', 'admin123').token);
  const owner = createUser(db, { username: 'operator_' + randomUUID().slice(0, 8), displayName: '测试运营', password: 'operator-test-password' });
  ownerId = owner.id; ownerHeaders = headers(loginUser(db, owner.username, 'operator-test-password').token);
  const item = new SelectionRepo(db).create(itemCreateSchema.parse({
    platform: 'taobao', productUrl: 'https://item.taobao.com/item.htm?id=1122334455', title: '男装测试商品', shopName: '测试店铺', category: '外套',
  }), cover, ownerId).item!;
  itemId = item.id;
});

afterEach(async () => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs();
  await app.close();
  const tempRoot = path.resolve(tmpdir());
  if (path.dirname(root) === tempRoot && path.basename(root).startsWith('menswear-hutuo-')) rmSync(root, { recursive: true, force: true });
});

test('saves redacted settings, restricts settings to admins, and clears saved credentials', async () => {
  const deniedGet = await app.inject({ url: '/api/hutuo-config', headers: ownerHeaders });
  const deniedWrite = await app.inject({ method: 'PUT', url: '/api/hutuo-config', headers: ownerHeaders, payload: { enabled: true } });
  expect(deniedGet.statusCode).toBe(403);
  expect(deniedWrite.statusCode).toBe(403);

  const saved = await app.inject({ method: 'PUT', url: '/api/hutuo-config', headers: adminHeaders, payload: {
    enabled: true, apiBaseUrl: apiBase + '///', tenantId: '1', clientId: 'test-client', clientSecret: testClientSecret,
    username: 'operator-test', password: testPassword,
  } });
  expect(saved.statusCode).toBe(200);
  expect(saved.json()).toMatchObject({ enabled: true, configured: true, source: 'saved', apiBaseUrl: apiBase, clientSecretHint: 'unit****cret', username: 'operator-test', passwordSet: true });
  expect(saved.body).not.toContain(testClientSecret);
  expect(saved.body).not.toContain(testPassword);
  expect(JSON.stringify(await resolveHutuoRuntimeConfig(configPath))).toContain(testPassword);

  const updated = await app.inject({ method: 'PUT', url: '/api/hutuo-config', headers: adminHeaders, payload: { defaultStoreHouse: '仓库 B', enabled: false } });
  expect(updated.json()).toMatchObject({ enabled: false, defaultStoreHouse: '仓库 B', clientSecretHint: 'unit****cret', passwordSet: true });
  const cleared = await app.inject({ method: 'PUT', url: '/api/hutuo-config', headers: adminHeaders, payload: { clearSavedCredentials: true } });
  expect(cleared.json()).toMatchObject({ clientSecretHint: null, passwordSet: false, configured: false });
  expect((await app.inject({ method: 'PUT', url: '/api/hutuo-config', headers: adminHeaders, payload: { apiBaseUrl: 'https://user:pass@other.test' } })).statusCode).toBe(400);
});

test('uses environment credentials only for the configured API origin', async () => {
  vi.stubEnv('HUTUO_ENABLED', 'true');
  vi.stubEnv('HUTUO_API_BASE', apiBase);
  vi.stubEnv('HUTUO_TENANT_ID', 'env-tenant');
  vi.stubEnv('HUTUO_CLIENT_ID', 'env-client');
  vi.stubEnv('HUTUO_CLIENT_SECRET', 'environment-only-secret');
  vi.stubEnv('HUTUO_USERNAME', 'env-user');
  vi.stubEnv('HUTUO_PASSWORD', 'environment-only-password');
  const environmentConfig = await getPublicHutuoConfig(configPath);
  expect(environmentConfig).toMatchObject({ enabled: true, configured: true, source: 'env', tenantId: 'env-tenant', clientId: 'env-client', username: 'env-user', passwordSet: true });
  expect(environmentConfig.clientSecretHint).toBe('envi****cret');
  expect(JSON.stringify(environmentConfig)).not.toContain('environment-only-secret');
  expect(JSON.stringify(environmentConfig)).not.toContain('environment-only-password');

  await saveHutuoConfig(configPath, { apiBaseUrl: 'https://replacement.test/prod-api/admin-api' });
  const replacementConfig = await resolveHutuoRuntimeConfig(configPath);
  expect(replacementConfig).toMatchObject({ configured: false, clientSecret: null, username: null, password: null, apiBaseUrl: 'https://replacement.test/prod-api/admin-api' });
});

test('logs in once, refreshes after 401, replays the pool request, and redacts credential errors', async () => {
  await saveTestConfig();
  let firstPool = true;
  const calls = installHutuoMock((url, init) => {
    if (url.pathname.endsWith('/erp/pool-product/page')) {
      if (firstPool) { firstPool = false; return json({ code: 401, msg: 'expired' }, 401); }
      if (new Headers(init.headers).get('authorization') !== 'Bearer test-access-refreshed') return json({ code: 403, msg: testClientSecret + ' ' + testPassword + ' test-access-refreshed' });
      return json({ code: 0, data: { list: [{ id: 7, productNo: 'P-7', productName: '测试产品' }], total: 1 } });
    }
    return json({ code: 0, data: { list: [], total: 0 } });
  });
  const result = await searchHutuoPoolProducts(configPath, { pageNo: 1, pageSize: 10 });
  expect(result).toMatchObject({ total: 1, list: [{ id: '7', productNo: 'P-7', productName: '测试产品' }] });
  expect(calls.map(call => call.url.pathname.split('/').at(-1))).toEqual(['token', 'page', 'token', 'page']);
  expect(new URLSearchParams(String(calls[0]!.init.body)).get('password')).toBe(testPassword);
  expect(calls[0]!.init.headers).toMatchObject({ Authorization: 'Basic ' + Buffer.from('test-client:' + testClientSecret).toString('base64') });

  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  firstPool = false;
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/system/oauth2/token')) return json({ code: 0, data: { access_token: 'test-access-3', refresh_token: 'test-refresh-3', expires_in: 3600 } });
    return json({ code: 403, msg: testClientSecret + ' ' + testPassword + ' test-access-refreshed' });
  }));
  await expect(searchHutuoPoolProducts(configPath, {})).rejects.toMatchObject({ statusCode: 403, hutuoCode: 403 });
  try { await searchHutuoPoolProducts(configPath, {}); } catch (error) {
    const message = (error as Error).message;
    expect(message).not.toContain(testClientSecret);
    expect(message).not.toContain(testPassword);
    expect(message).not.toContain('test-access-refreshed');
  }
  expect(consoleError).not.toHaveBeenCalled();
});

test('recognizes the formal Hutuo draft permission identifier', async () => {
  await saveTestConfig();
  installHutuoMock(url => {
    if (url.pathname.endsWith('/system/auth/get-permission-info')) return json({ code: 0, data: { permissions: ['erp:pool-product:create'] } });
    if (url.pathname.endsWith('/erp/product-draft/page')) return json({ code: 0, data: { list: [], total: 0 } });
    if (url.pathname.endsWith('/erp/pool-product/page')) return json({ code: 0, data: { list: [], total: 0 } });
    if (url.pathname.endsWith('/taobao/product-crawler/page')) return json({ code: 0, data: { list: [], total: 0 } });
    return json({ code: 0, data: {} });
  });
  const result = await testHutuoConnection(configPath);
  expect(result).toMatchObject({ ok: true, permissions: { draftCreate: true } });
});

test('reports crawler 403 as a permission while keeping connection testing successful', async () => {
  await saveTestConfig();
  installHutuoMock(url => {
    if (url.pathname.endsWith('/system/auth/get-permission-info')) return json({ code: 0, data: { nickname: '测试账号', permissions: { draftCreate: true, poolQuery: true, crawlerQuery: false } } });
    if (url.pathname.endsWith('/erp/product-draft/page')) return json({ code: 0, data: { list: [], total: 4 } });
    if (url.pathname.endsWith('/erp/pool-product/page')) return json({ code: 0, data: { list: [], total: 18 } });
    if (url.pathname.endsWith('/taobao/product-crawler/page')) return json({ code: 403, msg: 'forbidden' }, 403);
    return json({ code: 0, data: {} });
  });
  const result = await testHutuoConnection(configPath);
  expect(result).toMatchObject({ ok: true, nickname: '测试账号', draftTotal: 4, poolTotal: 18, permissions: { draftCreate: true, poolQuery: true, crawlerQuery: false } });
  expect(result.message).toContain('商品爬虫查询权限');
  expect(await getPublicHutuoConfig(configPath)).toMatchObject({ lastTestStatus: 'ok', passwordSet: true });
});

test('submits crawler links, returns parsed detail, and writes only a Hutuo draft', async () => {
  await saveTestConfig();
  const calls = installHutuoMock((url, init) => {
    if (url.pathname.endsWith('/taobao/product-crawler/taobao_product_crawler_add')) return json({ code: 0, data: { externalId: 'server-crawler-id' } });
    if (url.pathname.endsWith('/taobao/product-crawler/get')) return json({ code: 0, data: { title: '测试男装', productData: JSON.stringify({ articleNo: 'A-1', productName: '夹克' }) } });
    if (url.pathname.endsWith('/taobao/product-crawler/get-original-images')) return json({ code: 0, data: ['https://cdn.test/original.jpg'] });
    if (url.pathname.endsWith('/erp/product-draft/add')) return json({ code: 0, data: 789 });
    if (url.pathname.endsWith('/erp/product-draft/convert')) throw new Error('convert must never be called');
    return json({ code: 0, data: {} });
  });
  const submitted = await app.inject({ method: 'POST', url: '/api/hutuo/crawler/submit', headers: ownerHeaders, payload: {
    url: 'https://item.taobao.com/item.htm?id=1122334455', articleNo: 'A/1', supplierName: '测试供应商', itemId,
  } });
  expect(submitted.statusCode).toBe(202);
  expect(submitted.json().externalId).toBe('1122334455');
  const crawlerAdd = calls.find(call => call.url.pathname.endsWith('/taobao/product-crawler/taobao_product_crawler_add'));
  expect(JSON.parse(String(crawlerAdd?.init.body))).toMatchObject({ article_no: 'A/1', supplier_name: '测试供应商' });
  expect(JSON.parse(String(crawlerAdd?.init.body))).not.toHaveProperty('articleNo');
  expect(new SelectionRepo(db).get(itemId)?.hutuoExternalId).toBe('1122334455');
  const detail = await app.inject({ url: '/api/hutuo/crawler/1122334455', headers: ownerHeaders });
  expect(detail.json()).toMatchObject({ status: 'READY', parsedProductData: { articleNo: 'A-1' }, originalImages: ['https://cdn.test/original.jpg'] });
  expect((await app.inject({ method: 'POST', url: '/api/hutuo/crawler/submit', headers: ownerHeaders, payload: { url: 'https://item.taobao.com/item.htm?id=1\nhttps://bad.test' } })).statusCode).toBe(400);

  const draft = await app.inject({ method: 'POST', url: '/api/hutuo/drafts', headers: ownerHeaders, payload: { ...productPayload, itemId, idempotencyKey: 'draft-' + randomUUID() } });
  expect(draft.statusCode).toBe(201);
  expect(draft.json().draftId).toBe('789');
  const addCall = calls.find(call => call.url.pathname.endsWith('/erp/product-draft/add'))!;
  expect(JSON.parse(String(addCall.init.body))).toMatchObject({ colors: ['黑色', '灰色'], colorNo: ['C1', 'C2'], colorPic: productPayload.colorPic, colorRemark: ['', ''], extendedAttributes: { fabric: 'cotton' } });
  expect(addCall.init.headers).toMatchObject({ 'Idempotency-Key': expect.stringMatching(/^draft-/) });
  expect(calls.some(call => call.url.pathname.endsWith('/erp/product-draft/convert'))).toBe(false);
  expect(new SelectionRepo(db).get(itemId)).toMatchObject({ hutuoDraftId: '789', hutuoPushedAt: expect.any(String) });
});

test('normalizes Taobao ad redirect URLs before crawler submission', async () => {
  await saveTestConfig();
  const calls = installHutuoMock(url => {
    if (url.pathname.endsWith('/taobao/product-crawler/taobao_product_crawler_add')) return json({ code: 0, data: { id: 'server-crawler-id' } });
    return json({ code: 0, data: {} });
  });
  const response = await app.inject({ method: 'POST', url: '/api/hutuo/crawler/submit', headers: ownerHeaders, payload: {
    url: 'https://mclick.simba.taobao.com/cc_im?p=foo&id=1030131007829&spm=a21n57.1.item.9',
  } });
  expect(response.statusCode).toBe(202);
  expect(JSON.parse(String(calls.find(call => call.url.pathname.endsWith('/taobao/product-crawler/taobao_product_crawler_add'))?.init.body)).url)
    .toBe('https://item.taobao.com/item.htm?id=1030131007829');
  expect(response.json().externalId).toBe('1030131007829');
});

test('removes tracking parameters from normalized Tmall crawler URLs', async () => {
  await saveTestConfig();
  const calls = installHutuoMock(url => {
    if (url.pathname.endsWith('/taobao/product-crawler/taobao_product_crawler_add')) return json({ code: 0, data: { id: 'server-crawler-id' } });
    return json({ code: 0, data: {} });
  });
  const response = await app.inject({ method: 'POST', url: '/api/hutuo/crawler/submit', headers: ownerHeaders, payload: {
    url: 'https://detail.tmall.com/item.htm?id=99887766&spm=foo&utparam=bar',
  } });
  expect(response.statusCode).toBe(202);
  expect(JSON.parse(String(calls.find(call => call.url.pathname.endsWith('/taobao/product-crawler/taobao_product_crawler_add'))?.init.body)).url)
    .toBe('https://detail.tmall.com/item.htm?id=99887766');
});

test('returns a readable bad request when Hutuo rejects the crawler URL', async () => {
  await saveTestConfig();
  installHutuoMock(url => {
    if (url.pathname.endsWith('/taobao/product-crawler/taobao_product_crawler_add')) return json({ code: 0, data: { some_num: 0, err_url: '不支持的链接格式' } });
    return json({ code: 0, data: {} });
  });
  const response = await app.inject({ method: 'POST', url: '/api/hutuo/crawler/submit', headers: ownerHeaders, payload: {
    url: 'https://item.taobao.com/item.htm?id=99887766',
  } });
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toContain('不支持的链接格式');
});

test('treats an unsupported draft page as a successful connection with pool fallback', async () => {
  await saveTestConfig();
  installHutuoMock(url => {
    if (url.pathname.endsWith('/system/auth/get-permission-info')) return json({ code: 0, data: { permissions: ['erp:pool-product:create', 'taobao:product-crawler:query'] } });
    if (url.pathname.endsWith('/erp/product-draft/page')) return json({ code: 501, msg: '未实现' });
    if (url.pathname.endsWith('/erp/pool-product/page')) return json({ code: 0, data: { list: [], total: 40245 } });
    if (url.pathname.endsWith('/taobao/product-crawler/page')) return json({ code: 0, data: { list: [], total: 100 } });
    return json({ code: 0, data: {} });
  });
  const result = await testHutuoConnection(configPath);
  expect(result).toMatchObject({ ok: true, draftBoxSupported: false, draftTotal: null, poolTotal: 40245, permissions: { draftCreate: true, crawlerQuery: true } });
  expect(result.message).toContain('直推产品池（待审核）');
});

test('auto submission falls back from an unsupported draft add and stores the pool product ID', async () => {
  await saveTestConfig();
  const calls = installHutuoMock(url => {
    if (url.pathname.endsWith('/erp/product-draft/add')) return json({ code: 501, msg: '未实现' });
    if (url.pathname.endsWith('/erp/product-addition/add')) return json({ code: 0, data: 99001 });
    return json({ code: 0, data: {} });
  });
  const response = await app.inject({ method: 'POST', url: '/api/hutuo/drafts', headers: ownerHeaders, payload: {
    ...productPayload, itemId, idempotencyKey: 'pool-' + randomUUID(),
  } });
  expect(response.statusCode).toBe(201);
  expect(response.json()).toMatchObject({ target: 'pool', draftId: null, productId: '99001' });
  const poolAdd = calls.find(call => call.url.pathname.endsWith('/erp/product-addition/add'))!;
  expect(poolAdd.init.headers).not.toHaveProperty('Idempotency-Key');
  expect(JSON.parse(String(poolAdd.init.body))).not.toHaveProperty('submissionTarget');
  expect(new SelectionRepo(db).get(itemId)).toMatchObject({ hutuoProductId: '99001', hutuoPushedAt: expect.any(String) });
});

test('stores SUBMITTED when pool fallback succeeds without returning a product ID', async () => {
  await saveTestConfig();
  const calls = installHutuoMock(url => {
    if (url.pathname.endsWith('/erp/product-draft/add')) return json({ code: 404, msg: '未实现' }, 404);
    if (url.pathname.endsWith('/erp/product-addition/add')) return json({ code: 0, data: true });
    return json({ code: 0, data: {} });
  });
  const response = await app.inject({ method: 'POST', url: '/api/hutuo/drafts', headers: ownerHeaders, payload: { ...productPayload, itemId } });
  expect(response.statusCode).toBe(201);
  expect(response.json()).toMatchObject({ target: 'pool', draftId: null, productId: null });
  expect(calls.some(call => call.url.pathname.endsWith('/erp/product-addition/add'))).toBe(true);
  expect(new SelectionRepo(db).get(itemId)?.hutuoProductId).toBe('SUBMITTED');
});

test('does not fall back to the pool for draft validation errors', async () => {
  await saveTestConfig();
  const calls = installHutuoMock(url => {
    if (url.pathname.endsWith('/erp/product-draft/add')) return json({ code: 400, msg: '货号校验失败' });
    if (url.pathname.endsWith('/erp/product-addition/add')) return json({ code: 0, data: 99001 });
    return json({ code: 0, data: {} });
  });
  const response = await app.inject({ method: 'POST', url: '/api/hutuo/drafts', headers: ownerHeaders, payload: { ...productPayload, itemId } });
  expect(response.statusCode).toBe(400);
  expect(calls.some(call => call.url.pathname.endsWith('/erp/product-addition/add'))).toBe(false);
});

test('uploads a cached cover before draft creation and uses its remote URL in suit images', async () => {
  await saveTestConfig();
  const calls = installHutuoMock((url, init) => {
    if (url.pathname.endsWith('/infra/file/upload')) return json({ code: 0, data: { url: 'https://hutuo-cdn.test/cover.png' } });
    if (url.pathname.endsWith('/erp/product-draft/add')) return json({ code: 0, data: 'draft-cover' });
    return json({ code: 0, data: {} });
  });
  const response = await app.inject({ method: 'POST', url: '/api/hutuo/drafts', headers: ownerHeaders, payload: {
    ...productPayload, itemId, localCachedCoverFilename: pngFilename(),
  } });
  expect(response.statusCode).toBe(201);
  const upload = calls.find(call => call.url.pathname.endsWith('/infra/file/upload'))!;
  expect(upload.init.body).toBeInstanceOf(FormData);
  const draft = calls.find(call => call.url.pathname.endsWith('/erp/product-draft/add'))!;
  const body = JSON.parse(String(draft.init.body));
  expect(body).toMatchObject({ mainPic: 'https://hutuo-cdn.test/cover.png', suitPic: 'https://hutuo-cdn.test/cover.png', suitPicInfo: [{ mainPic: 'https://hutuo-cdn.test/cover.png' }] });
  expect(new SelectionRepo(db).get(itemId)?.hutuoDraftId).toBe('draft-cover');
});

test('searches and normalizes pool data, then aggregates detail attributes and image sets', async () => {
  await saveTestConfig();
  const calls = installHutuoMock(url => {
    if (url.pathname.endsWith('/erp/pool-product/page')) return json({ code: 0, data: { total: 1, list: [{ id: 22, productNo: 'P-22', productName: '夹克', articleNo: 'A-22', productType: 'outer', productTypeName: '外套', supplierName: '测试供应商', storeHouse: '仓库 A', productState: 1, talkCost: '30.5', payment: 40, platformPrice: 59.9, colors: ['黑色'], sizes: ['M', 'L'], mainPic: 'https://cdn.test/main.png', publicPic: 1, brand: '品牌' }] } });
    if (url.pathname.endsWith('/erp/pool-product/getProductInfosDetailById')) return json({ code: 0, data: {
      id: 22, productNo: 'P-22', productName: '夹克', articleNo: 'A-22', productType: 'outer', productTypeName: '外套', company: 0,
      colors: ['黑色'], sizeCategory: ['M', 'L'], sizeType: '常规码',
      colorPicInfo: [{ colorName: '黑色', url: 'https://cdn.test/sku.png' }], sizePic: 'https://cdn.test/label.png',
      downJacketInfo: { careLabelUrl: 'https://cdn.test/care.png' }, suitPicInfo: [{ mainPic: 'https://cdn.test/fallback.png', suitPic: 'https://cdn.test/suit.png' }],
    } });
    if (url.pathname.endsWith('/erp/attributes-extend/extend-attributes')) return json({ code: 0, data: { extendedAttributes: { fabric: 'cotton', lining: 'polyester' }, sizeList: [{ size: 'M', height: '165-170', weight: '50-60', remark: '常规' }], colorRemark: ['水洗'] } });
    if (url.pathname.endsWith('/pool/public-pic/public-pic')) return json({ code: 0, data: [{ mainPic11: ['https://cdn.test/public-square.png'], mainPic34: ['https://cdn.test/public-long.png'], background: 'https://cdn.test/white.png', detailPic: ['https://cdn.test/public-detail.png'], publicPic: 1 }] });
    return json({ code: 0, data: {} });
  });
  const search = await app.inject({ method: 'POST', url: '/api/hutuo/pool-products/search', headers: ownerHeaders, payload: { productName: '夹克', pageNo: 1, pageSize: 10 } });
  expect(search.json()).toMatchObject({ total: 1, list: [{ id: '22', productNo: 'P-22', talkCost: 30.5, colors: ['黑色'], sizes: ['M', 'L'] }] });
  const detail = await app.inject({ url: '/api/hutuo/pool-products/22', headers: ownerHeaders });
  expect(detail.statusCode).toBe(200);
  expect(detail.json()).toMatchObject({
    extendedAttributes: { fabric: 'cotton', lining: 'polyester' }, colorRemarks: ['水洗'],
    sizeList: [{ size: 'M', height: '165-170', weight: '50-60', remark: '常规' }], sizes: ['M', 'L'],
    images: { carousel: ['https://cdn.test/public-square.png'], longImg: ['https://cdn.test/public-long.png'], whiteBg: 'https://cdn.test/white.png',
      detail: ['https://cdn.test/public-detail.png'], sku: [{ colorName: '黑色', url: 'https://cdn.test/sku.png' }], packLabel: ['https://cdn.test/label.png', 'https://cdn.test/care.png'], fallbackMainPic: 'https://cdn.test/fallback.png' },
  });
  expect(calls.find(call => call.url.pathname.endsWith('/erp/attributes-extend/extend-attributes'))?.url.searchParams.get('company')).toBe('厦门');
  expect(calls.filter(call => call.url.pathname.endsWith('/erp/attributes-extend/extend-attributes') || call.url.pathname.endsWith('/pool/public-pic/public-pic'))).toHaveLength(2);
});

test('stages remote PDD images and rejects private or loopback destinations without fetching them', async () => {
  const created = await app.inject({ method: 'POST', url: '/api/pdd-drafts', headers: ownerHeaders, payload: { itemId, title: '测试外套', groupPriceYuan: 25 } });
  expect(created.statusCode).toBe(201);
  const draftId = created.json().id as string;
  const fetch = vi.fn(async () => new Response(png, { status: 200, headers: { 'content-type': 'image/png' } }));
  vi.stubGlobal('fetch', fetch);
  const staged = await app.inject({ method: 'POST', url: '/api/pdd-drafts/' + draftId + '/assets-from-urls', headers: ownerHeaders, payload: { items: [
    { role: 'carousel', label: 'front', url: 'http://93.184.216.34/front.png' },
    { role: 'detail', url: 'http://127.0.0.1/private.png' },
    { role: 'detail', url: 'http://169.254.169.254/latest/meta-data' },
    { role: 'detail', url: 'http://10.0.0.8/private.png' },
    { role: 'detail', url: 'http://[::1]/private.png' },
  ] } });
  expect(staged.statusCode).toBe(200);
  expect(staged.json()).toMatchObject({ uploadedCount: 1, assets: [{ role: 'carousel', filename: 'front.png', mimeType: 'image/png' }] });
  expect(staged.json().failed).toHaveLength(4);
  expect(fetch).toHaveBeenCalledTimes(1);
  const files = readdirSync(path.join(assetDir, draftId));
  expect(files).toHaveLength(1);
  expect(files.every(name => !name.endsWith('.tmp'))).toBe(true);
  expect(existsSync(path.join(assetDir, draftId, files[0]!))).toBe(true);

  const foreign = await app.inject({ method: 'POST', url: '/api/pdd-drafts/' + draftId + '/assets-from-urls', headers: ownerHeaders, payload: { items: [{ role: 'detail', url: 'http://127.0.0.1/no.png' }] } });
  expect(foreign.statusCode).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('returns metadata, supplier, color, category groups, and dynamic controls', async () => {
  await saveTestConfig();
  const calls = installHutuoMock(url => {
    if (url.pathname.endsWith('/system/dict-data/list-all-simple')) return json({ code: 0, data: [{ dictType: 'product_type', value: '夹克' }, { dictType: 'season', value: '冬季' }] });
    if (url.pathname.endsWith('/erp/category/list')) return json({ code: 0, data: [{ id: 1, status: 1, name: '外套' }, { id: 2, status: 0, name: '停用类别' }] });
    if (url.pathname.endsWith('/erp/supplier-infos/sample-list')) return json({ code: 0, data: [{ id: 'sup-1', name: '测试供应商' }] });
    if (url.pathname.endsWith('/erp/colors/query')) return json({ code: 0, data: [{ colorName: '黑色' }, { colorName: '灰色' }] });
    if (url.pathname.endsWith('/erp/category/info')) return json({ code: 0, data: { id: 'cat-1', children: [{ id: 'group-1', name: '基本属性' }] } });
    if (url.pathname.endsWith('/erp/attributes-extend/extend-category')) return json({ code: 0, data: [
      { field: 'fabric', type: 'select', required: true, option: ['棉'], area: 'base' },
      { field: 'season', type: 'text', required: 'false' },
    ] });
    return json({ code: 0, data: [] });
  });
  const metadata = await app.inject({ url: '/api/hutuo/metadata', headers: ownerHeaders });
  expect(metadata.json()).toMatchObject({
    dictionaries: { product_type: [{ value: '夹克' }], season: [{ value: '冬季' }] },
    categories: [{ id: 1, status: 1, name: '外套' }], defaults: { company: '厦门', storeHouse: '仓库 A', pallet: '货盘 A', industry: '男装' },
  });
  expect((await app.inject({ url: '/api/hutuo/suppliers?name=测试', headers: ownerHeaders })).json()).toEqual([{ id: 'sup-1', name: '测试供应商' }]);
  expect((await app.inject({ url: '/api/hutuo/suppliers?name=', headers: ownerHeaders })).json()).toEqual([]);
  expect((await app.inject({ url: '/api/hutuo/colors?colorName=黑色,灰色', headers: ownerHeaders })).json()).toEqual([{ colorName: '黑色' }, { colorName: '灰色' }]);
  expect((await app.inject({ url: '/api/hutuo/colors?colorName=', headers: ownerHeaders })).json()).toEqual([]);
  const controls = await app.inject({ url: '/api/hutuo/category-controls?categoryTypeName=夹克', headers: ownerHeaders });
  expect(controls.json()).toMatchObject({
    categoryGroups: [{ id: 'group-1', name: '基本属性' }],
    dynamicControls: [
      { field: 'fabric', type: 'select', required: true, option: ['棉'], area: 'base' },
      { field: 'season', type: 'text', required: false, option: [], area: null },
    ],
  });
  expect(calls.find(call => call.url.pathname.endsWith('/erp/colors/query'))?.url.searchParams.get('colorName')).toBe('黑色,灰色');
});

test('returns crawler processing states and keeps explicit 403 errors actionable', async () => {
  await saveTestConfig();
  installHutuoMock(url => {
    if (url.pathname.endsWith('/taobao/product-crawler/taobao_product_crawler_add')) return json({ code: 403, msg: 'permission denied' });
    if (url.pathname.endsWith('/taobao/product-crawler/get')) {
      const id = url.searchParams.get('id');
      if (id === 'processing') return json({ code: 0, data: { title: '商品信息获取中', productData: '{}' } });
      if (id === 'failed') return json({ code: 0, data: { title: '商品数据获取失败' } });
      return json({ code: 0, data: null });
    }
    if (url.pathname.endsWith('/taobao/product-crawler/get-original-images')) return json({ code: 0, data: [] });
    return json({ code: 0, data: {} });
  });
  for (const [id, status] of [['processing', 'PROCESSING'], ['failed', 'FAILED'], ['missing', 'NOT_FOUND']]) {
    const response = await app.inject({ url: '/api/hutuo/crawler/' + id, headers: ownerHeaders });
    expect(response.json().status).toBe(status);
  }
  const denied = await app.inject({ method: 'POST', url: '/api/hutuo/crawler/submit', headers: ownerHeaders, payload: { url: 'https://item.taobao.com/item.htm?id=1' } });
  expect(denied.statusCode).toBe(403);
  expect(denied.json().error).toContain('互拓账号暂未开通该接口权限');
});

test('migrates the Hutuo linkage columns on an older selection_items table', () => {
  const legacyPath = path.join(root, 'legacy.sqlite');
  const legacy = new DatabaseSync(legacyPath);
  legacy.exec(`CREATE TABLE selection_items(id TEXT PRIMARY KEY, platform TEXT, platform_item_id TEXT, status TEXT, overall_score INTEGER, discovered_at TEXT);
    CREATE TABLE pdd_drafts(id TEXT PRIMARY KEY, item_id TEXT, owner_user_id TEXT, created_at TEXT);
    INSERT INTO selection_items VALUES ('old-item','taobao','17','APPROVED',50,'2026-01-01');`);
  legacy.close();
  for (let attempt = 0; attempt < 2; attempt++) {
    const migrated = openDatabase(legacyPath);
    try {
      expect(migrated.prepare('SELECT hutuo_draft_id,hutuo_external_id,hutuo_product_id,hutuo_product_no,hutuo_pushed_at FROM selection_items WHERE id=?').get('old-item'))
        .toEqual({ hutuo_draft_id: null, hutuo_external_id: null, hutuo_product_id: null, hutuo_product_no: null, hutuo_pushed_at: null });
    } finally { migrated.close(); }
  }
});

const accountUrl = '/api/hutuo/my-account';
const poolUrl = '/api/hutuo/pool-products/search';
const gateway = { apiBaseUrl: apiBase, tenantId: 'fixture-tenant', clientId: 'test-client', clientSecret: testClientSecret };
const personalPassword = 'fixture-person-password';
const secondPassword = 'fixture-second-password';

function expectPrivateResponse(body: string, ...extra: string[]) {
  for (const value of [...Object.keys(gateway), ...Object.values(gateway), testPassword, personalPassword, secondPassword, ...extra]) {
    expect(body).not.toContain(value);
  }
  expect(body).not.toMatch(/"(?:password|password_enc)"\s*:/i);
}

function mockAccounts(accounts: Record<string, string>) {
  const tokens = new Map<string, string>();
  const poolTokens: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: URL, init: RequestInit) => {
    const url = new URL(input), requestHeaders = new Headers(init.headers);
    const authorization = requestHeaders.get('authorization') ?? '';
    expect(requestHeaders.get('tenant-id')).toBe(gateway.tenantId);
    if (url.pathname.endsWith('/system/oauth2/token')) {
      expect(authorization).toBe('Basic ' + Buffer.from(gateway.clientId + ':' + gateway.clientSecret).toString('base64'));
      const form = new URLSearchParams(String(init.body));
      const username = form.get('username') ?? '';
      const password = form.get('password');
      if (accounts[username] !== password) return json({ code: 400, msg: JSON.stringify({ ...gateway, password }) });
      const token = 'fixture-token-' + (tokens.size + 1);
      tokens.set('Bearer ' + token, username);
      return json({ code: 0, data: { access_token: token, expires_in: 3600 } });
    }
    const username = tokens.get(authorization);
    expect(username).toBeDefined();
    if (url.pathname.endsWith('/system/auth/get-permission-info')) return json({ code: 0, data: { nickname: username + '-nickname', permissions: { draftCreate: true, poolQuery: true, crawlerQuery: true } } });
    if (url.pathname.endsWith('/erp/pool-product/page')) {
      poolTokens.push(authorization);
      return json({ code: 0, data: { list: [{ id: 'fixture-product', productName: username }], total: 1 } });
    }
    if (url.pathname.endsWith('/erp/supplier-infos/sample-list')) return json({ code: 0, data: [{ name: 'fixture supplier', credentials: { ...gateway, PASSWORD: testPassword, note: apiBase } }] });
    return json({ code: 0, data: { list: [], total: 0 } });
  }));
  return poolTokens;
}

const getBinding = (requestHeaders = ownerHeaders) => app.inject({ url: accountUrl, headers: requestHeaders });
const putBinding = (payload: Record<string, unknown>, requestHeaders = ownerHeaders) => app.inject({ method: 'PUT', url: accountUrl, headers: requestHeaders, payload });
const searchPool = (requestHeaders = ownerHeaders) => app.inject({ method: 'POST', url: poolUrl, headers: requestHeaders, payload: {} });

test('allows a gateway with no public account and honors the administrator switch', async () => {
  const saved = await app.inject({ method: 'PUT', url: '/api/hutuo-config', headers: adminHeaders, payload: { ...gateway, enabled: true } });
  expect(saved.statusCode).toBe(200);
  expect(saved.json()).toMatchObject({ gatewayConfigured: true, configured: false });
  expect((await app.inject({ url: '/api/hutuo-config', headers: ownerHeaders })).statusCode).toBe(403);
  for (const method of ['GET', 'PUT', 'DELETE'] as const) {
    expect((await app.inject({ method, url: accountUrl })).statusCode).toBe(401);
  }
  const binding = await getBinding();
  expect(binding.json()).toEqual({ gatewayConfigured: true, enabled: true, bound: false, usingSharedFallback: false, username: null, passwordSet: false, nickname: null, lastTestAt: null, lastTestStatus: null, lastTestMessage: null, updatedAt: null });
  expectPrivateResponse(binding.body);
  const health = await app.inject({ url: '/api/health', headers: ownerHeaders });
  expect(health.json()).toMatchObject({ hutuoConfigured: false, hutuoEnabled: true });
  expectPrivateResponse(health.body);
  const missing = await searchPool();
  expect(missing.statusCode).toBe(400);
  expect(missing.json().error).toBe('请先在「互拓账号」绑定您的互拓账号和密码');
  await saveHutuoConfig(configPath, { enabled: false });
  mockAccounts({ 'first-person': personalPassword });
  const bound = await putBinding({ username: 'first-person', password: personalPassword });
  expect(bound.statusCode).toBe(200);
  expect(bound.json().binding).toMatchObject({ bound: true, enabled: false });
  const disabled = await searchPool();
  expect(disabled.statusCode).toBe(400);
  expect(disabled.json().error).toBe('互拓 ERP 对接尚未启用');
  await saveHutuoConfig(configPath, { enabled: true });
  expect((await app.inject({ url: '/api/health', headers: ownerHeaders })).json().hutuoConfigured).toBe(true);
  expect((await app.inject({ url: '/api/health', headers: adminHeaders })).json().hutuoConfigured).toBe(false);
  expect((await searchPool()).json().list[0].productName).toBe('first-person');
});

test('isolates personal accounts, preserves the admin config, and restores fallback when unbound', async () => {
  await saveTestConfig({ ...gateway, username: 'fixture-shared' });
  const originalConfig = readFileSync(configPath, 'utf8');
  const other = createUser(db, { username: 'another-operator', displayName: 'Another operator', password: 'fixture-workbench-password' });
  const otherHeaders = headers(loginUser(db, other.username, 'fixture-workbench-password').token);
  const poolTokens = mockAccounts({ 'fixture-shared': testPassword, 'first-person': personalPassword, 'second-person': secondPassword });
  async function expectPoolUser(username: string, requestHeaders = ownerHeaders) {
    const response = await searchPool(requestHeaders);
    expect(response.statusCode).toBe(200);
    expect(response.json().list[0].productName).toBe(username);
    expectPrivateResponse(response.body);
    return poolTokens.at(-1);
  }
  const fallback = await getBinding();
  expect(fallback.json()).toMatchObject({ bound: false, usingSharedFallback: true, username: null });
  expect(fallback.body).not.toContain('fixture-shared');
  const sharedToken = await expectPoolUser('fixture-shared');
  expect(await expectPoolUser('fixture-shared', otherHeaders)).toBe(sharedToken);
  const [bound, otherBound] = await Promise.all([
    putBinding({ username: ' first-person ', password: personalPassword }),
    putBinding({ username: 'second-person', password: secondPassword }, otherHeaders),
  ]);
  expect(bound.statusCode).toBe(200);
  expect(otherBound.statusCode).toBe(200);
  expect(bound.json()).toMatchObject({ binding: { bound: true, usingSharedFallback: false, username: 'first-person', lastTestStatus: 'ok', nickname: 'first-person-nickname' }, testResult: { ok: true, permissions: { draftCreate: true, poolQuery: true, crawlerQuery: true } } });
  expectPrivateResponse(bound.body);
  const encrypted = () => db.prepare('SELECT password_enc FROM user_hutuo_bindings WHERE user_id=?').get(ownerId)?.password_enc;
  const originalCiphertext = encrypted();
  expect(originalCiphertext).toMatch(/^v1:[a-f0-9]{24}:[a-f0-9]{32}:[a-f0-9]+$/);
  expect(originalCiphertext).not.toContain(personalPassword);
  expect(existsSync(path.join(root, '.hutuo-binding.key'))).toBe(true);
  const firstToken = await expectPoolUser('first-person');
  const otherToken = await expectPoolUser('second-person', otherHeaders);
  expect(new Set([sharedToken, firstToken, otherToken]).size).toBe(3);
  const suppliers = await app.inject({ url: '/api/hutuo/suppliers?name=fixture', headers: ownerHeaders });
  expect(suppliers.statusCode).toBe(200);
  expectPrivateResponse(suppliers.body);
  expect((await putBinding({ username: 'first-person', userId: other.id })).statusCode).toBe(400);
  expect((await putBinding({ username: 'second-person' })).statusCode).toBe(400);
  const rejected = await putBinding({ username: 'first-person', password: 'fixture-wrong-password' });
  expect(rejected.statusCode).toBe(400);
  expectPrivateResponse(rejected.body, 'fixture-wrong-password');
  expect(encrypted()).toBe(originalCiphertext);
  expect(await expectPoolUser('first-person')).toBe(firstToken);
  expect((await putBinding({ username: 'first-person' })).statusCode).toBe(200);
  const unbound = await app.inject({ method: 'DELETE', url: accountUrl, headers: ownerHeaders });
  expect(unbound.json().binding).toMatchObject({ bound: false, username: null, usingSharedFallback: true });
  expect(await expectPoolUser('fixture-shared')).toBe(sharedToken);
  expect(await expectPoolUser('second-person', otherHeaders)).toBe(otherToken);
  expect(readFileSync(configPath, 'utf8')).toBe(originalConfig);
});


test('isolates identical personal credentials and fails closed if a binding cannot be decrypted', async () => {
  vi.stubEnv('HUTUO_BINDING_SECRET', 'test-environment-key');
  await saveTestConfig({ ...gateway, username: 'fixture-shared' });
  const poolTokens = mockAccounts({ 'fixture-shared': testPassword, 'first-person': personalPassword });
  const payload = { username: 'first-person', password: personalPassword, testFirst: false };
  const bound = await putBinding(payload);
  expect(bound.statusCode).toBe(200);
  expect(bound.json()).toMatchObject({ binding: { bound: true, lastTestStatus: null }, testResult: null });
  expect((await putBinding(payload, adminHeaders)).statusCode).toBe(200);
  expect(existsSync(path.join(root, '.hutuo-binding.key'))).toBe(false);
  expect(poolTokens).toHaveLength(0);
  const [ownerPool, adminPool] = await Promise.all([searchPool(), searchPool(adminHeaders)]);
  expect(ownerPool.statusCode).toBe(200);
  expect(adminPool.statusCode).toBe(200);
  expect(new Set(poolTokens).size).toBe(2);

  db.prepare('UPDATE user_hutuo_bindings SET password_enc=? WHERE user_id=?').run('v1:invalid', ownerId);
  expect((await getBinding()).json()).toMatchObject({ bound: true, usingSharedFallback: false });
  expect((await searchPool()).statusCode).toBe(400);
  expect(poolTokens).toHaveLength(2);
  expect((await app.inject({ url: '/api/health', headers: ownerHeaders })).json().hutuoConfigured).toBe(false);
  expect((await app.inject({ url: '/api/health', headers: adminHeaders })).json().hutuoConfigured).toBe(true);
  expect((await putBinding(payload)).statusCode).toBe(200);
  expect((await searchPool()).statusCode).toBe(200);
  vi.stubGlobal('fetch', vi.fn(async () => json({ code: 401, msg: 'expired' }, 401)));
  const upstreamExpired = await searchPool();
  expect(upstreamExpired.statusCode).toBe(400);
  expect(upstreamExpired.json().error).toContain('重新绑定');
  expect((await app.inject({ url: '/api/auth/me', headers: ownerHeaders })).statusCode).toBe(200);
});

test('lets the administrator remove the public fallback and retain the gateway', async () => {
  await saveTestConfig(gateway);
  const response = await app.inject({ method: 'PUT', url: '/api/hutuo-config', headers: adminHeaders, payload: { username: '', password: '' } });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ configured: false, gatewayConfigured: true, username: null, passwordSet: false });
  expect((await getBinding()).json()).toMatchObject({ bound: false, usingSharedFallback: false, gatewayConfigured: true });
});
