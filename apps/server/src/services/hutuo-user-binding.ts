import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { HutuoUserBindingPublic } from '@menswear/shared';
import type { DB } from '../db/sqlite.js';
import { testHutuoConnectionWithConfig, type HutuoTarget } from './hutuo-client.js';
import { hasHutuoGateway, resolveHutuoRuntimeConfig } from './hutuo-config.js';

export { hasHutuoGateway } from './hutuo-config.js';

interface BindingRow {
  username: string;
  password_enc: string;
  nickname: string | null;
  last_test_at: string | null;
  last_test_status: 'ok' | 'error' | null;
  last_test_message: string | null;
  updated_at: string;
}

function getBinding(db: DB, userId: string) {
  return db.prepare('SELECT * FROM user_hutuo_bindings WHERE user_id = ?').get(userId) as BindingRow | undefined;
}

async function bindingKey(configPath: string, create = false) {
  const secret = process.env.HUTUO_BINDING_SECRET;
  if (secret) return createHash('sha256').update(secret).digest();

  const keyPath = path.join(path.dirname(configPath), '.hutuo-binding.key');
  async function readKey() {
    const key = await readFile(keyPath);
    if (key.length !== 32) throw new Error('Invalid Hutuo binding key');
    return key;
  }
  try { return await readKey(); }
  catch (error) {
    if (!create || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  await mkdir(path.dirname(keyPath), { recursive: true });
  const temp = keyPath + '.' + randomUUID() + '.tmp';
  const key = randomBytes(32);
  try {
    await writeFile(temp, key, { flag: 'wx', mode: 0o600 });
    // A hard link publishes only a complete key and cannot overwrite a concurrent winner.
    await link(temp, keyPath);
    return key;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    return readKey();
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

const bindingIdentity = (userId: string, username: string) => Buffer.from(JSON.stringify([userId, username]));

async function encryptPassword(configPath: string, userId: string, username: string, password: string) {
  const key = await bindingKey(configPath, true);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(bindingIdentity(userId, username));
  const encrypted = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join(':');
}

async function decryptPassword(configPath: string, userId: string, row: BindingRow) {
  const parts = /^v1:([a-f0-9]{24}):([a-f0-9]{32}):((?:[a-f0-9]{2})+)$/.exec(row.password_enc);
  if (!parts) return null;
  try {
    const key = await bindingKey(configPath);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(parts[1]!, 'hex'));
    decipher.setAAD(bindingIdentity(userId, row.username));
    decipher.setAuthTag(Buffer.from(parts[2]!, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3]!, 'hex')), decipher.final()]).toString('utf8');
  } catch { return null; }
}

export async function getUserHutuoBindingPublic(db: DB, userId: string, configPath: string): Promise<HutuoUserBindingPublic> {
  const sys = await resolveHutuoRuntimeConfig(configPath);
  const row = getBinding(db, userId);
  const bound = Boolean(row), gatewayConfigured = hasHutuoGateway(sys);
  return {
    gatewayConfigured, enabled: sys.enabled, bound,
    usingSharedFallback: !bound && Boolean(sys.username && sys.password && gatewayConfigured),
    username: row?.username ?? null, passwordSet: bound,
    nickname: row?.nickname ?? null, lastTestAt: row?.last_test_at ?? null,
    lastTestStatus: row?.last_test_status ?? null, lastTestMessage: row?.last_test_message ?? null,
    updatedAt: row?.updated_at ?? null,
  };
}

export async function resolveEffectiveHutuoRuntimeConfig(db: DB, userId: string, configPath: string) {
  const sys = await resolveHutuoRuntimeConfig(configPath);
  const row = getBinding(db, userId);
  if (!row) return { ...sys, accountScope: 'shared' as const };
  const password = await decryptPassword(configPath, userId, row);
  return {
    ...sys, accountScope: 'user' as const, accountUserId: userId, sharedPasswordForRedaction: sys.password, username: row.username,
    password, configured: Boolean(password && hasHutuoGateway(sys)),
  };
}

export async function resolveEffectiveHutuoTarget(db: DB, userId: string, configPath: string): Promise<Exclude<HutuoTarget, string>> {
  const runtimeConfig = await resolveEffectiveHutuoRuntimeConfig(db, userId, configPath);
  if (!runtimeConfig.enabled) throw new HutuoBindingError('互拓 ERP 对接尚未启用');
  if (!runtimeConfig.configured) throw new HutuoBindingError('请先在「互拓账号」绑定您的互拓账号和密码');
  return { configPath, runtimeConfig };
}

export class HutuoBindingError extends Error {
  constructor(message: string, readonly statusCode = 400) { super(message); }
}

export async function saveUserHutuoBinding(db: DB, userId: string, configPath: string,
  input: { username: string; password?: string | null; testFirst?: boolean }) {
  const sys = await resolveHutuoRuntimeConfig(configPath);
  if (!hasHutuoGateway(sys)) throw new HutuoBindingError('管理员尚未配置互拓系统网关，请联系管理员');
  const username = input.username.trim();
  if (!username) throw new HutuoBindingError('请输入互拓登录账号');
  const existing = getBinding(db, userId);
  const suppliedPassword = input.password?.trim() ? input.password : null;
  const password = suppliedPassword ?? (existing?.username === username ? await decryptPassword(configPath, userId, existing) : null);
  if (!password) throw new HutuoBindingError('请输入互拓登录密码');

  const testResult = input.testFirst !== false
    ? await testHutuoConnectionWithConfig({ ...sys, accountUserId: userId, sharedPasswordForRedaction: sys.password, username, password, configured: true }, configPath)
    : null;
  if (testResult && !testResult.ok) {
    throw new HutuoBindingError(testResult.message, testResult.status !== null && testResult.status < 500 ? 400 : 502);
  }
  const encrypted = !suppliedPassword && existing ? existing.password_enc :
    await encryptPassword(configPath, userId, username, password);
  if (!suppliedPassword && getBinding(db, userId)?.password_enc !== encrypted) {
    throw new HutuoBindingError('绑定已变更，请重新输入互拓登录密码', 409);
  }
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO user_hutuo_bindings (user_id, username, password_enc, nickname, last_test_at, last_test_status, last_test_message, created_at, updated_at) ' +
    'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET ' +
    'username=excluded.username, password_enc=excluded.password_enc, nickname=excluded.nickname, last_test_at=excluded.last_test_at, ' +
    'last_test_status=excluded.last_test_status, last_test_message=excluded.last_test_message, updated_at=excluded.updated_at'
  ).run(userId, username, encrypted, testResult?.nickname ?? null, testResult ? now : null, testResult ? 'ok' : null, testResult?.message ?? null, now, now);
  return { binding: await getUserHutuoBindingPublic(db, userId, configPath), testResult };
}

export async function deleteUserHutuoBinding(db: DB, userId: string, configPath: string) {
  db.prepare('DELETE FROM user_hutuo_bindings WHERE user_id = ?').run(userId);
  return { binding: await getUserHutuoBindingPublic(db, userId, configPath) };
}
