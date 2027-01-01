import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {setup,Client,Authenticator,cli,tokenFrom,decide,ENV} from './helpers.js';
import { exportExternalMedia,verifyExternalMedia,restoreExternalMedia } from '../src/external-media-backup.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {hmac} from '../src/crypto.js';
import {mirrorBlob,inventoryBlobs,backfillBlobs,storageSources,rehydrateBlob,orphanInventory} from '../src/blob-storage.js';
import {buildApp} from '../src/app.js';
import {objectStorageConfig,makeObjectStorage,makeS3ObjectClient,digest} from '../src/object-storage.js';

let app,db,cfg,owner,seller,doctor,other,doctorId,sellerId;
let gate=null,breakRanges=false;const remote=new Map(),calls=[];
const config=objectStorageConfig(Object.fromEntries(['market','feed','profiles','organizations','medical','messenger','system'].flatMap(cls=>Object.entries({MODE:'prefer',ENDPOINT:'https://mock.example.test',REGION:'test-1',BUCKET:'hk-'+cls,ACCESS_KEY:'dummy-'+cls,SECRET_KEY:'synthetic-'+cls}).map(([k,v])=>['HK_OBJECT_'+cls.toUpperCase()+'_'+k,v]))));
const fake=async(url,opts)=>{
 const key=new URL(url).pathname;calls.push([opts.method,key]);
 if(opts.method==='PUT'){
   if(remote.has(key))return new Response(null,{status:412});
   remote.set(key,Buffer.from(opts.body));return new Response(null,{status:200});
 }
 if(gate && key.startsWith(gate.prefix)){const g=gate;gate=null;g.start();await g.wait;}
 if(!remote.has(key))return new Response(null,{status:404});
 const b=remote.get(key);
 if(opts.headers.range){
  if(breakRanges)return new Response(null,{status:503});
  const m=/^bytes=(\d+)-(\d+)$/.exec(opts.headers.range);
  assert.ok(m);const start=Number(m[1]),end=Number(m[2]);
  calls.push(['RANGE',key,start,end]);
  return new Response(b.subarray(start,end+1),{status:206,headers:{'content-range':`bytes ${start}-${end}/${b.length}`}});
 }
 return new Response(b,{status:200});
};
const storage=makeObjectStorage(config,{clientFactory:p=>makeS3ObjectClient(p,{fetchImpl:fake})});
const good=r=>{assert.equal(r.status,200,JSON.stringify(r.json));return r.json;};
const PNG=n=>Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.alloc(150,n)]);
const A='/clinic/api/app/clinic',M='/clinic/api/app/market';
async function enroll(c,role,phone){
 good(await c.post('/api/app/auth/sms/verify',{phone,code:'123456',role,name:'Synthetic '+role}));
 const id=(await db.query('SELECT id FROM users WHERE phone_hash=$1',[hmac(ENV.HK_HMAC_KEY,phone)])).rows[0].id;
 if(role!=='patient')await db.query("INSERT INTO subscriptions(user_id,plan_id,effective_at) VALUES($1,'pro',now()-interval '1 minute')",[id]);
 return id;
}
before(async()=>{
 ({app,db,cfg}=await setup());await app.close();app=await buildApp(cfg,db,{logger:false,objectStorage:storage});
 owner=new Client(app);const k=new Authenticator(),t=tokenFrom(cli('owner-init','Synthetic Owner'));
 good(await owner.enroll(t,k));good(await owner.enroll(t,new Authenticator()));good(await owner.login(k));good(await owner.stepup(k));
 doctor=new Client(app);doctorId=await enroll(doctor,'doctor','+37499700511');other=new Client(app);await enroll(other,'patient','+37499700512');
 const id=good(await owner.post('/api/panel/clinics',{kind:'pharmacy',legalName:'Synthetic Pharmacy',name:'Synthetic Pharmacy',city:'Yerevan',email:'synthetic@example.test',timezone:'Asia/Yerevan',currency:'AMD',licenseNo:'SYN',licenseUntil:'2030-01-01',owner:{name:'Synthetic Owner',phone:'+37499111112'}})).id;
 sellerId=id;const mid=good(await owner.get('/api/panel/clinics/'+id)).members[0].id,key=good(await owner.post('/api/panel/clinics/'+id+'/members/'+mid+'/key',{identity:'document'})).code;
 seller=new Client(app);const a=new Authenticator(),s=good(await seller.post(A+'/activate',{key}));
 good(await seller.post(A+'/activate/finish',{ticket:s.ticket,response:a.create(s.options),device:'Synthetic',terms:true,phone:'+37477123456'}));
 const opt=good(await seller.post(A+'/unlock/options'));good(await seller.post(A+'/unlock',{challengeId:opt.challengeId,response:a.get(opt.options)}));
 good(await owner.post('/api/panel/clinics/'+id+'/status',{status:'active',reason:'Synthetic approval'}));
 await db.query("INSERT INTO subscriptions(user_id,plan_id,effective_at) VALUES($1,'pro',now()-interval '1 minute')",[id]);
});
after(async()=>{await app?.close();await db?.end();});
test('market mirrors photos into market only, preserves private/moderator/public visibility and denies read after hide during S3 GET',async()=>{
 const b=PNG(1),photo=good(await seller.upload(M+'/photos',b)).id;
 const obj=(await db.query('SELECT o.class,o.state,o.sha256 FROM product_photos p JOIN storage_objects o ON o.id=p.storage_object_id WHERE p.id=$1',[photo])).rows[0];
 assert.deepEqual(obj,{class:'market',state:'verified',sha256:digest(b)});
 assert.deepEqual((await seller.get(M+'/photo/'+photo)).raw,b);
 const before=calls.length;
 assert.equal((await other.get('/api/app/market/photo/'+photo)).status,404);
 assert.equal((await other.get('/api/public/market/photo/'+photo)).status,404);
 assert.equal(calls.length,before,'no S3 read for unauthorized user');
 const item=good(await seller.post(M+'/products',{title:'Synthetic orthopedic pillow',category:'Ортопедия',price:45,photos:[photo]})).id;
 assert.deepEqual((await owner.get('/api/panel/market/photo/'+photo)).raw,b);
 good(await decide(owner,'market',item,'approve'));
 assert.deepEqual((await other.get('/api/public/market/photo/'+photo)).raw,b);
 let start,finish;const ready=new Promise(r=>start=r),wait=new Promise(r=>finish=r);
 gate={prefix:'/hk-market/',start,wait};
 const req=other.get('/api/public/market/photo/'+photo);
 await ready;
 let hidden;
 try {hidden=await seller.post(M+'/products/'+item+'/hide',{hidden:true});}
 finally {finish();}
 good(hidden);assert.equal((await req).status,404);
 assert.equal((await other.get('/api/public/market/photo/'+photo)).status,404);
 assert.deepEqual((await seller.get(M+'/photo/'+photo)).raw,b);
});
test('post draft photos use feed bucket, only author/moderator can read, approval remains compatible',async()=>{
 const b=PNG(2),photo=good(await doctor.upload('/api/app/posts/photos',b)).id;
 const o=(await db.query('SELECT o.class,o.state,o.sha256 FROM user_post_photos p JOIN storage_objects o ON o.id=p.storage_object_id WHERE p.id=$1',[photo])).rows[0];
 assert.deepEqual(o,{class:'feed',state:'verified',sha256:digest(b)});
 assert.deepEqual((await doctor.get('/api/app/posts/photo/'+photo)).raw,b);
 assert.equal((await other.get('/api/app/posts/photo/'+photo)).status,404);
 assert.equal((await owner.get('/api/panel/posts/photo/'+photo)).status,404,'unattached draft not in moderator queue');
 const id=good(await doctor.post('/api/app/posts',{body:'Synthetic post',photos:[photo]})).id;
 assert.deepEqual((await owner.get('/api/panel/posts/photo/'+photo)).raw,b);
 good(await decide(owner,'posts',id,'approve'));
 const row=(await db.query('SELECT post_id FROM user_posts WHERE id=$1',[id])).rows[0];
 const media=(await db.query('SELECT media_id FROM hk_post_media WHERE post_id=$1',[row.post_id])).rows[0].media_id;
 assert.deepEqual((await owner.get('/api/panel/posts/photo/'+media)).raw,b);
 const pub=(await db.query('SELECT o.class,o.state,o.sha256 FROM hk_media m JOIN storage_objects o ON o.id=m.storage_object_id WHERE m.id=$1',[media])).rows[0];
 assert.deepEqual(pub,{class:'feed',state:'verified',sha256:digest(b)});
 const count=calls.length;
 assert.deepEqual((await doctor.get('/api/app/hk/media/'+media)).raw,b);
 assert.ok(calls.slice(count).some(c=>c[0]==='RANGE'&&c[1].startsWith('/hk-feed/')));
 assert.equal((await doctor.get('/api/app/posts/photo/'+photo)).status,404);
 assert.ok([...remote.keys()].some(k=>k.startsWith('/hk-market/')));
 assert.ok([...remote.keys()].some(k=>k.startsWith('/hk-feed/')));
});

test('public profiles and organization galleries use separate buckets; hiding during read is enforced',async()=>{
 const a=PNG(3),b=PNG(4);
 await db.query('UPDATE users SET opened_at=now(),closed_at=NULL WHERE id=ANY($1::uuid[])',[[doctorId,sellerId]]);
 good(await owner.put('/api/panel/profiles/'+doctorId+'/page',{nick:'pilot_doctor',published:true,reason:'Synthetic pub'}));
 const d=good(await owner.upload('/api/panel/profiles/'+doctorId+'/media?kind=gallery',a));
 const c=good(await owner.upload('/api/panel/profiles/'+sellerId+'/media?kind=gallery',b));
 const rows=(await db.query('SELECT p.id,o.class FROM profile_media p JOIN storage_objects o ON o.id=p.storage_object_id WHERE p.id=ANY($1::uuid[])',[[d.id,c.id]])).rows;
 assert.equal(rows.find(x=>x.id===d.id).class,'profiles');assert.equal(rows.find(x=>x.id===c.id).class,'organizations');
 assert.deepEqual((await other.get(d.url)).raw,a);
 assert.deepEqual((await other.get('/api/app/profile-media/'+c.id)).raw,b);
 let start,finish;const ready=new Promise(r=>start=r),wait=new Promise(r=>finish=r);
 gate={prefix:'/hk-profiles/',start,wait};
 const req=other.get(d.url);await ready;
 let hide;try{hide=await owner.put('/api/panel/profiles/'+doctorId+'/page',{published:false,reason:'Synthetic hide'});}finally{finish();}
 good(hide);assert.equal((await req).status,404);
 assert.equal((await other.get(d.url)).status,404);
});
test('approved user avatar mirrored by role; replacement cannot return stale bytes and public status stays enforced',async()=>{
 const img=PNG(5),n=PNG(6);
 const update=async b=>{
  assert.equal((await doctor.upload('/api/app/me/avatar',b)).status,200);
  const r=(await db.query("SELECT id FROM profile_change_requests WHERE user_id=$1 AND status='pending'",[doctorId])).rows[0];
  const pending=(await db.query('SELECT o.class,o.state,o.sha256 FROM profile_change_requests p JOIN storage_objects o ON o.id=p.storage_object_id WHERE p.id=$1',[r.id])).rows[0];
  assert.deepEqual(pending,{class:'profiles',state:'verified',sha256:digest(b)});
  assert.deepEqual((await owner.get('/api/panel/profile-changes/'+r.id+'/photo')).raw,b);
  assert.ok([401,403].includes((await other.get('/api/panel/profile-changes/'+r.id+'/photo')).status));
  good(await decide(owner,'profile-changes',r.id,'approve'));
  const until=Date.now()+5000;
  while(Date.now()<until){
   const o=(await db.query(`SELECT o.id,o.class,o.sha256 FROM user_avatars a JOIN storage_objects o ON o.id=a.storage_object_id WHERE a.user_id=$1`,[doctorId])).rows[0];
   if(o?.sha256===digest(b)){assert.equal(o.class,'profiles');return o.id;}
   await new Promise(r=>setTimeout(r,20));
  }throw Error('avatar mirror not verified');
 };
 const first=await update(img),second=await update(n);assert.notEqual(first,second);
 assert.deepEqual((await other.get('/api/app/user-avatar/'+doctorId)).raw,n);
 assert.equal((await other.get('/api/public/user-avatar/'+doctorId)).status,404);
 assert.deepEqual((await owner.get('/api/panel/accounts/'+doctorId+'/photo')).raw,n);
});
test('organization staff photo is copied as ciphertext only and served via authorized decrypt path',async()=>{
 const b=PNG(7),me=good(await seller.get(A+'/me')),member=me.member.id;
 const r=good(await seller.upload(A+'/me/photo',b));assert.ok(r.photo);
 const o=(await db.query('SELECT p.data_enc,o.id,o.sha256,o.class FROM clinic_photos p JOIN storage_objects o ON o.id=p.storage_object_id WHERE p.member_id=$1',[member])).rows[0];
 assert.equal(o.class,'organizations');assert.equal(o.sha256,digest(o.data_enc));assert.notDeepEqual(o.data_enc,b);
 assert.deepEqual(remote.get('/hk-organizations/objects/'+o.id),o.data_enc,'ciphertext bytes exactly preserved');
 assert.deepEqual((await seller.get(A+'/photo/'+member)).raw,b);
 assert.notEqual((await other.get('/api/app/clinic/photo/'+member)).status,200);
 assert.deepEqual((await owner.get('/api/panel/clinics/'+sellerId+'/members/'+member+'/photo')).raw,b);
});

test('medical object storage mirrors only existing encrypted documents; no cross-account reads or plaintext uploads',async()=>{
 const ct=Buffer.from('synthetic opaque encrypted payload'),env=JSON.stringify({v:1,e:'AAAA',w:'BBBB',iv:'CCCC',miv:'DDDD',m:'EEEE'});
 const raw=Buffer.from('%PDF-1.4 synthetic plain document');
 const legacy=good(await other.upload('/api/app/me/documents?name=synthetic.pdf',raw));
 const pending=await mirrorBlob(db,storage,'user_documents',legacy.id);assert.equal(pending.state,'legacy');
 assert.equal((await db.query('SELECT storage_object_id FROM user_documents WHERE id=$1',[legacy.id])).rows[0].storage_object_id,null);
 const doc=good(await other.req('POST','/api/app/me/documents?kind=file',ct,'application/octet-stream',{'x-hk-doc-enc':env}));
 const o=(await db.query('SELECT o.id,o.class,o.sha256 FROM user_documents d JOIN storage_objects o ON o.id=d.storage_object_id WHERE d.id=$1',[doc.id])).rows[0];
 assert.equal(o.class,'medical');assert.deepEqual(remote.get('/hk-medical/objects/'+o.id),ct);
 assert.deepEqual((await other.get(doc.url)).raw,ct);
 assert.equal((await other.get(doc.url)).headers['cache-control'],'private, no-store');
 const before=calls.length;assert.equal((await doctor.get(doc.url)).status,404);assert.equal(calls.length,before);
 good(await other.req('PUT',legacy.url,ct,'application/octet-stream',{'x-hk-doc-enc':env}));
 assert.ok((await db.query('SELECT storage_object_id FROM user_documents WHERE id=$1',[legacy.id])).rows[0].storage_object_id);
 assert.deepEqual((await other.get(legacy.url)).raw,ct);
});
test('review documents: only ciphertext in medical bucket and existing moderator decrypt/audit permissions',async()=>{
 const raw=Buffer.from('%PDF-1.4 synthetic review fixture');
 const up=good(await other.upload('/api/app/reviews/docs?name=synthetic.pdf',raw));
 const row=(await db.query('SELECT d.data,d.name,d.enc,o.id,o.class,o.sha256 FROM review_docs d JOIN storage_objects o ON o.id=d.storage_object_id WHERE d.id=$1',[up.id])).rows[0];
 assert.equal(row.enc,1);assert.equal(row.class,'medical');assert.notDeepEqual(row.data,raw);
 assert.deepEqual(remote.get('/hk-medical/objects/'+row.id),row.data);assert.equal(row.sha256,digest(row.data));
 assert.equal((await owner.get('/api/panel/reviews/docs/'+up.id)).status,404,'unattached upload not available');
 const review=good(await other.post('/api/app/reviews',{profileId:doctorId,rating:5,body:'Synthetic visit with verified document.',visitDate:new Date(Date.now()-86400000).toISOString().slice(0,10),docIds:[up.id]}));
 const docs=good(await owner.get('/api/panel/reviews/'+review.id+'/docs'));assert.equal(docs[0].name,'synthetic.pdf');
 assert.deepEqual((await owner.get('/api/panel/reviews/docs/'+up.id)).raw,raw);
 const before=calls.length;assert.equal((await doctor.get('/api/panel/reviews/docs/'+up.id)).status,401);assert.equal(calls.length,before);
});

test('encrypted messenger attachment: verified bounded ranges, participant-only download, safe failure fallback',async()=>{
 const chat=good(await other.post('/api/app/chats',{to:doctorId})).id;
 good(await other.post('/api/app/chats/'+chat+'/messages',{type:'text',enc:'syntheticOpaqueEncryptedMessage'.padEnd(45,'X')}));
 good(await doctor.post('/api/app/chats/'+chat+'/messages',{type:'text',enc:'syntheticOpaqueReply'.padEnd(45,'X')}));
 const bytes=Buffer.concat([Buffer.alloc(1024*1024,17),Buffer.alloc(1024*1024,27),Buffer.alloc(123,31)]);
 const up=good(await other.upload('/api/app/chats/'+chat+'/media?enc=1&kind=video',bytes));
 const url='/api/app/chats/media/'+up.id;
 const obj=(await db.query('SELECT o.id,o.class,o.chunk_hashes,o.sha256 FROM chat_media m JOIN storage_objects o ON o.id=m.storage_object_id WHERE m.id=$1',[up.id])).rows[0];
 assert.equal(obj.class,'messenger');assert.equal(obj.chunk_hashes.length,3);assert.equal(obj.sha256,digest(bytes));
 assert.deepEqual(remote.get('/hk-messenger/objects/'+obj.id),bytes);
 const before=calls.length;
 assert.notEqual((await seller.get(url)).status,200);
 assert.equal(calls.length,before);
 const got=await doctor.get(url);
 assert.equal(got.status,200);assert.deepEqual(got.raw,bytes);
 assert.equal(calls.filter(x=>x[0]==='RANGE'&&x[1].endsWith(obj.id)).length,3);
 breakRanges=true;
 try {const fallback=await doctor.get(url);assert.equal(fallback.status,200);assert.deepEqual(fallback.raw,bytes);} finally {breakRanges=false;}
 const msg=good(await other.post('/api/app/chats/'+chat+'/messages',{type:'video',mediaId:up.id,enc:'syntheticOpaqueAttachment'.padEnd(45,'X')}));
 assert.equal(msg.media.id,up.id);
});

test('HK page files use system and mixed chat/feed files remain in DB',async()=>{
 const b=PNG(8),id=good(await owner.upload('/api/panel/hk/media?name=brand.png',b)).id;
 assert.equal((await mirrorBlob(db,storage,'hk_media',id)).state,'legacy','unreferenced media remains local');
 good(await owner.put('/api/panel/hk/page',{avatar:id,photos:[id],reason:'Synthetic brand'}));
 const obj=(await db.query('SELECT o.class,o.state FROM hk_media m JOIN storage_objects o ON o.id=m.storage_object_id WHERE m.id=$1',[id])).rows[0];
 assert.deepEqual(obj,{class:'system',state:'verified'});
 assert.deepEqual((await other.get('/api/public/hk-avatar')).raw,b);
 assert.deepEqual((await other.get('/api/public/hk-page/photo/'+id)).raw,b);
 const chat=good(await owner.upload('/api/panel/hk/media?name=message.png',PNG(9))).id;
 const msg={channels:['chat','feed'],body:'Synthetic service announcement',audience:{type:'all'},mediaIds:[chat],location:null};
 const preview=good(await owner.post('/api/panel/hk/messages/preview',msg));
 good(await owner.post('/api/panel/hk/messages',{...msg,confirm:true,confirmToken:preview.confirmToken}));
 assert.equal((await mirrorBlob(db,storage,'hk_media',chat)).state,'legacy','mixed references never mirrored');
 assert.equal((await db.query('SELECT storage_object_id FROM hk_media WHERE id=$1',[chat])).rows[0].storage_object_id,null);
 assert.deepEqual((await other.get('/api/app/hk/media/'+chat)).raw,PNG(9));
});

test('panel staff and owner avatars remain restricted and mirrored',async()=>{
 const img=PNG(12);
 const inv=good(await owner.post('/api/panel/admins/invite',{name:'Synthetic Admin',permissions:['records']}));
 const adm=new Client(app),ak=new Authenticator();good(await adm.enroll(tokenFrom(inv.inviteLink),ak));good(await adm.login(ak));
 const pending=good(await adm.upload('/api/panel/me/avatar',img));
 const obj=(await db.query('SELECT o.class,o.sha256 FROM staff_changes c JOIN storage_objects o ON o.id=c.storage_object_id WHERE c.id=$1',[pending.id])).rows[0];
 assert.deepEqual(obj,{class:'profiles',sha256:digest(img)});
 assert.equal((await adm.get('/api/panel/staff-changes/'+pending.id+'/avatar')).status,403);
 assert.deepEqual((await owner.get('/api/panel/staff-changes/'+pending.id+'/avatar')).raw,img);
 good(await owner.post('/api/panel/staff-changes/'+pending.id+'/approve',{}));
 const uid=good(await adm.get('/api/panel/me')).id;
 assert.deepEqual((await adm.get('/api/panel/avatar/'+uid)).raw,img);
 assert.equal((await db.query('SELECT o.state FROM admin_avatars a JOIN storage_objects o ON o.id=a.storage_object_id WHERE a.user_id=$1',[uid])).rows[0].state,'verified');
 const note=good(await owner.post('/api/panel/notes',{title:'Synthetic note'})).id;
 const payload=Buffer.alloc(1024*1024+100,23);
 const file=good(await owner.upload('/api/panel/notes/'+note+'/files?name=synthetic.bin',payload)).id;
 const chunks=(await db.query('SELECT c.data,o.id,o.class,o.sha256 FROM owner_note_chunks c JOIN storage_objects o ON o.id=c.storage_object_id WHERE c.file_id=$1 ORDER BY c.idx',[file])).rows;
 assert.equal(chunks.length,2);
 for (const c of chunks){assert.equal(c.class,'system');assert.equal(digest(c.data),c.sha256);assert.ok([...remote.values()].some(v=>v.equals(c.data)));}
 assert.deepEqual((await owner.get('/api/panel/notes/files/'+file)).raw,payload);
 const count=calls.length;
 assert.equal((await adm.get('/api/panel/notes/files/'+file)).status,403);
 assert.equal(calls.length,count);
});

test('inventory/backfill only touches allowlisted sources and counts verified current links',async()=>{
 assert.ok(storageSources.includes('owner_note_chunks'));
 assert.ok(!storageSources.includes('diplomas'));
 const before=calls.length;
 const counts=await inventoryBlobs(db,storage,'hk_media');
 assert.ok(Number(counts.blobs)>=3);
 assert.ok(Number(counts.linked_verified)>=2);
 assert.ok(Number(counts.eligible)<Number(counts.blobs));
 assert.equal(calls.length,before,'inventory must not call S3');
 await assert.rejects(()=>inventoryBlobs(db,storage,'users'),/unknown_storage_source/);
 const batches=await backfillBlobs(db,storage,'hk_media',{limit:1});
 assert.equal(batches.mode,'copy');assert.equal(batches.results.length,1);
 assert.match(batches.next,/^[a-f0-9-]{36}$/);
 const next=await backfillBlobs(db,storage,'hk_media',{after:batches.next,limit:1});
 assert.notEqual(next.next,batches.next);
});

test('new market and profile photos are S3-only in explicit pilot, verified backups and DB rehydration preserve access',async()=>{
 await app.close();app=await buildApp({...cfg,marketS3Only:true,profileS3Only:true},db,{logger:false,objectStorage:storage});
 for(const c of [owner,seller,doctor,other])c.app=app;
 const b=PNG(21),photo=good(await seller.upload(M+'/photos',b)).id;
 assert.equal((await db.query('SELECT data FROM product_photos WHERE id=$1',[photo])).rows[0].data,null);
 assert.deepEqual((await seller.get(M+'/photo/'+photo)).raw,b);
 assert.equal((await other.get('/api/public/market/photo/'+photo)).status,404);
 const product=good(await seller.post(M+'/products',{title:'External synthetic product',category:'Ортопедия',price:51,photos:[photo]})).id;
 good(await decide(owner,'market',product,'approve'));
 assert.deepEqual((await other.get('/api/public/market/photo/'+photo)).raw,b);
 const doc=good(await owner.upload('/api/panel/profiles/'+doctorId+'/media?kind=gallery',PNG(22)));
 const org=good(await owner.upload('/api/panel/profiles/'+sellerId+'/media?kind=gallery',PNG(23)));
 for(const id of [doc.id,org.id])assert.equal((await db.query('SELECT data FROM profile_media WHERE id=$1',[id])).rows[0].data,null);
 assert.deepEqual((await other.get('/api/app/profile-media/'+org.id)).raw,PNG(23));
 // The doctor page was hidden during an earlier test: private public media stays hidden even if the blob lives remotely.
 assert.equal((await other.get(doc.url)).status,404);
 const dir=mkdtempSync(join(tmpdir(),'hk-media-synthetic-')),m=join(dir,'media');
 try{
  assert.equal(await exportExternalMedia(db,storage,m),3);
  const objects=verifyExternalMedia(m);assert.deepEqual(new Set(objects.map(o=>o.class)),new Set(['market','profiles','organizations']));
  for(const o of objects){const path=[...remote.keys()].find(k=>k.endsWith('/'+o.id));assert.ok(path);remote.delete(path);}
  assert.equal((await seller.get(M+'/photo/'+photo)).status,503);
  assert.equal(await restoreExternalMedia(db,storage,m),3);
  assert.deepEqual((await seller.get(M+'/photo/'+photo)).raw,b);
  const restored=await rehydrateBlob(db,storage,'product_photos',photo);
  assert.deepEqual(restored,{state:'rehydrated'});
  assert.deepEqual((await db.query('SELECT data FROM product_photos WHERE id=$1',[photo])).rows[0].data,b);
  assert.deepEqual(await rehydrateBlob(db,storage,'product_photos',photo),{state:'legacy'});
  assert.deepEqual((await other.get('/api/public/market/photo/'+photo)).raw,b);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('medical S3-only pilot keeps original encryption and private access, backup and orphan inventory',async()=>{
 await app.close();app=await buildApp({...cfg,medicalS3Only:true},db,{logger:false,objectStorage:storage});
 for(const c of [owner,seller,doctor,other])c.app=app;
 const patient=new Client(app);await enroll(patient,'patient','+37499700541');
 const ct=Buffer.from('synthetic opaque medical bytes'),enc=JSON.stringify({v:1,e:'AAAA',w:'BBBB',iv:'CCCC',miv:'DDDD',m:'EEEE'});
 const doc=good(await patient.req('POST','/api/app/me/documents?kind=file',ct,'application/octet-stream',{'x-hk-doc-enc':enc}));
 const object=(await db.query('SELECT d.data,d.enc,o.id,o.sha256 FROM user_documents d JOIN storage_objects o ON o.id=d.storage_object_id WHERE d.id=$1',[doc.id])).rows[0];
 assert.equal(object.data,null);assert.equal(object.enc,enc);assert.equal(object.sha256,digest(ct));assert.deepEqual(remote.get('/hk-medical/objects/'+object.id),ct);
 assert.deepEqual((await patient.get(doc.url)).raw,ct);assert.equal((await other.get(doc.url)).status,404);
 const raw=Buffer.from('%PDF-1.4 synthetic medical external review');
 const r=good(await patient.upload('/api/app/reviews/docs?name=synthetic.pdf',raw));
 const rd=(await db.query('SELECT d.data,d.enc,o.id,o.source_id,o.sha256 FROM review_docs d JOIN storage_objects o ON o.id=d.storage_object_id WHERE d.id=$1',[r.id])).rows[0];
 assert.equal(rd.data,null);assert.equal(rd.enc,1);assert.equal(rd.source_id,r.id);
 assert.notDeepEqual(remote.get('/hk-medical/objects/'+rd.id),raw);
 assert.equal((await owner.get('/api/panel/reviews/docs/'+r.id)).status,404);
 good(await patient.post('/api/app/reviews',{profileId:doctorId,rating:4,body:'Synthetic external review document.',visitDate:new Date(Date.now()-86400000).toISOString().slice(0,10),docIds:[r.id]}));
 assert.deepEqual((await owner.get('/api/panel/reviews/docs/'+r.id)).raw,raw,'AAD and decryption unchanged');
 const dir=mkdtempSync(join(tmpdir(),'hk-medical-synthetic-')),m=join(dir,'media');
 try{
  await exportExternalMedia(db,storage,m);
  const objects=verifyExternalMedia(m).filter(o=>o.class==='medical');
  assert.equal(objects.length,2);
  for(const o of objects)remote.delete('/hk-medical/objects/'+o.id);
  assert.equal((await patient.get(doc.url)).status,503);
  await restoreExternalMedia(db,storage,m);
  assert.deepEqual((await patient.get(doc.url)).raw,ct);
  assert.deepEqual((await owner.get('/api/panel/reviews/docs/'+r.id)).raw,raw);
  good(await patient.req('DELETE',doc.url));
  await db.query("UPDATE storage_objects SET created_at=now()-interval '8 days' WHERE id=ANY($1::uuid[])",[[object.id,rd.id]]);
  const before=calls.length,result=await orphanInventory(db,{olderThanHours:168});
  assert.equal(result.find(x=>x.class==='medical'&&x.state==='verified').objects,'1','referenced review object not an orphan');
  assert.equal(calls.length,before);
  assert.ok(remote.get('/hk-medical/objects/'+object.id),'dry-run never removes objects');
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('personal messenger S3-only new ciphertext: participant read, forward, outage and encrypted backup',async()=>{
 await app.close();app=await buildApp({...cfg,messengerS3Only:true},db,{logger:false,objectStorage:storage});
 for(const c of [owner,seller,doctor,other])c.app=app;
 const chat=good(await other.post('/api/app/chats',{to:doctorId})).id;
 const bytes=Buffer.alloc(150,71),up=good(await other.upload('/api/app/chats/'+chat+'/media?enc=1&kind=document',bytes)),url='/api/app/chats/media/'+up.id;
 const obj=(await db.query('SELECT m.data,o.id,o.sha256 FROM chat_media m JOIN storage_objects o ON o.id=m.storage_object_id WHERE m.id=$1',[up.id])).rows[0];
 assert.equal(obj.data,null);assert.equal(obj.sha256,digest(bytes));assert.deepEqual(remote.get('/hk-messenger/objects/'+obj.id),bytes);
 assert.equal((await seller.get(url)).status,404);
 assert.deepEqual((await doctor.get(url)).raw,bytes);
 breakRanges=true;try{assert.equal((await doctor.get(url)).status,503);}finally{breakRanges=false;}
 const msg=good(await other.post('/api/app/chats/'+chat+'/messages',{type:'doc',mediaId:up.id,enc:'synthetic-forward-envelope'.padEnd(45,'X')}));
 const fwd=good(await other.post('/api/app/chats/'+chat+'/messages/'+msg.id+'/forward',{to:[chat],enc:{[chat]:'synthetic-forward-target'.padEnd(45,'Y')}}));
 assert.equal(fwd.sent,1);const copied=fwd.results[0].message.media.id;
 assert.notEqual(copied,up.id);assert.deepEqual((await doctor.get('/api/app/chats/media/'+copied)).raw,bytes);
 const dir=mkdtempSync(join(tmpdir(),'hk-chat-synthetic-')),m=join(dir,'media');
 try{
  await exportExternalMedia(db,storage,m);
  const entry=verifyExternalMedia(m).find(o=>o.source_id===up.id);
  assert.equal(entry.class,'messenger');assert.equal(entry.sha256,digest(bytes));
  remote.delete('/hk-messenger/objects/'+obj.id);
  assert.equal((await doctor.get(url)).status,503);await restoreExternalMedia(db,storage,m);
  assert.deepEqual((await doctor.get(url)).raw,bytes);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('published feed S3-only pilot preserves ratio and safely rehydrates cross-class platform image',async()=>{
 await app.close();app=await buildApp({...cfg,feedS3Only:true},db,{logger:false,objectStorage:storage});
 for(const c of [owner,seller,doctor,other])c.app=app;
 const image=PNG(31);image.writeUInt32BE(640,16);image.writeUInt32BE(320,20);
 const draft=good(await doctor.upload('/api/app/posts/photos',image)).id;
 const posted=good(await doctor.post('/api/app/posts',{body:'Synthetic external feed photo',photos:[draft]})).id;
 good(await decide(owner,'posts',posted,'approve'));
 const p=(await db.query('SELECT post_id FROM user_posts WHERE id=$1',[posted])).rows[0].post_id;
 const row=(await db.query('SELECT m.id,m.data,m.aspect_ratio,o.id AS object_id,o.class FROM hk_post_media pm JOIN hk_media m ON m.id=pm.media_id JOIN storage_objects o ON o.id=m.storage_object_id WHERE pm.post_id=$1',[p])).rows[0];
 assert.equal(row.data,null);assert.equal(row.aspect_ratio,2);assert.equal(row.class,'feed');
 assert.deepEqual((await doctor.get('/api/app/hk/media/'+row.id)).raw,image);
 const feed=good(await doctor.get('/api/app/hk/feed'));assert.equal(feed.find(x=>x.id===p).media[0].ratio,2);
 const dir=mkdtempSync(join(tmpdir(),'hk-feed-synthetic-')),m=join(dir,'media');
 try{
  await exportExternalMedia(db,storage,m);
  const info=verifyExternalMedia(m).find(x=>x.source_id===row.id);assert.equal(info.class,'feed');assert.equal(info.sha256,digest(image));
  remote.delete('/hk-feed/objects/'+row.object_id);
  assert.equal((await doctor.get('/api/app/hk/media/'+row.id)).status,503);
  await restoreExternalMedia(db,storage,m);
  assert.deepEqual((await doctor.get('/api/app/hk/media/'+row.id)).raw,image);
  good(await owner.put('/api/panel/hk/page',{avatar:row.id,photos:[row.id],reason:'Synthetic cross-class reuse'}));
  assert.deepEqual((await db.query('SELECT data FROM hk_media WHERE id=$1',[row.id])).rows[0].data,image,'cross-class use rehydrates first');
  assert.deepEqual((await other.get('/api/public/hk-avatar')).raw,image);
  assert.deepEqual((await doctor.get('/api/app/hk/media/'+row.id)).raw,image);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
