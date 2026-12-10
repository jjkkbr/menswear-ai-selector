import {DatabaseSync} from 'node:sqlite';import {mkdirSync,readFileSync} from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {config} from '../config.js';import {defaultRules,rulesSchema} from '@menswear/shared';
import {ensureDefaultAdmin} from '../services/auth-service.js';
export type DB=DatabaseSync;
export function openDatabase(dbPath=config.dbPath){
  mkdirSync(path.dirname(dbPath),{recursive:true});
  const db=new DatabaseSync(dbPath);
  try{
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
    db.exec('BEGIN IMMEDIATE;');
    const schemaPath=path.join(path.dirname(fileURLToPath(import.meta.url)),'schema.sql');
    // Existing tables need the new columns before the schema creates their indexes.
    for(const table of ['selection_items','sourcing_jobs','operator_decisions']){
      const columns=new Set(db.prepare('PRAGMA table_info('+table+')').all().map(row=>row.name));
      if(!columns.size)continue;
      if(!columns.has('owner_user_id'))db.exec("ALTER TABLE "+table+" ADD COLUMN owner_user_id TEXT NOT NULL DEFAULT 'admin-default'");
      if(table!=='selection_items'&&!columns.has('operator_name'))db.exec("ALTER TABLE "+table+" ADD COLUMN operator_name TEXT NOT NULL DEFAULT ''");
      if(table==='sourcing_jobs'&&!columns.has('client_id'))db.exec('ALTER TABLE sourcing_jobs ADD COLUMN client_id TEXT');
    }
    db.exec(readFileSync(schemaPath,'utf8'));
    const itemColumns = new Set(db.prepare('PRAGMA table_info(selection_items)').all().map(row => row.name));
    if (!itemColumns.has('pdd_draft_status')) db.exec("ALTER TABLE selection_items ADD COLUMN pdd_draft_status TEXT NOT NULL DEFAULT 'NONE'");
    if (!itemColumns.has('pdd_draft_url')) db.exec('ALTER TABLE selection_items ADD COLUMN pdd_draft_url TEXT');
    if (!itemColumns.has('pdd_draft_saved_at')) db.exec('ALTER TABLE selection_items ADD COLUMN pdd_draft_saved_at TEXT');
    for (const column of ['hutuo_draft_id', 'hutuo_external_id', 'hutuo_product_id', 'hutuo_product_no', 'hutuo_pushed_at']) {
      if (!itemColumns.has(column)) db.exec('ALTER TABLE selection_items ADD COLUMN ' + column + ' TEXT');
    }
    const draftColumns = db.prepare('PRAGMA table_info(pdd_drafts)').all();
    if (!draftColumns.some(column => column.name === 'product_code')) {
      db.exec("ALTER TABLE pdd_drafts ADD COLUMN product_code TEXT NOT NULL DEFAULT ''");
    }
    db.prepare('INSERT OR IGNORE INTO selection_rules(id,config_json,updated_at) VALUES(?,?,?)').run('default',JSON.stringify(defaultRules),new Date().toISOString());
    ensureDefaultAdmin(db);
    db.exec('COMMIT;');
    return db;
  }catch(error){try{db.exec('ROLLBACK;')}catch{}db.close();throw error;}
}
export function getRules(db:DatabaseSync){const row=db.prepare('SELECT config_json FROM selection_rules WHERE id=?').get('default') as {config_json:string};return rulesSchema.parse(JSON.parse(row.config_json));}
export function setRules(db:DatabaseSync,value:unknown){const rules=rulesSchema.parse(value);db.prepare('INSERT INTO selection_rules(id,config_json,updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET config_json=excluded.config_json,updated_at=excluded.updated_at').run('default',JSON.stringify(rules),new Date().toISOString());return rules;}
