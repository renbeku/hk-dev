// Root-owned backup of S3-only objects from the exact PostgreSQL dump snapshot.
// Fixed external-only allowlist: backgrounds, market photos, profile media.
import { mkdirSync, existsSync, writeFileSync, rmSync, opendirSync, constants, openSync, closeSync, fstatSync, readSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePool } from './db.js';
import { digest, makeObjectStorage, objectStorageConfig, BUFFER_LIMIT } from './object-storage.js';
import { hkMediaClass } from './blob-storage.js';
import { checkManaged, dumpManaged } from './external-db.js';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const sha=/^[a-f0-9]{64}$/;
// Shared limits for format v1. No format change is required for older archives.
export const MEDIA_MANIFEST_MAX_BYTES=16*1024*1024;
export const MEDIA_MANIFEST_MAX_OBJECTS=40000;
function validEntry(o){
  if(!o||!uuid.test(o.id)||!uuid.test(o.source_id)||!sha.test(o.location_sha256)||!sha.test(o.sha256)||!Number.isSafeInteger(o.size)||o.size<1||o.size>BUFFER_LIMIT)return false;
  if(o.source_type==='background_images')return o.class==='system'&&o.size>=100&&o.size<=3*1024*1024;
  if(o.source_type==='product_photos')return o.class==='market'&&o.size<=2*1024*1024;
  if(o.source_type==='hk_media')return o.class==='feed'&&o.size<=26*1024*1024;
  if(['chat_media','clinic_chat_files'].includes(o.source_type))return o.class==='messenger'&&o.size<=25*1024*1024+1024;
  if(o.source_type==='user_documents')return o.class==='medical'&&o.size<=15*1024*1024+16;
  if(o.source_type==='review_docs')return o.class==='medical'&&o.size>=28&&o.size<=10*1024*1024+28;
  if(o.source_type==='profile_media')return ['profiles','organizations'].includes(o.class)&&o.size<=5*1024*1024;
  return false;
}
const key=o=>[o.id,o.source_id,o.class,o.source_type,o.location_sha256,o.sha256,o.size].join('|');
const bad=()=>{throw new Error('invalid_external_media_manifest')};
const fileFor=(dir,o)=>join(dir,o.id+'.bin');
function readBoundedFile(path,max,exact) {
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const st=fstatSync(fd);
    if(!st.isFile()||st.size>max||(exact!==undefined&&st.size!==exact))bad();
    const bytes=Buffer.alloc(st.size);
    for(let at=0;at<bytes.length;){
      const n=readSync(fd,bytes,at,bytes.length-at,null);
      if(n===0)bad();
      at+=n;
    }
    if(readSync(fd,Buffer.alloc(1),0,1,null)!==0)bad();
    return bytes;
  } finally { closeSync(fd); }
}
async function externalRows(q){
  const {rows}=await q.query(`WITH external_sources AS (
      SELECT id AS source_id,storage_object_id,'background_images' AS actual_source,'system' AS actual_class,NULL::int AS declared_size FROM background_images WHERE data IS NULL
      UNION ALL SELECT id,storage_object_id,'product_photos','market',NULL::int FROM product_photos WHERE data IS NULL
      UNION ALL SELECT m.id,m.storage_object_id,'profile_media',CASE WHEN p.kind='clinic' THEN 'organizations' ELSE 'profiles' END,m.size FROM profile_media m JOIN profiles p ON p.user_id=m.profile_id WHERE m.data IS NULL
      UNION ALL SELECT id,storage_object_id,'user_documents',CASE WHEN enc IS NOT NULL THEN 'medical' ELSE NULL END,size FROM user_documents WHERE data IS NULL
      UNION ALL SELECT id,storage_object_id,'review_docs',CASE WHEN enc=1 THEN 'medical' ELSE NULL END,size+28 FROM review_docs WHERE data IS NULL
      UNION ALL SELECT id,storage_object_id,'chat_media',CASE WHEN enc THEN 'messenger' ELSE NULL END,size FROM chat_media WHERE data IS NULL
      UNION ALL SELECT id,storage_object_id,'clinic_chat_files','messenger',NULL::int FROM clinic_chat_files WHERE data IS NULL
      UNION ALL SELECT t.id,t.storage_object_id,'hk_media',${hkMediaClass('t')},t.size FROM hk_media t WHERE t.data IS NULL
    ) SELECT b.*,o.id,o.class,o.source_type,o.location_sha256,o.sha256,o.size_bytes,o.state,o.source_id AS linked_source_id
    FROM external_sources b LEFT JOIN storage_objects o ON o.id=b.storage_object_id ORDER BY b.actual_source,b.source_id LIMIT $1`,[MEDIA_MANIFEST_MAX_OBJECTS+1]);
  if(rows.length>MEDIA_MANIFEST_MAX_OBJECTS)bad();
  return rows.map(r=>{
    const o={id:r.id,source_id:r.source_id,class:r.class,source_type:r.source_type,location_sha256:r.location_sha256,sha256:r.sha256,size:Number(r.size_bytes)};
    if(r.state!=='verified'||r.linked_source_id!==r.source_id||r.actual_source!==o.source_type||r.actual_class!==o.class||(r.declared_size!==null&&Number(r.declared_size)!==o.size)||!validEntry(o))bad();
    return o;
  });
}
function checkPolicy(storage,o){
  const p=storage.policy(o.class);
  if(p.mode==='legacy'||p.location!==o.location_sha256)throw new Error('external_media_location_mismatch');
}
export async function exportExternalMedia(q,storage,dir){
  if(!isAbsolute(dir)||existsSync(dir))bad();
  const objects=await externalRows(q);
  const manifest=JSON.stringify({version:1,objects});
  if(Buffer.byteLength(manifest)>MEDIA_MANIFEST_MAX_BYTES)bad();
  mkdirSync(dir,{mode:0o700});
  try{
    for(const o of objects){
      checkPolicy(storage,o);
      const bytes=await storage.client(o.class).readVerified(o.id,o.size,o.sha256);
      if(bytes.length!==o.size||digest(bytes)!==o.sha256)bad();
      writeFileSync(fileFor(dir,o),bytes,{mode:0o600,flag:'wx'});
    }
    writeFileSync(join(dir,'manifest.json'),manifest,{mode:0o600,flag:'wx'});
    return objects.length;
  }catch(e){rmSync(dir,{recursive:true,force:true});throw e;}
}
export function verifyExternalMedia(dir){
  const m=JSON.parse(readBoundedFile(join(dir,'manifest.json'),MEDIA_MANIFEST_MAX_BYTES).toString('utf8'));
  if(m.version!==1||!Array.isArray(m.objects)||m.objects.length>MEDIA_MANIFEST_MAX_OBJECTS)bad();
  const ids=new Set(),sources=new Set();
  for(const o of m.objects){
    if(!validEntry(o)||ids.has(o.id)||sources.has(o.source_type+':'+o.source_id))bad();
    ids.add(o.id);sources.add(o.source_type+':'+o.source_id);
    if(digest(readBoundedFile(fileFor(dir,o),o.size,o.size))!==o.sha256)bad();
  }
  const expected=new Set(['manifest.json',...m.objects.map(o=>o.id+'.bin')]);
  const listing=opendirSync(dir);
  try{for(let entry; (entry=listing.readSync());)if(!expected.has(entry.name))bad();}
  finally{listing.closeSync();}
  return m.objects;
}
export async function restoreExternalMedia(q,storage,dir){
  const objects=verifyExternalMedia(dir),rows=await externalRows(q);
  const expected=new Set(rows.map(key));
  if(expected.size!==objects.length||objects.some(o=>!expected.has(key(o))))bad();
  // Validate every object and location before uploading any of them.
  for(const o of objects)checkPolicy(storage,o);
  for(const o of objects){
    const bytes=readBoundedFile(fileFor(dir,o),o.size,o.size);
    if(bytes.length!==o.size||digest(bytes)!==o.sha256)bad();
    await storage.client(o.class).putVerified(o.id,bytes,o.sha256);
  }
  return objects.length;
}
export async function snapshotBackup(env,out,dir,{check=checkManaged,poolFactory=makePool,storage=makeObjectStorage(objectStorageConfig(env)),dump=dumpManaged}={}){
  if(!isAbsolute(out)||!isAbsolute(dir)||dirname(out)!==dirname(dir)||existsSync(out)||existsSync(dir))bad();
  const c=await check(env),pool=poolFactory(c.ownerUrl),q=await pool.connect();
  let committed=false,createdDump=false,createdMedia=false;
  try{
    await q.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot=(await q.query('SELECT pg_export_snapshot() AS id')).rows[0].id;
    await dump(env,out,{check:async()=>c,snapshot});createdDump=true;
    const count=await exportExternalMedia(q,storage,dir);createdMedia=true;
    await q.query('COMMIT');committed=true;
    return count;
  }finally{
    if(!committed){
      await q.query('ROLLBACK').catch(()=>{});
      if(createdDump)rmSync(out,{force:true});
      if(createdMedia)rmSync(dir,{recursive:true,force:true});
    }
    q.release();await pool.end();
  }
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  try{
    const [command,file,dir,host,database,confirm,...extra]=process.argv.slice(2);
    if(extra.length)bad();
    if(command==='snapshot'&&file&&dir&&!host){const count=await snapshotBackup(process.env,file,dir);console.log('Snapshot backup external objects:',count);}
    else if(command==='verify'&&file&&!dir){console.log('Verified external files:',verifyExternalMedia(file).length);}
    else if(command==='restore'&&file&&dir==='--target'&&host&&database&&confirm==='--confirm-media'){
      const c=await checkManaged(process.env);if(c.owner.host!==host||c.owner.database!==database)bad();
      const pool=makePool(c.ownerUrl);
      try{const count=await restoreExternalMedia(pool,makeObjectStorage(objectStorageConfig()),file);console.log('Verified/restored external objects:',count);}finally{await pool.end();}
    }else bad();
  }catch{console.error('External media backup operation failed; no successful backup/restore claimed.');process.exitCode=1;}
}
