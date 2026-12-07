import {DatabaseSync} from 'node:sqlite';import {mkdirSync,readFileSync} from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {config} from '../config.js';import {defaultRules,rulesSchema} from '@menswear/shared';
export type DB=DatabaseSync;
export function openDatabase(dbPath=config.dbPath){
  mkdirSync(path.dirname(dbPath),{recursive:true});
  const db=new DatabaseSync(dbPath);
  try{
    db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
    db.exec('BEGIN IMMEDIATE;');
    const schemaPath=path.join(path.dirname(fileURLToPath(import.meta.url)),'schema.sql');
    // Migrate existing queues before schema.sql creates the index on client_id.
    const existingJobs=db.prepare('PRAGMA table_info(sourcing_jobs)').all() as Array<{name:string}>;
    const jobColumns=new Set(existingJobs.map(row=>row.name));
    if(existingJobs.length&&!jobColumns.has('client_id'))db.exec('ALTER TABLE sourcing_jobs ADD COLUMN client_id TEXT');
    if(existingJobs.length&&!jobColumns.has('operator_name'))db.exec("ALTER TABLE sourcing_jobs ADD COLUMN operator_name TEXT NOT NULL DEFAULT ''");
    db.exec(readFileSync(schemaPath,'utf8'));
    const decisionColumns=db.prepare('PRAGMA table_info(operator_decisions)').all() as Array<{name:string}>;
    if(decisionColumns.length&&!decisionColumns.some(row=>row.name==='operator_name'))db.exec("ALTER TABLE operator_decisions ADD COLUMN operator_name TEXT NOT NULL DEFAULT ''");
    db.prepare('INSERT OR IGNORE INTO selection_rules(id,config_json,updated_at) VALUES(?,?,?)').run('default',JSON.stringify(defaultRules),new Date().toISOString());
    db.exec('COMMIT;');
    return db;
  }catch(error){try{db.exec('ROLLBACK;')}catch{}db.close();throw error;}
}
export function getRules(db:DatabaseSync){const row=db.prepare('SELECT config_json FROM selection_rules WHERE id=?').get('default') as {config_json:string};return rulesSchema.parse(JSON.parse(row.config_json));}
export function setRules(db:DatabaseSync,value:unknown){const rules=rulesSchema.parse(value);db.prepare('INSERT INTO selection_rules(id,config_json,updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET config_json=excluded.config_json,updated_at=excluded.updated_at').run('default',JSON.stringify(rules),new Date().toISOString());return rules;}
