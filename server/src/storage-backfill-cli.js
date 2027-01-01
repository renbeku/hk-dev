// Run deliberately, not at API startup. Use only an approved environment.
// Default is inventory of a single allowlisted source; only explicit copy writes.
import { makePool } from './db.js';
import { objectStorageConfig, makeObjectStorage } from './object-storage.js';
import { storageSources, inventoryBlobs, backfillBlobs } from './blob-storage.js';
const args=process.argv.slice(2),[action,source,...opts]=args;
const usage='Usage: node src/storage-backfill-cli.js inventory SOURCE | copy SOURCE --confirm-copy [--after UUID] [--limit N]';
let db;
try{
  if(!['inventory','copy'].includes(action)||!storageSources.includes(source))throw new Error('usage');
  let limit=20,after=null,confirmed=false;
  for(let n=0;n<opts.length;n++){
    if(opts[n]==='--confirm-copy'&&!confirmed){confirmed=true;continue;}
    if(opts[n]==='--after'&&after===null){after=opts[++n];if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(after||''))throw new Error('usage');continue;}
    if(opts[n]==='--limit'){const v=opts[++n];if(!/^[0-9]+$/.test(v||''))throw new Error('usage');limit=Number(v);if(limit<1||limit>50)throw new Error('usage');continue;}
    throw new Error('usage');
  }
  if((action==='inventory'&&opts.length)||(action==='copy'&&!confirmed))throw new Error('usage');
  if(!process.env.HK_DATABASE_URL)throw new Error('missing_database_config');
  db=makePool(process.env.HK_DATABASE_URL);
  const storage=makeObjectStorage(objectStorageConfig());
  if(action==='inventory')console.log(JSON.stringify({source,...await inventoryBlobs(db,storage,source)}));
  else {
    const r=await backfillBlobs(db,storage,source,{after,limit}),counts={};
    for(const v of r.results)counts[v.state]=(counts[v.state]||0)+1;
    // No object URLs, media, identifiers apart from the pagination cursor, or credentials.
    console.log(JSON.stringify({source,mode:r.mode,counts,next:r.next,done:r.mode==='copy'&&r.results.length<limit&&!counts.pending_retry&&!counts.source_changed}));
    if(r.mode!=='copy'||counts.pending_retry||counts.source_changed)process.exitCode=2;
  }
}catch(e){console.error(e.message==='usage'?usage:'Storage operation failed; check configuration and access.');process.exitCode=1;}
finally{await db?.end();}
