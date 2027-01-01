import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import { setup, Client, Authenticator, cli, tokenFrom, ENV } from './helpers.js';
import { makeObjectStorage, objectStorageConfig, makeS3ObjectClient, digest } from '../src/object-storage.js';
import { mirrorBackground, backfillBackgrounds } from '../src/background-storage.js';
import { buildApp } from '../src/app.js';
import { makePool } from '../src/db.js';
import { snapshotBackup, verifyExternalMedia, restoreExternalMedia } from '../src/external-media-backup.js';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let app,db,cfg,owner,guest,enabled,mode='prefer',network='ok',remoteReads=0,remoteWrites=0;
const objects=new Map();
const config=objectStorageConfig({
 HK_OBJECT_SYSTEM_MODE:'prefer',HK_OBJECT_SYSTEM_ENDPOINT:'https://mock.example.test',
 HK_OBJECT_SYSTEM_REGION:'test-1',HK_OBJECT_SYSTEM_BUCKET:'synthetic-system',HK_OBJECT_SYSTEM_ACCESS_KEY:'mock-system',HK_OBJECT_SYSTEM_SECRET_KEY:'dummy'
});
const fake=async(url,opts)=>{
 const key=new URL(url).pathname;
 if(opts.method==='PUT'){
  remoteWrites++;
  if(network==='down') throw Error('local mock offline');
  if(objects.has(key)) return new Response(null,{status:412});
  objects.set(key,Buffer.from(opts.body));
  if(network==='lost') throw Error('lost reply');
  return new Response(null,{status:200});
 }
 remoteReads++;
 if(network==='down') throw Error('local mock offline');
 if(!objects.has(key)) return new Response(null,{status:404});
 if(network==='corrupt') return new Response(Buffer.alloc(objects.get(key).length,8),{status:200});
 return new Response(objects.get(key),{status:200});
};
const storage=makeObjectStorage(config,{clientFactory:p=>makeS3ObjectClient(p,{fetchImpl:fake})});
// Mutable test-only flags simulate restarting with changed mode, not a public API.
const injected={policy:cls=>({...storage.policy(cls),mode:cls==='system'?mode:'legacy'}),client:cls=>storage.client(cls)};
const png=(n=1)=>Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(150,n)]);
const good=r=>{assert.equal(r.status,200,JSON.stringify(r.json));return r.json;};
const upload=async b=>good(await owner.post('/api/panel/settings/background',{data:b.toString('base64')}));
const read=async url=>app.inject({method:'GET',url});
const row=async id=>(await db.query('SELECT storage_object_id,data FROM background_images WHERE id=$1',[id])).rows[0];
before(async()=>{
 ({app,db,cfg}=await setup()); await app.close();
 app=await buildApp(cfg,db,{logger:false,objectStorage:injected});
 owner=new Client(app);guest=new Client(app);
 const k=new Authenticator(), t=tokenFrom(cli('owner-init','Synthetic Owner'));
 good(await owner.enroll(t,k));good(await owner.enroll(t,new Authenticator()));good(await owner.login(k));good(await owner.stepup(k));
});
after(async()=>{await app?.close();await db?.end();});
test('legacy upload works without external traffic; existing data is backfilled without changing public URL',async()=>{
 mode='legacy';
 const w=remoteWrites,r=remoteReads,b=png(1),x=await upload(b);
 assert.equal((await row(x.id)).storage_object_id,null);
 assert.deepEqual((await read(x.url)).rawPayload,b);assert.equal(remoteWrites,w);assert.equal(remoteReads,r);
 mode='prefer';
 const copy=await backfillBackgrounds(db,injected,{limit:50});assert.ok(copy.results.some(y=>y.id===x.id&&y.state==='verified'));
 const first=(await row(x.id)).storage_object_id;assert.ok(first);
 assert.deepEqual((await read(x.url)).rawPayload,b);
 await mirrorBackground(db,injected,x.id);
 assert.equal((await row(x.id)).storage_object_id,first);
 assert.equal((await db.query('SELECT count(*)::int n FROM storage_objects WHERE source_id=$1',[x.id])).rows[0].n,1);
});
test('owner only, new upload verified and public response unchanged; corruption/outage fall back to current PostgreSQL bytes',async()=>{
 assert.equal((await guest.post('/api/panel/settings/background',{data:png().toString('base64')})).status,401);
 mode='prefer'; network='ok';const b=png(2),x=await upload(b);
 const object=(await db.query('SELECT state,sha256,size_bytes FROM storage_objects WHERE source_id=$1',[x.id])).rows[0];
 assert.equal(object.state,'verified');assert.equal(object.sha256,digest(b));assert.equal(Number(object.size_bytes),b.length);
 const start=remoteReads;let y=await read(x.url);assert.deepEqual(y.rawPayload,b);assert.equal(y.headers['content-type'],'image/png');assert.equal(remoteReads,start+1);
 network='corrupt';y=await read(x.url);assert.deepEqual(y.rawPayload,b);
 network='down';y=await read(x.url);assert.deepEqual(y.rawPayload,b);
 network='ok';
});
test('lost reply and failure leave an eligible pending record; retry attaches same object without data loss',async()=>{
 mode='mirror'; network='lost';const b=png(3),x=await upload(b);
 let r=await row(x.id);assert.equal(r.storage_object_id,null);assert.deepEqual(r.data,b);
 const o=(await db.query('SELECT id,state FROM storage_objects WHERE source_id=$1',[x.id])).rows[0];assert.equal(o.state,'pending');
 assert.deepEqual((await read(x.url)).rawPayload,b);
 network='ok';const results=await Promise.all([mirrorBackground(db,injected,x.id),mirrorBackground(db,injected,x.id)]);
 assert.ok(results.every(z=>z.state==='verified'));assert.equal((await row(x.id)).storage_object_id,o.id);
 assert.equal((await db.query('SELECT count(*)::int n FROM storage_objects WHERE source_id=$1',[x.id])).rows[0].n,1);
 mode='prefer';assert.deepEqual((await read(x.url)).rawPayload,b);
});
test('changed or deleted source cannot be resurrected by old S3 reference; pending copy retained for review',async()=>{
 mode='prefer'; network='ok'; const b=png(4),x=await upload(b);
 const original=(await row(x.id)).storage_object_id;
 const newer=png(5);await db.query('UPDATE background_images SET data=$2 WHERE id=$1',[x.id,newer]);
 assert.deepEqual((await read(x.url)).rawPayload,newer,'stale reference ignored');
 await mirrorBackground(db,injected,x.id);assert.notEqual((await row(x.id)).storage_object_id,original);
 const y=await owner.post('/api/panel/settings/backgrounds/'+x.id+'/delete',{reason:'Synthetic deletion'});
 assert.equal(y.status,200);assert.equal((await read(x.url)).statusCode,404);
 assert.equal((await mirrorBackground(db,injected,x.id)).state,'missing');
 assert.equal((await db.query('SELECT count(*)::int n FROM storage_objects WHERE source_id=$1',[x.id])).rows[0].n,2,'no automatic object deletion');
});

test('deletion during copy cannot attach an orphan or make the public URL reappear',async()=>{
 mode='legacy';const b=png(6),x=await upload(b);mode='prefer';
 let started,finish;const ready=new Promise(r=>{started=r}), gate=new Promise(r=>{finish=r});
 const gateClient={...injected,client:cls=>({putVerified:async(...args)=>{started();await gate;return injected.client(cls).putVerified(...args);}})};
 const copy=mirrorBackground(db,gateClient,x.id);
 await ready;
 const result=await owner.post('/api/panel/settings/backgrounds/'+x.id+'/delete',{reason:'Synthetic concurrent deletion'});
 assert.equal(result.status,200);
 finish();assert.deepEqual(await copy,{state:'source_changed'});
 assert.equal((await read(x.url)).statusCode,404);
 const object=(await db.query('SELECT state FROM storage_objects WHERE source_id=$1',[x.id])).rows[0];
 assert.equal(object.state,'pending');
});

test('explicit external-only pilot writes new backgrounds only to verified S3, fails closed on outage',async()=>{
 await app.close();app=await buildApp({...cfg,backgroundS3Only:true},db,{logger:false,objectStorage:injected});
 owner.app=app;guest.app=app;mode='prefer';network='ok';
 const b=png(12),x=await upload(b),r=await row(x.id);
 assert.equal(r.data,null);assert.ok(r.storage_object_id);
 const o=(await db.query('SELECT state,sha256,size_bytes FROM storage_objects WHERE id=$1',[r.storage_object_id])).rows[0];
 assert.equal(o.state,'verified');assert.equal(o.sha256,digest(b));assert.equal(Number(o.size_bytes),b.length);
 assert.deepEqual((await read(x.url)).rawPayload,b);
 assert.equal((await mirrorBackground(db,injected,x.id)).state,'external');
 const oldCount=(await db.query('SELECT count(*)::int n FROM background_images')).rows[0].n;
 network='down';
 assert.equal((await read(x.url)).statusCode,503,'remote-only file must not look absent or successful');
 assert.equal((await owner.post('/api/panel/settings/background',{data:png(13).toString('base64')})).status,503);
 assert.equal((await db.query('SELECT count(*)::int n FROM background_images')).rows[0].n,oldCount,'failed upload has no published row');
 network='corrupt';assert.equal((await read(x.url)).statusCode,503);
 network='ok';assert.deepEqual((await read(x.url)).rawPayload,b);
 mode='legacy';assert.equal((await read(x.url)).statusCode,503,'wrong configuration cannot hide a verified external-only row');
 mode='prefer';assert.deepEqual((await read(x.url)).rawPayload,b);
 const del=await owner.post('/api/panel/settings/backgrounds/'+x.id+'/delete',{reason:'Synthetic deletion'});assert.equal(del.status,200);
 assert.equal((await read(x.url)).statusCode,404);
});

test('same real PostgreSQL snapshot: external-only object backup is independently restorable and excludes later writes',async()=>{
 mode='prefer';network='ok';
 const first=await upload(png(15)),r=await row(first.id);
 assert.equal(r.data,null);
 const dir=mkdtempSync(join(tmpdir(),'hk-media-backup-')),out=join(dir,'db.dump'),media=join(dir,'media');
 const ownerUrl=ENV.HK_MIGRATE_DATABASE_URL,c={ownerUrl};
 let later;
 try{
  const count=await snapshotBackup({},out,media,{check:async()=>c,storage:injected,dump:async(_env,path,{snapshot})=>{
    assert.match(snapshot,/^[0-9A-F]{8}-[0-9A-F]{8}-[0-9]+$/i);
    const pool=makePool(ownerUrl),q=await pool.connect();
    try{
      await q.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      await q.query("SET TRANSACTION SNAPSHOT '"+snapshot+"'");
      const n=(await q.query('SELECT count(*)::int n FROM background_images WHERE data IS NULL')).rows[0].n;
      assert.equal(n,1);
      later=await upload(png(16));
      assert.equal((await q.query('SELECT count(*)::int n FROM background_images WHERE data IS NULL')).rows[0].n,1);
      await q.query('COMMIT');
      writeFileSync(path,'synthetic dump fixture, actual pg_dump unavailable',{mode:0o600});
    }finally{q.release();await pool.end();}
  }});
  assert.equal(count,1);
  const manifest=verifyExternalMedia(media);
  assert.equal(manifest.length,1);assert.equal(manifest[0].source_id,first.id);assert.equal(manifest[0].id,r.storage_object_id);
  assert.deepEqual(readFileSync(join(media,r.storage_object_id+'.bin')),png(15));
  await assert.rejects(()=>restoreExternalMedia(db,injected,media),/invalid_external_media_manifest/,'later write prevents restore against wrong snapshot');
  good(await owner.post('/api/panel/settings/backgrounds/'+later.id+'/delete',{reason:'Synthetic post-snapshot cleanup'}));
  const remoteKey=[...objects.keys()].find(k=>k.endsWith('/'+r.storage_object_id));
  assert.ok(remoteKey);objects.delete(remoteKey);
  assert.equal((await read(first.url)).statusCode,503);
  assert.equal(await restoreExternalMedia(db,injected,media),1);
  assert.deepEqual((await read(first.url)).rawPayload,png(15));
  const f=join(media,r.storage_object_id+'.bin');writeFileSync(f,Buffer.alloc(png(15).length,0));
  assert.throws(()=>verifyExternalMedia(media),/invalid_external_media_manifest/);
  writeFileSync(f,png(15));assert.equal(verifyExternalMedia(media).length,1);
  network='down';
  const badOut=join(dir,'bad.dump'),badMedia=join(dir,'bad-media');
  await assert.rejects(()=>snapshotBackup({},badOut,badMedia,{check:async()=>c,storage:injected,dump:async(_env,path)=>writeFileSync(path,'fixture',{mode:0o600})}));
  assert.equal(existsSync(badOut),false);assert.equal(existsSync(badMedia),false);
 }finally{network='ok';rmSync(dir,{recursive:true,force:true});}
});
