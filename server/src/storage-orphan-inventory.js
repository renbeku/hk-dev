// Explicit read-only operator report. No remote credentials or operations.
import { makePool } from './db.js';
import { orphanInventory } from './blob-storage.js';
let db;
try{
 const [age='168',...extra]=process.argv.slice(2);
 if(extra.length||!/^[0-9]+$/.test(age)||!process.env.HK_DATABASE_URL)throw Error('invalid_arguments');
 db=makePool(process.env.HK_DATABASE_URL);
 console.log(JSON.stringify({olderThanHours:Number(age),candidates:await orphanInventory(db,{olderThanHours:Number(age)})}));
}catch{console.error('Read-only orphan inventory failed; no cleanup attempted.');process.exitCode=1;}
finally{await db?.end();}
