import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { DB } from '../db/sqlite.js';

export type UserRole = 'ADMIN' | 'OPERATOR';
export interface PublicUser { id:string; username:string; displayName:string; role:UserRole; disabled:boolean; createdAt:string; updatedAt:string; itemCount?:number }
type UserRow = { id:string; username:string; display_name:string; role:UserRole; disabled:number; created_at:string; updated_at:string; password_hash:string; item_count?:number };
const now = () => new Date().toISOString();
const toPublicUser = (row:UserRow):PublicUser => ({ id:row.id, username:row.username, displayName:row.display_name, role:row.role, disabled:Boolean(row.disabled), createdAt:row.created_at, updatedAt:row.updated_at, ...(row.item_count === undefined ? {} : { itemCount:Number(row.item_count) }) });
const fail = (statusCode:number,message:string) => Object.assign(new Error(message),{statusCode});

export function hashPassword(password:string) {
  const salt = randomBytes(16);
  return ['scrypt',salt.toString('hex'),scryptSync(password,salt,64).toString('hex')].join('$');
}

export function verifyPassword(password:string,stored:string) {
  const [algorithm,saltHex,hashHex,extra] = stored.split('$');
  if (algorithm !== 'scrypt' || extra !== undefined || !saltHex || !hashHex || !/^[\da-f]{32}$/i.test(saltHex) || !/^[\da-f]{128}$/i.test(hashHex)) return false;
  const expected = Buffer.from(hashHex,'hex');
  const actual = scryptSync(password,Buffer.from(saltHex,'hex'),expected.length);
  return actual.length === expected.length && timingSafeEqual(actual,expected);
}

export function ensureDefaultAdmin(db:DB):PublicUser {
  const row = db.prepare("SELECT * FROM users WHERE id='admin-default'").get() as UserRow|undefined;
  if (row) return toPublicUser(row);
  const activeAdmin=db.prepare("SELECT * FROM users WHERE role='ADMIN' AND disabled=0 ORDER BY created_at LIMIT 1").get() as UserRow|undefined;
  if (activeAdmin) return toPublicUser(activeAdmin);
  const at=now(), username=process.env.ADMIN_USERNAME?.trim() || 'admin', password=process.env.ADMIN_PASSWORD?.trim() || 'admin123';
  db.prepare('INSERT INTO users(id,username,display_name,role,password_hash,disabled,created_at,updated_at) VALUES(?,?,?,?,?,0,?,?)')
    .run('admin-default',username,'管理员','ADMIN',hashPassword(password),at,at);
  return toPublicUser(db.prepare("SELECT * FROM users WHERE id='admin-default'").get() as UserRow);
}

export function loginUser(db:DB,username:string,password:string) {
  const row=db.prepare('SELECT * FROM users WHERE username=?').get(username.trim()) as UserRow|undefined;
  if (!row || !verifyPassword(password,row.password_hash)) throw fail(401,'用户名或密码错误');
  if (row.disabled) throw fail(401,'账号已被停用，请联系管理员');
  const token=randomBytes(32).toString('hex'), at=now(), expires=new Date(Date.parse(at)+30*86400000).toISOString();
  db.prepare('INSERT INTO user_sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)')
    .run(createHash('sha256').update(token).digest('hex'),row.id,expires,at);
  return {token,user:toPublicUser(row)};
}

export function getSessionUser(db:DB,rawToken?:string|null):PublicUser|null {
  if (!rawToken || !/^[\da-f]{64}$/i.test(rawToken)) return null;
  const tokenHash=createHash('sha256').update(rawToken).digest('hex'), at=now();
  const row=db.prepare('SELECT u.* FROM user_sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.disabled=0')
    .get(tokenHash,at) as UserRow|undefined;
  if (!row) db.prepare('DELETE FROM user_sessions WHERE token_hash=? OR expires_at<=?').run(tokenHash,at);
  return row ? toPublicUser(row) : null;
}

export function logoutSession(db:DB,rawToken?:string|null) {
  if (rawToken && /^[\da-f]{64}$/i.test(rawToken)) db.prepare('DELETE FROM user_sessions WHERE token_hash=?').run(createHash('sha256').update(rawToken).digest('hex'));
}

export function changePassword(db:DB,userId:string,oldPassword:string,newPassword:string) {
  if (newPassword.length < 6) throw fail(400,'新密码至少 6 位');
  const row=db.prepare('SELECT * FROM users WHERE id=?').get(userId) as UserRow|undefined;
  if (!row || !verifyPassword(oldPassword,row.password_hash)) throw fail(400,'原密码错误');
  db.prepare('UPDATE users SET password_hash=?,updated_at=? WHERE id=?').run(hashPassword(newPassword),now(),userId);
  db.prepare('DELETE FROM user_sessions WHERE user_id=?').run(userId);
}

export function listUsers(db:DB):PublicUser[] {
  return (db.prepare("SELECT u.*,count(i.id) AS item_count FROM users u LEFT JOIN selection_items i ON i.owner_user_id=u.id GROUP BY u.id ORDER BY CASE u.role WHEN 'ADMIN' THEN 0 ELSE 1 END,u.created_at").all() as UserRow[]).map(toPublicUser);
}

export function createUser(db:DB,input:{username:string;displayName:string;password:string;role?:UserRole}):PublicUser {
  const username=input.username.trim(), displayName=input.displayName.trim();
  if (!/^[A-Za-z0-9_.-]{2,32}$/.test(username)) throw fail(400,'用户名须为 2-32 位字母、数字或 _.-');
  if (!displayName) throw fail(400,'展示名不能为空');
  if (input.password.length < 6) throw fail(400,'密码至少 6 位');
  const role=input.role ?? 'OPERATOR';
  if (!['ADMIN','OPERATOR'].includes(role)) throw fail(400,'无效的账号角色');
  const at=now(), id=randomUUID();
  try { db.prepare('INSERT INTO users(id,username,display_name,role,password_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?)').run(id,username,displayName,role,hashPassword(input.password),at,at); }
  catch (error) { if (String(error).includes('UNIQUE')) throw fail(409,'用户名已存在'); throw error; }
  return toPublicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id) as UserRow);
}

export function updateUser(db:DB,id:string,patch:{displayName?:string;role?:UserRole;disabled?:boolean;resetPassword?:string}):PublicUser {
  const row=db.prepare('SELECT * FROM users WHERE id=?').get(id) as UserRow|undefined;
  if (!row) throw fail(404,'账号不存在');
  const nextRole=patch.role ?? row.role, nextDisabled=patch.disabled ?? Boolean(row.disabled);
  if (row.role==='ADMIN' && !row.disabled && (nextRole!=='ADMIN' || nextDisabled)) {
    const activeAdmins=Number((db.prepare("SELECT count(*) AS n FROM users WHERE role='ADMIN' AND disabled=0").get() as {n:number}).n);
    if (activeAdmins <= 1) throw fail(400,'必须保留至少一个可用管理员账号');
  }
  if (patch.displayName !== undefined && !patch.displayName.trim()) throw fail(400,'展示名不能为空');
  if (patch.resetPassword !== undefined && patch.resetPassword.length < 6) throw fail(400,'密码至少 6 位');
  db.prepare('UPDATE users SET display_name=?,role=?,disabled=?,password_hash=?,updated_at=? WHERE id=?')
    .run(patch.displayName?.trim() ?? row.display_name,nextRole,Number(nextDisabled),patch.resetPassword ? hashPassword(patch.resetPassword) : row.password_hash,now(),id);
  if (nextDisabled || patch.resetPassword !== undefined) db.prepare('DELETE FROM user_sessions WHERE user_id=?').run(id);
  return toPublicUser(db.prepare('SELECT * FROM users WHERE id=?').get(id) as UserRow);
}
