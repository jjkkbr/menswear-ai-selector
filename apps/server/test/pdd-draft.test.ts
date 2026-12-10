import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { itemCreateSchema, type PddDraftAssetMeta, type PddDraftRecord } from '@menswear/shared';
import { buildApp } from '../src/app.js';
import { openDatabase, type DB } from '../src/db/sqlite.js';
import { SelectionRepo } from '../src/repositories/selection-repo.js';
import { createUser, loginUser } from '../src/services/auth-service.js';
import { cleanupExpiredDraftAssets } from '../src/services/pdd-draft-service.js';

let root: string;
let assetRoot: string;
let db: DB;
let app: ReturnType<typeof buildApp>;
let itemId: string;
let owner: { id: string; headers: { authorization: string } };

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lWQAAAAASUVORK5CYII=', 'base64');
const image = { role: 'sku', label: '灰色.png', filename: '灰色.png', mimeType: 'image/png', base64: 'data:image/png;base64,' + png.toString('base64') };

function operator(username: string) {
  const password = randomUUID();
  const account = createUser(db, { username, displayName: username, password });
  return { id: account.id, headers: { authorization: 'Bearer ' + loginUser(db, username, password).token } };
}

beforeEach(() => {
  vi.stubEnv('ADMIN_USERNAME', '');
  vi.stubEnv('ADMIN_PASSWORD', '');
  vi.stubEnv('DEEPSEEK_API_KEY', '');
  vi.stubEnv('DEEPSEEK_API_KEY_FILE', '');
  root = mkdtempSync(path.join(tmpdir(), 'menswear-pdd-draft-'));
  assetRoot = path.join(root, 'assets');
  db = openDatabase(path.join(root, 'test.sqlite'));
  app = buildApp({ db, draftAssetsDir: assetRoot, imageDir: path.join(root, 'images'), aiConfigPath: path.join(root, 'missing-config.json') });
  owner = operator('operator_a');
  const { item } = new SelectionRepo(db).create(itemCreateSchema.parse({
    platform: 'taobao', productUrl: 'https://item.taobao.com/item.htm?id=3456789',
    title: 'NIKE 高仿 加绒翻领冬款男装' + '百搭'.repeat(30),
    category: '男装卫衣', imageUrl: 'https://example.test/shirt.png',
  }), 'cached.png', owner.id);
  itemId = item!.id;
});

afterEach(async () => {
  await app.close();
  const tempRoot = path.resolve(tmpdir());
  if (path.dirname(root) === tempRoot && path.basename(root).startsWith('menswear-pdd-draft-')) {
    rmSync(root, { recursive: true, force: true });
  }
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function createDraft(overrides: Record<string, unknown> = {}) {
  const response = await app.inject({ method: 'POST', url: '/api/pdd-drafts', headers: owner.headers,
    payload: { itemId, title: '男装长袖卫衣', groupPriceYuan: 19.9, ...overrides } });
  expect(response.statusCode, response.payload).toBe(201);
  return response.json<PddDraftRecord & { safetyNotice: string }>();
}

const detail = (id: string) => app.inject({ url: '/api/pdd-drafts/' + id, headers: owner.headers });
const complete = (id: string, payload: Record<string, unknown>) => app.inject({
  method: 'POST', url: '/api/pdd-drafts/' + id + '/complete', headers: owner.headers, payload,
});
const upload = (id: string, payload = image) => app.inject({ method: 'POST', url: '/api/pdd-drafts/' + id + '/assets', headers: owner.headers, payload });

test('creates a draft with derived prices, defaults, fallback image and an item status update', async () => {
  const draft = await createDraft();
  expect(draft).toMatchObject({
    ownerUserId: owner.id, status: 'IN_PROGRESS', groupPriceYuan: 19.9, singlePriceYuan: 29.85, stock: 500,
    colors: [{ name: '常规色' }], sizes: ['M', 'L', 'XL', '2XL', '3XL'], autoSaveDraft: true,
    fallbackImageUrl: '/api/images/cached.png', safetyNotice: '仅自动填表并保存草稿，绝不点击提交上架',
  });
  expect(draft.marketPriceYuan).toBeGreaterThan(draft.singlePriceYuan);
  const item = new SelectionRepo(db).get(itemId)!;
  expect(item.pddDraftStatus).toBe('IN_PROGRESS');
  expect(draft.productCode).toBe(item.canonicalId);
  const corrected = await createDraft({ groupPriceYuan: 0.05, singlePriceYuan: 0.1, marketPriceYuan: 0.09 });
  expect(corrected.marketPriceYuan).toBe(1.1);
});

test.each(['SAVED_DRAFT', 'CANCELLED'] as const)('removes temporary assets after %s', async status => {
  const draft = await createDraft({ colors: [{ name: '灰色' }] });
  const response = await upload(draft.id);
  expect(response.statusCode).toBe(201);
  const asset = response.json<PddDraftAssetMeta>();
  const directory = path.join(assetRoot, draft.id);
  expect(readFileSync(path.join(directory, asset.id + '.png'))).toEqual(png);
  expect((await detail(draft.id)).json<PddDraftRecord>()).toMatchObject({ colors: [{ name: '灰色', assetId: asset.id }], assets: [asset] });
  const url = '/api/pdd-drafts/' + draft.id + '/assets/' + asset.id;
  const download = await app.inject({ url, headers: owner.headers });
  expect(download.headers['content-type']).toBe('image/png');
  expect(download.rawPayload).toEqual(png);
  const pddDraftUrl = 'https://mms.pinduoduo.com/goods/draft';
  const completion = await complete(draft.id, { status, ...(status === 'SAVED_DRAFT' ? { pddDraftUrl } : {}) });
  expect(completion.statusCode).toBe(200);
  expect(completion.json<PddDraftRecord>().status).toBe(status);
  expect(existsSync(directory)).toBe(false);
  expect((await app.inject({ url, headers: owner.headers })).statusCode).toBe(404);
  expect((await upload(draft.id)).statusCode).toBe(409);
  const item = new SelectionRepo(db).get(itemId)!;
  expect(item.pddDraftStatus).toBe(status === 'SAVED_DRAFT' ? status : 'NONE');
  expect(item.pddDraftUrl).toBe(status === 'SAVED_DRAFT' ? pddDraftUrl : null);
  expect(Boolean(item.pddDraftSavedAt)).toBe(status === 'SAVED_DRAFT');
});

test('enforces login, draft ownership and item ownership across endpoints', async () => {
  const other = operator('operator_b');
  const draft = await createDraft();
  const asset = (await upload(draft.id)).json<PddDraftAssetMeta>();
  const draftUrl = '/api/pdd-drafts/' + draft.id;
  const requests = [
    { method: 'POST', url: '/api/pdd-drafts', payload: { itemId, title: '男装', groupPriceYuan: 10 } },
    { method: 'GET', url: draftUrl },
    { method: 'POST', url: draftUrl + '/assets', payload: image },
    { method: 'GET', url: draftUrl + '/assets/' + asset.id },
    { method: 'POST', url: draftUrl + '/complete', payload: { status: 'CANCELLED' } },
    { method: 'POST', url: '/api/items/' + itemId + '/pdd-draft-copy' },
  ] as const;
  for (const req of requests) {
    expect((await app.inject(req)).statusCode).toBe(401);
    expect((await app.inject({ ...req, headers: other.headers })).statusCode).toBe(403);
  }
  const adminToken = loginUser(db, 'admin', 'admin123').token;
  expect((await app.inject({ url: draftUrl, headers: { authorization: 'Bearer ' + adminToken } })).statusCode).toBe(200);
});

test('validates asset payloads, accepts a 12 MiB binary and validates completion URLs', async () => {
  const draft = await createDraft();
  for (const payload of [{ ...image, base64: 'invalid!==' }, { ...image, mimeType: 'image/svg+xml' },
    { ...image, base64: 'data:image/jpeg;base64,' + png.toString('base64') }]) {
    expect((await upload(draft.id, payload)).statusCode).toBe(400);
  }
  const base64 = Buffer.alloc(12 * 1024 * 1024).toString('base64');
  expect((await upload(draft.id, { ...image, base64 })).statusCode).toBe(201);
  expect((await upload(draft.id, { ...image, base64: base64 + 'AAAA' })).statusCode).toBe(400);
  expect((await complete(draft.id, { status: 'SAVED_DRAFT', pddDraftUrl: 'https://mms.pinduoduo.com.example.test/' })).statusCode).toBe(400);
  expect((await complete(draft.id, { status: 'FAILED', error: '表单异常' })).statusCode).toBe(200);
  expect(new SelectionRepo(db).get(itemId)!.pddDraftStatus).toBe('FAILED');
  expect(existsSync(path.join(assetRoot, draft.id))).toBe(true);
});

test('preserves a prior saved draft when a new draft is cancelled and ignores older status updates', async () => {
  const saved = await createDraft();
  await complete(saved.id, { status: 'SAVED_DRAFT', pddDraftUrl: 'https://mms.pinduoduo.com/draft' });
  const old = await createDraft();
  const latest = await createDraft();
  await complete(old.id, { status: 'FAILED' });
  expect(new SelectionRepo(db).get(itemId)!.pddDraftStatus).toBe('IN_PROGRESS');
  await complete(latest.id, { status: 'CANCELLED' });
  expect(new SelectionRepo(db).get(itemId)).toMatchObject({ pddDraftStatus: 'SAVED_DRAFT', pddDraftUrl: 'https://mms.pinduoduo.com/draft' });
});

test('returns a clean fallback title and eight attributes without DeepSeek credentials', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const result = await app.inject({ method: 'POST', url: '/api/items/' + itemId + '/pdd-draft-copy', headers: owner.headers });
  expect(result.statusCode).toBe(200);
  const copy = result.json<{ title: string; attributes: Record<string, string>; source: string }>();
  expect(copy.source).toBe('fallback');
  expect(copy.title).not.toMatch(/nike|高仿/i);
  expect(Array.from(copy.title).reduce((count, character) => count + (character.codePointAt(0)! < 128 ? 1 : 2), 0)).toBeLessThanOrEqual(60);
  expect(Object.keys(copy.attributes)).toHaveLength(8);
  expect(copy.attributes).toMatchObject({ 厚薄: '加绒', 是否加绒: '是', 领型: '翻领', 上市时节: '冬季' });
  expect(fetch).not.toHaveBeenCalled();
});

test('removes expired orphan directories and leaves unrelated names intact', async () => {
  const orphan = path.join(assetRoot, randomUUID());
  const unrelated = path.join(assetRoot, 'other-files');
  const recent = path.join(assetRoot, randomUUID());
  for (const dir of [orphan, unrelated, recent]) mkdirSync(dir, { recursive: true });
  const yesterday = new Date(Date.now() - 25 * 3600 * 1000);
  for (const dir of [orphan, unrelated]) utimesSync(dir, yesterday, yesterday);
  await cleanupExpiredDraftAssets(assetRoot);
  expect(existsSync(orphan)).toBe(false);
  expect(existsSync(unrelated)).toBe(true);
  expect(existsSync(recent)).toBe(true);
});

test('migrates existing tables without clearing rows and can be reopened', () => {
  const file = path.join(root, 'legacy.sqlite');
  const legacy = new DatabaseSync(file);
  legacy.exec(`CREATE TABLE selection_items(id TEXT PRIMARY KEY, platform TEXT, platform_item_id TEXT,
      status TEXT, overall_score INTEGER, discovered_at TEXT);
    CREATE TABLE pdd_drafts(id TEXT PRIMARY KEY, item_id TEXT, owner_user_id TEXT, created_at TEXT);
    INSERT INTO selection_items VALUES ('legacy-item','taobao','123','APPROVED',50,'2026-01-01');
    INSERT INTO pdd_drafts VALUES ('legacy-draft','legacy-item','admin-default','2026-01-01');`);
  legacy.close();
  for (let attempt = 0; attempt < 2; attempt++) {
    const migrated = openDatabase(file);
    try {
      expect(migrated.prepare('SELECT pdd_draft_status, pdd_draft_url, pdd_draft_saved_at FROM selection_items').get())
        .toMatchObject({ pdd_draft_status: 'NONE', pdd_draft_url: null, pdd_draft_saved_at: null });
      expect(migrated.prepare('SELECT product_code FROM pdd_drafts').get()).toMatchObject({ product_code: '' });
    } finally { migrated.close(); }
  }
});
