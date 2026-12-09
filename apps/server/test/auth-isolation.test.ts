import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { SelectionRepo } from '../src/repositories/selection-repo.js';
import { itemCreateSchema } from '@menswear/shared';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDatabase, type DB } from '../src/db/sqlite.js';
import { buildApp } from '../src/app.js';

let root: string;
let db: DB;
let app: ReturnType<typeof buildApp>;
const product = { platform: 'taobao', productUrl: 'https://item.taobao.com/item.htm?id=987654321', title: '商务男装外套', shopName: '测试店铺', category: '外套', supplyPriceYuan: 32, sevenDaySales: 20, thirtyDaySales: 100, totalSales: 500, reviewCount: 30, reviewFreshness: 'RECENT' };
const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function login(username: string, password: string) {
  const response = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } });
  expect(response.statusCode).toBe(200);
  return { token: response.json().token as string, cookie: response.headers['set-cookie'] as string };
}

async function createOperator(token: string, username: string, displayName: string) {
  const response = await app.inject({ method: 'POST', url: '/api/users', headers: auth(token), payload: { username, displayName, password: 'secret123', role: 'OPERATOR' } });
  expect(response.statusCode).toBe(201);
  return response.json().user as { id: string; displayName: string };
}

beforeEach(async () => {
  vi.stubEnv('ADMIN_USERNAME','');
  vi.stubEnv('ADMIN_PASSWORD','');
  root = mkdtempSync(path.join(tmpdir(), 'menswear-auth-'));
  mkdirSync(path.join(root, 'images'));
  db = openDatabase(path.join(root, 'db.sqlite'));
  app = buildApp({ db, imageDir: path.join(root, 'images'), aiConfigPath: path.join(root, 'ai.json'), requireAuth: true });
  await app.ready();
});
afterEach(async () => { vi.unstubAllEnvs(); await app.close(); rmSync(root, { recursive: true, force: true }); });

test('requires login and issues a session without exposing credential hashes', async () => {
  for (const url of ['/api/items', '/api/sourcing-jobs', '/api/auth/me']) expect((await app.inject(url)).statusCode).toBe(401);
  expect((await app.inject('/api/health')).statusCode).toBe(200);
  const session = await login('admin', 'admin123');
  expect(session.token).toMatch(/^[a-f0-9]{64}$/);
  expect(session.cookie).toContain('mw_session=');
  expect(session.cookie).toContain('HttpOnly');
  expect(session.cookie).toContain('Max-Age=2592000');
  const me = await app.inject({ url: '/api/auth/me', headers: { cookie: session.cookie } });
  expect(me.json().user).toMatchObject({ id: 'admin-default', username: 'admin', role: 'ADMIN' });
  expect(me.body).not.toContain('passwordHash');
  expect(me.body).not.toContain('password_hash');
  const stored=db.prepare("SELECT token_hash FROM user_sessions WHERE user_id='admin-default'").get() as {token_hash:string};
  expect(stored.token_hash).toBe(createHash('sha256').update(session.token).digest('hex'));
  const credentials=db.prepare("SELECT password_hash FROM users WHERE id='admin-default'").get()!;
  expect(credentials.password_hash).toMatch(/^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  const expires=db.prepare('SELECT created_at,expires_at FROM user_sessions WHERE token_hash=?').get(stored.token_hash)!;
  expect(Date.parse(String(expires.expires_at))-Date.parse(String(expires.created_at))).toBe(30*86400000);
  db.prepare('UPDATE user_sessions SET expires_at=? WHERE token_hash=?').run('2000-01-01T00:00:00.000Z',stored.token_hash);
  expect((await app.inject({url:'/api/auth/me',headers:auth(session.token)})).statusCode).toBe(401);
  const admin=await login('admin','admin123');
  const created=await app.inject({method:'POST',url:'/api/users',headers:auth(admin.token),payload:{username:'operator_x',displayName:'运营X',password:'secret123'}});
  expect(created.statusCode).toBe(201);
  expect(created.body).not.toContain('password_hash');
  expect(created.body).not.toContain('passwordHash');
  expect((await app.inject({method:'POST',url:'/api/users',headers:auth(admin.token),payload:{username:'operator_x',displayName:'重名',password:'secret123'}})).statusCode).toBe(409);
});

test('protects the final enabled admin and invalidates a disabled operator session', async () => {
  const admin = await login('admin', 'admin123');
  for (const patch of [{ role: 'OPERATOR' }, { disabled: true }]) {
    const response = await app.inject({ method: 'PATCH', url: '/api/users/admin-default', headers: auth(admin.token), payload: patch });
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe('必须保留至少一个可用管理员账号');
  }
  const account = await createOperator(admin.token, 'operator_a', '运营A');
  const operator = await login('operator_a', 'secret123');
  expect((await app.inject({ method: 'PATCH', url: '/api/users/' + account.id, headers: auth(admin.token), payload: { disabled: true } })).statusCode).toBe(200);
  expect((await app.inject({ url: '/api/items', headers: auth(operator.token) })).statusCode).toBe(401);
  const blocked = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'operator_a', password: 'secret123' } });
  expect(blocked.statusCode).toBe(401);
  expect(blocked.json().error).toBe('账号已被停用，请联系管理员');
});

test('changes passwords, expires the old session, and supports logout', async () => {
  const admin=await login('admin','admin123');
  const user=await createOperator(admin.token,'operator_pw','运营密码');
  const first=await login('operator_pw','secret123');
  const change=await app.inject({method:'POST',url:'/api/auth/change-password',headers:auth(first.token),payload:{oldPassword:'secret123',newPassword:'replacement123'}});
  expect(change.statusCode).toBe(200);
  expect((await app.inject({url:'/api/auth/me',headers:auth(first.token)})).statusCode).toBe(401);
  const wrong=await app.inject({method:'POST',url:'/api/auth/login',payload:{username:'operator_pw',password:'secret123'}});
  expect(wrong.statusCode).toBe(401);
  const second=await login('operator_pw','replacement123');
  expect((await app.inject({url:'/api/auth/me',headers:auth(second.token)})).statusCode).toBe(200);
  expect((await app.inject({method:'POST',url:'/api/auth/logout',headers:auth(second.token)})).statusCode).toBe(200);
  expect((await app.inject({url:'/api/auth/me',headers:auth(second.token)})).statusCode).toBe(401);
  const third=await login('operator_pw','replacement123');
  expect((await app.inject({method:'PATCH',url:'/api/users/'+user.id,headers:auth(admin.token),payload:{resetPassword:'resetpass123'}})).statusCode).toBe(200);
  expect((await app.inject({url:'/api/auth/me',headers:auth(third.token)})).statusCode).toBe(401);
  await login('operator_pw','resetpass123');
});

test('isolates same-product imports and only reports a teammate approved conflict', async () => {
  const admin = await login('admin', 'admin123');
  const operatorA = await createOperator(admin.token, 'operator_a', '运营A');
  const operatorB = await createOperator(admin.token, 'operator_b', '运营B');
  const a = await login('operator_a', 'secret123'), b = await login('operator_b', 'secret123');
  const importFor = (token: string) => app.inject({ method: 'POST', url: '/api/items/import', headers: auth(token), payload: { format: 'json', items: [product] } });
  const importedA = await importFor(a.token), importedB = await importFor(b.token);
  expect(importedA.statusCode).toBe(200);
  expect(importedB.statusCode).toBe(200);
  const itemAId = importedA.json().itemIds[0] as string, itemBId = importedB.json().itemIds[0] as string;
  expect(itemAId).not.toBe(itemBId);
  for (const token of [a.token, b.token]) {
    const list = await app.inject({ url: '/api/items', headers: auth(token) });
    expect(list.json().items).toHaveLength(1);
    expect(list.json().summaryCounts.total).toBe(1);
  }
  expect((await app.inject({ url: '/api/items', headers: auth(a.token) })).json().items[0].ownerUserId).toBe(operatorA.id);
  expect((await app.inject({ url: `/api/items?ownerUserId=${operatorA.id}`, headers: auth(b.token) })).json().items[0].ownerUserId).toBe(operatorB.id);

  const denied = [
    app.inject({ url: `/api/items/${itemAId}`, headers: auth(b.token) }),
    app.inject({ method: 'PATCH', url: `/api/items/${itemAId}`, headers: auth(b.token), payload: { notes: '越权' } }),
    app.inject({ method: 'DELETE', url: `/api/items/${itemAId}`, headers: auth(b.token) }),
    app.inject({ method: 'POST', url: `/api/items/${itemAId}/evaluate`, headers: auth(b.token), payload: { depth: 'FLASH' } }),
    app.inject({ method: 'POST', url: `/api/items/${itemAId}/decision`, headers: auth(b.token), payload: { action: 'APPROVED', reasonTags: [] } }),
    app.inject({ method: 'POST', url: `/api/items/${itemAId}/sources`, headers: auth(b.token), payload: { platform: '1688', url: 'https://detail.1688.com/offer/10.html' } }),
    app.inject({ method: 'DELETE', url: `/api/items/${itemAId}/sources/unknown`, headers: auth(b.token) }),
  ];
  for (const response of await Promise.all(denied)) expect(response.statusCode).toBe(403);
  expect((await app.inject({method:'POST',url:'/api/items/batch/decision',headers:auth(b.token),payload:{itemIds:[itemBId,itemAId],action:'APPROVED',reasonTags:[]}})).statusCode).toBe(403);
  expect((await app.inject({method:'POST',url:'/api/items/batch/evaluate',headers:auth(b.token),payload:{itemIds:[itemAId],depth:'FLASH'}})).statusCode).toBe(403);
  expect((await app.inject({url:'/api/items',headers:auth(b.token)})).json().summaryCounts.APPROVED).toBe(0);
  const decision = await app.inject({ method: 'POST', url: `/api/items/${itemAId}/decision`, headers: auth(a.token), payload: { action: 'APPROVED', reasonTags: [], note: '符合团队定位' } });
  expect(decision.statusCode).toBe(200);
  expect(db.prepare('SELECT operator_name,owner_user_id FROM operator_decisions WHERE item_id=?').get(itemAId)).toMatchObject({ operator_name: '运营A', owner_user_id: operatorA.id });
  const operatorBList=await app.inject({url:'/api/items',headers:auth(b.token)});
  expect(operatorBList.json().items[0].teamApprovedConflict).toEqual({count:1,operators:[]});
  expect(operatorBList.body).not.toContain('运营A');
  expect(operatorBList.body).not.toContain(operatorA.id);
  const operatorBDetail=await app.inject({url:`/api/items/${itemBId}`,headers:auth(b.token)});
  expect(operatorBDetail.json().item.teamApprovedConflict).toEqual({count:1,operators:[]});
  expect(operatorBDetail.body).not.toContain('运营A');
  expect(operatorBDetail.body).not.toContain(operatorA.id);
  const memory=await app.inject({url:'/api/decisions/memory',headers:auth(b.token)});
  expect(memory.json()).toMatchObject({approvedCount:0,recentDecisions:[]});
  expect(memory.body).not.toContain(itemAId);
  expect(memory.body).not.toContain(operatorA.id);
  expect(memory.body).not.toContain('运营A');
  expect((await app.inject({url:`/api/decisions/memory?ownerUserId=${operatorA.id}`,headers:auth(admin.token)})).json().approvedCount).toBe(1);
  expect((await app.inject({url:`/api/decisions/memory?ownerUserId=${operatorB.id}`,headers:auth(admin.token)})).json().approvedCount).toBe(0);
  expect((await app.inject({url:`/api/items/${itemBId}`,headers:auth(admin.token)})).json().item.teamApprovedConflict).toEqual({count:1,operators:['运营A']});
  const all = await app.inject({ url: '/api/items', headers: auth(admin.token) });
  expect(all.json().summaryCounts.total).toBe(2);
  expect((await app.inject({ url: `/api/items?ownerUserId=${operatorA.id}`, headers: auth(admin.token) })).json().items).toHaveLength(1);
  expect((await app.inject({url:`/api/items/export?ownerUserId=${operatorA.id}&format=json`,headers:auth(admin.token)})).json()).toHaveLength(1);
  expect((await app.inject({url:'/api/items/export?format=json',headers:auth(b.token)})).json()).toHaveLength(1);
  const users=await app.inject({url:'/api/users',headers:auth(admin.token)});
  expect(users.json().users).toEqual(expect.arrayContaining([
    expect.objectContaining({id:operatorA.id,itemCount:1}),expect.objectContaining({id:operatorB.id,itemCount:1}),
  ]));
});

test('scopes sourcing jobs and ingested items to their creator', async () => {
  const admin = await login('admin', 'admin123');
  const operatorA = await createOperator(admin.token, 'operator_a', '运营A');
  await createOperator(admin.token, 'operator_b', '运营B');
  const a = await login('operator_a', 'secret123'), b = await login('operator_b', 'secret123');
  const created = await app.inject({ method: 'POST', url: '/api/sourcing-jobs', headers: auth(a.token), payload: { brief: '秋冬男装夹克', customKeywords: ['秋冬男装夹克'] } });
  expect(created.statusCode).toBe(201);
  const jobId = created.json().job.id as string;
  expect(created.json().job.ownerUserId).toBe(operatorA.id);
  expect((await app.inject({url:'/api/sourcing-jobs/pending',headers:auth(b.token)})).json().job).toBeNull();
  expect((await app.inject({url:'/api/sourcing-jobs/pending',headers:auth(a.token)})).json().job.id).toBe(jobId);
  expect((await app.inject({url:'/api/sourcing-jobs?ownerUserId='+operatorA.id,headers:auth(admin.token)})).json().jobs).toHaveLength(1);
  expect((await app.inject({ url: '/api/sourcing-jobs', headers: auth(b.token) })).json().jobs).toHaveLength(0);
  expect((await app.inject({ url: `/api/sourcing-jobs/${jobId}`, headers: auth(b.token) })).statusCode).toBe(403);
  expect((await app.inject({ method: 'POST', url: `/api/sourcing-jobs/${jobId}/claim`, headers: auth(b.token), payload: {} })).statusCode).toBe(403);
  expect((await app.inject({ method: 'POST', url: `/api/sourcing-jobs/${jobId}/claim`, headers: auth(a.token), payload: {} })).statusCode).toBe(200);
  const batch = await app.inject({ method: 'POST', url: `/api/sourcing-jobs/${jobId}/batch`, headers: auth(a.token), payload: { items: [{ ...product, productUrl: 'https://item.taobao.com/item.htm?id=123123123' }] } });
  expect(batch.statusCode).toBe(200);
  expect(db.prepare('SELECT owner_user_id FROM selection_items WHERE id=?').get(batch.json().itemIds[0])).toMatchObject({ owner_user_id: operatorA.id });
});

test('shares shops and rules reads but locks system configuration and user management', async () => {
  const admin = await login('admin', 'admin123');
  await createOperator(admin.token, 'operator_a', '运营A');
  const operator = await login('operator_a', 'secret123');
  const denied = await Promise.all([
    app.inject({ method: 'PUT', url: '/api/rules', headers: auth(operator.token), payload: {} }),
    app.inject({ url: '/api/ai-config', headers: auth(operator.token) }),
    app.inject({ url: '/api/dify-config', headers: auth(operator.token) }),
    app.inject({ url: '/api/users', headers: auth(operator.token) }),
  ]);
  for (const response of denied) expect(response.statusCode).toBe(403);
  expect((await app.inject({ url: '/api/rules', headers: auth(operator.token) })).statusCode).toBe(200);
  expect((await app.inject({ url: '/api/shops', headers: auth(operator.token) })).statusCode).toBe(200);
  const shop = await app.inject({ method: 'POST', url: '/api/shops', headers: auth(operator.token), payload: { platform: 'taobao', shopName: '共享店铺', shopUrl: 'https://shop.taobao.com', styleTags: [], enabled: true, notes: '' } });
  expect(shop.statusCode).toBe(201);
  expect((await app.inject({ url: '/api/decisions/memory', headers: auth(operator.token) })).statusCode).toBe(200);
});

test('migrates legacy rows, swaps the unique index, and preserves ownership on reopen', () => {
  const file=path.join(root,'legacy.sqlite');
  const legacy=new DatabaseSync(file);
  try {
    legacy.exec(`
      CREATE TABLE selection_items(id TEXT PRIMARY KEY, canonical_id TEXT UNIQUE NOT NULL, platform TEXT NOT NULL, platform_item_id TEXT,
        product_url TEXT NOT NULL, title TEXT NOT NULL, shop_name TEXT, shop_url TEXT, category TEXT, source_price_yuan REAL,
        supply_price_yuan REAL, supply_url_1688 TEXT, pdd_competitor_price_yuan REAL, target_pdd_price_yuan REAL, image_url TEXT,
        cached_image_filename TEXT, seven_day_sales INTEGER, thirty_day_sales INTEGER, total_sales INTEGER, review_count INTEGER,
        review_freshness TEXT, review_snippets_json TEXT, pricing_json TEXT, l1_result_json TEXT, overall_score INTEGER,
        recommendation_tier TEXT, notes TEXT, updated_at TEXT, discovered_at TEXT, created_at TEXT, status TEXT DEFAULT 'NEW');
      CREATE UNIQUE INDEX idx_items_platform_item ON selection_items(platform,platform_item_id) WHERE platform_item_id IS NOT NULL AND platform_item_id!='';
      CREATE TABLE sourcing_jobs(id TEXT PRIMARY KEY, status TEXT, created_at TEXT);
      CREATE TABLE operator_decisions(id TEXT PRIMARY KEY, item_id TEXT, action TEXT, reason_tags_json TEXT, note TEXT, created_at TEXT);
      INSERT INTO selection_items(id,canonical_id,platform,platform_item_id,product_url,title)
        VALUES('old-item','old-canonical','taobao','987654321','https://item.taobao.com/item.htm?id=987654321','旧商品');
      INSERT INTO sourcing_jobs VALUES('old-job','QUEUED','2026-01-01');
      INSERT INTO operator_decisions VALUES('old-decision','old-item','APPROVED','[]','','2026-01-01');
    `);
  } finally {legacy.close()}
  const migrated=openDatabase(file);
  let operatorId:string;
  try {
    for(const table of ['selection_items','sourcing_jobs','operator_decisions']){
      expect(migrated.prepare('SELECT owner_user_id FROM '+table).get()).toMatchObject({owner_user_id:'admin-default'});
    }
    expect(migrated.prepare("SELECT id,role FROM users").all()).toEqual([{id:'admin-default',role:'ADMIN'}]);
    const indexes=migrated.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map(row=>row.name);
    expect(indexes).not.toContain('idx_items_platform_item');
    expect(indexes).toEqual(expect.arrayContaining(['idx_items_owner_platform_item','idx_items_owner_status','idx_items_platform_item_status','idx_sourcing_jobs_owner_created']));
    const at=new Date().toISOString();
    operatorId='legacy-test-operator';
    migrated.prepare('INSERT INTO users(id,username,display_name,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?)')
      .run(operatorId,'legacy_operator','测试运营','not-used',at,at);
    const repo=new SelectionRepo(migrated), input=itemCreateSchema.parse(product);
    const created=repo.create(input,null,operatorId);
    expect(created.item).toMatchObject({ownerUserId:operatorId,platformItemId:'987654321'});
    expect(created.updated).toBe(false);
    expect(repo.create(input,null,operatorId)).toMatchObject({updated:true,item:{id:created.item!.id}});
    expect(repo.all()).toHaveLength(2);
  } finally {migrated.close()}
  const reopened=openDatabase(file);
  try {
    expect(reopened.prepare("SELECT id FROM users WHERE id='admin-default'").all()).toHaveLength(1);
    expect(new SelectionRepo(reopened).all(operatorId)).toHaveLength(1);
  } finally {reopened.close()}
});
