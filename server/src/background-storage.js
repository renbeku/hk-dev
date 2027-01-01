// PostgreSQL-authoritative mirror remains the default. The external-only
// pilot covers new platform backgrounds, not any existing production data.
import { randomUUID } from 'node:crypto';
import { mirrorBlob, backfillBlobs } from './blob-storage.js';
import { digest, chunkDigests } from './object-storage.js';
import { HttpError } from './lib.js';

const SOURCE = 'background_images', CLASS = 'system';
const fingerprint = 'encode(sha256(data), \'hex\')';
export const mirrorBackground = (db,storage,id) => mirrorBlob(db,storage,SOURCE,id);

// Prepare an immutable object before publishing its DB metadata. No row can
// point to a failed or unverified upload. Orphans are retained for reconciliation.
export async function reserveExternalBackground(db,storage,buf){
  const p=storage.policy(CLASS);
  if(p.mode!=='prefer')throw new HttpError(503,'object_storage_unavailable');
  const id=randomUUID(),sha=digest(buf),size=buf.length;
  const object=(await db.query(`INSERT INTO storage_objects(class,source_type,source_id,location_sha256,sha256,size_bytes)
    VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,[CLASS,SOURCE,id,p.location,sha,size])).rows[0];
  try{await storage.client(CLASS).putVerified(object.id,buf,sha);}
  catch{throw new HttpError(503,'object_storage_unavailable');}
  return {id,objectId:object.id,sha,size,hashes:chunkDigests(buf),location:p.location};
}
export async function linkExternalBackground(q,prepared,mime,uid){
  const r=await q.query(`UPDATE storage_objects SET state='verified',verified_at=now(),chunk_hashes=$6::text[]
    WHERE id=$1 AND class='system' AND source_type='background_images' AND source_id=$2 AND location_sha256=$3 AND sha256=$4 AND size_bytes=$5 AND state='pending' RETURNING id`,
    [prepared.objectId,prepared.id,prepared.location,prepared.sha,prepared.size,prepared.hashes]);
  if(r.rowCount!==1)throw new Error('background_object_not_reserved');
  await q.query('INSERT INTO background_images(id,mime,data,created_by,in_gallery,storage_object_id) VALUES($1,$2,NULL,$3,true,$4)',[prepared.id,mime,uid,prepared.objectId]);
  return prepared.id;
}
export async function readBackground(db, storage, id) {
  const p = storage.policy(CLASS);
  const legacy = async () => {
    const r=(await db.query('SELECT mime,data FROM background_images WHERE id=$1',[id])).rows[0];
    if(r&&r.data===null)throw new HttpError(503,'object_storage_unavailable');
    return r;
  };
  if (p.mode !== 'prefer') return legacy();
  const r = (await db.query(`SELECT b.mime,encode(sha256(b.data),'hex') AS current_sha,octet_length(b.data) AS current_size,
    o.id AS object_id,o.sha256,o.size_bytes FROM background_images b
    LEFT JOIN storage_objects o ON o.id=b.storage_object_id AND o.class='system'
      AND o.source_type='background_images' AND o.source_id=b.id AND o.location_sha256=$2 AND o.state='verified'
    WHERE b.id=$1`,[id,p.location])).rows[0];
  if (!r) return undefined;
  const external=r.current_sha===null;
  if (r.object_id && (external || (r.current_sha===r.sha256 && Number(r.current_size)===Number(r.size_bytes)))) {
    try {
      const payload = await storage.client(CLASS).readVerified(r.object_id,Number(r.size_bytes),r.sha256);
      const current = (await db.query(`SELECT mime,${fingerprint} AS sha,storage_object_id
        FROM background_images WHERE id=$1`,[id])).rows[0];
      if (!current) return undefined;
      if (current.storage_object_id===r.object_id && (external?current.sha===null:current.sha===r.sha256)) return {mime:current.mime,data:payload};
    } catch { /* Legacy row may have survived; remote-only rows return explicit 503. */ }
  }
  return legacy();
}
export const backfillBackgrounds = (db,storage,options) => backfillBlobs(db,storage,SOURCE,options);
