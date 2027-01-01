// Only prepares a witness from an explicitly identified restored BACKUP copy.
// Never deletes bytes or sends objects; production execution is not wired.
import { makePool } from './db.js';
import { makeObjectStorage, objectStorageConfig } from './object-storage.js';
import { planExistingCompaction } from './blob-storage.js';
let db;
try{
 const [source,confirm,after,...rest]=process.argv.slice(2);
 if(confirm!=='--restored-copy'||!source||rest.length||!process.env.HK_DATABASE_URL)throw Error('invalid_arguments');
 db=makePool(process.env.HK_DATABASE_URL);
 const r=await planExistingCompaction(db,makeObjectStorage(objectStorageConfig()),source,{after:after||null});
 console.log(JSON.stringify({source,...r}));
}catch{console.error('Compaction witness generation failed; no source data modified.');process.exitCode=1;}
finally{await db?.end();}
