import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterEach,beforeEach,expect,test} from 'vitest';
import {inflateRawSync} from 'node:zlib';
import {openDatabase,type DB} from '../src/db/sqlite.js';
import {buildApp} from '../src/app.js';

const extensionDir=path.resolve(process.cwd(),'apps/extension');
let root:string,db:DB,app:ReturnType<typeof buildApp>;

function crc32(data:Buffer){
  let crc=0xffffffff;
  for(const byte of data){
    crc^=byte;
    for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return (crc^0xffffffff)>>>0;
}

function readZip(buffer:Buffer){
  let eocd=-1;
  for(let offset=buffer.length-22;offset>=Math.max(0,buffer.length-22-0xffff);offset--){
    if(buffer.readUInt32LE(offset)===0x06054b50){eocd=offset;break;}
  }
  expect(eocd).toBeGreaterThanOrEqual(0);
  const entryCount=buffer.readUInt16LE(eocd+10),centralSize=buffer.readUInt32LE(eocd+12),centralOffset=buffer.readUInt32LE(eocd+16);
  expect(centralOffset+centralSize).toBe(eocd);
  const entries=new Map<string,Buffer>();
  let cursor=centralOffset;
  for(let index=0;index<entryCount;index++){
    expect(buffer.readUInt32LE(cursor)).toBe(0x02014b50);
    const flags=buffer.readUInt16LE(cursor+8),method=buffer.readUInt16LE(cursor+10),crc=buffer.readUInt32LE(cursor+16);
    const compressedSize=buffer.readUInt32LE(cursor+20),size=buffer.readUInt32LE(cursor+24),nameLength=buffer.readUInt16LE(cursor+28);
    const extraLength=buffer.readUInt16LE(cursor+30),commentLength=buffer.readUInt16LE(cursor+32),localOffset=buffer.readUInt32LE(cursor+42);
    const name=buffer.subarray(cursor+46,cursor+46+nameLength).toString('utf8');
    expect(flags&0x0800).toBe(0x0800);
    expect(method).toBe(8);
    expect(buffer.readUInt32LE(cursor+38)>>>16).toBe(0o100644);
    expect(buffer.readUInt32LE(localOffset)).toBe(0x04034b50);
    const localNameLength=buffer.readUInt16LE(localOffset+26),localExtraLength=buffer.readUInt16LE(localOffset+28);
    const dataOffset=localOffset+30+localNameLength+localExtraLength;
    const compressed=buffer.subarray(dataOffset,dataOffset+compressedSize);
    const data=inflateRawSync(compressed);
    expect(data.length).toBe(size);
    expect(crc32(data)).toBe(crc);
    entries.set(name,data);
    cursor+=46+nameLength+extraLength+commentLength;
  }
  expect(cursor).toBe(centralOffset+centralSize);
  return entries;
}

beforeEach(async()=>{
  root=mkdtempSync(path.join(tmpdir(),'menswear-extension-'));
  db=openDatabase(path.join(root,'db.sqlite'));
  app=buildApp({requireAuth:false,db,extensionDir});
  await app.ready();
});

afterEach(async()=>{
  await app.close();
  rmSync(root,{recursive:true,force:true});
});

test('extension meta reports the available extension version',async()=>{
  const manifest=JSON.parse(readFileSync(path.join(extensionDir,'manifest.json'),'utf8')) as {version:string};
  const response=await app.inject('/api/extension/meta');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({available:true,version:manifest.version,fileName:`menswear-ai-extension-v${manifest.version}.zip`,downloadUrl:'/api/extension/download'});
  expect((await app.inject('/api/health')).json().extensionVersion).toBe(manifest.version);
});

test('extension download returns a standard ZIP with in-memory LAN configuration',async()=>{
  const beforeManifest=readFileSync(path.join(extensionDir,'manifest.json'));
  const beforeConfig=readFileSync(path.join(extensionDir,'config.js'));
  const origin='http://192.168.5.165:8088',response=await app.inject(`/api/extension/download?origin=${encodeURIComponent(origin)}`);
  expect(response.statusCode).toBe(200);
  expect(response.headers['content-type']).toContain('application/zip');
  expect(response.headers['content-disposition']).toContain('menswear-ai-extension-v');
  expect(response.headers['content-disposition']).toContain(`filename=${JSON.stringify((await app.inject('/api/extension/meta')).json().fileName)}`);
  expect(response.headers['cache-control']).toBe('no-store');
  const entries=readZip(response.rawPayload);
  expect([...entries.keys()].some(name=>name.startsWith('tests/'))).toBe(false);
  const manifest=JSON.parse(entries.get('manifest.json')!.toString('utf8')) as {host_permissions:string[];content_scripts:Array<{matches:string[];js:string[]}>};
  expect(manifest.host_permissions[0]).toBe(`${origin}/*`);
  expect(manifest.host_permissions.filter(value=>value===`${origin}/*`)).toHaveLength(1);
  expect(manifest.content_scripts.find(script=>script.js.includes('workbench-bridge.js'))?.matches).toContain(`${origin}/*`);
  const config=entries.get('config.js')!.toString('utf8');
  expect(config).toContain(`apiBaseUrl:'${origin}'`);
  expect(config).toContain(`webBaseUrl:'${origin}'`);
  expect(config).toContain('crypto.randomUUID()');
  expect(config).toContain('chrome.storage.local.set({clientId:');
  expect(readFileSync(path.join(extensionDir,'manifest.json'))).toEqual(beforeManifest);
  expect(readFileSync(path.join(extensionDir,'config.js'))).toEqual(beforeConfig);
});

test('extension download rejects a non-http origin',async()=>{
  const response=await app.inject('/api/extension/download?origin=javascript%3Aalert(1)');
  expect(response.statusCode).toBe(400);
  expect(response.json().error).toContain('仅支持 http:// 或 https://');
});
