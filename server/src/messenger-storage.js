// Verified bounded S3 range reader for existing encrypted attachment routes.
// Authorization remains with the caller; no bucket URLs or keys leave the API.
import { CHUNK_SIZE, digest, BUFFER_LIMIT } from './object-storage.js';
import { HttpError } from './lib.js';
const tables=new Set(['chat_media','clinic_chat_files','hk_media']);
export async function messengerPartReader(db,storage,table,id,loadAllowed,initial) {
  if(!tables.has(table))throw new Error('bad media source');
  const cls=table==='hk_media'?initial.storage_class:'messenger';
  if(table==='hk_media'&&!['feed','system'].includes(cls))return undefined;
  const policy=storage.policy(cls),total=Number(initial.size);
  if(policy.mode!=='prefer'||!initial.storage_object_id||!Number.isSafeInteger(total)||total<=0||total>BUFFER_LIMIT
    || (table==='chat_media'&&!initial.enc))return undefined;
  const o=(await db.query(`SELECT id,size_bytes,chunk_hashes FROM storage_objects WHERE id=$1 AND class=$5
    AND source_type=$2 AND source_id=$3 AND location_sha256=$4 AND state='verified'`,[initial.storage_object_id,table,id,policy.location,cls])).rows[0];
  if(!o||Number(o.size_bytes)!==total||!Array.isArray(o.chunk_hashes)||o.chunk_hashes.length!==Math.ceil(total/CHUNK_SIZE)
    ||!o.chunk_hashes.every(h=>/^[a-f0-9]{64}$/.test(h)))return undefined;
  const check=async()=>{
    const m=await loadAllowed();
    if(!m||m.storage_object_id!==o.id||Number(m.size)!==total||(table==='chat_media'&&!m.enc)||(table==='hk_media'&&m.storage_class!==cls))
      throw new HttpError(404,'not_found');
  };
  async function chunk(index){
    await check();
    const start=index*CHUNK_SIZE,len=Math.min(CHUNK_SIZE,total-start),sha=o.chunk_hashes[index];
    let bytes;
    try {bytes=await storage.client(cls).readChunkVerified(o.id,total,index,sha);}
    catch {
      // Restore the precise authoritative legacy chunk; a different version cannot
      // be mixed into an already streaming response.
      await check();
      if(initial.external_only)throw new HttpError(503,'object_storage_unavailable');
      bytes=(await db.query(`SELECT substring(data FROM $2 FOR $3) AS d FROM ${table} WHERE id=$1 AND storage_object_id=$4`,[id,start+1,len,o.id])).rows[0]?.d;
    }
    if(!Buffer.isBuffer(bytes)||bytes.length!==len||digest(bytes)!==sha)throw new Error('media_chunk_mismatch');
    await check();
    return bytes;
  }
  return async(from,len)=>{
    const end=from+len,parts=[];
    if(!Number.isInteger(from)||!Number.isInteger(len)||from<0||len<0||end>total||len>CHUNK_SIZE)throw new Error('invalid_media_part');
    for(let at=from;at<end;){
      const index=Math.floor(at/CHUNK_SIZE),offset=at%CHUNK_SIZE,bytes=await chunk(index);
      const take=Math.min(bytes.length-offset,end-at);
      parts.push(bytes.subarray(offset,offset+take));at+=take;
    }
    return Buffer.concat(parts,len);
  };
}
