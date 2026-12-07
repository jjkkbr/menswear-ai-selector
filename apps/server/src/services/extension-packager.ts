import {readdir,readFile} from 'node:fs/promises';
import {existsSync,statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {deflateRawSync} from 'node:zlib';

const ERROR_MESSAGE='无效的工作台地址，仅支持 http:// 或 https://';
const crcTable=Uint32Array.from({length:256},(_,value)=>{
  let crc=value;
  for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  return crc>>>0;
});

type ZipEntry={name:string;data:Buffer};
type ZipRecord={name:Buffer;crc:number;compressed:Buffer;size:number;dosTime:number;dosDate:number;localOffset:number};

function badOrigin(){return Object.assign(new Error(ERROR_MESSAGE),{statusCode:400});}

export function resolveExtensionDir(customDir?:string):string|null{
  const candidates=[
    customDir||process.env.EXTENSION_DIR,
    path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../extension'),
    path.resolve(process.cwd(),'apps/extension'),
    path.resolve(process.cwd(),'../extension')
  ].filter((candidate):candidate is string=>Boolean(candidate));
  for(const candidate of candidates){
    const resolved=path.resolve(candidate);
    try{if(statSync(resolved).isDirectory()&&existsSync(path.join(resolved,'manifest.json'))&&statSync(path.join(resolved,'manifest.json')).isFile())return resolved;}catch{}
  }
  return null;
}

export function normalizeExtensionOrigin(rawOrigin?:string|null):string{
  if(typeof rawOrigin!=='string'||!rawOrigin||rawOrigin!==rawOrigin.trim())throw badOrigin();
  try{
    const url=new URL(rawOrigin);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||rawOrigin.includes('?')||rawOrigin.includes('#'))throw badOrigin();
    return url.origin;
  }catch(error){
    if((error as {statusCode?:number})?.statusCode===400)throw error;
    throw badOrigin();
  }
}

function versionFromManifest(manifestText:string){
  try{
    const version=JSON.parse(manifestText)?.version;
    return typeof version==='string'&&/^\d+(?:\.\d+){0,3}$/.test(version)?version:'0.0.0';
  }catch{return '0.0.0';}
}

export async function getExtensionMeta(extensionDir?:string){
  const directory=resolveExtensionDir(extensionDir);
  if(!directory)return {available:false,version:'0.0.0',fileName:'',downloadUrl:''};
  try{
    const manifestText=await readFile(path.join(directory,'manifest.json'),'utf8');
    const version=versionFromManifest(manifestText);
    return {available:true,version,fileName:`menswear-ai-extension-v${version}.zip`,downloadUrl:'/api/extension/download'};
  }catch{return {available:false,version:'0.0.0',fileName:'',downloadUrl:''};}
}

async function collectFiles(directory:string,relative=''):Promise<ZipEntry[]>{
  const entries=await readdir(path.join(directory,relative),{withFileTypes:true});
  const files:ZipEntry[]=[];
  for(const entry of entries){
    const relativePath=relative?path.join(relative,entry.name):entry.name;
    if(entry.name==='tests'||entry.name==='node_modules'||entry.name.startsWith('.git'))continue;
    if(entry.name==='.DS_Store'||entry.name==='Thumbs.db')continue;
    if(entry.isDirectory())files.push(...await collectFiles(directory,relativePath));
    else if(entry.isFile())files.push({name:relativePath.split(path.sep).join('/'),data:await readFile(path.join(directory,relativePath))});
  }
  return files;
}

function injectedFile(name:string,data:Buffer,origin:string){
  if(name==='manifest.json'){
    const manifest=JSON.parse(data.toString('utf8')) as {host_permissions?:unknown;content_scripts?:Array<{matches?:unknown;js?:unknown}>};
    const pattern=`${origin}/*`;
    const prepend=(values:unknown)=>[pattern,...(Array.isArray(values)?values.filter((value):value is string=>typeof value==='string'&&value!==pattern):[])];
    manifest.host_permissions=prepend(manifest.host_permissions);
    for(const script of manifest.content_scripts??[]){
      if(Array.isArray(script.js)&&script.js.includes('workbench-bridge.js'))script.matches=prepend(script.matches);
    }
    return Buffer.from(`${JSON.stringify(manifest,null,2)}\n`,'utf8');
  }
  if(name==='config.js'){
    let source=data.toString('utf8');
    source=source.replaceAll('http://127.0.0.1:3100',()=>origin);
    source=source.replaceAll('http://127.0.0.1:5173',()=>origin);
    return Buffer.from(source,'utf8');
  }
  return data;
}

function crc32(data:Buffer){
  let crc=0xffffffff;
  for(const byte of data)crc=(crcTable[(crc^byte)&0xff]^(crc>>>8))>>>0;
  return (crc^0xffffffff)>>>0;
}

function dosTimestamp(date=new Date()){
  const year=Math.min(2107,Math.max(1980,date.getFullYear()));
  return {
    dosTime:(date.getHours()<<11)|(date.getMinutes()<<5)|(date.getSeconds()>>1),
    dosDate:((year-1980)<<9)|((date.getMonth()+1)<<5)|date.getDate()
  };
}

function makeZip(entries:ZipEntry[]){
  if(entries.length>0xffff)throw new Error('扩展文件数量超出 ZIP 标准上限');
  const localParts:Buffer[]=[],centralParts:Buffer[]=[],records:ZipRecord[]=[];
  let localOffset=0;
  for(const entry of entries){
    const name=Buffer.from(entry.name,'utf8');
    if(name.length>0xffff||entry.data.length>0xffffffff)throw new Error('扩展文件超出 ZIP 标准上限');
    const compressed=deflateRawSync(entry.data),crc=crc32(entry.data),{dosTime,dosDate}=dosTimestamp();
    if(compressed.length>0xffffffff||localOffset>0xffffffff)throw new Error('扩展包超出 ZIP32 标准上限');
    const local=Buffer.alloc(30+name.length);
    local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(8,8);
    local.writeUInt16LE(dosTime,10);local.writeUInt16LE(dosDate,12);local.writeUInt32LE(crc,14);
    local.writeUInt32LE(compressed.length,18);local.writeUInt32LE(entry.data.length,22);local.writeUInt16LE(name.length,26);local.writeUInt16LE(0,28);name.copy(local,30);
    localParts.push(local,compressed);
    records.push({name,crc,compressed,size:entry.data.length,dosTime,dosDate,localOffset});
    localOffset+=local.length+compressed.length;
  }
  let centralSize=0;
  for(const record of records){
    const central=Buffer.alloc(46+record.name.length);
    central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(0x0314,4);central.writeUInt16LE(20,6);
    central.writeUInt16LE(0x0800,8);central.writeUInt16LE(8,10);central.writeUInt16LE(record.dosTime,12);central.writeUInt16LE(record.dosDate,14);
    central.writeUInt32LE(record.crc,16);central.writeUInt32LE(record.compressed.length,20);central.writeUInt32LE(record.size,24);
    central.writeUInt16LE(record.name.length,28);central.writeUInt16LE(0,30);central.writeUInt16LE(0,32);central.writeUInt16LE(0,34);
    central.writeUInt16LE(0,36);central.writeUInt32LE((0o100644<<16)>>>0,38);central.writeUInt32LE(record.localOffset,42);record.name.copy(central,46);
    centralParts.push(central);centralSize+=central.length;
  }
  if(localOffset>0xffffffff||centralSize>0xffffffff)throw new Error('扩展包超出 ZIP32 标准上限');
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(0,4);end.writeUInt16LE(0,6);
  end.writeUInt16LE(records.length,8);end.writeUInt16LE(records.length,10);end.writeUInt32LE(centralSize,12);
  end.writeUInt32LE(localOffset,16);end.writeUInt16LE(0,20);
  return Buffer.concat([...localParts,...centralParts,end]);
}

export async function buildExtensionZip(origin:string,extensionDir?:string){
  const normalizedOrigin=normalizeExtensionOrigin(origin),directory=resolveExtensionDir(extensionDir);
  if(!directory)return null;
  const meta=await getExtensionMeta(directory);
  if(!meta.available)return null;
  const files=(await collectFiles(directory)).sort((a,b)=>a.name.localeCompare(b.name)).map(file=>({...file,data:injectedFile(file.name,file.data,normalizedOrigin)}));
  return {buffer:makeZip(files),version:meta.version,fileName:meta.fileName,origin:normalizedOrigin};
}
