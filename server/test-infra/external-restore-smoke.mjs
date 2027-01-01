// Opt-in integration only: uses the disposable hk_test database, synthetic
// pgadmin role, test TLS CA, local mock S3 and real pg_dump/pg_restore binaries.
// Never use against a real DB. It creates and removes only a unique test target.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setup, Client, Authenticator, cli, tokenFrom, ENV } from '../test/helpers.js';
import { buildApp } from '../src/app.js';
import { makePool, migrate } from '../src/db.js';
import { objectStorageConfig, makeObjectStorage, makeS3ObjectClient, objectKey, digest } from '../src/object-storage.js';
import { checkManaged, restoreManaged } from '../src/external-db.js';
import { planExistingCompaction, compactWitnessedBlob, rehydrateBlob } from '../src/blob-storage.js';
import { readBackground } from '../src/background-storage.js';
import { snapshotBackup, verifyExternalMedia, restoreExternalMedia } from '../src/external-media-backup.js';
import { encryptFile, decryptFile } from '../src/filecrypt.js';
if(process.env.HK_ISOLATED_RESTORE_TEST!=='1'||!process.env.HK_TEST_TLS_CA||!/^\d+$/.test(process.env.PGPORT||''))throw Error('Explicit disposable test fixture required');
// Optional scale fixture bypasses per-account upload caps via SQL, solely
// to exercise the dump, archive and restore path for an entire large bucket.
const externalCount=process.env.HK_TEST_LARGE_EXTERNAL_MEDIA==='1'?18000:2;
const major=process.env.HK_TEST_PG_MAJOR||'16';assert.ok(['16','18'].includes(major));
const port=Number(process.env.PGPORT),ca=encodeURIComponent(process.env.HK_TEST_TLS_CA);
const local=(role,pw,db)=>'postgres://'+role+':'+pw+'@localhost:'+port+'/'+db+'?sslmode=verify-full&sslrootcert='+ca;
const pretend=(role,pw,db)=>local(role,pw,db).replace('localhost','db.example.test');
const config=db=>({HK_DB_MODE:'external',HK_DB_EXPECTED_MAJOR:major,HK_APP_DB_ROLE:'hk_app',HK_DATABASE_URL:pretend('hk_app','hk_app',db),HK_MIGRATE_DATABASE_URL:pretend('hk','hk_test',db)});
const pf=u=>makePool(u.replace('db.example.test','localhost'));
async function fixtureConfig(db){
 const c=await checkManaged(config(db),{poolFactory:pf});
 // The exact SQL TLS/role validation above was real; allow loopback only
 // here through injection for the disposable smoke test.
 return {...c,app:{...c.app,host:'localhost'},owner:{...c.owner,host:'localhost'},appUrl:c.appUrl.replace('db.example.test','localhost'),ownerUrl:c.ownerUrl.replace('db.example.test','localhost')};
}
const realObjects=new Map();
const vars=Object.fromEntries(['system','medical'].flatMap(cls=>Object.entries({MODE:'prefer',ENDPOINT:'https://mock.example.test',REGION:'test-1',BUCKET:'hk-restore-'+cls,ACCESS_KEY:'dummy-'+cls,SECRET_KEY:'dummy-'+cls}).map(([k,v])=>['HK_OBJECT_'+cls.toUpperCase()+'_'+k,v])));
const storage=makeObjectStorage(objectStorageConfig(vars),{clientFactory:p=>makeS3ObjectClient(p,{fetchImpl:async(url,opts)=>{
 const key=new URL(url).pathname;
 if(opts.method==='PUT'){if(realObjects.has(key))return new Response(null,{status:412});realObjects.set(key,Buffer.from(opts.body));return new Response(null,{status:200});}
 if(!realObjects.has(key))return new Response(null,{status:404});
 return new Response(realObjects.get(key),{status:200});
}})});
const good=r=>{assert.equal(r.status,200,JSON.stringify(r.json));return r.json};
const dir=mkdtempSync(join(tmpdir(),'hk-real-restore-')),target='hk_restore_isolated_'+process.pid;
const admin=makePool(local('pgadmin','synthetic','postgres'));
let original,app,restored,targetCreated=false;
try{
 original=await setup();await original.app.close();app=await buildApp(original.cfg,original.db,{logger:false,objectStorage:storage});
 const key=new Authenticator(),owner=new Client(app),tok=tokenFrom(cli('owner-init','Synthetic Owner'));
 good(await owner.enroll(tok,key));good(await owner.enroll(tok,new Authenticator()));good(await owner.login(key));good(await owner.stepup(key));
 const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(150,37)]);
 const legacyImage=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(150,55)]);
 const legacy=good(await owner.post('/api/panel/settings/background',{data:legacyImage.toString('base64')}));
 assert.deepEqual((await original.db.query('SELECT data FROM background_images WHERE id=$1',[legacy.id])).rows[0].data,legacyImage);
 await app.close();app=await buildApp({...original.cfg,backgroundS3Only:true,medicalS3Only:true},original.db,{logger:false,objectStorage:storage});owner.app=app;
 const bg=good(await owner.post('/api/panel/settings/background',{data:png.toString('base64')}));
 const patient=new Client(app);good(await patient.post('/api/app/auth/sms/verify',{phone:'+37499700888',code:'123456',name:'Synthetic Patient'}));
 const ct=Buffer.alloc(513,99),enc=JSON.stringify({v:1,e:'AAAA',w:'BBBB',iv:'CCCC',miv:'DDDD',m:'EEEE'});
 const doc=good(await patient.req('POST','/api/app/me/documents?kind=file',ct,'application/octet-stream',{'x-hk-doc-enc':enc}));
 if(externalCount>2){
  const { rows }=await original.db.query(`WITH objects AS (
    INSERT INTO storage_objects(class,source_type,source_id,location_sha256,sha256,size_bytes,state,verified_at)
    SELECT 'medical','user_documents',gen_random_uuid(),$1,$2,$3,'verified',now() FROM generate_series(1,$4::int)
    RETURNING id,source_id
  )
  INSERT INTO user_documents(id,user_id,kind,mime,name,size,data,enc,storage_object_id)
  SELECT o.source_id,d.user_id,'file','application/octet-stream','',$3,NULL,d.enc,o.id
  FROM objects o CROSS JOIN user_documents d WHERE d.id=$5 RETURNING storage_object_id`,
  [storage.policy('medical').location,digest(ct),ct.length,externalCount-2,doc.id]);
  assert.equal(rows.length,externalCount-2);
  for(const row of rows)realObjects.set('/'+storage.policy('medical').bucket+'/'+objectKey(row.storage_object_id),ct);
 }
 const note=good(await owner.post('/api/panel/notes',{title:'Synthetic secret fixture',body:'Synthetic note content'}));
 const noteFile=good(await owner.upload('/api/panel/notes/'+note.id+'/files?name=synthetic.bin',Buffer.from('synthetic note file')));
 await app.close();app=null;
 const source=await fixtureConfig('hk_test');
 const count=await snapshotBackup({},join(dir,'db.dump'),join(dir,'media'),{check:async()=>source,storage});
 assert.equal(count,externalCount);const manifest=verifyExternalMedia(join(dir,'media'));assert.equal(manifest.length,externalCount);
 assert.ok(statSync(join(dir,'db.dump')).size>1000);
 const tar=join(dir,'archive.tar.gz'),encrypted=join(dir,'archive.enc'),decoded=join(dir,'decoded.tar.gz');
 assert.equal(spawnSync('tar',['-C',dir,'-czf',tar,'db.dump','media']).status,0);
 await encryptFile(tar,encrypted,ENV.HK_ENC_PUBLIC_KEY);
 await decryptFile(encrypted,decoded,ENV.HK_ENC_PRIVATE_KEY);
 assert.deepEqual(readFileSync(decoded),readFileSync(tar));
 const recovered=join(dir,'recovered');mkdirSync(recovered,{mode:0o700});
 assert.equal(spawnSync('tar',['-C',recovered,'-xzf',decoded]).status,0);
 const restoredDump=join(recovered,'db.dump'),restoredMedia=join(recovered,'media');
 assert.equal(verifyExternalMedia(restoredMedia).length,externalCount);
 console.log('Actual pg_dump from real PostgreSQL snapshot + '+externalCount+' external files, encrypted and authenticated archive.');
 await admin.query('CREATE DATABASE '+target+' OWNER hk');targetCreated=true;
 await admin.query('REVOKE ALL ON DATABASE '+target+' FROM PUBLIC');await admin.query('GRANT CONNECT ON DATABASE '+target+' TO hk_app');
 const destination=await fixtureConfig(target),sha=createHash('sha256').update(readFileSync(restoredDump)).digest('hex');
 await restoreManaged({},restoredDump,{targetHost:'localhost',targetDatabase:target,expectedSha:sha,confirmed:true},{check:async()=>destination});
 // No fake pg_restore: verify schema and grants on the restored database.
 await migrate({migrateUrl:destination.ownerUrl,appRole:'hk_app'});
 const targetDb=makePool(destination.appUrl),targetOwner=makePool(destination.ownerUrl);
 try{
  const tables=(await original.db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename<>'schema_migrations' ORDER BY tablename")).rows;
  for(const {tablename} of tables){
   assert.match(tablename,/^[a-z_][a-z0-9_]*$/);
   const a=(await original.db.query('SELECT count(*)::int n FROM '+tablename)).rows[0].n;
   const b=(await targetDb.query('SELECT count(*)::int n FROM '+tablename)).rows[0].n;
   assert.equal(b,a,'row count '+tablename);
  }
  console.log('Actual pg_restore complete; all '+tables.length+' application table row counts match.');
  for(const e of manifest){const k='/'+storage.policy(e.class).bucket+'/'+objectKey(e.id);assert.ok(realObjects.delete(k));}
  assert.equal(await restoreExternalMedia(targetOwner,storage,restoredMedia),externalCount);
  restored=await buildApp({...original.cfg,databaseUrl:destination.appUrl,backgroundS3Only:true,medicalS3Only:true},targetDb,{logger:false,objectStorage:storage});
  const newOwner=new Client(restored);good(await newOwner.login(key));good(await newOwner.stepup(key));
  assert.deepEqual((await restored.inject({method:'GET',url:bg.url})).rawPayload,png);
  const samePatient=new Client(restored);samePatient.jar={...patient.jar};assert.deepEqual((await samePatient.get(doc.url)).raw,ct);
  assert.deepEqual((await newOwner.get('/api/panel/notes/files/'+noteFile.id)).raw,Buffer.from('synthetic note file'));
  console.log('Restored owner passkey, same patient session, external S3 background and ciphertext, and encrypted legacy owner note bytes.');
  // A candidate witness is generated from the restored backup copy, never
  // the source being compacted. Only this synthetic old file is modified.
  const proof=(await planExistingCompaction(targetOwner,storage,'background_images',{limit:50})).objects.find(x=>x.id===legacy.id);
  assert.ok(proof);
  assert.deepEqual(await compactWitnessedBlob(original.db,storage,{...proof,sha:'0'.repeat(64)}),{state:'source_changed'});
  assert.deepEqual(await compactWitnessedBlob(original.db,storage,proof),{state:'external'});
  assert.equal((await original.db.query('SELECT data FROM background_images WHERE id=$1',[legacy.id])).rows[0].data,null);
  assert.deepEqual((await readBackground(original.db,storage,legacy.id)).data,legacyImage);
  assert.deepEqual((await targetDb.query('SELECT data FROM background_images WHERE id=$1',[legacy.id])).rows[0].data,legacyImage,'restored backup still holds original legacy bytes');
  assert.deepEqual(await rehydrateBlob(original.db,storage,'background_images',legacy.id),{state:'rehydrated'});
  assert.deepEqual((await original.db.query('SELECT data FROM background_images WHERE id=$1',[legacy.id])).rows[0].data,legacyImage);
  console.log('Witness from restored backup: wrong checksum rejected, one old synthetic file compacted and exactly rehydrated; independent backup stayed intact.');
 }finally{await restored?.close();restored=null;await targetDb.end();await targetOwner.end();}
}finally{
 await app?.close();await original?.db.end();await restored?.close();
 if(targetCreated)await admin.query('DROP DATABASE '+target);
 await admin.end();rmSync(dir,{recursive:true,force:true});
}
