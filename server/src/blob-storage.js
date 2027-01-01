// Shared mirror/verified read for bounded existing bytea sources. Fixed table
// allowlist only; never derive SQL identifiers or the S3 class from a request.
import { randomUUID } from 'node:crypto';
import { digest, chunkDigests, BUFFER_LIMIT } from './object-storage.js';
import { tx, HttpError } from './lib.js';
import { ratioOf } from './image-ratio.js';
const fixed=(cls,key='id',data='data')=>({classes:[cls],key,data,expr:"'"+cls+"'"});
const profileClass = "(CASE WHEN EXISTS (SELECT 1 FROM profiles p WHERE p.user_id=t.profile_id AND p.kind='clinic') THEN 'organizations' ELSE 'profiles' END)";
const avatarClass = "(CASE WHEN EXISTS (SELECT 1 FROM users u WHERE u.id=t.user_id AND u.role='clinic') THEN 'organizations' ELSE 'profiles' END)";
// Shared HK media is classified by actual associations, never by MIME/type.
 // Mixed chat/feed, unreferenced uploads and ambiguous setting references stay local.
export const hkMediaClass = (a) => {
  const post = `EXISTS (SELECT 1 FROM hk_post_media pm WHERE pm.media_id=${a}.id)`;
  const nonFeed = `EXISTS (SELECT 1 FROM hk_post_media pm JOIN hk_posts p ON p.id=pm.post_id WHERE pm.media_id=${a}.id AND (p.channels <> ARRAY['feed']::text[] OR p.audience->>'type' IS DISTINCT FROM 'all'))`;
  const setting = `EXISTS (SELECT 1 FROM platform_settings s WHERE position(${a}.id::text IN s.value::text)>0)`;
  const page = `EXISTS (SELECT 1 FROM platform_settings s WHERE s.key='hk_page' AND (s.value->>'avatar'=${a}.id::text OR s.value->'photos' ? ${a}.id::text))`;
  const other = `EXISTS (SELECT 1 FROM platform_settings s WHERE s.key<>'hk_page' AND position(${a}.id::text IN s.value::text)>0)`;
  return `(CASE WHEN ${post} AND NOT ${nonFeed} AND NOT ${setting} THEN 'feed' WHEN NOT ${post} AND ${page} AND NOT ${other} THEN 'system' ELSE NULL END)`;
};
const sources=Object.freeze({
 background_images:{...fixed('system'),externalPilot:true}, product_photos:{...fixed('market'),externalPilot:true}, user_post_photos:fixed('feed'),
 profile_media:{classes:['profiles','organizations'],key:'id',data:'data',expr:profileClass,externalPilot:true},
 user_avatars:{classes:['profiles','organizations'],key:'user_id',data:'data',expr:avatarClass},
 clinic_photos:fixed('organizations','member_id','data_enc'),
 user_documents:{...fixed('medical'),externalPilot:true,eligibility:'t.enc IS NOT NULL',eligibleRow:r=>typeof r.enc==='string' && r.enc.length>0},
 review_docs:{...fixed('medical'),externalPilot:true,eligibility:'t.enc=1',eligibleRow:r=>r.enc===1},
 chat_media:{...fixed('messenger'),externalPilot:true,eligibility:'t.enc',eligibleRow:r=>r.enc===true},
 clinic_chat_files:{...fixed('messenger'),externalPilot:true},
 profile_change_requests:{classes:['profiles','organizations'],key:'id',data:'photo',expr:avatarClass,eligibility:"t.status='pending' AND t.photo IS NOT NULL",eligibleRow:r=>r.status==='pending'},
 admin_avatars:fixed('profiles','user_id'),
 staff_changes:{...fixed('profiles'),eligibility:"t.status='pending' AND t.kind='avatar' AND t.data IS NOT NULL",eligibleRow:r=>r.kind==='avatar'&&r.status==='pending'},
 owner_note_chunks:{...fixed('system','object_source_id'),eligibility:'EXISTS (SELECT 1 FROM owner_note_files f WHERE f.id=t.file_id AND f.done)'},
 hk_media:{classes:['feed','system'],key:'id',data:'data',expr:hkMediaClass('t'),externalPilot:true,eligibility:`${hkMediaClass('t')} IS NOT NULL`}
});
const definition = sourceType => {
  if (!Object.hasOwn(sources,sourceType)) throw new Error('unknown_storage_source');
  return sources[sourceType];
};
const anyEnabled = (storage,def) => def.classes.some(cls=>storage.policy(cls).mode!=='legacy');
export async function mirrorBlob(db, storage, sourceType, id) {
  const def=definition(sourceType);
  if (!anyEnabled(storage,def)) return {state:'legacy'};
  const source=(await db.query(`SELECT t.${def.data} AS data,t.storage_object_id,${def.expr} AS storage_class,(${def.eligibility||'true'}) AS eligible FROM ${sourceType} t WHERE t.${def.key}=$1`,[id])).rows[0];
  if(!source)return {state:'missing'};
  if(!source.data)return {state:def.externalPilot&&source.storage_object_id?'external':'missing'};
  if(source.eligible!==true)return {state:'legacy'};
  const cls=source.storage_class;
  if(!def.classes.includes(cls)) throw new Error('invalid_source_class');
  const p=storage.policy(cls);
  if(p.mode==='legacy')return {state:'legacy'};
  const sha = digest(source.data), size = source.data.length;
  // Reserve before external I/O, so lost replies/restarts reuse the same key.
  const args = [cls,sourceType,id,p.location,sha,size];
  await db.query(`INSERT INTO storage_objects(class,source_type,source_id,location_sha256,sha256,size_bytes)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (class,source_type,source_id,location_sha256,sha256) DO NOTHING`, args);
  const obj = (await db.query(`SELECT id,state,size_bytes FROM storage_objects WHERE class=$1 AND source_type=$2
    AND source_id=$3 AND location_sha256=$4 AND sha256=$5`,args.slice(0,5))).rows[0];
  if (!obj || Number(obj.size_bytes)!==size) throw new Error('object_metadata_conflict');
  // Do not hold DB locks across network I/O. Even a verified unattached retry
  // re-verifies bytes: remote loss/corruption must not create a ready reference.
  await storage.client(cls).putVerified(obj.id,source.data,sha);
  return tx(db, async q => {
    const current=(await q.query(`SELECT encode(sha256(t.${def.data}),'hex') AS sha,octet_length(t.${def.data}) AS size,${def.expr} AS storage_class,(${def.eligibility||'true'}) AS eligible
      FROM ${sourceType} t WHERE t.${def.key}=$1 FOR UPDATE OF t`,[id])).rows[0];
    if(!current || current.sha!==sha || Number(current.size)!==size || current.storage_class!==cls || current.eligible!==true) return {state:'source_changed'};
    await q.query("UPDATE storage_objects SET state='verified',verified_at=COALESCE(verified_at,now()),chunk_hashes=COALESCE(chunk_hashes,$2::text[]) WHERE id=$1",[obj.id,chunkDigests(source.data)]);
    await q.query(`UPDATE ${sourceType} SET storage_object_id=$2 WHERE ${def.key}=$1`,[id,obj.id]);
    return { state:'verified' };
  });
}


// Explicit external-only sources use a new immutable identity and an atomic
// link inside the caller's existing business transaction.
export async function reserveExternalBlob(db,storage,sourceType,cls,buf,sourceId=null){
  const def=definition(sourceType);
  if(!def.externalPilot||!def.classes.includes(cls)||!Buffer.isBuffer(buf)||buf.length<1||buf.length>BUFFER_LIMIT)throw new Error('invalid_external_blob');
  const p=storage.policy(cls);
  if(p.mode!=='prefer')throw new HttpError(503,'object_storage_unavailable');
  if(sourceId!==null&&!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(sourceId))throw new Error('invalid_external_source_id');
  const id=sourceId??randomUUID(),sha=digest(buf),size=buf.length;
  const o=(await db.query(`INSERT INTO storage_objects(class,source_type,source_id,location_sha256,sha256,size_bytes)
    VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[cls,sourceType,id,p.location,sha,size])).rows[0];
  try{await storage.client(cls).putVerified(o.id,buf,sha);}catch{throw new HttpError(503,'object_storage_unavailable');}
  return {id,objectId:o.id,sourceType,cls,sha,size,location:p.location,hashes:chunkDigests(buf)};
}
export async function confirmExternalBlob(q,p){
  const def=definition(p.sourceType);
  if(!def.externalPilot||!def.classes.includes(p.cls))throw new Error('invalid_external_blob');
  const result=await q.query(`UPDATE storage_objects SET state='verified',verified_at=now(),chunk_hashes=$8::text[]
    WHERE id=$1 AND class=$2 AND source_type=$3 AND source_id=$4 AND location_sha256=$5 AND sha256=$6 AND size_bytes=$7 AND state='pending' RETURNING id`,
    [p.objectId,p.cls,p.sourceType,p.id,p.location,p.sha,p.size,p.hashes]);
  if(result.rowCount!==1)throw new Error('external_object_not_reserved');
  return p.objectId;
}
const explicitBytes=(def,row)=>{
  if(row&&def.externalPilot&&row.data===null)throw new HttpError(503,'object_storage_unavailable');
  return row;
};
// Load must re-run the caller's full authorization/visibility query. Never
// authorize from storage_objects alone. Existing bytea remains authoritative.
export async function readMirroredBlob(db,storage,sourceType,load) {
  const def=definition(sourceType), current=await load();
  if(!current || (def.eligibleRow && !def.eligibleRow(current)))return explicitBytes(def,current);
  const cls=def.classes.length===1?def.classes[0]:current.storage_class;
  const external=def.externalPilot&&current.data===null;
  if(!def.classes.includes(cls))return explicitBytes(def,current);
  const policy=storage.policy(cls);
  if(policy.mode!=='prefer' || !current.storage_object_id || (!external&&!Buffer.isBuffer(current.data))) return explicitBytes(def,current);
  const o=(await db.query(`SELECT id,sha256,size_bytes FROM storage_objects
    WHERE id=$1 AND class=$2 AND source_type=$3 AND source_id=$4 AND location_sha256=$5 AND state='verified'`,
    [current.storage_object_id,cls,sourceType,current.id,policy.location])).rows[0];
  if(!o||(!external&&(o.sha256!==digest(current.data)||Number(o.size_bytes)!==current.data.length)))return explicitBytes(def,current);
  const sha=o.sha256,size=Number(o.size_bytes);
  let bytes;
  try { bytes=await storage.client(cls).readVerified(o.id,size,sha); }
  catch { return explicitBytes(def,await load()); }
  // Mod approval, account or ownership can change while S3 is read.
  const latest=await load();
  if(!latest)return undefined;
  if(latest.id===current.id && (!def.eligibleRow || def.eligibleRow(latest)) && (def.classes.length===1 || latest.storage_class===cls) && latest.storage_object_id===o.id
      && (external?latest.data===null:Buffer.isBuffer(latest.data)&&digest(latest.data)===sha))return {...latest,data:bytes};
  return explicitBytes(def,latest);
}
// Reversible, verified rollback of one external-only image to its existing DB
// row. No external bytes or metadata are removed; stale sources are not changed.
export async function rehydrateBlob(db,storage,sourceType,id){
  const def=definition(sourceType);
  if(!def.externalPilot)throw new Error('source_not_external');
  const load=async(q=db,lock=false)=>(await q.query(`SELECT t.*,t.${def.key} AS id,t.${def.data} AS data,t.storage_object_id,${def.expr} AS storage_class FROM ${sourceType} t WHERE t.${def.key}=$1${lock?' FOR UPDATE OF t':''}`,[id])).rows[0];
  const current=await load();
  if(!current||current.data!==null)return {state:current?'legacy':'missing'};
  const row=await readMirroredBlob(db,storage,sourceType,()=>load());
  if(!row||!Buffer.isBuffer(row.data)||row.storage_object_id!==current.storage_object_id)return {state:'source_changed'};
  return tx(db,async q=>{
    const latest=await load(q,true);
    if(!latest||latest.data!==null||latest.storage_object_id!==current.storage_object_id||latest.storage_class!==current.storage_class)return {state:'source_changed'};
    await q.query(`UPDATE ${sourceType} SET ${def.data}=$2 WHERE ${def.key}=$1`,[id,row.data]);
    return {state:'rehydrated'};
  });
}

export async function copyBlobIfEnabled(app,req,sourceType,id) {
  if(!anyEnabled(app.objectStorage,definition(sourceType))) return;
  try { await mirrorBlob(app.db,app.objectStorage,sourceType,id); }
  catch { req.log.warn('media object mirror pending; legacy bytes retained'); }
}

// Explicit bounded retry/backfill, no externally visible operation and no deletions.
export async function backfillBlobs(db,storage,sourceType,{after=null,limit=20}={}) {
  const def=definition(sourceType);
  if(!anyEnabled(storage,def))return {mode:'legacy',results:[],next:after};
  if(!Number.isInteger(limit)||limit<1||limit>50) throw new Error('invalid_backfill_limit');
  const {rows}=await db.query(`SELECT ${def.key} AS id FROM ${sourceType} WHERE ($1::uuid IS NULL OR ${def.key}>$1::uuid) ORDER BY ${def.key} LIMIT $2`,[after,limit]);
  const results=[];
  for(const {id} of rows){
    try {results.push({id,...await mirrorBlob(db,storage,sourceType,id)});}
    catch {results.push({id,state:'pending_retry'});return {mode:'copy',results,next:results.length>1?results.at(-2).id:after};}
    if(!['verified','missing','legacy','external'].includes(results.at(-1).state))return {mode:'copy',results,next:results.length>1?results.at(-2).id:after};
  }
  return {mode:'copy',results,next:rows.at(-1)?.id??after};
}

// Inspect one source without sending bytes or identifiers to any remote service.
// linked metadata is an accounting measure, not a fresh S3 existence check.
export const storageSources=Object.freeze(Object.keys(sources));
export async function inventoryBlobs(db,storage,sourceType){
  const def=definition(sourceType);
  const locations=def.classes.map(c=>storage.policy(c).location??null);
  const result=(await db.query(`WITH s AS (
    SELECT t.${def.key} AS id,t.${def.data} AS data,t.storage_object_id,${def.expr} AS cls,(${def.eligibility||'true'}) AS eligible
    FROM ${sourceType} t
  ) SELECT count(*)::text AS rows,
    count(*) FILTER(WHERE data IS NOT NULL)::text AS blobs,
    coalesce(sum(octet_length(data)),0)::text AS bytes,
    count(*) FILTER(WHERE data IS NULL AND s.storage_object_id IS NOT NULL)::text AS external_only,
    count(*) FILTER(WHERE data IS NOT NULL AND eligible AND cls IS NOT NULL)::text AS eligible,
    count(*) FILTER(WHERE data IS NOT NULL AND eligible AND cls IS NOT NULL AND o.state='verified'
      AND o.source_type=$1 AND o.source_id=s.id AND o.class=cls
      AND o.location_sha256=($3::text[])[array_position($2::text[],cls)]
      AND o.size_bytes=octet_length(data) AND o.sha256=encode(sha256(data),'hex'))::text AS linked_verified
  FROM s LEFT JOIN storage_objects o ON o.id=s.storage_object_id`,[sourceType,def.classes,locations])).rows[0];
  return result;
}

// Read-only orphan inventory. Cross-check every FK to storage_objects against
// the fixed source allowlist; a new, unregistered reference blocks the report.
export async function orphanInventory(db,{olderThanHours=168}={}){
  if(!Number.isInteger(olderThanHours)||olderThanHours<1||olderThanHours>87600)throw new Error('invalid_orphan_age');
  const {rows:refs}=await db.query(`SELECT n.nspname AS schema,t.relname AS source,a.attname AS column_name,cardinality(c.conkey) AS key_count
    FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace
    JOIN pg_attribute a ON a.attrelid=t.oid AND a.attnum=c.conkey[1] WHERE c.contype='f' AND c.confrelid='storage_objects'::regclass`);
  const expected=Object.keys(sources);
  if(refs.length!==expected.length||refs.some(r=>r.schema!=='public'||r.column_name!=='storage_object_id'||r.key_count!==1||!expected.includes(r.source))||new Set(refs.map(r=>r.source)).size!==expected.length)throw new Error('unknown_storage_reference');
  const linked=expected.map(t=>`SELECT storage_object_id AS id FROM ${t} WHERE storage_object_id IS NOT NULL`).join(' UNION ALL ');
  const {rows}=await db.query(`WITH attached AS (${linked}) SELECT o.class,o.state,count(*)::text AS objects,coalesce(sum(o.size_bytes),0)::text AS bytes,min(o.created_at) AS oldest
    FROM storage_objects o WHERE o.created_at<now()-make_interval(hours=>$1) AND NOT EXISTS(SELECT 1 FROM attached a WHERE a.id=o.id) GROUP BY o.class,o.state ORDER BY o.class,o.state`,[olderThanHours]);
  return rows;
}

// For a just-created and committed feed publication only. If S3 or the DB
// reference changes, leave the authoritatively stored legacy bytes untouched.
export async function externalizeFreshFeedMedia(db,storage,id){
  if(storage.policy('feed').mode!=='prefer')return {state:'legacy'};
  if((await mirrorBlob(db,storage,'hk_media',id)).state!=='verified')return {state:'legacy'};
  const load=async(q=db,lock=false)=>(await q.query(`SELECT t.id,t.kind,t.size,t.data,t.storage_object_id,${hkMediaClass('t')} AS storage_class FROM hk_media t WHERE t.id=$1${lock?' FOR UPDATE OF t':''}`,[id])).rows[0];
  const r=await load();
  if(!r||r.storage_class!=='feed'||!Buffer.isBuffer(r.data)||r.data.length!==r.size)return {state:'legacy'};
  const p=storage.policy('feed'),sha=digest(r.data);
  const o=(await db.query(`SELECT id FROM storage_objects WHERE id=$1 AND class='feed' AND source_type='hk_media' AND source_id=$2 AND location_sha256=$3 AND sha256=$4 AND size_bytes=$5 AND state='verified'`,[r.storage_object_id,id,p.location,sha,r.size])).rows[0];
  if(!o)return {state:'legacy'};
  await storage.client('feed').readVerified(o.id,r.size,sha);
  return tx(db,async q=>{
    const current=await load(q,true);
    if(!current||current.storage_class!=='feed'||current.storage_object_id!==o.id||!Buffer.isBuffer(current.data)||digest(current.data)!==sha||current.size!==r.size)return {state:'source_changed'};
    await q.query('UPDATE hk_media SET data=NULL,aspect_ratio=$2 WHERE id=$1',[id,current.kind==='image'?ratioOf(current.data):null]);
    return {state:'external'};
  });
}
export async function mirrorPublishedFeed(app,req,id){
  if(app.cfg.feedS3Only){
    try{await externalizeFreshFeedMedia(app.db,app.objectStorage,id);}
    catch{req.log.warn('published feed remains in legacy storage; external-only transition not completed');}
  }else await copyBlobIfEnabled(app,req,'hk_media',id);
}

// A witness must be made in the independently restored backup copy, with the
// same object references and hashed legacy bytes. This is a read-only plan,
// not authority to compact a live database.
export async function planExistingCompaction(db,storage,sourceType,{after=null,limit=20}={}){
  const def=definition(sourceType);
  if(!def.externalPilot||!Number.isInteger(limit)||limit<1||limit>50)throw new Error('invalid_compaction_plan');
  const {rows}=await db.query(`SELECT t.${def.key} AS id,t.storage_object_id AS "objectId",${def.expr} AS class,
    encode(sha256(t.${def.data}),'hex') AS sha,octet_length(t.${def.data}) AS size,o.location_sha256 AS location,o.sha256 AS object_sha,o.size_bytes AS object_size,o.class AS object_class,o.source_type,o.source_id,o.state
    FROM ${sourceType} t JOIN storage_objects o ON o.id=t.storage_object_id
    WHERE t.${def.data} IS NOT NULL AND (${def.eligibility||'true'}) AND ($1::uuid IS NULL OR t.${def.key}>$1::uuid) ORDER BY t.${def.key} LIMIT $2`,[after,limit]);
  const objects=[];
  for(const r of rows){
    if(sourceType==='hk_media'&&r.class!=='feed')continue; // mixed or brand media stays legacy
    if(!def.classes.includes(r.class)||r.state!=='verified'||r.object_class!==r.class||r.source_type!==sourceType||r.source_id!==r.id||r.object_sha!==r.sha||Number(r.object_size)!==r.size)continue;
    const p=storage.policy(r.class);if(p.mode!=='prefer'||p.location!==r.location)continue;
    objects.push({sourceType,id:r.id,objectId:r.objectId,class:r.class,sha:r.sha,size:r.size,location:r.location});
  }
  return {objects,next:rows.at(-1)?.id??after,done:rows.length<limit};
}
// No CLI or web endpoint invokes this routine. It is tested on synthetic
// data only. Calling it against any real data requires a separate approved,
// independently restored and verified backup plan; proof is compared here
// but the function cannot prove where the caller obtained that proof.
export async function compactWitnessedBlob(db,storage,proof){
  const {sourceType,id,objectId,class:cls,sha,size,location}=proof||{};
  const def=definition(sourceType);
  if(!def.externalPilot||!def.classes.includes(cls)||(sourceType==='hk_media'&&cls!=='feed')||!/^[a-f0-9]{64}$/.test(sha||'')||!Number.isSafeInteger(size))throw new Error('invalid_compaction_witness');
  const p=storage.policy(cls);
  if(p.mode!=='prefer'||p.location!==location)throw new Error('compaction_policy_mismatch');
  const load=async(q=db,lock=false)=>(await q.query(`SELECT t.${def.key} AS id,t.${def.data} AS data,t.storage_object_id,${def.expr} AS storage_class,(${def.eligibility||'true'}) AS eligible FROM ${sourceType} t WHERE t.${def.key}=$1${lock?' FOR UPDATE OF t':''}`,[id])).rows[0];
  const match=r=>r&&r.eligible===true&&r.storage_class===cls&&r.storage_object_id===objectId&&Buffer.isBuffer(r.data)&&r.data.length===size&&digest(r.data)===sha;
  const current=await load();
  if(!match(current))return {state:'source_changed'};
  const o=(await db.query(`SELECT id FROM storage_objects WHERE id=$1 AND class=$2 AND source_type=$3 AND source_id=$4 AND location_sha256=$5 AND sha256=$6 AND size_bytes=$7 AND state='verified'`,[objectId,cls,sourceType,id,location,sha,size])).rows[0];
  if(!o)return {state:'source_changed'};
  await storage.client(cls).readVerified(o.id,size,sha);
  return tx(db,async q=>{
    const latest=await load(q,true);
    if(!match(latest))return {state:'source_changed'};
    if(sourceType==='hk_media')await q.query('UPDATE hk_media SET data=NULL,aspect_ratio=$2 WHERE id=$1',[id,ratioOf(latest.data)]);
    else await q.query(`UPDATE ${sourceType} SET ${def.data}=NULL WHERE ${def.key}=$1`,[id]);
    return {state:'external'};
  });
}
